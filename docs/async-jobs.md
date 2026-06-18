# Estrategia de Jobs Assincronos

## Objetivo

Definir como o Nexus deve evoluir de processamento sincrono para jobs controlados, sem iniciar implementacao nesta fase.

## Achados da auditoria

Existem fluxos candidatos claros a async job:

* envio de relatorio diario por e-mail
* geracao de PDF
* notificacoes de agendamento
* agregacoes de metricas
* rotinas de seguranca e LGPD

Tambem ja existe controle de disparo em:

* `daily_report_dispatches`

## Problema atual

Parte do trabalho pesado ainda nasce no mesmo processo da API e divide recursos com:

* requests HTTP
* acesso ao banco
* automacao do bot

Isso aumenta risco de:

* timeout
* latencia
* dificuldade de retry
* falhas sem rastreio consistente

## Decisao aprovada

Alvo arquitetural:

* Redis como broker inicial
* BullMQ como orquestrador de fila
* worker separado da API

## Filas candidatas

### `reports.daily`

Uso:

* consolidacao e envio de relatorio diario

### `notifications.appointments`

Uso:

* notificacao de novo agendamento
* reenvio com retry controlado

### `exports.documents`

Uso:

* PDF
* exportacoes futuras

### `privacy.operations`

Uso:

* retencao
* anonimização
* exportacao de dados do titular

## Contrato minimo de job

Todo job futuro deve ter:

* `job_type`
* `company_id`
* `trace_id`
* `payload`
* `attempt`
* `scheduled_at`
* `started_at`
* `finished_at`
* `status`
* `error_message`

## Regras aprovadas

* toda tarefa com retry deve sair do request sincrono
* toda tarefa com latencia alta deve sair do request sincrono
* toda tarefa multi-tenant deve carregar `company_id`
* worker nao deve depender de estado em memoria da API

## Nao objetivos desta fase

* instalar Redis
* criar workers
* migrar os fluxos atuais
