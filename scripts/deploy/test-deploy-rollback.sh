#!/usr/bin/env bash
# ==============================================================================
# Nexus Multi-Tenant Platform — Deploy & Rollback Verification Test Suite
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

echo "================================================================="
echo "🧪 [1/6] Executando Teste: Pré-flight, Snapshot e Deploy Controlado"
echo "================================================================="

DEPLOY_OUTPUT="$("${SCRIPT_DIR}/deploy.sh")"
echo "${DEPLOY_OUTPUT}"

DEPLOY_STATUS="$(echo "${DEPLOY_OUTPUT}" | grep '"status": "success"' || true)"
if [[ -z "${DEPLOY_STATUS}" ]]; then
  echo "❌ Erro: Pipeline de deploy falhou." >&2
  exit 1
fi
echo "✅ Deploy com snapshot e validação pós-deploy: PASS"

echo ""
echo "================================================================="
echo "🧪 [2/6] Executando Teste: One-Click Rollback Automatizado"
echo "================================================================="

ROLLBACK_OUTPUT="$("${SCRIPT_DIR}/rollback.sh")"
echo "${ROLLBACK_OUTPUT}"

ROLLBACK_STATUS="$(echo "${ROLLBACK_OUTPUT}" | grep '"status": "success"' || true)"
if [[ -z "${ROLLBACK_STATUS}" ]]; then
  echo "❌ Erro: One-click rollback falhou." >&2
  exit 1
fi
echo "✅ One-Click Rollback e validação de saúde: PASS"

echo ""
echo "================================================================="
echo "🧪 [3/6] Executando Teste: Fail-Safe com Snapshot Inexistente"
echo "================================================================="

if "${SCRIPT_DIR}/rollback.sh" --snapshot "/tmp/snapshot_fantasma_999.json" >/dev/null 2>&1; then
  echo "❌ Erro: Rollback deveria ter falhado com snapshot inexistente." >&2
  exit 1
fi
echo "✅ Fail-safe com snapshot inexistente: PASS (falha controlada)"

echo ""
echo "================================================================="
echo "🧪 [4/6] Executando Teste: Fail-Safe com Commit Alvo Inexistente"
echo "================================================================="

if "${SCRIPT_DIR}/rollback.sh" --target-commit "0000000000000000000000000000000000000000" >/dev/null 2>&1; then
  echo "❌ Erro: Rollback deveria ter falhado com commit inexistente." >&2
  exit 1
fi
echo "✅ Fail-safe com commit inexistente: PASS (falha controlada)"

echo ""
echo "================================================================="
echo "🧪 [5/6] Verificação de Preservação de Dados e Sessões WhatsApp"
echo "================================================================="

# Valida que o PostgreSQL continua íntegro e operacional
if ! docker exec nexus-db-1 pg_isready -U nexus -d nexus_data >/dev/null 2>&1; then
  echo "❌ Erro: Banco de dados PostgreSQL não está pronto após rollback." >&2
  exit 1
fi

# Valida que os volumes de sessão Baileys continuam intactos
VOLUMES="$(docker volume ls -q | grep -E '^nexus_bot_sessions_tenant_' || true)"
if [[ -z "${VOLUMES}" ]]; then
  echo "❌ Erro: Volumes de sessão WhatsApp foram afetados." >&2
  exit 1
fi
echo " - Volumes de sessão Baileys intactos: PASS"
echo " - Banco PostgreSQL operacional e preservado: PASS"
echo "✅ Preservação de dados e sessões: PASS"

echo ""
echo "================================================================="
echo "🧪 [6/6] Verificação de Higiene de Segredos em Snapshots e Logs"
echo "================================================================="

# Verifica que snapshots gerados não contêm senhas ou segredos
SNAPSHOT_DIR="${PROJECT_ROOT}/.deploy_snapshots"
if [[ -d "${SNAPSHOT_DIR}" ]]; then
  if grep -RniE 'password|jwt_secret|secret|api_key' "${SNAPSHOT_DIR}" >/dev/null 2>&1; then
    echo "❌ Erro de Segurança: Secrets encontrados em snapshots de deployment." >&2
    exit 1
  fi
fi
echo "✅ Higiene de segredos em snapshots: PASS (Zero secrets expostos)"

echo ""
echo "================================================================="
echo "🎉 TODOS OS TESTES DA SUÍTE DE DEPLOY & ROLLBACK FORAM APROVADOS!"
echo "================================================================="
exit 0
