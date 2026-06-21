# Phase 8.1 - Bot Runtime Consolidation & WhatsApp Instance Isolation Report

## Resumo tecnico

Esta fase consolidou o runtime do bot em cima do `MessageRouter` tenant-aware, removeu a dependencia operacional do runtime legado no bootstrap principal e isolou a persistencia do WhatsApp por `botInstanceId`.

Estrategia atual implementada:

* `1 bot instance -> 1 companyId`
* `MessageRouter` tenant-aware e o runtime canônico do processo
* `MessageHandler` legado permanece apenas como compatibilidade endurecida
* sessao logica, fila, locks e estado usam chave `companyId + botInstanceId + phone`
* autenticacao do `whatsapp-web.js` usa `clientId` e `dataPath` isolados por `botInstanceId`
* o processo falha cedo quando `COMPANY_ID` ou `BOT_INSTANCE_ID` nao estao configurados

## Runtime canônico definido

Runtime principal:

* `bot/index.js`
* `bot/src/runtime/BotRuntime.js`
* `bot/src/app/messageRouter.js`

Decisao desta fase:

* mensagens recebidas entram no `BotRuntime`
* o `BotRuntime` delega exclusivamente ao `MessageRouter`
* o envio de resposta ao WhatsApp ocorre a partir do resultado normalizado do roteador
* o runtime legado nao participa mais do caminho principal do processo

## Isolamento aplicado

### Sessao logica

* `BotTenantContext` passou a gerar chave composta por `companyId + botInstanceId + phone`
* `SessionManager` persiste e recupera sessoes com `companyId` e `botInstanceId`
* `MessageHandler` legado foi endurecido para nao voltar a operar por telefone puro

### Storage do WhatsApp

* `LocalAuth` passou a usar `clientId = BOT_INSTANCE_ID`
* `BOT_SESSION_PATH` define o diretório persistente da instancia
* quando `BOT_SESSION_PATH` nao e informado, o runtime deriva um caminho isolado por `botInstanceId`
* `docker-compose.yml` foi ajustado para montar `./bot/.sessions`

### API interna

* chamadas internas agora enviam `x-company-id`, `x-tenant-id`, `x-bot-instance-id` e `x-internal-api-key`
* a API aceita `x-internal-api-key` como header preferencial, mantendo compatibilidade com `x-api-key`
* o tenant nunca e aceito do usuario final

### Status operacional

Estruturas preparadas:

* `sessions` com `bot_instance_id` na chave composta
* `bot_status` com `company_id`, `bot_instance_id`, `qr_required`, `health` e `last_seen`

Modelo atual preparado:

* `companyId`
* `botInstanceId`
* `connected/disconnected`
* `lastSeen`
* `qrRequired`
* `health`

Compatibilidade:

* leitura/escrita de `bot_status` tenta o modelo novo e preserva fallback seguro para o registro legado enquanto a migration nao estiver aplicada em todos os ambientes

## Inventario de pontos single-tenant encontrados nesta fase

* `bot/index.js` ainda inicializava o processo em torno de `MessageHandler`
* auth storage do `whatsapp-web.js` usava caminho global compartilhado
* `sessions` no banco ainda nao distinguiam `bot_instance_id`
* `bot_status` ainda refletia modelo global/legado
* headers internos entre bot e API nao estavam padronizados para o contexto de runtime
* configuracao critica do runtime nao falhava cedo quando variaveis obrigatorias estavam ausentes

## Arquivos criados

* `bot/src/runtime/runtimeConfig.js`
* `bot/src/runtime/BotRuntime.js`
* `bot/src/__tests__/runtimeIsolation.test.js`
* `api/migrations/20260621000000_phase8_1_bot_runtime_isolation.js`
* `docs/reports/phase-8-1-bot-runtime-isolation-report.md`

## Arquivos alterados

### Runtime e isolamento do bot

* `bot/index.js`
* `bot/src/app/messageRouter.js`
* `bot/src/handlers/messageHandler.js`
* `bot/src/services/DatabaseService.js`
* `bot/src/state/sessionManager.js`
* `bot/src/tenant/BotTenantContext.js`
* `bot/Dockerfile`
* `bot/package.json`

### API e integracao interna

* `api/src/middleware/tenantContext.js`
* `api/src/server.js`
* `api/src/services/ProfessionalAppointmentNotificationService.js`

### Infraestrutura

* `docker-compose.yml`
* `.env.bot`
* `infra/init.sql`

### Documentacao

* `docs/roadmap/multitenancy-roadmap.md`
* `docs/architecture/evolutionary-architecture.md`
* `docs/architecture/multitenancy.md`
* `docs/operations/nexus-operations-guide.md`

## Build warnings investigados

Correcao aplicada:

* a imagem do bot foi movida para `node:20-bullseye-slim`

Resultado:

* warnings de engine relacionados a dependencias que exigem Node 20 foram removidos

Risco ainda presente:

* persistem warnings de dependencias deprecated em `npm install`, mas eles nao bloqueiam build nem execucao nesta fase

## Testes executados

Como o host nao possui `node`/`npm` no PATH, toda validacao foi executada via Docker.

Comandos executados:

```bash
docker compose -f docker-compose.yml -f docker-compose.test.yml config
docker compose -f docker-compose.yml -f docker-compose.test.yml build api-test
docker compose -f docker-compose.yml -f docker-compose.test.yml run --rm api-test
docker compose build api worker bot
docker compose run --rm api npm run worker:healthcheck
docker compose run --rm bot npm test
```

Resultado:

* `docker compose ... config`: OK
* `docker compose ... build api-test`: OK
* `docker compose ... run --rm api-test`: OK
* `docker compose build api worker bot`: OK
* `docker compose run --rm api npm run worker:healthcheck`: OK
* `docker compose run --rm bot npm test`: OK

Totais confirmados:

* bot: `108/108` testes passando
* API: `209/209` testes passando
* total validado nesta fase: `317/317` testes passando

## Riscos residuais

* `MessageHandler` legado ainda existe no repositorio e precisa ser removido numa fase posterior, apos janela segura de observacao
* `bot_status` ainda convive com fallback legado ate que todos os ambientes recebam a migration
* warnings de dependencias deprecated do ecossistema Puppeteer continuam aparecendo no build
* o modelo operacional continua sendo `1 bot instance -> 1 companyId`; ainda nao ha multiplexacao real de multiplas sessoes WhatsApp no mesmo processo

## Plano recomendado para a Fase 8.2

* subir `1 container/processo por tenant` com contrato operacional padronizado
* remover o runtime legado do caminho de manutencao depois da estabilizacao observacional
* expor status por `companyId + botInstanceId` no dashboard operacional
* amarrar QR lifecycle, readiness e reconnect a estados tenant-aware persistidos
* decidir se a escalabilidade futura seguira com multiplos processos Puppeteer ou gateway WhatsApp externo
