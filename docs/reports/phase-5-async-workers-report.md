# Fase 5 - Async Workers Report

## Resumo executivo

A Fase 5 foi aberta com a primeira camada assíncrona do Nexus:

* Redis local integrado ao `docker-compose.yml`
* BullMQ adicionado para API e worker
* worker dedicado criado
* tabela `job_logs` criada por migration
* primeiro job real migrado: `daily_report_email`
* logs tenant-aware com `company_id` e `request_id`
* fallback sincronico mantido para nao quebrar o fluxo existente

## Arquitetura implementada

Fluxo atual:

1. a API valida `companyId`
2. o endpoint monta o envelope padrao do job
3. a API cria um registro em `job_logs` com status `queued`
4. o job entra na fila `reports.daily`
5. o worker processa o job
6. o worker atualiza o ciclo de vida em `job_logs`
7. retries usam backoff exponencial
8. falha final vira `dead_letter`

## Filas criadas

* `reports.daily`

## Primeiro job migrado

* `daily_report_email`

Responsabilidade:

* construir relatorio diario
* gerar PDF
* enviar email

## Tabelas criadas

* `job_logs`

Campos:

* `id`
* `company_id`
* `queue_name`
* `job_name`
* `job_id`
* `status`
* `attempts`
* `payload_summary`
* `error_message`
* `request_id`
* `created_at`
* `started_at`
* `finished_at`

## Testes executados

Os testes foram preparados no codigo, mas eu nao consegui executa-los neste ambiente porque os binarios `node` e `npm` nao estao disponiveis aqui.

Cobertura adicionada:

* payload exige `companyId`
* job log `queued`
* job log `completed`
* job log `failed` / `dead_letter`
* retry/backoff configurado
* processor nao executa sem `companyId`
* endpoint retorna `202` quando enfileira o job

## Riscos conhecidos

* O `daily_report_email` ainda tem fallback sincronico quando a fila nao esta disponivel.
* O `package-lock.json` nao foi regenerado porque o ambiente nao possui `npm`.
* A automacao legada de envio diario ainda existe fora da fila principal.

## Proximos candidatos a job

1. `notification_dispatch`
2. `exports.documents`
3. `metrics.aggregate`
4. migracao do scheduler diario para enfileiramento
