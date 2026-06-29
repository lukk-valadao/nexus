# Checklist de Rollback - Fase 8.7

Objetivo: restaurar rapidamente o último estado válido antes da remoção física do legado.

## 1. Antes do deploy manual

Registrar na VPS:

```bash
cd /home/ubuntu/apps/nexus
git rev-parse HEAD
git status --short
docker compose ps
```

Persistir o hash de retorno:

```bash
CURRENT_HEAD=$(git rev-parse HEAD)
echo "$CURRENT_HEAD" > /home/ubuntu/nexus-last-good-head.txt
```

## 2. Critérios para acionar rollback

Acionar rollback se qualquer item crítico falhar após `docker compose up -d --remove-orphans`:

* `docker compose config`
* `./scripts/check-no-legacy-bot.sh`
* `curl -i http://localhost:8101/health`
* `curl -i http://localhost:8100/login`
* `curl -i http://localhost:8100/signup`
* `curl -i http://localhost:8101/api/public/platform-entry`

Se o ambiente usar compose complementar para bots tenant-aware, executar `config`, `up -d --remove-orphans` e rollback com o mesmo conjunto de arquivos `-f ... -f ...`.

## 3. Comandos de rollback

```bash
cd /home/ubuntu/apps/nexus
git reset --hard "$(cat /home/ubuntu/nexus-last-good-head.txt)"
docker compose up -d --remove-orphans
docker compose ps
```

## 4. Validação após rollback

Confirmar:

```bash
git rev-parse HEAD
docker compose ps
curl -i http://localhost:8101/health
curl -i http://localhost:8100/login
curl -i http://localhost:8100/signup
curl -i http://localhost:8101/api/public/platform-entry
```

## 5. Observação operacional

Se o rollback for necessário, registrar:

* hash restaurado;
* motivo da reversão;
* containers ativos após a restauração;
* endpoints que voltaram a responder;
* hipótese inicial da falha para investigação posterior.
