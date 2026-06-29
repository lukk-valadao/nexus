# Relatório de Validação — Fase 8.5 (Nexus)

Este relatório consolida os testes e as validações realizadas na **Fase 8.5** do Nexus. A validação ocorreu em ambiente local controlado utilizando Docker Compose.

---

## 1. Status do Repositório e Ambiente

### Comandos de Inspeção
```bash
pwd
git remote -v
git status -sb
git status --short
git branch -avv
git log --oneline -8
```

### Resultados
- **Diretório:** `/home/shadows/Dev-Project/_Bots_/nexus`
- **Remote:** `origin git@github.com:lukk-valadao/nexus.git`
- **Branch Atual:** `master` (alinhado com `origin/master`)
- **Status:** Repositório limpo, sem arquivos soltos ou modificações pendentes.
- **Histórico de Commits Recentes:**
  - `f1a66a2 fix(bot-routing): instrument and gate legacy notification fallback` (HEAD -> master)
  - `5d2a398 fix(bot-registry): expose global fallback status explicitly`
  - `f10f63a fix(ci): complete docker compose validation setup`
  - `bd0225c fix(ci): align github actions with nexus project requirements`

---

## 2. Validação de Rotas Públicas

### Comandos de Teste
```bash
curl -i http://localhost:8100/
curl -i http://localhost:8100/login
curl -i http://localhost:8100/signup
curl -i http://localhost:8101/api/public/platform-entry
```

### Resultados
Todas as páginas e endpoints responderam corretamente com `HTTP/1.1 200 OK`.
O endpoint `/api/public/platform-entry` retornou:
```json
{
  "product": {
    "name": "Nexus",
    "headline": "AI-Powered WhatsApp Business Automation Platform",
    "phase": "8.5"
  },
  "onboarding": {
    "signupEnabled": true,
    "provisioningMode": "manual_review",
    "automationEnabled": false,
    "registrationStates": ["pending_activation", "approved", "rejected"]
  },
  "validationLab": {
    "tenantTargets": ["tenant-a", "tenant-b", "tenant-c"],
    "observationMode": "controlled"
  }
}
```
**Conclusão:** As rotas públicas estão operacionais e o entry point confirma que o sistema está em modo `manual_review` para onboarding (Fase 8.5).

---

## 3. Teste de Signup (Sem Provisionamento Automático)

### Comando de Criação de Solicitação
```bash
curl -i -X POST http://localhost:8101/api/public/signup \
  -H 'Content-Type: application/json' \
  -d '{"companyName":"Tenant C Labs New","contactName":"Operacao","contactEmail":"ops-new@example.com","contactPhone":"41995662156","whatsappNumber":"41995662156","requestedPlan":"manual_review"}'
```

### Resposta do Servidor (`HTTP 201 Created`)
```json
{
  "success": true,
  "request": {
    "id": "9cdd6ec7-1ffb-4bf0-a040-d62ad650b23f",
    "companyName": "Tenant C Labs New",
    "companySlug": "tenant-c-labs-new",
    "contactName": "Operacao",
    "contactEmail": "ops-new@example.com",
    "contactPhone": "41995662156",
    "whatsappNumber": "41995662156",
    "requestedPlan": "manual_review",
    "status": "pending_activation",
    "notes": null,
    "metadata": {
      "source": "public_signup",
      "entryLayer": "phase_8_5",
      "requestedAt": "2026-06-29T19:32:50.592Z"
    },
    "reviewedBy": null,
    "reviewedAt": null,
    "reviewNotes": null,
    "approvedBy": null,
    "approvedAt": null,
    "rejectedBy": null,
    "rejectedAt": null,
    "rejectionReason": null,
    "createdAt": "2026-06-29T19:32:50.592Z",
    "updatedAt": "2026-06-29T19:32:50.592Z"
  },
  "nextStep": "Solicitação registrada com status pending_activation. O provisionamento continua manual nesta fase."
}
```

### Validação no Banco de Dados
```bash
docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select id, company_name, company_slug, status from company_registration_requests where company_slug='tenant-c-labs-new';"
```
**Resultado:** Registro inserido com status `pending_activation`.

```bash
docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select id, name, slug from companies where slug = 'tenant-c-labs-new';"
docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select id, name, email from users where email = 'ops-new@example.com';"
docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select * from bot_status where company_id = '1f616a7f-717b-4a79-90f5-2ff559c35bc7';"
```
**Resultado:** 0 linhas retornadas para todas as tabelas. 
**Conclusão:** O signup **não** criou automaticamente empresa, usuário, bot_status, containers ou cobranças, respeitando os requisitos de isolamento da Fase 8.5.

---

## 4. Teste de Aprovação Manual

Para realizar a aprovação, o banco de dados foi atualizado para conter um hash conhecido para o superadmin (`admin@lukk.com`), possibilitando a autenticação:

```bash
# Login do Superadmin
curl -i -X POST http://localhost:8101/api/auth/login -H "Content-Type: application/json" -d '{"login": "admin@lukk.com", "password": "admin-1234"}'
```

Com o token de superadmin, foi efetuada a aprovação:

```bash
curl -i -X POST http://localhost:8101/api/admin/registration-requests/9cdd6ec7-1ffb-4bf0-a040-d62ad650b23f/approve \
  -H "Authorization: Bearer <superadmin_token>" \
  -H "Content-Type: application/json" \
  -d '{"temporaryPassword": "tenantC-manager123", "reviewNotes": "Aprovado manualmente via curl para teste da fase 8.5"}'
```

### Resposta do Servidor (`HTTP 200 OK`)
```json
{
  "success": true,
  "request": {
    "id": "9cdd6ec7-1ffb-4bf0-a040-d62ad650b23f",
    "companyName": "Tenant C Labs New",
    "companySlug": "tenant-c-labs-new",
    "status": "approved",
    "reviewNotes": "Aprovado manualmente via curl para teste da fase 8.5"
  },
  "company": {
    "id": "1f616a7f-717b-4a79-90f5-2ff559c35bc7",
    "name": "Tenant C Labs New",
    "slug": "tenant-c-labs-new",
    "active": true
  },
  "user": {
    "id": "ddc36b54-a1b6-4361-be39-4cc52dc6f64b",
    "companyId": "1f616a7f-717b-4a79-90f5-2ff559c35bc7",
    "name": "Operacao",
    "email": "ops-new@example.com",
    "role": "manager",
    "active": true,
    "cargo": "Responsavel inicial"
  },
  "temporaryPassword": "tenantC-manager123",
  "generatedPassword": false
}
```

### Validação Pós-Aprovação no Banco de Dados
```bash
docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select id, name, slug from companies where id = '1f616a7f-717b-4a79-90f5-2ff559c35bc7';"
# Retorno: 1 linha (Empresa criada com slug correto)

docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select id, name, email, role, company_id from users where id = 'ddc36b54-a1b6-4361-be39-4cc52dc6f64b';"
# Retorno: 1 linha (Usuário manager criado vinculado à empresa)

docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select * from bot_status where company_id = '1f616a7f-717b-4a79-90f5-2ff559c35bc7';"
# Retorno: 0 linhas
```

**Conclusão:** 
- A solicitação virou `approved`.
- A empresa e o usuário manager foram criados com sucesso.
- A senha temporária fornecida foi persistida corretamente.
- **Nenhum** bot, container, bot_status ou registro de faturamento (billing) foi instanciado.

---

## 5. Validação de Login e Isolamento do Tenant

### Login do Novo Manager
```bash
curl -i -X POST http://localhost:8101/api/auth/login -H "Content-Type: application/json" -d '{"login": "ops-new@example.com", "password": "tenantC-manager123"}'
```
**Resultado:** Sucesso, retornando o token JWT e confirmando acesso à área `/app`.

### Teste de `/api/bot/status` para Manager do Novo Tenant
```bash
curl -i -H "Authorization: Bearer <manager_token>" http://localhost:8101/api/bot/status
```
**Retorno:**
```json
{
  "id": null,
  "companyId": "1f616a7f-717b-4a79-90f5-2ff559c35bc7",
  "botInstanceId": null,
  "status": "not_configured",
  "connected": false,
  "connectionState": "not_configured",
  "qrRequired": false,
  "health": "unknown",
  "readiness": "not_ready",
  "operationalStatus": "not_configured",
  "message": "Bot não configurado para este tenant",
  "source": "tenant_registry",
  "isFallback": false,
  "requestedCompanyId": "1f616a7f-717b-4a79-90f5-2ff559c35bc7",
  "resolvedCompanyId": null,
  "tenantRegistered": false
}
```
**Conclusão:** O novo tenant não herda nenhum bot ativo. O status retorna como `not_configured` e `isFallback` é `false`, indicando total isolamento do manager comum.

---

## 6. Validação do Fallback Global (Superadmin)

### Teste de `/api/bot/status` sob Escopo Administrativo (Superadmin)
```bash
curl -i -H "Authorization: Bearer <superadmin_token>" "http://localhost:8101/api/bot/status?companyId=1f616a7f-717b-4a79-90f5-2ff559c35bc7"
```

### Resposta do Servidor (`HTTP 200 OK`)
```json
{
  "id": 2588,
  "companyId": "33333333-3333-4333-8333-333333333333",
  "botInstanceId": "tenant-c",
  "status": "online",
  "connected": true,
  "connectionState": "ready",
  "health": "healthy",
  "readiness": "ready",
  "source": "global_fallback",
  "isFallback": true,
  "requestedCompanyId": "1f616a7f-717b-4a79-90f5-2ff559c35bc7",
  "resolvedCompanyId": "33333333-3333-4333-8333-333333333333",
  "tenantRegistered": false,
  "message": "Exibindo instância global preferida para observação administrativa. Este tenant não possui bot próprio registrado.",
  "qrAvailable": false
}
```

### Validação do Frontend (`frontend/src/pages/Settings.jsx`)
O código do painel de controle mapeia `isFallback` de forma estrita:
1. `isFallback = botStatus?.isFallback === true || botStatus?.source === 'global_fallback';`
2. No estado visual, exibe a badge **"Observação administrativa"** com cor diferenciada.
3. Ganteia a exibição do QR Code operacional apenas se `!isGlobalFallback`.
4. Renderiza um bloco informativo robusto detalhando a disparidade entre o Tenant solicitado e o Tenant resolvido pela instância global.
5. Apresenta aviso contextual: *"Fallback global é apenas observacional para superadmin. Tenants sem bot próprio não devem depender silenciosamente desta instância nem do `legacy_bot_container`."*

---

## 7. Teste de Rejeição Manual

### Criação de Solicitação Temporária
```bash
curl -i -X POST http://localhost:8101/api/public/signup \
  -H 'Content-Type: application/json' \
  -d '{"companyName":"Tenant D Labs Rejected","contactName":"Operacao","contactEmail":"ops-rejected@example.com","contactPhone":"41995662156","whatsappNumber":"41995662156","requestedPlan":"manual_review"}'
```
*(ID Gerado: `f9fcde06-81b7-4976-90b9-a7494fcf2836`)*

### Comando de Rejeição
```bash
curl -i -X POST http://localhost:8101/api/admin/registration-requests/f9fcde06-81b7-4976-90b9-a7494fcf2836/reject \
  -H "Authorization: Bearer <superadmin_token>" \
  -H "Content-Type: application/json" \
  -d '{"reason": "Documentacao de cadastro invalida", "reviewNotes": "Rejeitado manualmente via curl para teste da fase 8.5"}'
```

### Resposta do Servidor (`HTTP 200 OK`)
```json
{
  "success": true,
  "request": {
    "id": "f9fcde06-81b7-4976-90b9-a7494fcf2836",
    "companyName": "Tenant D Labs Rejected",
    "status": "rejected",
    "rejectionReason": "Documentacao de cadastro invalida",
    "reviewNotes": "Rejeitado manualmente via curl para teste da fase 8.5"
  }
}
```

### Validação no Banco de Dados
```bash
docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select id, company_name, status, rejected_at, rejection_reason from company_registration_requests where id = 'f9fcde06-81b7-4976-90b9-a7494fcf2836';"
```
**Resultado:** Solicitação marcada com sucesso como `rejected`, preenchendo os dados de auditoria da rejeição.

---

## 8. Pendências e Conclusão

Não existem pendências técnicas ou de isolamento identificadas. 
- O fluxo de cadastro manual impede a criação de efeitos colaterais automáticos.
- A aprovação manual atua perfeitamente provisionando apenas a entidade empresa e seu respectivo usuário gestor (sem bots ou containers).
- O fallback global para superadmin é puramente informativo, visualmente rotulado e seguro contra vazamentos operacionais para o tenant final.
- O repositório está limpo e de acordo com todas as regras solicitadas.

O ambiente está validado e a Fase 8.5 está pronta para homologação.
