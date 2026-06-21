# Async Jobs

## Objetivo

Mover tarefas pesadas, demoradas ou sensiveis a retry para uma camada assincrona simples, observavel e tenant-aware.

## Estado da Fase 5

Implementacao inicial em producao local:

* Redis local no `docker-compose.yml`
* BullMQ na API e no worker dedicado
* fila inicial `reports.daily`
* primeiro job real `daily_report_email`
* fila `notifications.dispatch` para notificacoes de agendamento
* tabela `job_logs`
* retries com backoff exponencial
* status final `dead_letter` como estrategia simples de descarte

## Arquitetura inicial

Fluxo principal:

1. a API valida `companyId`
2. o endpoint monta um envelope de job padrao
3. a API insere um registro em `job_logs` com status `queued`
4. o job entra na fila `reports.daily`
5. o worker processa o job com contexto tenant-aware
6. o worker atualiza `job_logs` durante o ciclo de vida
7. erros transientes usam retry do BullMQ
8. o ultimo erro vira `dead_letter`

## Filas planejadas

### `reports.daily`

Uso:

* envio de relatorio diario
* consolidacao futura de agendamentos operacionais

### `notifications.dispatch`

Uso:

* notificacoes de agendamento

Padrao de deduplicacao:

* `notification:<type>:<companyId>:<appointmentId>:<professionalId>`

Esse `jobId` deterministico evita enfileirar a mesma notificacao mais de uma vez para o mesmo evento.

### `exports.documents`

Uso (Implementado na Fase 5.2):

* geração de PDFs de agendamento (Receipts)
* geração de relatórios diários (Daily Reports)
* exportações pesadas
* deduplicação via `export:<type>:<companyId>:<entityId ou reference>`


### `metrics.aggregate`

Uso (Implementado na Fase 5.3):

* Consolidação de indicadores operacionais (appointments total, por status, faturamento bruto, comissões, líquido da barbearia, serviços mais vendidos, profissionais por receita/quantidade).
* Agregações diárias por tenant.
* Persistência na tabela `company_operational_metrics` em formato JSONB.
* Deduplicação via `metric:<scope>:<companyId>:<date/reference>`.


## Job padrao

Todo job tenant-aware carrega explicitamente:

```json
{
  "jobId": "uuid",
  "companyId": "uuid",
  "type": "daily_report_email",
  "payload": {},
  "requestedBy": "user-or-service",
  "requestId": "request-trace-id"
}
```

Regras:

* `companyId` e obrigatorio
* `jobId` deve ser unico
* `requestId` e recomendado para correlacao
* `requestedBy` deve registrar a origem humana ou automatizada

## Retries e backoff

Configuracao inicial do job real:

* `attempts: 3`
* `backoff: exponential`
* atraso base de 2 segundos

O worker registra:

* `queued`
* `active`
* `completed`
* `failed`
* `dead_letter`

## Dead-letter simples

Nao foi criada uma segunda infraestrutura de DLQ.
Quando o ultimo retry falha, o worker:

* persiste `dead_letter` em `job_logs`
* registra o erro final
* deixa o BullMQ marcar o job como falhado

Isso mantem o desenho simples nesta fase.

## Logs

Campos obrigatorios nos logs operacionais:

* `company_id`
* `queue_name`
* `job_name`
* `job_id`
* `status`
* `request_id`
* `error_message` quando houver falha controlada

## Observabilidade

Validacoes basicas:

* `docker compose ps`
* `docker compose logs api`
* `docker compose logs worker`
* `docker compose logs redis`
* `node api/scripts/worker-healthcheck.js`

## Limites da fase

Ainda nao foram migrados:

* PDFs de outros dominios
* automacoes legadas do scheduler

## Fallback

O envio de relatorio diario continua com fallback sincronico se a fila nao estiver disponivel.
Isso evita perda de funcionalidade enquanto a Fase 5 amadurece.
