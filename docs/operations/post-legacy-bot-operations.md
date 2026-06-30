# Operacao Pos-Legado do Bot

Este documento registra o estado operacional esperado depois da remocao fisica do runtime legado compartilhado.

## Estado esperado

* o compose principal publica apenas `api`, `worker`, `frontend`, `redis` e `db`
* ambientes com bots tenant-aware adicionais devem explicitar `bot_tenant_*` em compose complementar apropriado
* toda notificacao interna depende de discovery tenant-aware
* tenants sem runtime proprio devem falhar de forma explicita, sem fallback silencioso
* o painel administrativo pode observar estado global de forma segura, sem iniciar runtime removido
* a branch `production` contem o codigo aprovado para publicacao, mas o deploy da janela pos-legado deve ser manual via SSH

## O que nao deve mais existir

* servico `bot` no compose principal
* host interno hardcoded para roteamento de notificacoes
* variavel de ambiente de fallback do bot legado no `.env.api`
* acoes operacionais que tentem recriar um runtime compartilhado removido

## Validacoes recomendadas

```bash
./scripts/check-no-legacy-bot.sh
docker compose config
docker compose ps
curl -i http://localhost:8101/health
curl -i http://localhost:8101/api/public/platform-entry
curl -i http://localhost:8100/login
curl -i http://localhost:8100/signup
```

## Operacao segura com compose

Quando houver bots tenant-aware definidos em arquivo complementar, usar sempre o mesmo conjunto de arquivos `-f` em `config`, `up -d --remove-orphans` e validacoes posteriores.

Exemplo:

```bash
docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml config
docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml up -d --remove-orphans
docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml ps
```

Essa combinacao deve ser tratada como laboratorio ou ambiente controlado. Nao assumir que producao usa `docker-compose.bot-lab.yml` sem confirmar a topologia real do host.

## Falhas aceitaveis

Se um tenant nao possuir runtime registrado:

* a API deve responder com erro controlado de bot nao configurado
* notificacoes internas nao devem procurar rota compartilhada removida
* o painel nao deve instruir reconexao como se houvesse sessao propria daquele tenant

## Observacao documental

Referencias nominais ao legado podem permanecer apenas em relatorios historicos, no checklist de rollback da Fase 8.7 e no proprio guardrail de verificacao.
