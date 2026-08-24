# CI/CD Standard - Barber Bot (Registro Histórico)

> [!NOTE]
> **DOCUMENTO HISTÓRICO DE AUDITORIA DEVSECOPS**
> Este documento registra o padrão de entrega formulado durante a fase inicial de auditoria de segurança prévia ao Nexus (projeto Barber Bot / VKBot).
> Para o padrão de CI/CD e workflows oficiais e atualizados do Nexus, consulte [docs/deployment/github-actions.md](../../deployment/github-actions.md) e [docs/deployment/git-and-release-flow.md](../../deployment/git-and-release-flow.md).

## Produção à Época da Auditoria

* **Servidor:** Oracle Cloud VPS
* **Sistema:** Ubuntu 22.04
* **Stack:**
  * **Frontend:** Nginx
  * **API:** Node.js
  * **Bot:** whatsapp-web.js
  * **Banco:** PostgreSQL 15
* **Portas:**
  * **Frontend:** 8000
  * **API:** 8001
* **Docker Compose:** `docker compose up -d`
* **Repositório:** [github.com/lukk-valadao/Vkbot](https://github.com/lukk-valadao/Vkbot)
* **Branch oficial:** `master`

---

## 1. Estrategia de Branch

- `master`: branch de producao (sempre deployavel).
- `feature/*`: desenvolvimento de funcionalidades.
- `hotfix/*`: correcoes urgentes em producao.

Regra: nenhum deploy manual de branch local para VPS sem merge previo em `master`.

## 2. Convencao Minima de Commit

Formato recomendado:

- `feat: ...`
- `fix: ...`
- `chore: ...`
- `docs: ...`

Commits devem ser pequenos, com escopo unico e mensagem objetiva.

## 3. Gates Obrigatorios Antes de Merge

1. Validar se `.env` nao esta versionado:
   - `git ls-files | grep -E '^\.env$|frontend/\.env$'`
2. Build local do frontend:
   - `cd frontend && npm run build`
3. Revisao basica de impacto em rotas/API se houve mudanca backend.
4. Confirmar que arquivos de deploy sensiveis continuam ignorados (ex: roteiros operacionais locais).

Se qualquer gate falhar, o merge nao deve ocorrer.

## 4. Pipeline Recomendado (GitHub Actions)

Fluxo alvo por PR:

1. `lint/test` (api + bot)
2. `frontend build`
3. `dependency audit` (moderate+ em aviso, high+ em bloqueio)
4. `secret scan`
5. Aprovação obrigatoria para merge em `master`

Fluxo alvo por push em `master`:

1. Revalidar builds
2. Gerar release metadata (commit, data, autor, changelog curto)
3. Trigger de deploy controlado para VPS (manual approval)

## 5. Padrao de Deploy em Producao (Oracle VPS)

Sequencia oficial:

1. Auditoria:
   - `git status`
   - `git log --oneline -3`
   - `docker compose ps`
2. Backup:
   - `docker exec vkbot-db-1 pg_dump -U whatabotz -d whatabotz_data > deploy-backups/backup_pre_deploy_$(date +%Y%m%d_%H%M%S).sql`
3. Atualizacao:
   - `git pull origin master`
4. Validacao de variaveis:
   - `grep VITE_SHADOWSEC_ACCESS_PASSWORD .env`
5. Build/restart:
   - `docker compose build --no-cache frontend`
   - `docker compose build api bot`
   - `docker compose up -d`
6. Pos-deploy:
   - `docker compose ps`
   - `docker compose logs --tail=100`

## 6. Rollback Padrao

Quando houver regressao:

1. Identificar commit estavel anterior:
   - `git log --oneline -10`
2. Voltar o codigo na VPS:
   - `git checkout <commit-estavel>`
3. Rebuildar:
   - `docker compose build frontend api bot`
   - `docker compose up -d`
4. Abrir incidente e registrar causa raiz.

Observacao: rollback nunca deve remover volumes.

## 7. Definicao de Pronto para Deploy

Uma entrega esta pronta quando:

- passou nos gates locais e de PR
- foi mergeada na `master`
- possui escopo documentado em changelog ou relatorio
- possui plano de rollback conhecido pela equipe

