# ADR-009 - Banco preparado para read replicas

## Status

Aceita

## Contexto

O primary unico e suficiente agora, mas dashboards e relatorios poderao pressionar leitura no futuro.

## Decisao

A arquitetura sera preparada para futura separacao entre workload de escrita e workload de leitura.

## Consequencias

* relatorios e inteligencia devem convergir para jobs
* consultas candidatas a replica precisam ser identificadas desde cedo
* nao ha autorizacao para provisionar replica nesta fase
