# ADR-003 - Banco compartilhado multi-tenant

## Status

Aceita

## Contexto

O Nexus ainda esta em estagio inicial, com uma VPS unica e PostgreSQL unico.

## Decisao

O modelo aprovado e banco compartilhado com segregacao logica por `company_id`.

## Alternativas descartadas nesta fase

* banco por cliente
* schema por cliente

## Consequencias

* menor custo operacional inicial
* maior exigencia de disciplina em filtros, logs e cache
* necessidade de forte governanca de schema e consultas
