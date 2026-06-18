# ADR-012 - Observabilidade por tenant

## Status

Aceita

## Contexto

Ja existem `security_events`, SSE e healthcheck, mas sem observabilidade completa por tenant.

## Decisao

Toda telemetria relevante do Nexus deve evoluir para padrao tenant-aware.

## Consequencias

* logs estruturados passam a exigir `company_id`
* jobs, auth e operacao precisam compartilhar `trace_id`
* health, metricas e auditoria devem refletir servico e tenant afetados
