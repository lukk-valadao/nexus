# Phase 8.2 - Multi-Container Bot Lab Report

## Resumo tecnico

Esta fase validou em laboratorio o modelo:

```text
1 tenant = 1 bot process/container = 1 WhatsApp session = 1 botInstanceId
```

O laboratorio foi montado com duas instancias independentes:

* `bot_tenant_a`
* `bot_tenant_b`

Cada uma com:

* `COMPANY_ID` proprio
* `BOT_INSTANCE_ID` proprio
* `BOT_SESSION_PATH` proprio
* `BOT_INTERNAL_PORT` proprio

## Compose override criado

Arquivo:

* `docker-compose.bot-lab.yml`

Servicos incluidos:

* `bot_tenant_a`
* `bot_tenant_b`

Configuracao do tenant A:

* `COMPANY_ID=11111111-1111-4111-8111-111111111111`
* `BOT_INSTANCE_ID=tenant-a`
* `BOT_SESSION_PATH=/app/.sessions/tenant-a`
* `BOT_INTERNAL_PORT=3010`

Configuracao do tenant B:

* `COMPANY_ID=22222222-2222-4222-8222-222222222222`
* `BOT_INSTANCE_ID=tenant-b`
* `BOT_SESSION_PATH=/app/.sessions/tenant-b`
* `BOT_INTERNAL_PORT=3011`

## Isolamento validado

### Volumes e sessao WhatsApp

* `bot_sessions_tenant_a`
* `bot_sessions_tenant_b`

Resultado:

* `LocalAuth` nao e compartilhado entre tenants
* cada bot grava sua sessao em caminho proprio

### Porta interna

* tenant A usa `3010`
* tenant B usa `3011`

Resultado:

* sem conflito de canal interno
* cada processo responde em `GET /health` na propria porta

### Identidade operacional

Cada container e identificado por:

* `COMPANY_ID`
* `BOT_INSTANCE_ID`

E cada status persistido agora inclui:

* `companyId`
* `botInstanceId`
* `connected`
* `qrRequired`
* `lastSeen`
* `runtime`
* `sessionPath`
* `internalPort`

## Ajustes tecnicos implementados

* `bot/src/runtime/runtimeConfig.js`
  * validacao de `BOT_INTERNAL_PORT`
  * runtime metadata centralizada
* `bot/index.js`
  * `GET /health`
  * status inicial `starting`
  * persistencia de runtime, session path e internal port
* `bot/src/services/DatabaseService.js`
  * `bot_status` enriquecido com metadata da instancia
* `api/src/server.js`
  * `GET /api/bot/status?companyId=<uuid>&botInstanceId=<id>`
* `api/src/services/botStatusService.js`
  * normalizacao do payload tenant-aware
* `docker-compose.yml`
  * healthcheck do bot padrao

## Testes executados

Comandos executados:

```bash
docker compose -f docker-compose.yml -f docker-compose.test.yml config
docker compose -f docker-compose.yml -f docker-compose.test.yml build api-test
docker compose -f docker-compose.yml -f docker-compose.test.yml run --rm api-test
docker compose build api worker bot
docker compose run --rm api npm run worker:healthcheck
docker compose run --rm bot npm test
docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml config
docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml up -d bot_tenant_a bot_tenant_b
docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml ps
docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml logs --tail=80 bot_tenant_a
docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml logs --tail=80 bot_tenant_b
```

Resultado validado:

* API: `211/211`
* bot: `112/112`
* total consolidado: `323/323`
* worker healthcheck: OK
* compose principal: configuracao valida
* compose lab: configuracao valida

## Evidencias finais de validacao

### Migration aplicada

Migration validada no banco:

* `20260621000000_phase8_1_bot_runtime_isolation`
* `20260621010000_phase8_2_multi_container_bot_lab`

Efeitos confirmados:

* `sessions` passou a usar `company_id` e `bot_instance_id` na chave logica
* `bot_status` ganhou indice unico por `company_id + bot_instance_id`
* `bot_status` ficou compativel com persistencia tenant-aware de `runtime`, `session_path` e `internal_port`

### Containers do laboratorio

Validado com `docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml ps`:

* `bot_tenant_a`: `running` e `healthy`
* `bot_tenant_b`: `running` e `healthy`

Sem evidencia de restart loop nos dois servicos do laboratorio apos a migration.

### Healthchecks por instancia

`bot_tenant_a` respondeu:

* `companyId=11111111-1111-4111-8111-111111111111`
* `botInstanceId=tenant-a`
* `runtime=message-router`
* `sessionPath=/app/.sessions/tenant-a`
* `internalPort=3010`

`bot_tenant_b` respondeu:

* `companyId=22222222-2222-4222-8222-222222222222`
* `botInstanceId=tenant-b`
* `runtime=message-router`
* `sessionPath=/app/.sessions/tenant-b`
* `internalPort=3011`

### Persistencia tenant-aware em bot_status

Linhas independentes confirmadas:

* tenant A persistido como `waiting_qr`, `runtime=message-router`, `session_path=/app/.sessions/tenant-a`, `internal_port=3010`
* tenant B persistido como `waiting_qr`, `runtime=message-router`, `session_path=/app/.sessions/tenant-b`, `internal_port=3011`

### Isolamento operacional observado

* `nexus_bot_sessions_tenant_a` montado apenas em `bot_tenant_a`
* `nexus_bot_sessions_tenant_b` montado apenas em `bot_tenant_b`
* logs mostram `companyId`, `botInstanceId` e `sessionPath` corretos por instancia
* nao houve mensagem nova de fallback por schema legado apos a migration valida

## Riscos residuais

* a API ainda nao faz roteamento produtivo por tenant para multiplas instancias de notificacao
* `MessageHandler` legado continua no repositorio para compatibilidade
* ainda nao existe dashboard operacional completo multi-bot
* laboratorio local nao substitui validacao de deploy produtivo com multiplos processos reais
* o servico base `bot` do compose principal permanece fora do escopo do laboratorio e pode exigir limpeza operacional separada antes de uma rodada completa de ambiente

## Recomendacao para a Fase 8.3

* evoluir a observabilidade e o roteamento da API para multiplas instancias simultaneas de bot
* definir contrato operacional para descoberta de instancias por tenant
* preparar automacao segura de lifecycle por bot antes de qualquer rollout produtivo multi-container
