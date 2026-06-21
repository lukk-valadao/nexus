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
* `INTERNAL_API_KEY`
* `API_BASE_URL`

Headers internos esperados entre bot e API:

* `x-company-id`
* `x-tenant-id`
* `x-bot-instance-id`
* `x-internal-api-key`

## Próxima evolução recomendada

Estratégia principal:

* `1 container/processo por tenant`

Estratégia alternativa:

* gateway WhatsApp externo com resolução de tenant fora do processo Puppeteer
