# Fase 8.5 — Operational Observation & Product Entry Layer

## Objetivo

Esta fase abre a primeira camada pública do Nexus sem habilitar provisionamento automático.

O foco é duplo:

1. Validar estabilidade operacional multi-tenant em janela controlada.
2. Publicar a entrada do produto com landing, login e signup assistido.

## Rotas públicas

- `/`
  Landing page pública do produto.
- `/login`
  Acesso ao painel interno.
- `/signup`
  Cadastro inicial de empresa para triagem manual.

## Fluxo de signup

O signup não cria tenant automaticamente.

Ele grava uma solicitação em `company_registration_requests` com:

- `status = pending_activation`
- `requested_plan`
- `company_slug`
- dados do responsável

## Painel administrativo de solicitações

As solicitações ficam disponíveis no painel autenticado em:

- `/app/admin/registration-requests`

Visibilidade:

- apenas `admin` e `superadmin`

Capacidades atuais da tela:

- listar empresa, responsável, e-mail, telefone, WhatsApp de teste, plano, status, contexto inicial e data de criação
- aprovar manualmente uma solicitação
- rejeitar manualmente uma solicitação

## Aprovação manual

Ao aprovar uma solicitação:

- cria `companies` se a `slug` ainda não existir
- cria o usuário inicial em `users` com `role = manager`
- permite informar uma senha temporária manual ou gerar uma senha segura automaticamente
- marca a solicitação como `approved`
- registra auditoria em `approved_at`, `approved_by`, `reviewed_at` e `reviewed_by`

Importante:

- não cria bot automaticamente
- não cria container automaticamente
- não cria billing
- não provisiona WhatsApp automaticamente

## Rejeição manual

Ao rejeitar uma solicitação:

- marca o status como `rejected`
- permite informar motivo opcional
- registra auditoria em `rejected_at`, `rejected_by`, `reviewed_at` e `reviewed_by`

## Como testar o fluxo

1. Criar uma solicitação pelo `/signup`.
2. Fazer login no painel com um usuário `admin` ou `superadmin`.
3. Abrir `/app/admin/registration-requests`.
4. Localizar a solicitação desejada.
5. Aprovar ou rejeitar.
6. Se aprovada, copiar a senha temporária exibida pela interface.
7. Fazer logout.
8. Fazer login com o novo usuário em `/login`.
9. Confirmar acesso a `/app`.

## Consultas úteis para validação

```bash
curl -i http://localhost:8100/signup
curl -i -X POST http://localhost:8101/api/public/signup \
  -H 'Content-Type: application/json' \
  -d '{"companyName":"Teste1","contactName":"Lukk","contactEmail":"lukk@gmail.com","contactPhone":"41995662156","whatsappNumber":"41995662156","requestedPlan":"manual_review"}'

curl -i -X POST http://localhost:8101/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"login":"Admin","password":"1234"}'

docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select id, company_name, contact_email, status, approved_at, rejected_at from company_registration_requests order by created_at desc;"
docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select id, name, slug, active from companies order by created_at desc;"
docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select id, name, email, role, company_id, active from users order by created_at desc;"
docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select company_id, bot_instance_id, connection_state, readiness from bot_status order by bot_instance_id;"
docker ps --format '{{.Names}}\t{{.Status}}'
```

## Estados de cadastro

- `pending_activation`
  Solicitação recebida e aguardando avaliação operacional.
- `approved`
  Solicitação aprovada para ativação manual posterior.
- `rejected`
  Solicitação rejeitada ou encerrada sem ativação.

## Regras da fase

- Não criar `companies` automaticamente a partir do signup.
- Não criar `users` automaticamente a partir do signup.
- Não criar containers automaticamente.
- Não habilitar billing nesta etapa.
- Não criar bot automaticamente durante a aprovação manual.
- Não provisionar runtime WhatsApp automaticamente durante a aprovação manual.

## Tenant administrativo sem bot próprio

Nesta etapa, o tenant `83c30ebc-3cca-456c-bf03-7c18aeb34a55` é tratado como tenant administrativo/plataforma.

Isso significa:

- ele pode ter dados administrativos e de negócio
- ele não recebe `bot_status` próprio nesta fase
- ele não deve exibir no painel um bot tenant-aware de outro tenant como se fosse seu

Quando um usuário `superadmin` consultar `/api/bot/status` sem `bot_status` para o tenant solicitado:

- o backend pode retornar `source = global_fallback`
- `isFallback = true`
- `requestedCompanyId` indica o tenant do JWT
- `resolvedCompanyId` indica o tenant real da instância exibida

Esse fallback global existe apenas para observação administrativa.

Importante:

- fallback global não significa que o tenant possui WhatsApp próprio
- o painel não deve instruir QR como se a sessão pertencesse ao tenant solicitado
- login, settings e signup não dependem do `nexus-bot-1`
- a remoção do legado só deve ocorrer depois da neutralização do fallback de notificações profissionais

## Fallback legado de notificações

O fallback `BOT_INTERNAL_URL` ainda existe para notificações profissionais quando não há instância tenant-aware resolvida.

Nesta fase:

- ele continua transitório e explícito
- ele pode ser desligado de forma controlada com `ALLOW_LEGACY_BOT_FALLBACK=false`
- tenants sem registry não devem depender silenciosamente dele
- `nexus-bot-1` permanece apenas como passivo legado até a migração final desse fluxo

Critério para aposentadoria do legado:

- observar em VPS um período sem ocorrências de `routingSource = legacy_env` ou `routingSource = legacy_default`
- confirmar que o painel já não depende do legado
- só então desligar o fallback e remover `nexus-bot-1`

## Validação operacional

O lab de observação passa a considerar:

- `tenant-a`
- `tenant-b`
- `tenant-c`

Arquivo de referência:

- `docker-compose.bot-lab.yml`

## Cenários mínimos

### 1. Operação simultânea

Subir `tenant-a`, `tenant-b` e `tenant-c`.

Resultado esperado:

- todos isolados
- sem interferência cruzada

### 2. Logout ou falha apenas no Tenant C

Resultado esperado:

- `tenant-c` entra em `recovering`, `waiting_qr`, `auth_failure` ou `disconnected`
- `tenant-a` e `tenant-b` permanecem `ready`

### 3. Reinício individual

Reiniciar apenas `tenant-b`.

Resultado esperado:

- recuperação automática isolada
- nenhum impacto em `tenant-a` e `tenant-c`

### 4. Reinício do host

Resultado esperado:

- restauração independente das sessões
- `bot_status` coerente com o estado real de cada runtime

## Consultas úteis

```bash
curl -i http://localhost:8100/
curl -i http://localhost:8100/login
curl -i http://localhost:8100/signup
curl -i http://localhost:8101/api/public/platform-entry
curl -i -X POST http://localhost:8101/api/public/signup \
  -H 'Content-Type: application/json' \
  -d '{"companyName":"Tenant C Labs","contactName":"Operacao","contactEmail":"ops@example.com"}'
docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select id, company_name, company_slug, status, created_at from company_registration_requests order by created_at desc;"
docker exec nexus-db-1 psql -U nexus -d nexus_data -c "select company_id, bot_instance_id, connection_state, readiness, last_heartbeat_at from bot_status order by bot_instance_id;"
```

## Próximo passo após a observação

Somente depois da estabilidade confirmada:

- onboarding SaaS automatizado
- provisionamento de tenant
- criação automática de containers
- billing
