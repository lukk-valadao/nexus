#!/bin/bash
# ==========================================================
#    ⚙️  Nexus - Automated Phase 8.5 Validation Script
# ==========================================================
set -euo pipefail

# Output colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RESET='\033[0m'

echo -e "${YELLOW}🔍 Iniciando Validação Automatizada da Fase 8.5...${RESET}"

# 1. Discover containers and ports
DB_CONTAINER=$(docker ps --format '{{.Names}}' | grep -E 'db-1|database' | head -n 1)
API_CONTAINER=$(docker ps --format '{{.Names}}' | grep -E 'api-1' | head -n 1)
FRONTEND_CONTAINER=$(docker ps --format '{{.Names}}' | grep -E 'frontend-1' | head -n 1)

if [ -z "$DB_CONTAINER" ] || [ -z "$API_CONTAINER" ] || [ -z "$FRONTEND_CONTAINER" ]; then
  echo -e "${RED}❌ Erro: Não foi possível localizar os containers da stack (db, api ou frontend).${RESET}"
  exit 1
fi

echo "Containers localizados:"
echo " - DB: $DB_CONTAINER"
echo " - API: $API_CONTAINER"
echo " - Frontend: $FRONTEND_CONTAINER"

API_PORT=$(docker port "$API_CONTAINER" 3001 | cut -d ':' -f2 || echo "8101")
FRONTEND_PORT=$(docker port "$FRONTEND_CONTAINER" 80 | cut -d ':' -f2 || echo "8100")

# Clean IPv6 prefix if present in docker port output (e.g. [::]:8101)
API_PORT=$(echo "$API_PORT" | grep -oE '[0-9]+$')
FRONTEND_PORT=$(echo "$FRONTEND_PORT" | grep -oE '[0-9]+$')

echo "Portas mapeadas para o Host:"
echo " - API Port: $API_PORT"
echo " - Frontend Port: $FRONTEND_PORT"

# Load database environment variables
DB_USER="nexus"
DB_NAME="nexus_data"
if [ -f .env.api ]; then
  DB_USER=$(grep '^DB_USER=' .env.api | cut -d '=' -f 2 || echo "nexus")
  DB_NAME=$(grep '^DB_NAME=' .env.api | cut -d '=' -f 2 || echo "nexus_data")
fi
DB_USER=$(echo "$DB_USER" | tr -d '\r')
DB_NAME=$(echo "$DB_NAME" | tr -d '\r')

echo "Credenciais do banco:"
echo " - Usuário: $DB_USER"
echo " - Banco: $DB_NAME"

# Global state variables for cleanup
ORIG_HASH=""
REQ_ID=""
REJ_REQ_ID=""

cleanup() {
  echo -e "\n${YELLOW}🧹 Realizando limpeza de segurança...${RESET}"
  if [ -n "$REQ_ID" ]; then
    docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -c "DELETE FROM company_registration_requests WHERE id='$REQ_ID';" >/dev/null 2>&1 || true
  fi
  if [ -n "$REJ_REQ_ID" ]; then
    docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -c "DELETE FROM company_registration_requests WHERE id='$REJ_REQ_ID';" >/dev/null 2>&1 || true
  fi
  docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -c "DELETE FROM users WHERE email IN ('prod-ops-test@example.com', 'prod-reject-test@example.com');" >/dev/null 2>&1 || true
  docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -c "DELETE FROM companies WHERE slug IN ('prod-test-company', 'prod-reject-company');" >/dev/null 2>&1 || true
  
  if [ -n "$ORIG_HASH" ]; then
    echo "Restaurando hash da senha original do superadmin..."
    docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -c "UPDATE users SET password_hash = '$ORIG_HASH' WHERE email = 'admin@lukk.com';" >/dev/null 2>&1 || true
  fi
  echo -e "${GREEN}✅ Limpeza concluída.${RESET}"
}
trap cleanup EXIT

# 2. Test public routes
echo -e "\n${YELLOW}🌐 [Etapa 2] Validando rotas públicas...${RESET}"
for route in "" "login" "signup"; do
  STATUS=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:$FRONTEND_PORT/$route")
  if [ "$STATUS" -ne 200 ]; then
    echo -e "${RED}❌ Falha: rota http://localhost:$FRONTEND_PORT/$route retornou status $STATUS (esperado: 200).${RESET}"
    exit 1
  fi
  echo " - Rota http://localhost:$FRONTEND_PORT/$route OK (200)"
done

ENTRY_STATUS=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:$API_PORT/api/public/platform-entry")
if [ "$ENTRY_STATUS" -ne 200 ]; then
  echo -e "${RED}❌ Falha: platform-entry retornou status $ENTRY_STATUS (esperado: 200).${RESET}"
  exit 1
fi
echo " - platform-entry OK (200)"

# Verify entry layer content
ENTRY_BODY=$(curl -s "http://localhost:$API_PORT/api/public/platform-entry")
if [[ ! "$ENTRY_BODY" =~ "8.5" ]]; then
  echo -e "${RED}❌ Falha: platform-entry não retornou indicativos da Fase 8.5.${RESET}"
  exit 1
fi
echo " - platform-entry confirma Fase 8.5"

# 3. Test signup without automatic provisioning
echo -e "\n${YELLOW}📝 [Etapa 3] Testando signup sem provisionamento automático...${RESET}"
SIGNUP_RES=$(curl -s -X POST "http://localhost:$API_PORT/api/public/signup" \
  -H 'Content-Type: application/json' \
  -d '{"companyName":"Prod Test Company","contactName":"Prod Manager","contactEmail":"prod-ops-test@example.com","contactPhone":"11999990000","whatsappNumber":"5511999990000","requestedPlan":"manual_review"}')

if [[ ! "$SIGNUP_RES" =~ "pending_activation" ]]; then
  echo -e "${RED}❌ Falha: Cadastro não retornou status pending_activation. Resposta: $SIGNUP_RES${RESET}"
  exit 1
fi

REQ_ID=$(echo "$SIGNUP_RES" | grep -o '"id":"[^"]*' | grep -o '[^"]*$' | head -n 1)
echo " - Solicitação de cadastro registrada com sucesso! ID: $REQ_ID"

# Verify DB request state
REQ_STATUS=$(docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c "SELECT status FROM company_registration_requests WHERE id='$REQ_ID';")
REQ_STATUS=$(echo "$REQ_STATUS" | tr -d '\r')
if [ "$REQ_STATUS" != "pending_activation" ]; then
  echo -e "${RED}❌ Falha: DB registra status da solicitação como $REQ_STATUS (esperado: pending_activation).${RESET}"
  exit 1
fi
echo " - Banco de dados confirma status pending_activation."

# Verify no automated entities were created
COMP_COUNT=$(docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c "SELECT count(*) FROM companies WHERE slug='prod-test-company';")
COMP_COUNT=$(echo "$COMP_COUNT" | tr -d '\r')
USER_COUNT=$(docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c "SELECT count(*) FROM users WHERE email='prod-ops-test@example.com';")
USER_COUNT=$(echo "$USER_COUNT" | tr -d '\r')

if [ "$COMP_COUNT" -ne 0 ] || [ "$USER_COUNT" -ne 0 ]; then
  echo -e "${RED}❌ Falha: Empresa ($COMP_COUNT) ou usuário ($USER_COUNT) criado indevidamente de forma automática no signup!${RESET}"
  exit 1
fi
echo " - Isolamento inicial confirmado: Sem criação automática de empresas ou usuários."

# 4. Test manual approval
echo -e "\n${YELLOW}🔑 [Etapa 4] Testando aprovação manual pelo painel admin...${RESET}"

# Retrieve original admin password hash
ORIG_HASH=$(docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c "SELECT password_hash FROM users WHERE email='admin@lukk.com';")
ORIG_HASH=$(echo "$ORIG_HASH" | tr -d '\r')

if [ -z "$ORIG_HASH" ]; then
  echo -e "${RED}❌ Erro: Não foi possível obter o hash da senha original do superadmin admin@lukk.com.${RESET}"
  exit 1
fi

# Set temporary known password hash for superadmin
docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -c "UPDATE users SET password_hash = '\$2b\$10\$HLrijPXcS7i6LtZdgyGwxOr5PVPzSFix9aLdxo2mTQe0kjO8EeZFC' WHERE email = 'admin@lukk.com';" >/dev/null

# Authenticate as superadmin
LOGIN_RES=$(curl -s -X POST "http://localhost:$API_PORT/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"login": "admin@lukk.com", "password": "admin-1234"}')

if [[ ! "$LOGIN_RES" =~ "token" ]]; then
  echo -e "${RED}❌ Falha: Não foi possível obter token de superadmin. Resposta: $LOGIN_RES${RESET}"
  exit 1
fi
ADMIN_TOKEN=$(echo "$LOGIN_RES" | grep -o '"token":"[^"]*' | grep -o '[^"]*$' | head -n 1)

# Approve registration request
APPROVE_RES=$(curl -s -X POST "http://localhost:$API_PORT/api/admin/registration-requests/$REQ_ID/approve" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"temporaryPassword": "prod-manager-1234", "reviewNotes": "Aprovado via script de validacao"}')

if [[ ! "$APPROVE_RES" =~ "success\":true" ]]; then
  echo -e "${RED}❌ Falha na aprovação da solicitação. Resposta: $APPROVE_RES${RESET}"
  exit 1
fi
echo " - Solicitação aprovada com sucesso!"

# Verify request update in DB
REQ_STATUS_POST=$(docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c "SELECT status FROM company_registration_requests WHERE id='$REQ_ID';")
REQ_STATUS_POST=$(echo "$REQ_STATUS_POST" | tr -d '\r')
if [ "$REQ_STATUS_POST" != "approved" ]; then
  echo -e "${RED}❌ Falha: DB registra status da solicitação como $REQ_STATUS_POST (esperado: approved).${RESET}"
  exit 1
fi
echo " - Banco de dados confirma status aprovado."

# Verify company was created
COMP_ID=$(docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c "SELECT id FROM companies WHERE slug='prod-test-company';")
COMP_ID=$(echo "$COMP_ID" | tr -d '\r')
if [ -z "$COMP_ID" ]; then
  echo -e "${RED}❌ Falha: Empresa 'prod-test-company' não foi criada após a aprovação.${RESET}"
  exit 1
fi
echo " - Empresa provisionada com sucesso (ID: $COMP_ID)."

# Verify user was created
USER_ID=$(docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c "SELECT id FROM users WHERE email='prod-ops-test@example.com';")
USER_ID=$(echo "$USER_ID" | tr -d '\r')
if [ -z "$USER_ID" ]; then
  echo -e "${RED}❌ Falha: Usuário gestor não foi criado após a aprovação.${RESET}"
  exit 1
fi
echo " - Usuário gestor provisionado com sucesso (ID: $USER_ID)."

# Confirm no bot_status or container was created automatically for the company
BOT_COUNT=$(docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c "SELECT count(*) FROM bot_status WHERE company_id='$COMP_ID';")
BOT_COUNT=$(echo "$BOT_COUNT" | tr -d '\r')
if [ "$BOT_COUNT" -ne 0 ]; then
  echo -e "${RED}❌ Falha: bot_status criado indevidamente para a nova empresa.${RESET}"
  exit 1
fi
echo " - Isolamento operacional de bot confirmado (sem bot_status)."

# 5. Validate login and tenant bot status isolation
echo -e "\n${YELLOW}🔐 [Etapa 5] Validando isolamento de status e login...${RESET}"

# Login as newly created manager
MGR_LOGIN_RES=$(curl -s -X POST "http://localhost:$API_PORT/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"login": "prod-ops-test@example.com", "password": "prod-manager-1234"}')

if [[ ! "$MGR_LOGIN_RES" =~ "token" ]]; then
  echo -e "${RED}❌ Falha: Login do gestor de testes falhou. Resposta: $MGR_LOGIN_RES${RESET}"
  exit 1
fi
MGR_TOKEN=$(echo "$MGR_LOGIN_RES" | grep -o '"token":"[^"]*' | grep -o '[^"]*$' | head -n 1)
echo " - Login do gestor OK!"

# Query bot status as manager (no fallback allowed)
MGR_BOT_STATUS=$(curl -s -H "Authorization: Bearer $MGR_TOKEN" "http://localhost:$API_PORT/api/bot/status")
if [[ ! "$MGR_BOT_STATUS" =~ "not_configured" ]] || [[ "$MGR_BOT_STATUS" =~ "isFallback\":true" ]]; then
  echo -e "${RED}❌ Falha: Status do bot para gestor comum deveria ser not_configured e isFallback=false. Resposta: $MGR_BOT_STATUS${RESET}"
  exit 1
fi
echo " - Status de bot do gestor isolado com sucesso (not_configured, sem fallback)."

# Query bot status as superadmin (fallback allowed)
ADMIN_BOT_STATUS=$(curl -s -H "Authorization: Bearer $ADMIN_TOKEN" "http://localhost:$API_PORT/api/bot/status?companyId=$COMP_ID")
if [[ ! "$ADMIN_BOT_STATUS" =~ "global_fallback" ]] || [[ ! "$ADMIN_BOT_STATUS" =~ "isFallback\":true" ]]; then
  echo -e "${RED}❌ Falha: Status do bot para superadmin deveria apresentar global_fallback e isFallback=true. Resposta: $ADMIN_BOT_STATUS${RESET}"
  exit 1
fi
echo " - Fallback global para Superadmin validado com sucesso!"

# 6. Test manual rejection
echo -e "\n${YELLOW}❌ [Etapa 6] Testando rejeição manual...${RESET}"

# Create signup request to reject
REJ_SIGNUP_RES=$(curl -s -X POST "http://localhost:$API_PORT/api/public/signup" \
  -H 'Content-Type: application/json' \
  -d '{"companyName":"Prod Reject Company","contactName":"Prod Manager","contactEmail":"prod-reject-test@example.com","contactPhone":"11999990000","whatsappNumber":"5511999990000","requestedPlan":"manual_review"}')

REJ_REQ_ID=$(echo "$REJ_SIGNUP_RES" | grep -o '"id":"[^"]*' | grep -o '[^"]*$' | head -n 1)

# Reject request
REJ_RES=$(curl -s -X POST "http://localhost:$API_PORT/api/admin/registration-requests/$REJ_REQ_ID/reject" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"reason": "Documentacao invalida", "reviewNotes": "Rejeitado via script de testes"}')

if [[ ! "$REJ_RES" =~ "success\":true" ]]; then
  echo -e "${RED}❌ Falha ao rejeitar solicitação. Resposta: $REJ_RES${RESET}"
  exit 1
fi

# Verify in DB
REJ_STATUS=$(docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c "SELECT status FROM company_registration_requests WHERE id='$REJ_REQ_ID';")
REJ_STATUS=$(echo "$REJ_STATUS" | tr -d '\r')
if [ "$REJ_STATUS" != "rejected" ]; then
  echo -e "${RED}❌ Falha: DB registra status da solicitação como $REJ_STATUS (esperado: rejected).${RESET}"
  exit 1
fi
echo " - Solicitação rejeitada com sucesso no banco de dados."

# 7. Print operational environment diagnostics
echo -e "\n${YELLOW}📊 [Diagnóstico] Containers ativos no ambiente:${RESET}"
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"

echo -e "\n${YELLOW}📊 [Diagnóstico] Registro de bot_status na base:${RESET}"
docker exec -T "$DB_CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -c "SELECT id, status, company_id, bot_instance_id, enabled FROM bot_status;"

echo -e "\n${GREEN}🎉 TODAS AS VALIDAÇÕES DA FASE 8.5 PASSARAM COM SUCESSO!${RESET}"
