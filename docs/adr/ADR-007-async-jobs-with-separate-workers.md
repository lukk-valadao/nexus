# ADR-007 - Jobs assincronos com workers separados

## Status

Aceita

## Contexto

Relatorios, notificacoes, PDFs e rotinas de governanca nao devem competir com requests HTTP no mesmo fluxo.

## Decisao

Tarefas demoradas, falhaveis ou com retry devem migrar para jobs assincronos processados por worker separado.

## Consequencias

* API fica mais previsivel
* retries e observabilidade ficam mais claros
* a implementacao inicial aprovada usa Redis + BullMQ
