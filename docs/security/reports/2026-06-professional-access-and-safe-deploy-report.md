# Relatorio de Incidentes e Correcoes

## Profissionais, Deploy Seguro e Estabilizacao de Producao

**Periodo registrado:** 08 e 09 de junho de 2026  
**Ambientes envolvidos:** desenvolvimento local, GitHub e Oracle VPS  
**Branch principal:** `master`

## Objetivo deste registro

Este documento consolida os problemas operacionais e funcionais enfrentados durante a rodada de ajustes mais recente do sistema, principalmente no fluxo profissional do WhatsApp, no deploy para a VPS Oracle e na persistencia do status de acesso de usuarios/profissionais no painel.

O objetivo e evitar perda de contexto e reduzir retrabalho em futuras manutencoes, deploys e auditorias.

## Resumo executivo

Durante esta rodada foram tratados quatro grupos principais de problema:

1. recuperacao de acesso operacional via SSH para GitHub e VPS
2. deploy seguro com auditoria previa na Oracle VPS
3. correcao do fluxo profissional `/pro` no WhatsApp
4. correcao da persistencia do estado `Acesso ativo / Acesso bloqueado` no painel

Tambem foi criado e validado um script seguro para limpeza apenas de dados operacionais de agendamentos e financeiros, preservando dados mestres da barbearia.

## Linha do tempo consolidada

### 1. Recuperacao de acesso SSH

**Cenario**

- o usuario operacional atual era `shadows`
- as chaves antigas estavam no perfil legado de `kira`
- sem recuperar essas chaves, o push para GitHub e o acesso a VPS ficariam comprometidos

**Acao executada**

- backup da pasta `~/.ssh` atual
- copia das chaves antigas para o usuario `shadows`
- ajuste de permissoes
- carga das chaves no `ssh-agent`
- validacao de acesso ao GitHub e a Oracle VPS

**Resultado**

- acesso SSH restabelecido
- push para GitHub habilitado
- deploy remoto voltou a ser viavel sem improviso

### 2. Auditoria de producao antes do deploy

**Cenario**

Antes de atualizar a VPS, foi detectado que o ambiente de producao possuia alteracoes locais:

- `api/src/services/queueService.js`
- `bot/index.js`
- `bot/src/services/DatabaseService.js`
- `frontend/src/pages/Dashboard.jsx`
- `deploy-backups/`

**Risco**

Executar `git pull` sem auditoria poderia:

- sobrescrever ajustes locais
- perder historico operacional
- introduzir conflito silencioso em producao

**Acao executada**

- geracao de backup textual das diferencas locais
- comparacao do estado da VPS com `origin/master`
- classificacao das mudancas antes de qualquer acao destrutiva
- aprovacao explicita para seguir com `stash` seguro

**Resultado**

- alteracoes locais preservadas
- deploy realizado com `git stash push -u -m "pre-deploy local VPS changes before 5888913"`
- nenhuma alteracao operacional foi descartada sem rastreabilidade

### 3. Fluxo `/pro` com senha desconhecida

**Sintoma**

O comando `/pro` abria corretamente a tela de autenticacao do profissional, mas a senha do Luciano era incerta e o painel nao oferecia uma forma clara de alteracao para usuarios com role `professional`.

**Impacto**

- acesso profissional bloqueado na pratica
- dependia de tentativa manual de senhas antigas ou de teste
- administracao de profissionais incompleta no painel

**Causa identificada**

- o sistema exigia senha para o fluxo profissional
- o painel nao expunha adequadamente a troca ou redefinicao de senha para `professional`
- isso criava dependencia de senha herdada, desconhecida ou aleatoria

**Correcao aplicada**

- liberacao da alteracao de senha para usuarios com role `professional`
- reforco para senha obrigatoria no cadastro de profissional
- ajuste do fluxo administrativo para reduzir casos de senha desconhecida

**Commit relacionado**

- `f7475a7` `fix: require professional passwords and expose reset action`

**Resultado**

- a senha do Luciano foi normalizada
- o backend passou a validar corretamente a autenticacao profissional

### 4. Fluxo `/pro` autenticava, mas travava depois

**Sintoma**

Em uma segunda etapa, a senha passou a ser aceita pelo backend, mas o bot nao respondia com a agenda profissional. Em alguns casos:

- o usuario informava a senha correta
- o bot nao respondia com agenda nem com erro amigavel
- ao enviar `oi`, o sistema caia no menu comum

**Hipoteses investigadas**

1. branch incorreto em `messageHandler.js`
2. resposta da API com contrato diferente do esperado
3. falha na montagem da agenda profissional
4. sessao `/pro` sendo apagada ou sobrescrita
5. fluxo antigo de agendamento interferindo no fluxo profissional

**Causa raiz**

O fluxo de autenticacao profissional estava perdendo prioridade para estados conversacionais antigos do fluxo de agendamento, especialmente quando havia contexto residual de sessao.

**Correcao aplicada**

- o fluxo de autenticacao profissional passou a ter precedencia sobre conversas antigas ou estados residuais
- logs temporarios foram usados para confirmar o caminho da autenticacao
- depois da validacao, os logs de debug foram removidos

**Commits relacionados**

- `5807b18` `fix: prioritize professional auth over stale booking flow`
- `3d95527` `chore: remove professional auth debug logs`

**Resultado**

- o comando `/pro` voltou a abrir o menu profissional apos autenticacao valida
- o menu passou a exibir:
  - agenda de hoje
  - agenda da semana
  - proximos atendimentos
  - faturamento de hoje
  - faturamento da semana

### 5. Script seguro para limpeza de dados de teste

**Necessidade**

Era necessario limpar apenas dados operacionais de teste sem apagar:

- usuarios
- profissionais
- servicos
- produtos
- configuracoes da barbearia
- dados de autenticacao

**Acao executada**

Foi criado o script:

- `scripts/limpar_dados_teste_agendamentos.sh`

**Regras implementadas**

- backup do banco antes da limpeza
- leitura segura do `.env`
- contagem antes e depois da limpeza
- limpeza apenas de tabelas operacionais
- preservacao dos dados mestres
- validacao final dos containers e da API

**Commits relacionados**

- `ca2888a` `chore: add safe appointment cleanup script`
- `710a320` `fix: read cleanup db env vars safely`
- `27fccca` `chore: track cleanup script as executable`
- `01a936f` `fix: remove cleanup script psql warning`

**Execucao validada**

Antes da limpeza:

- `appointments`: 12
- `appointment_financial_items`: 7
- `appointment_notifications`: 8
- `tanto_faz_assignments`: 1

Depois da limpeza:

- `appointments`: 0
- `appointment_financial_items`: 0
- `appointment_notifications`: 0
- `tanto_faz_assignments`: 0

**Backup gerado**

- `backups/backup-before-clean-appointments-20260609-001626.sql`

### 6. Bug no painel: "Acesso ativo" nao persistia

**Sintoma**

No modal de edicao de profissional/usuario:

- o administrador ativava `Acesso ativo`
- clicava em salvar
- o popup fechava normalmente
- ao abrir novamente o mesmo cadastro, o acesso aparecia como bloqueado

**Impacto**

- comportamento enganoso de interface
- risco de profissionais parecerem ativos sem estarem persistidos no banco
- administracao inconsistente de permissao operacional

**Investigacao**

Foi inspecionado o fluxo do modal em `frontend/src/pages/Settings.jsx` e o endpoint de update em `api/src/server.js`.

**Causa raiz**

Havia duas falhas combinadas:

1. o frontend nao enviava o campo `active` no payload de salvamento
2. o backend aceitava atualizacao parcial, mas precisava preservar explicitamente o valor atual quando `active` viesse ausente

**Correcao aplicada no frontend**

- `handleSaveUser` passou a enviar `active`
- apos salvar, o frontend passou a recarregar usuarios e profissionais a partir da API antes de encerrar o modal

**Correcao aplicada no backend**

- o endpoint `PUT /api/users/:id` passou a:
  - buscar o registro atual antes do update
  - preservar `active`, `professional_id` e outros campos quando omitidos
  - sincronizar corretamente `active` com o profissional vinculado

**Commit relacionado**

- `ce66408` `fix: persist professional access status`

### 7. Regressao durante deploy da correcao do `active`

**Sintoma**

Durante a validacao na VPS, a API entrou em erro de startup apos o deploy do commit `ce66408`.

**Log observado**

`SyntaxError: Unexpected token '||'`

Trecho problemático:

- mistura de `??` com `||` sem parenteses em `api/src/server.js`

**Causa**

Ao ajustar a preservacao do campo `cargo`, foi deixada uma expressao com precedencia invalida em JavaScript:

- `cargo ?? existingUser.cargo || 'barbeiro'`

**Correcao aplicada**

- substituicao por:
  - `(cargo ?? existingUser.cargo) || 'barbeiro'`

**Commit relacionado**

- `204c56e` `fix: restore api user update syntax`

**Resultado**

- a API voltou a subir normalmente
- health check voltou a responder `OK`
- frontend voltou a consultar a API sem `502`

## Evidencias operacionais relevantes

### Commits principais desta rodada

- `f7475a7` `fix: require professional passwords and expose reset action`
- `5807b18` `fix: prioritize professional auth over stale booking flow`
- `3d95527` `chore: remove professional auth debug logs`
- `ca2888a` `chore: add safe appointment cleanup script`
- `710a320` `fix: read cleanup db env vars safely`
- `27fccca` `chore: track cleanup script as executable`
- `01a936f` `fix: remove cleanup script psql warning`
- `ce66408` `fix: persist professional access status`
- `204c56e` `fix: restore api user update syntax`

### Backups relevantes

- `backups/backup-before-clean-appointments-20260609-001626.sql`
- `backup_pre_deploy_20260609_004331.sql`
- `backup_pre_deploy_20260609_005145.sql`

### Resultado de validacoes

- build do frontend concluido com sucesso em producao
- teste da API `src/__tests__/validations.test.js` com `9/9` aprovados
- `curl http://127.0.0.1:8001/health` respondeu:
  - `{"status":"OK","message":"API is running"}`
- `curl -I http://127.0.0.1:8000/` respondeu `200 OK`

## Problemas operacionais recorrentes e licoes aprendidas

### 1. Nao assumir `postgres` como usuario do banco

Em pelo menos um deploy, o backup falhou porque o comando usou:

- `pg_dump -U postgres postgres`

Na VPS atual, a role correta e:

- `DB_USER=whatabotz`
- `DB_NAME=whatabotz_data`

**Padrao recomendado**

Ler `DB_USER` e `DB_NAME` do `.env` antes do backup.

### 2. Nao fazer `git pull` com alteracoes locais na VPS

Antes do deploy, sempre:

- auditar `git status`
- salvar diff em `deploy-backups/`
- usar `stash` ou outra estrategia aprovada

### 3. Sempre validar depois do deploy, nao apenas o build

O caso do commit `ce66408` mostrou que:

- build completo nao garante startup correto
- erro de sintaxe pode aparecer apenas em runtime da API

**Padrao recomendado**

Depois do deploy, validar:

- `docker compose ps`
- logs da `api`
- logs do `frontend`
- health da `api`
- ao menos um fluxo funcional alterado

### 4. Fluxos conversacionais exigem prioridade explicita

No bot, sessoes antigas ou estados residuais podem competir com fluxos novos.

**Padrao recomendado**

Ao introduzir novos submenus como `/pro`, garantir:

- precedencia explicita do fluxo
- limpeza segura de estado
- resposta amigavel em caso de erro
- teste de regressao para contexto residual

## Estado final desta rodada

Ao final dos trabalhos:

- GitHub e VPS foram sincronizados
- a API ficou saudavel em producao
- o frontend ficou acessivel
- o menu profissional `/pro` foi estabilizado
- a senha do Luciano foi mantida conforme definido operacionalmente
- o painel passou a persistir corretamente `Acesso ativo / Acesso bloqueado`
- o script de limpeza segura passou a fazer parte da base do projeto

## Recomendacoes para a proxima rodada

1. adicionar teste automatizado de persistencia do campo `active` para usuario/profissional
2. adicionar teste de regressao do fluxo `/pro` com sessao residual
3. documentar no painel, de forma visivel, que profissionais exigem senha valida
4. revisar o startup do bot para reduzir falhas intermitentes do Chromium na VPS
5. manter um relatorio de deploy por rodada em `.sec/reports/`

## Conclusao

Esta rodada expôs um conjunto tipico de riscos de sistemas que misturam painel administrativo, API, bot conversacional e deploy em infraestrutura enxuta:

- divergencia de contrato entre frontend e backend
- estados residuais em fluxo de conversa
- variacoes operacionais entre ambiente local e VPS
- falsa sensacao de sucesso quando o build conclui, mas a subida real falha

As correcoes aplicadas reduziram esses riscos, melhoraram a rastreabilidade e deixaram o processo de deploy e validacao mais maduro.
