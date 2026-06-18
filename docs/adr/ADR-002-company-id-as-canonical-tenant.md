# ADR-002 - `company_id` como tenant canonico

## Status

Aceita

## Contexto

O schema ja possui `companies` e `company_id` em entidades operacionais centrais, mas o isolamento e parcial.

## Decisao

`company_id` sera o identificador canonico de tenant em toda a plataforma.

## Consequencias

* JWT, jobs, cache e logs deverao carregar `company_id`
* entidades operacionais futuras nascem tenant-aware
* tabelas legadas sem `company_id` entram no backlog de migracao
