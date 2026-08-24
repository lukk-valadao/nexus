Roadmap recomendado

## Roadmap histórico/original

Fase 0 — Governança

Sem código funcional.

Criar:

docs/adr/
docs/multitenancy.md
docs/schema-inventory.md
docs/tenant-risk-map.md

ADRs mínimos:

ADR-001 company_id como tenant canônico
ADR-002 modelo banco compartilhado + tenant_id
ADR-003 resolução de tenant por JWT/middleware
ADR-004 settings por tenant
ADR-005 estratégia WhatsApp multi-tenant
ADR-006 migrations formais
Fase 1 — Migrations e baseline

Objetivo: parar a névoa no banco.

Entregas:

adotar ferramenta de migrations
criar migration baseline
remover/limitar DDL runtime
documentar schema real
Fase 2 — Tenant Context

Objetivo: toda request saber “de qual empresa estou falando”.

Entregas:

JWT com company_id
middleware tenant-aware
req.tenant
guards de tenant
API key interna com escopo
Fase 3 — Settings por tenant

Objetivo: separar identidade, horários, bot, mensagens e branding por empresa.

Entregas:

settings com company_id
fallback global opcional
frontend Settings filtrado por tenant
bot loader tenant-aware
Fase 4 — Queries tenant-safe

Objetivo: impedir vazamento de dados.

Ordem:

professionals
services
products
appointments
leads
blocked_slots
appointment_notifications
financial_items

Depois:

customers
sessions
metrics
daily_report_dispatches
audit_logs
security_events
fallback_logs
ai_suggestions
Fase 5 — Bot multi-tenant

Aqui sim decidir:

A) múltiplas instâncias whatsapp-web.js
B) gateway WhatsApp externo

Minha inclinação: gateway externo, porque o Nexus quer virar SaaS. Manter vários Puppeteers na VPS pode virar castelo de cartas: RAM, sessões, QR Code, queda de browser, volume, isolamento.

Fase 6 — LGPD e Relacionamento

Antes de campanhas.

Entregas:

customer_consents
customer_preferences
customer_consent_logs
opt-in
opt-out
política acessível no menu
retorno 30/45/60 dias com consentimento
Fase 7 — Observabilidade e operação SaaS

Entregas:

logs por tenant
health por serviço
fila/job status
auditoria
backup por tenant lógico
métricas de uso

## Roadmap revisado após a Fase 8.2

Atualização após Fase 8.0 — Bot Multi-Tenant Foundation

Estado implementado:

* `BotTenantContext` central para resolver `companyId`, `botInstanceId`, timezone e branding
* modo atual documentado: `1 bot instance -> 1 companyId`
* sessão lógica do bot baseada em `companyId + botInstanceId + phone`
* `SessionManager`, `MessageRouter`, `ConfigLoader`, `AvailabilityService` e `BookingService` exigem contexto de tenant
* chamadas internas do bot para a API enviam `x-company-id`, `x-tenant-id`, `x-bot-instance-id` e header interno autenticado
* logs operacionais do bot passaram a carregar `companyId` e mascaramento de telefone

Próxima etapa recomendada — Fase 8.1

* isolar completamente o runtime legado do `MessageHandler` por tenant
* separar autenticação WhatsApp, storage e locks por `botInstanceId`
* mover `bot_status` e demais estruturas de operação para modelo tenant-aware
* preparar a virada para `1 container/processo por tenant`
* avaliar alternativa de gateway WhatsApp externo para reduzir acoplamento com Puppeteer

Atualização após Fase 8.1 — Bot Runtime Consolidation & WhatsApp Instance Isolation

Estado implementado:

* `MessageRouter` tenant-aware passa a ser o runtime canônico do bot
* `MessageHandler` legado permanece apenas como compatibilidade endurecida, fora do caminho principal do processo
* storage do `whatsapp-web.js` foi isolado por `botInstanceId`
* `COMPANY_ID` e `BOT_INSTANCE_ID` passaram a ser obrigatórios para subir o bot
* `BOT_SESSION_PATH`, `INTERNAL_API_KEY` e `API_BASE_URL` passaram a compor o contrato operacional do runtime
* `bot_status` e `sessions` foram preparados para isolamento por `companyId` e `botInstanceId`

Próxima etapa recomendada — Fase 8.2

* concluir a migração operacional para `1 container/processo por tenant`
* remover o runtime legado quando a cobertura observacional e de rollback estiver suficiente
* conectar lifecycle de QR, readiness e health por instância ao painel operacional
* decidir entre isolamento por processos próprios ou adoção de gateway WhatsApp externo

Atualização após Fase 8.2 — Multi-Container Bot Lab

Estado implementado:

* `docker-compose.bot-lab.yml` valida localmente `2` bots no mesmo ambiente
* `bot_tenant_a` e `bot_tenant_b` operam com `COMPANY_ID`, `BOT_INSTANCE_ID`, `BOT_SESSION_PATH` e `BOT_INTERNAL_PORT` exclusivos
* volumes de sessao do WhatsApp ficaram isolados por tenant
* healthcheck por bot foi adicionado via `GET /health`
* `bot_status` passou a distinguir `companyId`, `botInstanceId`, `runtime`, `sessionPath` e `internalPort`
* o laboratorio provou que dois containers podem coexistir sem compartilhar sessao, estado ou porta interna

Auditoria pós-8.2 — conclusão arquitetural

* o runtime multi-bot foi validado, mas a camada de operação ainda carrega pressupostos de bot único na API
* notificações e invalidação de cache ainda dependem de destino operacional hardcoded
* endpoints de controle e status ainda orbitam o serviço legado `bot`, sem registry real por instância
* o Nexus validou runtime multi-bot, mas ainda precisa concluir operação multi-bot administrável antes de onboarding SaaS

Fase 8.3 — Multi-Bot Operational Hardening

Estado implementado:
* Registry de instâncias via banco de dados (`bot_status` com `internal_host`, `internal_port`, `enabled`).
* Roteamento dinâmico na API (`BotDiscoveryService`) eliminando `http://bot:3010` estático.
* Lifecycle isolado por tenant usando Docker API baseado em labels (`nexus.company_id` e `nexus.bot_instance_id`).
* Endpoint de logs e inventário operacional agregando métricas de containers.

Atualização pós-Fase 8.4.1 — Connection State Machine

Estado implementado:
* Máquina de estados oficial integrada (`starting`, `waiting_qr`, `ready`, `degraded`, `auth_failure`, `disconnected`, `recovering`).
* Persistência de estados granulares (`connection_state` e `state_changed_at` no DB).
* Readiness derivada dinamicamente do estado de conexão.
* Endpoint de diagnóstico interno `/internal/bot/state` disponível por container de bot.

Atualização pós-Fase 8.4.2 — Auto Recovery

Estado implementado:
* `RecoveryManager` orquestrando reconexões automáticas.
* Exponential Backoff de reconexões (`5s`, `15s`, `30s`, `60s`, `120s`, `300s`).
* Campos de auto-recuperação (`recovery_attempts`, `last_recovery_at`, `session_corrupted`) persistidos na tabela `bot_status`.
* Estado de reautenticação forçada (`waiting_qr`) após `N` falhas consecutivas de reconexão.

Atualização pós-Fase 8.4.3 — QR Lifecycle

Estado implementado:
* `QRManager` armazenando as imagens de QR Code estritamente em memória RAM.
* Expiração rígida (TTL de 60 segundos) para pareamento.
* API Administrativa buscando o QR Code dinamicamente do container do bot via `GET /internal/bot/qr` protegido por `x-internal-api-key`.
* Banco de dados PostgreSQL 100% limpo de payloads pesados de imagens binárias.

Atualização pós-Fase 8.5 a 8.7 — Entrada de Produto e Remoção Física do Bot Legado

Estado implementado:
* Camada de entrada controlada (`/api/public/signup` e `/api/public/platform-entry`) sem provisionamento cego.
* Fluxo de aprovação administrativa de cadastros (`company_registration_requests`).
* Remoção física definitiva do container compartilhado `nexus-bot-1` do `docker-compose.yml`.
* Script de guardrail `scripts/check-no-legacy-bot.sh` integrado para impedir retorno de configurações legadas.

Atualização pós-Fase 9 — Frontend Tenant-Aware & Normalização de Permissões

Estado implementado:
* Normalização de autenticação no frontend com JWT contendo `company_id` canônico.
* Shell administrativo e layout com suporte completo a contexto de tenant.
* Dashboard, Agendamentos, Financeiro e Configurações (Settings) totalmente segregados por tenant.
* Normalização de papéis (roles: `admin`, `staff`, `manager`) e matriz de permissões segura.

Atualização pós-Fase P1.2 — Migração Baileys e Remoção Completa do WWebJS / Puppeteer

Estado implementado:
* Substituição de `whatsapp-web.js` por `@whiskeysockets/baileys` (v7) como único provider suportado.
* Eliminação de dependências pesadas de Chromium, GUI e Puppeteer.
* Redução de mais de 85% no consumo de memória RAM por instância de bot.
* Suporte agnóstico a mídias via `mediaHelper.js` e reconexão resiliente com backoff exponencial.

## Princípio Arquitetural Consolidado

1. **Banco Compartilhado com `company_id` (UUID) canônico.**
2. **Migrations Formais e versionadas via `node-pg-migrate` (sem DDL runtime).**
3. **Tenant Context Imutável derivado estritamente do JWT ou header autenticado.**
4. **Isolamento de Processos de Bot: 1 container por tenant via Baileys.**
5. **Filas e Cache com Namespaces Segregados por Tenant no Redis 7.**

