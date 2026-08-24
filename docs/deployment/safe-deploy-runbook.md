# Roteiro de Deploy Seguro do Nexus

Este arquivo descreve o processo operacional seguro para atualizar e implantar o **Nexus** em produção na VPS, preservando o banco de dados PostgreSQL, volumes persistentes e sessões ativas.

## 1. Pré-requisitos

- Acesso SSH à VPS: `ubuntu@56.125.142.6` (ou `<DEPLOY_USER>@<HOSTNAME>`)
- Diretório de aplicação: `/home/ubuntu/apps/nexus` (ou `<PROJECT_PATH>`)
- `docker` e `docker compose` instalados e operacionais
- Volume persistente PostgreSQL: `pgdata` (ou `nexus_pgdata`)
- **Regra de Segurança:** NUNCA remover volumes ou executar comandos destrutivos
- **Proibido:** `docker compose down -v` ou `docker volume rm`

## 2. Conectar na VPS

```bash
# Conexão SSH via chave privada
ssh -i ~/.ssh/nexus_deploy_key ubuntu@56.125.142.6

# Acessar diretório da aplicação
cd /home/ubuntu/apps/nexus
```

## 3. Auditoria Pré-Deploy

```bash
pwd

# 1. Verificar estado do Git
git status
git branch --show-current
git log --oneline -3
git remote -v

# 2. Verificar integridade dos containers e volumes
docker compose ps
docker ps -a --format 'table {{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
docker volume ls | grep -E 'pgdata|nexus'
```

Verifique:
- Branch atual (`production` para deploy em produção)
- Se há alterações locais não commitadas
- Se o volume `pgdata` do PostgreSQL está presente e intacto
- Se o container de banco (`nexus-db-1` ou `db`) está saudável (`healthy`)

## 4. Backup Preventivo e Atualização do Código

Antes do deploy, realize um dump preventivo do banco:

```bash
mkdir -p backups
DB_CONTAINER=$(docker ps --format '{{.Names}}' | grep -E 'db-1|database' | head -n 1)
DB_USER=$(grep '^DB_USER=' .env.api 2>/dev/null | cut -d '=' -f 2 || echo "nexus")
DB_NAME=$(grep '^DB_NAME=' .env.api 2>/dev/null | cut -d '=' -f 2 || echo "nexus_data")

docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" > "backups/backup_pre_deploy_$(date +%Y%m%d_%H%M%S).sql"
```

Confirme que arquivos `.env` não foram versionados por engano:

```bash
git status --ignored | grep .env
git ls-files | grep -E '^\.env$|frontend/\.env$'
```

Atualize o código da branch de produção:

```bash
git fetch origin
git checkout production
git pull --ff-only origin production
```

## 5. Build, Migrações e Inicialização Segura

```bash
# 1. Definir argumentos de compose
COMPOSE_ARGS="-f docker-compose.yml"

# Se o ambiente alvo incluir instâncias do laboratório de bots, adicione o override:
# COMPOSE_ARGS="-f docker-compose.yml -f docker-compose.bot-lab.yml"

# 2. Validação prévia de ausência de resíduos legados
bash scripts/check-no-legacy-bot.sh $COMPOSE_ARGS

# 3. Build das imagens
docker compose $COMPOSE_ARGS build --no-cache frontend
docker compose $COMPOSE_ARGS build api worker

# 4. Inicialização dos containers
docker compose $COMPOSE_ARGS up -d --remove-orphans

# 5. Execução formal de migrações
docker compose exec -T api npm run migrate:up
```

## 6. Validação Pós-Deploy

```bash
# Verificar status dos serviços
docker compose ps
docker compose logs --tail=100 api
docker compose logs --tail=100 worker

# Validar health da API e frontend
curl -f http://localhost:8101/health || curl -f http://localhost:8001/health
curl -f http://localhost:8100/login || curl -f http://localhost:8000/login

# Executar script de validação de produção
bash scripts/production-validation.sh
```

## 7. Checklist Final

- [ ] Branch `production` atualizada e alinhada com `origin/production`
- [ ] Backup do banco concluído com sucesso em `backups/`
- [ ] Containers ativos: `nexus-api-1`, `nexus-worker-1`, `nexus-frontend-1`, `nexus-db-1`, `nexus-redis-1`
- [ ] Volume persistente de dados preservado
- [ ] Migrações formais aplicadas com `npm run migrate:up`
- [ ] API respondendo 200 OK no endpoint `/health`
- [ ] Painel Web acessível no navegador
- [ ] `check-no-legacy-bot.sh` executado com sucesso
- [ ] Zero comandos destrutivos executados

## 8. Procedimento de Rollback

Caso ocorra regressão crítica após a subida:

1. Identificar o commit anterior saudável:
   ```bash
   git log --oneline -5
   ```
2. Retornar ao commit anterior:
   ```bash
   git checkout <commit-anterior-estavel>
   ```
3. Reconstruir e subir os serviços:
   ```bash
   docker compose build frontend api worker
   docker compose up -d
   ```
4. Se necessário reverter migrações:
   ```bash
   docker compose exec -T api npm run migrate:down
   ```
5. Notificar a equipe e registrar incidente em `docs/reports/`.
