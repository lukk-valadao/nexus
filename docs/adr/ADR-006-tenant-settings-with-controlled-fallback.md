# ADR-006 - Settings por tenant com fallback controlado

## Status

Aceita

## Contexto

`settings` e hoje global, o que inviabiliza branding, regras e mensagens por tenant.

## Decisao

O Nexus adotara configuracao por tenant, com fallback global apenas quando explicitamente permitido.

## Consequencias

* `settings` entra como alvo prioritario da Fase 1
* bot e frontend precisarao carregar configuracoes tenant-aware
* fallback global deixa de ser comportamento implicito
