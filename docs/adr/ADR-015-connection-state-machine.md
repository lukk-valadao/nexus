# ADR-015 - WhatsApp Connection Lifecycle State Machine

## Status

Aceita

## Contexto

A integração original com o WhatsApp tratava a conexão de forma binária (`connected = true` ou `connected = false`). Em um ambiente de produção SaaS multitenant, isso causava falhas silenciosas, falta de observabilidade, e impossibilitava a implementação de rotinas automáticas de auto-recovery de sessões e diagnóstico granular por container de tenant.

## Decisão

Passar a tratar a conexão do WhatsApp como um sistema distribuído com estados explícitos.
Foi introduzida uma máquina de estados com os seguintes estados oficiais:
* `starting`: Bot inicializando e carregando recursos.
* `waiting_qr`: Aguardando escaneamento do QR Code pelo usuário.
* `ready`: Bot online, autenticado e pronto para receber/enviar mensagens.
* `degraded`: Bot com degradação temporária (ex: falhas consecutivas leves).
* `auth_failure`: Falha crítica de autenticação (ex: sessão expirada ou revogada no celular).
* `disconnected`: Desconexão de rede ou perda temporária de sinal.
* `recovering`: Bot em processo de reinicialização e tentativa de conexão.

A integridade do bot será reportada pela API através do campo `readiness` derivado dinamicamente:
* `starting` -> `starting`
* `waiting_qr` -> `waiting_qr`
* `ready` -> `ready`
* `recovering` -> `degraded`
* `degraded` -> `degraded`
* `auth_failure` -> `unavailable`
* `disconnected` -> `unavailable`

## Consequências

* A API Administrativa agora consegue discernir com precisão a saúde do bot antes de rotear requisições.
* Cria-se a base de estados explícita necessária para implementar o Auto Recovery (reconexão resiliente com exponential backoff).
* O Heartbeat do bot passa a reportar os campos estruturados `connection_state` e `readiness` na tabela `bot_status`.
