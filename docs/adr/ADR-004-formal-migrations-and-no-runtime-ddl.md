# ADR-004 - Migrations formais e eliminacao progressiva de DDL runtime

## Status

Aceita

## Contexto

A auditoria identificou `infra/init.sql` convivendo com criacao e alteracao de schema em `ensureLegacyTables()`.

## Decisao

O schema real passara a ser governado por migrations formais, com remocao progressiva de DDL runtime da API.

## Consequencias

* ambientes ficam reproduziveis
* deploy e rollback passam a ter baseline verificavel
* a Fase 1 deve congelar o schema real antes de novos avanços funcionais
