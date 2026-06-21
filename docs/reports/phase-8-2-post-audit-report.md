# Post-8.2 Architectural Audit Report

## Objetivo

Avaliar o estado arquitetural e operacional do Nexus imediatamente apos a validacao da Fase 8.2, antes da abertura da Fase 8.3.

Pergunta principal da auditoria:

```text
A proxima etapa deve focar endurecimento operacional do multi-bot
ou inicio do onboarding SaaS multiempresa?
```

## Escopo auditado

Itens revisados:

* documentacao de multitenancy, roadmap e operacao
* runtime atual do bot tenant-aware
* persistencia e consulta de `sessions` e `bot_status`
* chamadas internas API -> bot
* endpoints operacionais da API para status e controle do bot
* contratos de ambiente e compatibilidade legada

## Resumo executivo

Conclusao principal:

```text
O Nexus validou runtime multi-bot, mas ainda precisa concluir
operacao multi-bot administravel antes de onboarding SaaS.
```

Em outras palavras:

* o isolamento de runtime foi provado
* o isolamento de sessao foi provado
* o isolamento de volume foi provado
* a persistencia tenant-aware foi provada
* a API ainda nao opera os bots como um conjunto de instancias descobriveis e administraveis

Recomendacao formal:

```text
Fase 8.3 deve ser Operational Hardening for Multi-Bot Runtime
e nao SaaS Onboarding.
```

## Ativos ja consolidados

Capacidades validadas ate o fim da 8.2:

* `BotTenantContext` como resolucao canonica de tenant
* `MessageRouter` como runtime canônico do bot
* chave logica de sessao por `companyId + botInstanceId + phone`
* `LocalAuth` segregado por `botInstanceId`
* `bot_status` tenant-aware com `companyId`, `botInstanceId`, `runtime`, `sessionPath` e `internalPort`
* laboratorio local com duas instancias independentes
* health local por instancia em `GET /health`

## Findings

### F1. API ainda roteia para um destino de bot unico

Severidade:

* alta

Evidencia:

* `api/src/services/ProfessionalAppointmentNotificationService.js`
* `api/src/server.js`

Detalhe:

* envio de notificacoes usa `BOT_INTERNAL_URL` com fallback para `http://bot:3010/internal/professional-notifications`
* invalidacao de cache do bot usa `http://bot:${internalPort}/internal/settings/cache/invalidate`
* o header `x-bot-instance-id` enviado pela API vem do proprio ambiente da API, nao de uma resolucao operacional por tenant/instancia

Impacto:

* o laboratorio prova dois bots em paralelo, mas a API ainda pensa em um unico bot operacional por ambiente
* nao existe ainda um mecanismo confiavel de descoberta para decidir qual bot recebera uma notificacao, invalidação ou comando interno

Conclusao:

* este e o principal bloqueio arquitetural para abrir onboarding SaaS em cima do multi-bot atual

### F2. Endpoints operacionais da API ainda sao single-bot e legados

Severidade:

* alta

Evidencia:

* `api/src/server.js`
  * `/api/bot/container-status`
  * `/api/bot/control`
  * `/api/system/control`

Detalhe:

* os endpoints de controle usam `getComposeContainer('bot')`
* nao ha selecao por `companyId`
* nao ha selecao por `botInstanceId`
* nao ha inventario de instancias
* nao ha protecao para acao por tenant especifico

Impacto:

* a operacao administrativa ainda e centrada no servico legacy `bot`
* reinicio, parada, status e wipe continuam modelados como se existisse apenas uma instancia relevante

Conclusao:

* a 8.3 deve separar claramente operacao de instancias do legado `bot`

### F3. Fallbacks legados ainda escondem drift estrutural

Severidade:

* media

Evidencia:

* `bot/src/services/DatabaseService.js`
* `api/src/server.js`
* `bot/src/tenant/BotTenantContext.js`

Detalhe:

Persistem compatibilidades importantes:

* `DatabaseService.updateBotStatus()` ainda faz fallback para `id = 1`
* `DatabaseService.getBotStatus()` ainda cai para `SELECT * FROM bot_status WHERE id = 1`
* `/api/bot/status` ainda faz fallback para `id = 1`
* `BotTenantContext` ainda aceita `BOT_DEFAULT_COMPANY_ID` e `DEFAULT_COMPANY_ID` em modo de compatibilidade

Impacto:

* isso ajuda a transicao de ambientes antigos
* mas tambem mascara desalinhamentos de schema ou de configuracao
* em um ambiente com muitos tenants, fallback silencioso vira risco operacional

Conclusao:

* a 8.3 deve mover esses fallbacks para modo explicitamente legado, observavel e desativavel

### F4. Observabilidade multi-bot ainda e local, nao sistemica

Severidade:

* media

Evidencia:

* `bot/index.js`
* `api/src/services/botStatusService.js`
* `api/src/server.js`

Detalhe:

Hoje existe:

* `/health` local por container
* persistencia de `bot_status`
* resposta normalizada em `/api/bot/status`

Mas ainda nao existe:

* inventario de todas as instancias ativas
* classificacao de instancias stale
* readiness distinta de liveness
* correlacao entre `bot_status`, compose/container real e entrega de notificacoes
* request tracing por operacao entre API, queue e bot

Impacto:

* o laboratorio comprova isolamento
* a operacao real ainda nao tem visao agregada, auditoria de lifecycle nem diagnostico central

Conclusao:

* a 8.3 deve fechar o gap entre health local e observabilidade operacional

### F5. Contrato de seguranca interna ainda e compartilhado demais

Severidade:

* media

Evidencia:

* `api/src/middleware/tenantContext.js`
* `api/src/services/ProfessionalAppointmentNotificationService.js`
* `bot/src/runtime/runtimeConfig.js`

Detalhe:

* por padrao, o ambiente ainda usa `ADMIN_API_KEY` como fallback operacional
* o mesmo segredo interno pode ser reaproveitado entre API e varias instancias
* nao existe ainda separacao clara entre credencial global do ambiente e credencial por runtime/instancia

Impacto:

* para laboratorio e suficiente
* para operacao multi-bot real, a superficie de impacto de uma chave compartilhada e maior

Conclusao:

* antes de onboarding SaaS, o ideal e evoluir para chaves internas com escopo claro por servico e trilha de rotacao

### F6. Criptografia de sessao continua opcional

Severidade:

* media

Evidencia:

* `bot/src/services/DatabaseService.js`
* logs da validacao da 8.2 mostram `SESSION_ENCRYPTION_KEY` ausente

Detalhe:

* o sistema tolera funcionamento sem `SESSION_ENCRYPTION_KEY`
* neste estado, o bot continua operacional, mas com menor endurecimento do contexto persistido

Impacto:

* aceitavel em laboratorio
* inadequado como baseline para expansao de tenants reais

Conclusao:

* a 8.3 deve elevar isso de opcional para recomendacao operacional forte, com guardrails ou fail-fast por ambiente

## Decisao recomendada

### O que a 8.3 deve ser

```text
Fase 8.3 — Multi-Bot Operational Hardening
```

Foco recomendado:

* discovery de instancia por `companyId + botInstanceId`
* registry operacional de bots
* lifecycle por instancia
* observabilidade central de health, readiness e stale runtime
* roteamento API -> bot sem host unico hardcoded
* reducao de fallbacks legados
* endurecimento das credenciais internas

Escopo maximo:

Dentro do escopo:

* Bot Instance Registry
* Bot Instance Discovery por `companyId + botInstanceId`
* API -> Bot Routing sem hardcoded `http://bot:3010`
* health/readiness/stale aggregation
* endpoints operacionais tenant-aware
* fallbacks legados explícitos, observáveis e desativáveis progressivamente
* lifecycle básico por instância

### O que a 8.3 nao deve ser ainda

```text
Nao iniciar onboarding SaaS multiempresa.
```

Fora do escopo:

* onboarding SaaS multiempresa
* billing
* portal SaaS
* gateway WhatsApp externo
* provisionamento automático completo
* mudanças comerciais ou de produto

Razao:

* ainda faltam mecanismos basicos de operacao segura de multiplas instancias
* sem isso, onboarding ampliaria risco antes de consolidar runtime, routing e suporte operacional

## Recomendações objetivas para a proxima fase

### Trilho A — Obrigatorio para 8.3

* criar inventario de instancias do bot consultavel pela API
* remover dependencia de `http://bot:3010` como destino unico
* permitir resolucao de destino por `companyId + botInstanceId`
* tornar `/api/bot/container-status` e `/api/bot/control` tenant-aware ou substitui-los por API de runtime registry
* definir heartbeat e criterio de stale runtime em `bot_status`
* adicionar endpoint/listagem de instancias e status consolidado

### Trilho B — Recomendado durante 8.3

* separar chave interna global de credenciais por runtime
* registrar `requestId` e `botInstanceId` no caminho completo de notificacao
* endurecer uso de `SESSION_ENCRYPTION_KEY`
* instrumentar falhas de notificacao por tenant e por instancia

### Trilho C — Adiar para depois da 8.3

* onboarding automatico de tenant
* dashboard SaaS de administracao multiempresa
* billing
* automacao completa de provisionamento
* gateway WhatsApp externo como troca de arquitetura

## Decisoes pendentes para ADR

Antes de sair para SaaS, seria saudavel registrar:

* ADR: discovery e registry de instancias de bot
* ADR: contrato de lifecycle por `companyId + botInstanceId`
* ADR: estrategia de credenciais internas entre API e bots
* ADR: readiness/liveness/stale semantics para runtimes do bot

## Veredito final

```text
O Nexus cruzou o marco de runtime multi-bot validado,
mas ainda nao o marco de operacao multi-bot administravel.
```

Portanto:

* Fase 8.2: concluida e aprovada
* proxima etapa correta: endurecimento operacional
* inicio de onboarding SaaS: adiado ate o fechamento da camada operacional
