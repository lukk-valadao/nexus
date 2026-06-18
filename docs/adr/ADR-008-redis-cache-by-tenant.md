# ADR-008 - Cache Redis segregado por tenant

## Status

Aceita

## Contexto

O Nexus ainda nao possui estrategia central de cache, mas havera ganho futuro em leituras repetidas de baixo churn.

## Decisao

O cache de aplicacao, quando introduzido, usara Redis com namespace por `company_id`, TTL e invalidacao explicita.

## Consequencias

* evita vazamento cruzado entre tenants
* impede dependencias opacas de cache
* obriga estrategia clara de invalidacao
