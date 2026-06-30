# GitHub Actions do Nexus

## Visão Geral

O Nexus passa a ter dois workflows separados:

* `CI`: valida código em `pull_request` para `master` e `production`, além de `push` em `master`
* `Deploy Production`: capacidade documentada para publicar a branch `production`, mas não é o caminho operacional ativo para a janela pós-legado

`master` não faz deploy.

## Workflow de CI

Arquivo:

* `.github/workflows/ci.yml`

O CI executa apenas validações locais ao repositório:

* testes da API com `npm test` em `api`
* build do frontend com `npm run build` em `frontend`
* testes do bot com `npm test` em `bot`
* validação sintática dos arquivos `docker-compose.yml` e `docker-compose.test.yml`

O workflow não usa secrets e não depende da VPS.

## Workflow de Deploy Production

Arquivo:

* `.github/workflows/deploy-production.yml`

O workflow existe como capacidade preparada para:

* executar em `push` para `production`
* permitir execução manual com `workflow_dispatch`
* conectar por SSH na VPS
* entrar em `$NEXUS_DEPLOY_PATH`
* validar que o repositório remoto é o Nexus correto
* atualizar a branch `production`
* rodar `docker compose build`
* rodar `docker compose up -d`
* rodar migrations reais com `docker compose exec -T api npm run migrate:up`
* validar health local:
* `curl -f http://localhost:8101/health`
* `curl -f http://localhost:8100/login`

Importante para a Fase 8.7 / 8.8:

* o deploy da remocao do legado nao deve ser feito por GitHub Actions
* o caminho operacional escolhido para essa janela e deploy manual controlado via SSH com `nexus-key`
* GitHub Actions permanece documentado como capacidade futura, nao como procedimento ativo para a remocao pos-legado
* evolucoes futuras como self-hosted runner ou SSM devem ser tratadas em etapa propria

O workflow não contém:

* `docker compose down`
* `docker volume rm`
* `docker system prune`
* alterações de `.env`
* reinício de VPS

## Secrets Necessários

O workflow de deploy usa os Repository secrets abaixo:

* `NEXUS_DEPLOY_HOST`
* `NEXUS_DEPLOY_USER`
* `NEXUS_DEPLOY_KEY`
* `NEXUS_DEPLOY_PATH`

Valores esperados hoje:

* host: `56.125.142.6`
* user: `ubuntu`
* path: `/home/ubuntu/apps/nexus`

## Repository Secrets vs Environment Secrets

Repository secrets:

* ficam disponíveis para workflows do repositório inteiro
* são suficientes para o estágio atual do Nexus

Environment secrets:

* ficam vinculados a um environment específico, como `production`
* permitem regras extras, como reviewers obrigatórios e proteção por ambiente

Neste momento, usar apenas Repository secrets está aceitável.

## Como Testar o CI

1. Abrir um branch de trabalho.
2. Fazer push para o GitHub.
3. Abrir um `pull_request` para `master`.
4. Confirmar na aba Actions a execução de:
   * `API Tests`
   * `Frontend Build`
   * `Bot Tests`
   * `Docker Compose Validation`

Também é esperado que o CI rode em `push` para `master`.

## Como Rodar Deploy Manual pelo GitHub

Pré-requisitos:

* a VPS deve estar acessível por SSH
* a branch `production` deve existir no repositório remoto
* a branch `production` deve estar alinhada com o código aprovado para produção

Passos:

1. Acessar a aba Actions no GitHub.
2. Abrir `Deploy Production`.
3. Clicar em `Run workflow`.
4. Selecionar a branch `production`.
5. Executar manualmente.

Observacao:

* esse fluxo nao deve ser usado para a remocao fisica do legado nem para o hardening pos-legado
* para essa janela, o deploy planejado continua sendo manual via SSH com ponto de retorno e validacao local de compose

## Procedimento Básico de Rollback

O workflow faz `git reset --hard origin/production`, então o rollback deve ser feito por Git:

1. identificar o commit anterior saudável
2. mover `production` para esse commit
3. fazer push de `production`
4. reexecutar o workflow manualmente

Exemplo conceitual:

* `git checkout production`
* `git reset --hard <commit-bom>`
* `git push --force-with-lease origin production`

Esse passo deve ser usado com cuidado, porque altera o histórico publicado de `production`.

## Riscos Operacionais Atuais da VPS

Antes do primeiro deploy real, considerar:

* a VPS reiniciou recentemente e o PostgreSQL precisou de recuperação automática
* a memória da instância `t3.small` está apertada
* `80` e `443` continuam sem listener; hoje o acesso funcional está em `8100` e `8101`
* havia histórico de runtime legado em crash loop por falta de `COMPANY_ID`; esse caminho já foi removido do estado operacional atual
* existe arquivo não versionado na VPS (`bot/assets/cortes/corte_1782164288805_9xzh0.jpg`), o que merece política clara para artefatos locais

## Observações Finais

* `master` valida integração, mas não publica
* `production` é a branch de publicacao
* GitHub Actions continua preparado, mas nao e o caminho operacional escolhido para a remocao pos-legado
* o primeiro deploy real desta janela deve acontecer so depois de confirmar estabilidade operacional da VPS e executar o procedimento manual controlado
