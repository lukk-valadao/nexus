# Observabilidade do Nexus

## Estado atual auditado

A base ja possui alguns elementos de observabilidade:

* `security_events` persistidos em PostgreSQL via `packages/shadowsec/observability/eventStore.js`
* `security_incidents` para consolidacao operacional
* SSE em `/api/events/stream`
* endpoint `/health`
* logs de erro via `console.error`

## Limites do estado atual

### Contexto de tenant parcial

Apos a Fase 2, os eventos de seguranca emitidos pela API passaram a incluir:

* `companyId`
* `externalCompanyId`
* `tenantSource`
* `isInternal`
* `internalScopes`
* `authSource`
* `userId`

Isso cobre principalmente auth, tenant mismatch e negacao de acesso. Ainda nao e uma padronizacao completa de todos os logs da plataforma.

### Healthcheck superficial

`/health` responde apenas:

* status da API

Nao valida:

* conexao real com banco
* estado do bot
* disponibilidade de fila
* atraso de jobs

### Logs pouco estruturados

Hoje predominam:

* `console.log`
* `console.error`

Isso dificulta:

* correlacao
* filtros por servico
* alertas automatizados
* operacao por tenant

## Padrao aprovado

Toda telemetria futura deve suportar:

* `company_id`
* `user_id`
* `request_id` ou `trace_id`
* `service`
* `action`
* `status`
* `duration_ms`
* `error_code`

## Superficie minima obrigatoria

### Logs

Obrigatorios:

* auth
* agendamentos
* fila e jobs
* notificacoes
* IA
* alteracoes administrativas
* eventos de seguranca

Para jobs e workers, registrar sempre:

* `company_id`
* `queue_name`
* `job_name`
* `job_id`
* `status`
* `request_id`
* `error_message` quando houver falha controlada

### Metricas

Obrigatorias:

* logins bem-sucedidos e falhos
* agendamentos criados, reagendados e cancelados
* falhas do bot
* jobs pendentes, processando, concluidos e falhos
* latencia de endpoints criticos
* uso por tenant

### Health

Obrigatorios:

* API
* banco
* bot
* fila
* worker

## Diretriz aplicada ate a Fase 2

1. o contexto de request de seguranca foi enriquecido com `company_id` quando disponivel
2. violacoes de tenant registram rota, metodo, tenant autenticado, tenant externo recebido, usuario e origem do tenant
3. rotas publicas como `/health` permanecem fora da exigencia de credenciais sem quebrar o middleware tenant-aware

## Proximos endurecimentos

1. adicionar `request_id` e correlacao fim a fim
2. padronizar logs estruturados alem dos eventos de seguranca
3. separar health liveness de readiness
4. expor metricas operacionais protegidas por tenant
5. tornar relatorios, jobs e SSE integralmente tenant-aware

## Fase 4 - Observabilidade tenant-safe

### Atualizacoes aplicadas

- `security_events` passou a armazenar `company_id`
- eventos agora carregam `request_id`/`trace_id` quando disponiveis
- logs de seguranca incluem `company_id` e `user_id` em snake_case para auditoria futura
- endpoints de analise e resumo de seguranca passaram a exigir contexto de tenant

### Tentativas de acesso invalido

- conflitos de tenant continuam gerando evento de seguranca
- autenticacao interna de profissionais e consultas de fallback/IA foram restringidas por tenant

### Pendencias

- correlacao distribuida entre API, bot e workers
- padronizacao completa de logs estruturados fora do fluxo de seguranca
- healthchecks por componente com tenant awareness

## Fase 5 - jobs e workers

### Persistencia de jobs

A tabela `job_logs` registra o ciclo de vida do job:

* `queued`
* `active`
* `completed`
* `failed`
* `dead_letter`

Campos principais:

* `company_id`
* `queue_name`
* `job_name`
* `job_id`
* `attempts`
* `payload_summary`
* `request_id`
* `started_at`
* `finished_at`

### Worker

O worker dedicado publica logs de inicializacao e conexao com Redis.
Como esta fase nao introduz um endpoint HTTP novo para o worker, a validacao pratica e feita por:

* `docker compose logs worker`
* `node api/scripts/worker-healthcheck.js`

### Fila inicial

A primeira fila operacional e `reports.daily`, com o job `daily_report_email`.

### Fila de notificacoes

A fila `notifications.dispatch` registra o ciclo de notificacoes de agendamento.

Campos observados:

* `company_id`
* `queue_name`
* `job_name`
* `job_id`
* `status`
* `request_id`
* `error_message`

A deduplicacao do job usa um `jobId` deterministico baseado em:

* `companyId`
* `notificationType`
* `appointmentId`
* `professionalId`

Isso evita fila duplicada para o mesmo evento e reduz ruido operacional.

## Nao objetivos desta fase

* implantar stack completa Prometheus/Grafana
* reescrever logging da aplicacao
* introduzir tracing distribuido operacional
