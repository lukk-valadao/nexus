# Deploy Handover Checklist (Registro Histórico)

> [!NOTE]
> **DOCUMENTO HISTÓRICO DE AUDITORIA DEVSECOPS**
> Este documento registra o checklist inicial de entrega de deploy formulado durante a fase inicial do Barber Bot / VKBot.
> Para o roteiro oficial e atualizado de deploy do Nexus, consulte [docs/deployment/safe-deploy-runbook.md](../../deployment/safe-deploy-runbook.md).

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

## 1. Informacoes de Release

- Branch:
- Commit atual:
- Commit anterior em producao:
- Escopo da entrega:
- Responsavel tecnico:

## 2. Validacao de Repositorio

- [ ] `git status` limpo para os arquivos da release
- [ ] `.env` nao esta versionado (`git ls-files | grep -E '^\.env$|frontend/\.env$'` sem retorno)
- [ ] Arquivos sensiveis de operacao continuam ignorados

## 3. Validacao de Build/Testes

- [ ] `frontend`: `npm run build`
- [ ] `api`: testes essenciais executados
- [ ] `bot`: testes essenciais executados
- [ ] Mudancas de contrato API validadas

## 4. Checklist de Producao (VPS)

- [ ] Backup criado em `deploy-backups/`
- [ ] `git pull origin master` executado
- [ ] Variaveis de ambiente criticas confirmadas no `.env`
- [ ] `docker compose build --no-cache frontend`
- [ ] `docker compose build api bot`
- [ ] `docker compose up -d`
- [ ] `docker compose ps` com todos os servicos `Up`
- [ ] `docker compose logs --tail=100` sem erro critico

## 5. Validacao Funcional

- [ ] Frontend responde em `:8000`
- [ ] API responde em `:8001`
- [ ] Fluxos alterados nesta release validados manualmente

## 6. Encerramento

- [ ] Relatorio de deploy atualizado em `.sec/reports/`
- [ ] Equipe notificada com:
  - commit aplicado
  - horario do deploy
  - riscos residuais
  - plano de rollback

## 7. Licoes Operacionais Recentes

- [ ] Confirmar o usuario e o banco reais no `.env` antes de rodar `pg_dump`
- [ ] Se a VPS tiver alteracoes locais, salvar diff em `deploy-backups/` antes de `stash` ou `pull`
- [ ] Depois do build, validar startup real da API via `docker compose logs --tail=100 api`
- [ ] Validar `curl http://127.0.0.1:8001/health` depois do deploy
- [ ] Se a release tocar fluxo conversacional, testar tambem com sessao residual ou contexto antigo
- [ ] Se a release tocar painel administrativo, reabrir o modal e confirmar persistencia real do dado salvo
