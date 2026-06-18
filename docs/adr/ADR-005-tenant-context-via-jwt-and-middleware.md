# ADR-005 - Tenant context via JWT e middleware

## Status

Aceita

## Contexto

Hoje o JWT nao carrega `company_id` e o middleware de auth nao resolve `req.tenant`.

## Decisao

O contexto de tenant devera ser resolvido primariamente por autenticacao:

* JWT com `company_id`
* middleware tenant-aware
* guardas de escopo

## Consequencias

* endpoints deixam de depender de `company_id` arbitrario no input
* logs e jobs poderao herdar tenant do contexto autenticado
* a Fase 1 precisa rever auth e endpoints administrativos
