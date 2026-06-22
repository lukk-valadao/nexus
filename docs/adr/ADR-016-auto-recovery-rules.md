# ADR-016 - WhatsApp Auto-Recovery Rules

## Status

Aceita

## Contexto

Desconexões locais do WhatsApp Web são ocorrências normais em produção SaaS. No entanto, sem regras automatizadas de auto-reconexão, os runtimes permaneciam em estados indisponíveis (`disconnected`/`auth_failure`) de forma indefinida, exigindo reinicialização manual de containers pela equipe de operações.

## Decisão

Implementar o `RecoveryManager` para orquestrar auto-recuperação resiliente sob as seguintes regras:
1. **Exponential Backoff**: As tentativas de reconexão ocorrem sob atrasos progressivos de `5s`, `15s`, `30s`, `60s`, `120s` e `300s` (limite máximo).
2. **Registro no Banco**: Armazenar `recovery_attempts`, `last_recovery_at` e `session_corrupted` na tabela `bot_status` para fins de auditoria e telemetria central.
3. **Session Corruption Detection**: Falhas de autenticação (`auth_failure`) marcam explicitamente a sessão como corrompida (`session_corrupted = true`), sem descarte imediato dos arquivos de sessão (`LocalAuth`) para permitir auditoria.
4. **Forced Reauth State**: Após `N` tentativas fracassadas de recuperação (configurado como `3`), o `RecoveryManager` cessa as tentativas de reconexão e força a transição do estado para `waiting_qr`, gerando um novo QR Code e permitindo re-pareamento manual pelo cliente.

## Consequências

* Runtimes do bot agora se recuperam de forma autônoma de desconexões de rede transitórias.
* A API e a equipe de suporte recebem visibilidade exata sobre as falhas e tentativas de recuperação em andamento.
* Redução de incidentes que demandavam intervenção direta na infraestrutura Docker.
