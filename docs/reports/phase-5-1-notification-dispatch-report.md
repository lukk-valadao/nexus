# Fase 5.1 - Notification Dispatch

## Resumo executivo

A Fase 5.1 migrou o envio de notificacoes de agendamento para a camada assincrona ja existente no Nexus.

Entregas principais:

* fila `notifications.dispatch`
* job `notification_dispatch`
* `companyId` validado como UUID antes do enqueue
* `job_logs` registrado no ciclo de vida do job
* retries com backoff exponencial
* dead-letter simples no ultimo retry
* fallback sincronico preservado quando a fila nao esta disponivel
* deduplicacao por `companyId + notificationType + appointmentId + professionalId`

## Fluxo anterior

Antes da Fase 5.1, a API chamava `ProfessionalAppointmentNotificationService` diretamente no fim do request de criacao ou reagendamento de agendamento.

Isso mantinha o envio de notificacao no caminho sincrono do HTTP, com dependencia imediata do bot e da rede.

## Novo fluxo assincrono

1. a API cria ou atualiza o agendamento
2. a API enfileira `notification_dispatch`
3. o job recebe apenas o contexto minimo e tenant-aware
4. o worker carrega os dados atuais do banco usando `companyId`
5. o worker dispara a notificacao pelo mesmo serviço de negocio
6. `job_logs` registra `queued`, `active`, `completed`, `failed` e `dead_letter`
7. se a fila falhar, o fluxo cai para fallback sincronico sem bloquear a criacao do agendamento

## Fila criada

* `notifications.dispatch`

## Payload

Payload minimo usado no job:

```json
{
  "companyId": "uuid",
  "notificationType": "new_appointment",
  "appointmentId": "appointment-id",
  "professionalId": "professional-id",
  "requestId": "request-trace-id",
  "requestedBy": "api"
}
```

Regras aplicadas:

* `companyId` obrigatorio
* `companyId` deve ser UUID valido
* `appointmentId` obrigatorio
* `professionalId` obrigatorio
* sem dados sensiveis desnecessarios no payload

## Deduplicacao

A deduplicacao foi implementada com `jobId` deterministico:

`notification:<type>:<companyId>:<appointmentId>:<professionalId>`

Isso evita enfileirar a mesma notificacao mais de uma vez para o mesmo evento.

## Retries e dead-letter

Configuracao aplicada:

* `attempts: 3`
* `backoff: exponential`
* atraso base de 2 segundos

Se o ultimo retry falhar:

* o job vira `dead_letter` em `job_logs`
* o erro final e preservado

## Testes executados

Executados via Docker:

* `docker compose -f docker-compose.yml -f docker-compose.test.yml config`
* `docker compose -f docker-compose.yml -f docker-compose.test.yml build api-test`
* `docker compose -f docker-compose.yml -f docker-compose.test.yml run --rm api-test`
* `docker compose build api worker`
* `docker compose run --rm api npm run worker:healthcheck`
* `docker compose up -d api worker`
* `docker compose logs worker --tail=120`
* `docker compose logs redis --tail=60`
* `docker compose ps`

Resultado da suite:

* `135/135` testes passando

Resultado do worker:

* Redis `PONG`
* worker conectado
* workers `reports.daily` e `notifications.dispatch` prontos

## Riscos conhecidos

* O fallback sincronico continua disponivel e deve seguir sendo monitorado para evitar regressao silenciosa.
* A deduplicacao depende do `jobId` deterministico e da persistencia de `appointment_notifications`.
* O fluxo ainda nao migrou PDF, email nem agregacao de metricas.

## Proximos candidatos

1. `exports.documents`
2. `metrics.aggregate`
3. automacoes legadas do scheduler
