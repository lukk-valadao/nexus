# Phase 8.0 - Bot Multi-Tenant Foundation Report

## Resumo tecnico

Esta fase criou a fundacao logica multi-tenant do bot sem introduzir multiplas sessoes reais de WhatsApp, multiplos containers por tenant ou gateway externo.

Fluxo consolidado:

```text
mensagem
↓
bot instance
↓
company_id
↓
tenant context
↓
sessão
↓
fluxo
```

Estrategia atual implementada:

* `1 bot instance -> 1 companyId`
* `COMPANY_ID` define o tenant operacional do processo
* `BOT_INSTANCE_ID` identifica a instancia logica do bot
* sessao logica, fila do roteador e estado em memoria usam `companyId + phone`

## Inventario de pontos single-tenant encontrados

### Encontrados antes da correcao

* `SessionManager` carregava e persistia sessoes por telefone puro
* `MessageRouter` serializava processamento apenas por `msg.from`
* `MessageHandler` mantinha estado em memoria por telefone puro
* `ConfigLoader` aceitava tenant default implicito sem guard central
* `BookingService` e `AvailabilityService` carregavam dados operacionais sem exigir tenant explicito
* `DatabaseService` aceitava contexto global implicito via `currentTenantCompanyId`
* chamadas internas para API nao levavam `x-bot-instance-id`
* logs do bot nao carregavam tenant/bot instance de forma consistente

### Corrigidos nesta fase

* camada `BotTenantContext` criada para resolver `companyId`, `botInstanceId`, timezone e branding
* `SessionManager`, `MessageRouter` e runtime legado do bot passaram a usar chave logica `companyId + phone`
* loaders operacionais passaram a exigir `companyId`
* chamadas internas do bot para API enviam `x-tenant-id` e `x-bot-instance-id`
* logs principais passaram a incluir `companyId`, `botInstanceId` e telefone mascarado quando aplicavel

## Arquivos criados

* `bot/src/tenant/BotTenantContext.js`
* `bot/src/__tests__/botTenantFoundation.test.js`
* `docs/architecture/multitenancy.md`
* `docs/reports/phase-8-0-bot-multitenant-foundation-report.md`

## Arquivos alterados

### Runtime do bot

* `bot/index.js`
* `bot/src/app/messageRouter.js`
* `bot/src/core/loader.js`
* `bot/src/diagnostico_disponibilidade.js`
* `bot/src/flows/onboarding/onboardingFlow.js`
* `bot/src/handlers/messageHandler.js`
* `bot/src/services/AvailabilityService.js`
* `bot/src/services/BookingService.js`
* `bot/src/services/DatabaseService.js`
* `bot/src/state/sessionManager.js`

### Testes

* `bot/package.json`
* `bot/src/__tests__/bookingService.test.js`
* `bot/src/__tests__/cancelAppointment.test.js`
* `bot/src/__tests__/configLoader.test.js`
* `bot/src/__tests__/databaseService.test.js`
* `bot/src/__tests__/messageHandler.registration.test.js`

### Documentacao

* `docs/roadmap/multitenancy-roadmap.md`
* `docs/architecture/evolutionary-architecture.md`
* `docs/multitenancy.md`
* `docs/operations/nexus-operations-guide.md`

## Testes executados

Como o host nao possui `node`/`npm` no PATH, a validacao foi feita via Docker.

### Comandos executados

```bash
docker compose -f docker-compose.yml -f docker-compose.test.yml config
docker compose -f docker-compose.yml -f docker-compose.test.yml build api-test
docker compose -f docker-compose.yml -f docker-compose.test.yml run --rm api-test
docker compose build api worker bot
docker compose run --rm api npm run worker:healthcheck
docker compose run --rm bot npm test
```

### Resultado

* `docker compose ... config`: OK
* `build api-test`: OK
* `run --rm api-test`: OK
  * `209/209` testes passando
* `docker compose build api worker bot`: OK
* `worker:healthcheck`: OK
* `docker compose run --rm bot npm test`: OK
  * `105/105` testes passando

Total validado nesta fase:

* `314/314` testes passando

## Riscos residuais

* o runtime legado de `MessageHandler` continua existindo junto do `MessageRouter`; ambos foram endurecidos, mas a simplificacao completa do runtime ainda e recomendada
* `bot_status` e outras estruturas de operacao ainda nao viraram entidades plenamente multi-tenant
* o build do bot segue emitindo warnings de engine/dependencies na imagem Node 18 atual
* o modo operacional continua sendo `1 bot instance -> 1 companyId`; nao ha ainda multiplas sessoes reais por tenant no mesmo deployment

## Plano recomendado para a Fase 8.1

* consolidar o runtime do bot em cima da camada tenant-aware mais simples
* separar storage e autenticacao WhatsApp por `botInstanceId`
* transformar `bot_status` e demais estruturas auxiliares em recursos tenant-aware
* preparar empacotamento e operacao de `1 container/processo por tenant`
* avaliar gateway WhatsApp externo como alternativa arquitetural para escalar SaaS com menos acoplamento a Puppeteer
