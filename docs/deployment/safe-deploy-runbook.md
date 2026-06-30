# Roteiro de Deploy Seguro

Este arquivo descreve o processo seguro para atualizar e subir o projeto em producao, preservando banco e dados atuais.

## 1. Pré-requisitos

- Acesso SSH a VPS: `<DEPLOY_USER>@<HOSTNAME>`
- Projeto instalado em `<PROJECT_PATH>`
- `docker` e `docker compose` instalados
- Volume persistente PostgreSQL: `vkbot_pgdata`
- Não remover volumes nem executar comandos destrutivos
- Não usar `docker compose down -v`

## 2. Conectar na VPS

Se precisar especificar a chave SSH privada:

```bash
ssh -i <PROJECT_PATH>/.ssh/id_ed25519 <DEPLOY_USER>@<HOSTNAME>
```

Em seguida:

```bash
cd <PROJECT_PATH>
```

Se voce ja estiver conectado na VPS, basta executar os comandos seguintes dentro de `<PROJECT_PATH>`.

## 3. Auditoria antes do deploy

```bash
pwd

# verificar estado Git
git status
git branch --show-current
git log --oneline -3
git remote -v

# verificar Docker e volumes
docker ps -a --format 'table {{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
docker volume ls
docker compose ps
```

Verifique:
- branch atual (`master` ou `main`)
- se há alterações locais não commitadas
- se o volume `vkbot_pgdata` está presente
- se o banco `vkbot-db-1` está saudável

## 4. Atualizar o código

Antes do `git pull`, faça um backup leve do banco:

```bash
docker exec vkbot-db-1 pg_dump -U postgres postgres > backup_pre_deploy_$(date +%Y%m%d_%H%M%S).sql
```

Antes de seguir, confirme que `.env` nao foi versionado por engano:

```bash
git status --ignored | grep .env
git ls-files | grep -E '^\.env$|frontend/\.env$'
```

Se aparecer `.env` no `git ls-files`, pare o deploy e corrija isso antes de continuar.

Confirme a branch antes de puxar:

- para a janela pós-legado, usar `production`
  ```bash
  git checkout production
  git pull --ff-only origin production
  ```

Se `git status` mostrar alterações locais ou conflito, pare e resolva antes de continuar.

## 5. Build e subida segura

Para deploy com protecao do ShadowSec, confirme que as variaveis obrigatorias do backend estao definidas no `.env` da VPS.

```bash
COMPOSE_ARGS="-f docker-compose.yml"

# Se o ambiente alvo inclui bots tenant-aware definidos em compose complementar,
# inclua também o arquivo correspondente antes de usar --remove-orphans.
COMPOSE_ARGS="-f docker-compose.yml -f docker-compose.bot-lab.yml"

docker compose $COMPOSE_ARGS build --no-cache frontend
docker compose $COMPOSE_ARGS build api worker
docker compose $COMPOSE_ARGS config
./scripts/check-no-legacy-bot.sh $COMPOSE_ARGS
docker compose $COMPOSE_ARGS up -d --remove-orphans
```

Observacao:

* o compose complementar com `bot_tenant_*` e uso de laboratorio ou ambientes que realmente tenham esses runtimes definidos
* nao assumir que producao sempre deve usar `docker-compose.bot-lab.yml`; validar primeiro quais arquivos compose pertencem ao host alvo

Não use:
- `docker compose down -v`
- `docker volume rm`
- `docker system prune --volumes`

## 6. Validação pós-deploy

```bash
docker ps -a --format 'table {{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
docker compose ps
docker compose logs --tail=100
```

Validar no navegador:
- `http://<EC2_ELASTIC_IP>:8000/`
- `http://<EC2_ELASTIC_IP>:8001/`

## 7. Checklist final

- [ ] Branch em produção correta
- [ ] Commit atualizado
- [ ] Containers `api`, `worker`, `frontend`, `redis` e `db` ativos
- [ ] Volume `vkbot_pgdata` preservado
- [ ] PostgreSQL ativo e saudável
- [ ] Frontend acessível em `8000`
- [ ] API responde em `8001`
- [ ] Sem remoção de volume
- [ ] Sem comandos destrutivos

## 8. Observações importantes

- Se houver modificações locais no repositório, não faça `git pull` sem salvar ou commitar essas alterações.
- Nao alterar `.env` salvo necessidade real, mas garanta que as credenciais e segredos obrigatorios do backend estejam definidos em producao.
- O runtime legado compartilhado foi removido. O compose principal não deve recriar o serviço `bot`.
- Se algum container falhar, use `docker compose logs --tail=100` para diagnosticar antes de agir.
- `.env` real deve ficar apenas na VPS; no Git use apenas `.env.example`.

## 9. Execução recomendada (deploy ShadowSec)

```bash
ssh <DEPLOY_USER>@<HOSTNAME>
cd <PROJECT_PATH>

pwd
git status
git branch --show-current
git log --oneline -3
docker compose ps
docker volume ls | grep vkbot_pgdata

docker exec vkbot-db-1 pg_dump -U postgres postgres > backup_pre_shadowsec_$(date +%Y%m%d_%H%M%S).sql

git status --ignored | grep .env
git ls-files | grep -E '^\.env$|frontend/\.env$'

git checkout production
git pull --ff-only origin production

COMPOSE_ARGS="-f docker-compose.yml"
COMPOSE_ARGS="-f docker-compose.yml -f docker-compose.bot-lab.yml"

docker compose $COMPOSE_ARGS build --no-cache frontend
docker compose $COMPOSE_ARGS build api worker
docker compose $COMPOSE_ARGS config
./scripts/check-no-legacy-bot.sh $COMPOSE_ARGS
docker compose $COMPOSE_ARGS up -d --remove-orphans

docker compose ps
docker compose logs --tail=100
```

Depois validar:
- `http://<EC2_ELASTIC_IP>:8000/`
- `http://<EC2_ELASTIC_IP>:8001/`

Para a janela de remocao pos-legado:

* preferir deploy manual controlado via SSH com `nexus-key`
* usar GitHub Actions apenas como capacidade documentada, nao como caminho operacional atual

## 10. Relatório de deploy sugerido

Após o deploy, registre:
- Branch em produção
- Commit anterior
- Commit atual
- Containers ativos
- Containers parados
- Se o volume `vkbot_pgdata` está presente
- Se o frontend e a API responderam
- Qualquer erro relevante nos logs
