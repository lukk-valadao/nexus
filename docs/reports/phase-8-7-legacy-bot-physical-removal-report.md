# Fase 8.7 - Remoção Física Controlada do Bot Legado

## 1. Objetivo da fase

Remover fisicamente a dependência operacional do container legado `nexus-bot-1`, preservando apenas os fluxos tenant-aware e mantendo o fallback administrativo somente como observação segura.

## 2. Modo de deploy escolhido

Deploy manual controlado via SSH com `nexus-key`.

## 3. Motivo da escolha

O deploy manual controlado reduz variáveis durante uma remoção crítica de infraestrutura, evita misturar mudanças de CI/CD com a retirada do legado e mantém um ponto de retorno explícito antes da atualização da VPS.

## 4. Auditoria de início

Validações locais executadas antes da fase:

```bash
git status -sb
git status --short
git log --oneline -5
git branch -avv
```

Resultado observado:

* commit documental de fechamento da Fase 8.6.3 presente em `b293ad9`;
* branch `production` local em `ahead 1` em relação a `origin/production`, coerente com o commit documental ainda não publicado;
* única alteração local pré-existente: `scripts/dev-toolkit.sh` com ajuste estético, preservado fora da Fase 8.7.

## 5. Arquivos alterados

* `docker-compose.yml`
* `frontend/src/pages/Settings.jsx`
* `api/src/services/botRoutingService.js`
* `api/src/services/ProfessionalAppointmentNotificationService.js`
* `api/src/server.js`
* `api/src/__tests__/botRoutingService.test.js`
* `api/src/__tests__/professionalAppointmentNotificationService.test.js`
* `docs/deployment/safe-deploy-runbook.md`
* `docs/operations/nexus-operations-guide.md`
* `scripts/check-no-legacy-bot.sh`
* `.env.example`
* `.env.example.local-reference`
* `docs/operations/phase-8-7-rollback-checklist.md`
* `docs/reports/phase-8-7-legacy-bot-physical-removal-report.md`

## 6. Referências removidas ou ajustadas

Classificação do inventário operacional:

* **Operacional removida:** serviço `bot` do `docker-compose.yml`, última definição física do runtime legado no compose principal.
* **Operacional ajustada:** runbook de deploy para não construir nem esperar o serviço `bot`, e para validar ausência do legado antes do `up`.
* **Operacional removida:** fallback lógico no backend para `BOT_INTERNAL_URL` e para `http://bot:*` foi eliminado; ausência de instância tenant-aware agora falha de forma explícita.
* **Observacional ajustada:** mensagens do painel administrativo agora informam que não existe mais runtime legado para ser iniciado.
* **Histórica/documental preservada:** relatórios de fases anteriores e documentos de arquitetura que registram contexto da migração.

## 7. Proteção contra recriação acidental

Foi adicionado o script:

```bash
./scripts/check-no-legacy-bot.sh
```

Ou, quando houver compose complementar com runtimes tenant-aware:

```bash
./scripts/check-no-legacy-bot.sh -f docker-compose.yml -f docker-compose.bot-lab.yml
```

Ele falha se:

* o compose principal voltar a declarar um serviço `bot`;
* o host ainda possuir um container chamado `nexus-bot-1`.

## 8. Validações locais

Validações previstas para esta fase:

```bash
docker compose config
./scripts/check-no-legacy-bot.sh
docker compose ps
docker compose up -d --remove-orphans
docker compose ps
curl -i http://localhost:8101/health
curl -i http://localhost:8100/login
curl -i http://localhost:8100/signup
curl -i http://localhost:8101/api/public/platform-entry
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}" | grep nexus-bot-1 || true
docker compose ps | grep nexus-bot-1 || true
```

Resultado local nesta execução:

* `docker compose config`: OK;
* `./scripts/check-no-legacy-bot.sh`: OK;
* `docker compose up -d --build --remove-orphans`: OK no compose principal;
* `curl -i http://localhost:8101/health`: HTTP 200;
* `curl -i http://localhost:8100/login`: HTTP 200;
* `curl -i http://localhost:8100/signup`: HTTP 200;
* `curl -i http://localhost:8101/api/public/platform-entry`: HTTP 200;
* `docker ps ... | grep nexus-bot-1`: sem ocorrências;
* `docker compose ps | grep nexus-bot-1`: sem ocorrências;
* testes direcionados no container `api`: 26/26 passando após rebuild.

Observação importante:

* `docker compose up -d --remove-orphans` usando apenas o compose principal removeu `bot_tenant_a`, `bot_tenant_b` e `bot_tenant_c` como órfãos do lab local;
* por isso, o runbook desta fase foi endurecido para exigir o mesmo conjunto de arquivos `-f` do ambiente alvo sempre que existirem runtimes tenant-aware em compose complementar.

## 9. Validação específica de ausência do legado

O critério de aceite da fase é que:

* `docker compose config --services` não contenha `bot`;
* `docker ps -a` não contenha `nexus-bot-1`;
* onboarding, login, signup e `platform-entry` continuem operacionais sem recriar o legado.

## 10. Plano de rollback

O plano operacional está detalhado em:

`docs/operations/phase-8-7-rollback-checklist.md`

Resumo:

```bash
cd /home/ubuntu/apps/nexus
CURRENT_HEAD=$(git rev-parse HEAD)
echo "$CURRENT_HEAD" > /home/ubuntu/nexus-last-good-head.txt
git reset --hard "$(cat /home/ubuntu/nexus-last-good-head.txt)"
docker compose up -d --remove-orphans
docker compose ps
```

## 11. Riscos residuais

* a VPS ainda precisa ser validada manualmente antes de considerar a fase concluída;
* documentos históricos antigos podem continuar citando `nexus-bot-1` como contexto passado, o que é aceitável desde que não sejam usados como runbook ativo;
* qualquer automação futura que assuma `docker compose build ... bot` precisará ser atualizada antes de uso.

## 12. Recomendação futura

Antes de novas remoções críticas em produção, priorizar:

* self-hosted runner dedicado; ou
* execução controlada por SSM.

Isso reduz dependência de acesso manual e melhora rastreabilidade operacional em fases de infraestrutura sensíveis.
