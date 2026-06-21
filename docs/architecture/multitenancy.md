# Multitenancy da Arquitetura do Bot

## Estado da Fase 8.0

O bot do Nexus agora opera com contexto logico de tenant explicito, mesmo ainda rodando em modo single-tenant por processo.

Fluxo implementado:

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

## Estratégia atual

* `1 bot instance -> 1 companyId`
* `COMPANY_ID` define o tenant do processo
* `BOT_INSTANCE_ID` identifica a instância lógica
* `MessageRouter` é o runtime canônico do processo
* sessão, fila e estado usam chave `companyId + botInstanceId + phone`
* storage do WhatsApp usa diretório isolado por `botInstanceId`

## Estado da Fase 8.2

Laboratório validado:

* `1 tenant = 1 bot process/container = 1 WhatsApp session = 1 botInstanceId`
* dois containers podem coexistir no mesmo ambiente com `COMPANY_ID` e `BOT_INSTANCE_ID` distintos
* cada instância usa `BOT_INTERNAL_PORT` e `BOT_SESSION_PATH` exclusivos
* healthcheck local do processo usa `GET /health`
* `bot_status` passa a expor `runtime`, `sessionPath` e `internalPort`

## Componentes tenant-aware

* `bot/src/tenant/BotTenantContext.js`
* `bot/src/state/sessionManager.js`
* `bot/src/app/messageRouter.js`
* `bot/src/core/loader.js`
* `bot/src/services/AvailabilityService.js`
* `bot/src/services/BookingService.js`
* `bot/src/services/DatabaseService.js`

## Regras arquiteturais

* nenhum carregamento operacional do bot deve ocorrer sem `companyId`
* o tenant nunca deve vir do usuário final
* chamadas internas do bot para API devem usar contexto interno confiável e autenticado
* logs devem incluir `companyId` e `botInstanceId`
* telefone deve ser mascarado sempre que o log completo não for necessário

## Contrato operacional atual

Variáveis obrigatórias:

* `COMPANY_ID`
* `BOT_INSTANCE_ID`

Variáveis operacionais:

* `BOT_SESSION_PATH`
* `BOT_INTERNAL_PORT`
* `INTERNAL_API_KEY`
* `API_BASE_URL`

Headers internos esperados entre bot e API:

* `x-company-id`
* `x-tenant-id`
* `x-bot-instance-id`
* `x-internal-api-key`

## Laboratório multi-container

Compose override:

* `docker-compose.bot-lab.yml`

Instâncias de referência:

* `bot_tenant_a` -> `COMPANY_ID=11111111-1111-4111-8111-111111111111`, `BOT_INSTANCE_ID=tenant-a`, `BOT_INTERNAL_PORT=3010`
* `bot_tenant_b` -> `COMPANY_ID=22222222-2222-4222-8222-222222222222`, `BOT_INSTANCE_ID=tenant-b`, `BOT_INTERNAL_PORT=3011`

Isolamento:

* volumes `bot_sessions_tenant_a` e `bot_sessions_tenant_b`
* nenhum compartilhamento de `LocalAuth`
* status consultável por `companyId + botInstanceId`

## Próxima evolução recomendada

Estratégia principal:

* `1 container/processo por tenant`

Estratégia alternativa:

* gateway WhatsApp externo com resolução de tenant fora do processo Puppeteer

## Conclusão da auditoria pós-8.2

O Nexus validou runtime multi-bot, mas ainda precisa concluir operação multi-bot administrável antes de onboarding SaaS.

Prioridade recomendada antes da 8.3 de negócio:

* discovery de instância por `companyId + botInstanceId`
* lifecycle administrativo por instância
* observabilidade agregada de runtimes
* roteamento API -> bot sem destino único hardcoded
