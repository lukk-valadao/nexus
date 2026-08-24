# Diretriz de Arquitetura Multi-Tenant — Nexus

> [!NOTE]
> Esta é a especificação geral de multi-tenancy da plataforma Nexus (API, Banco de Dados, Autenticação e Sessão).
> Para detalhes específicos sobre o isolamento do runtime dos bots WhatsApp, consulte [docs/architecture/multitenancy.md](architecture/multitenancy.md).

## Decisão Base

O Nexus adota `company_id` (UUID v4) como identificador canônico de tenant.

Nesta fase, a decisao e documental. Nao ha autorizacao para iniciar o multi-tenant operacional.

## Modelo aprovado

Modelo inicial:

* PostgreSQL unico
* tabelas compartilhadas
* isolamento logico por `company_id`

Modelo explicitamente rejeitado nesta fase:

* banco por cliente
* schema por cliente
* provisionamento automatico de tenant

## Estado atual auditado

Tabelas com `company_id` no baseline principal:

* `appointments`
* `leads`
* `products`
* `professionals`
* `services`
* `users`

Estruturas tenant-adjacent fora do baseline principal ou geradas em runtime:

* `tanto_faz_assignments` com `company_id`
* logica de escolha de profissional por `company_id`

Tabelas operacionais ainda globais:

* `customers`
* `sessions`
* `appointment_financial_items`
* `audit_logs`
* `fallback_logs`
* `metrics`
* `refresh_tokens`
* `requests`
* `appointment_notifications`
* `daily_report_dispatches`
* `security_events`
* `security_incidents`

## Fase 4 - Queries tenant-safe

### Estado anterior

- consultas operacionais ainda atingiam tabelas legadas sem filtro `company_id`
- `customers`, `sessions`, `metrics`, `fallback_logs`, `security_events`, `appointment_notifications`, `blocked_slots` e `ai_suggestions` permaneciam com isolamento incompleto
- bot e rotas internas ainda dependiam de fallback global ou de `id` isolado em pontos críticos

### Riscos encontrados

- leitura cruzada entre tenants em relatórios, métricas e fallback IA
- autenticação interna de profissionais sem escopo de tenant
- logs de segurança sem `company_id` e sem `request_id`
- upserts de sessão/cliente sem chave composta tenant-aware

### Correções realizadas

- adicionada migration da Fase 4 com `company_id` e índices em tabelas críticas
- hardening dos acessos do bot para `customers`, `sessions`, `appointments`, `services`, `products`, `blocked_slots`, `fallback_logs` e `metrics`
- reforço de consultas da API para `leads`, `metrics`, `fallback_logs`, `ai_suggestions` e auth interna de profissionais
- observabilidade passou a registrar `company_id`, `user_id` e `request_id`

### Tabelas protegidas

- `professionals`
- `services`
- `products`
- `appointments`
- `customers`
- `sessions`
- `blocked_slots`
- `appointment_notifications`
- `financial_items`
- `metrics`
- `fallback_logs`
- `security_events`
- `ai_suggestions`
- `settings`

### Tabelas pendentes

- `daily_report_dispatches` para uso realmente multi-tenant por data
- `security_incidents`
- `export_recipients`
- `bot_status`
- `refresh_tokens`
- `requests` em fluxos legados que ainda merecem refino adicional

`settings` saiu da lista de tabelas totalmente globais na Fase 3:

* agora possui `company_id` opcional
* leituras seguem precedencia `tenant -> fallback global controlado`
* gravacoes sempre persistem no tenant autenticado
* registros globais remanescentes continuam apenas como compatibilidade temporaria

## Lacunas estruturais

### Contexto de tenant

Estado apos a Fase 2:

* o login do dashboard emite JWT com `id`, `email`, `name`, `role` e `company_id`
* o middleware `api/src/middleware/tenantContext.js` resolve `req.tenant`
* o contrato padrao e:
  * `companyId`
  * `source`
  * `isInternal`
  * `scopes`
* `company_id` externo vindo de `body`, `query` ou `params` nao sobrescreve o tenant autenticado
* divergencias entre tenant autenticado e `company_id` externo geram bloqueio `403` e evento de seguranca

Precedencia aprovada:

1. JWT autenticado do dashboard
2. `x-api-key` interna com escopo explicito
3. `x-tenant-id` apenas para chamadas internas que realmente precisam carregar tenant

Nao existe fallback silencioso para tenant global em rota protegida.

### Settings

Estado apos a Fase 3:

* `settings` possui `company_id` opcional com fallback global controlado
* a API de `settings` usa exclusivamente `req.tenant.companyId`
* o frontend nao escolhe tenant manualmente nem envia `company_id` como fonte de verdade
* o bot carrega configuracoes por tenant e separa cache por `companyId`

Precedencia aprovada:

1. `settings` do `req.tenant.companyId`
2. fallback global apenas quando a chave nao existe no tenant e a chamada permite compatibilidade
3. erro controlado para configuracoes obrigatorias ausentes em consumidores que marcarem a chave como obrigatoria

Compatibilidade local do bot:

* para mensagens WhatsApp, o Nexus ainda nao assume multi-tenant operacional completo
* o bot usa `BOT_DEFAULT_COMPANY_ID` quando configurado
* se houver apenas uma empresa ativa, ela pode ser resolvida como tenant default local
* se nao houver mapeamento seguro, o comportamento recai para fallback global documentado com log explicito

### Queries

A presenca de `company_id` em parte do schema nao garante isolamento. O risco hoje e a combinacao de:

* queries sem filtro tenant-aware
* endpoints com `company_id` vindo por input e nao por contexto autenticado
* tabelas relacionadas sem `company_id`

## Regras aplicadas ate a Fase 2

1. JWT carrega `company_id`
2. middleware resolve `req.tenant`
3. endpoints autenticados nao aceitam `company_id` arbitrario quando ele pode vir do contexto
4. modulos criticos iniciaram filtro tenant-aware em `users`, `professionals`, `services`, `products`, `appointments` e fila operacional
5. logs de seguranca agora carregam `company_id` quando o contexto existir

Compatibilidade controlada:

* `services` e `products` ainda aceitam leitura e manutencao de registros legados com `company_id IS NULL`
* isso preserva o comportamento atual enquanto a limpeza de dados nao ocorre
* essa compatibilidade e temporaria e permanece como risco documentado

## Entidades prioritarias para endurecimento

Prioridade alta:

* `users`
* `professionals`
* `services`
* `products`
* `appointments`
* `leads`
* `settings`

Prioridade media:

* `appointment_financial_items`
* `customers`
* `sessions`
* `appointment_notifications`
* `daily_report_dispatches`

Prioridade de governanca e auditoria:

* `audit_logs`
* `security_events`
* `fallback_logs`
* `metrics`

## Nao objetivos desta fase

* ligar varios tenants em producao
* permitir login por tenant no frontend
* provisionar onboarding multiempresa
* mudar regras de negocio atuais

## Rotas ainda globais ou parcialmente protegidas

Persistem como risco estrutural para a proxima fase:

* `leads`, porque o isolamento depende da consolidacao real de `company_id` no fluxo inteiro
* `customers`, `sessions`, `requests`, `metrics`, `security_events` e `security_incidents`
* controladores externos que ainda precisam receber guard tenant-aware dedicado, como recibo e relatorios

## Fase 8.0 - Bot Multi-Tenant Foundation

Estado atual do bot:

* `BotTenantContext` centraliza resolucao de `companyId`, `botInstanceId`, timezone e branding
* o modo suportado nesta fase e `1 bot instance -> 1 companyId`
* `COMPANY_ID` e a fonte primaria do tenant operacional do bot
* `BOT_INSTANCE_ID` identifica a instancia logica para chamadas internas e logs
* chave logica de sessao, fila e estado do roteador: `companyId + phone`

Inventario dos acoplamentos single-tenant encontrados no bot antes da correcao:

* `SessionManager` carregava sessao por telefone puro
* `MessageRouter` serializava fila por `msg.from`
* `MessageHandler` mantinha estado em memoria por telefone puro
* `ConfigLoader` aceitava fallback implicito de tenant default
* `BookingService` e `AvailabilityService` liam dados operacionais sem exigir tenant explicito
* `DatabaseService` aceitava contexto global implicito via `currentTenantCompanyId`
* chamadas internas para API nao enviavam `x-bot-instance-id`

Correções aplicadas:

* sessao logica tenant-aware em `SessionManager`, `MessageRouter` e runtime legado do bot
* loaders operacionais passaram a exigir `companyId`
* chamadas internas do bot para API enviam `x-tenant-id` e `x-bot-instance-id`
* logs principais do bot carregam `companyId`, `botInstanceId` e telefone mascarado quando aplicavel

Estratégia futura principal:

* `1 container/processo por tenant`

Estratégia futura alternativa:

* gateway WhatsApp externo desacoplado do processo do bot
