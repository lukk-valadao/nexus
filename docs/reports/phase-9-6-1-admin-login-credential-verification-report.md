# Fase 9.6.1 - Admin Login Credential Verification Report

Data: 2026-06-30
Branch local: `master`
Escopo: diagnostico do bloqueio de login admin no ambiente local atual, sem deploy, sem VPS, sem workflow manual e sem tocar em `production`.

## 1. Sintoma Observado

Sintoma reportado:

- tela: Nexus Admin;
- usuario informado: `Admin`;
- resultado: `Senha incorreta.`

Interpretacao inicial validada:

- a API localiza o usuario quando o login e `Admin`;
- a falha ocorre na comparacao bcrypt entre a senha informada e o `password_hash` armazenado;
- portanto, o bloqueio e funcional e deve impedir promocao para `production` ate haver credencial admin validada.

## 2. Ambiente Testado

Comandos executados:

- `pwd`
- `git remote -v`
- `git branch --show-current`
- `git status -sb`
- `git status --short`
- `docker compose ps`

Estado confirmado:

- diretorio: `/home/shadows/Dev-Project/_Bots_/nexus`
- remoto: `git@github.com:lukk-valadao/nexus.git`
- branch: `master`
- `master` sincronizada com `origin/master`
- havia um relatorio pendente da Fase 9.6 antes desta fase
- nenhum deploy foi executado
- a VPS nao foi acessada
- `production` nao foi alterada

Estado final dos containers locais apos restaurar o stack principal:

- `nexus-api-1`: up em `8101`
- `nexus-frontend-1`: up em `8100`
- `nexus-db-1`: up/healthy em `5433`
- `nexus-redis-1`: up em `6379`
- `nexus-worker-1`: up
- `nexus-bot_tenant_a-1`: up/healthy
- `nexus-bot_tenant_b-1`: up/healthy
- `nexus-bot_tenant_c-1`: up/healthy

Observacao:

- durante a validacao, `docker compose -f docker-compose.test.yml run --rm api-test npm test` recriou temporariamente `db` e `redis` locais por usar o mesmo project name `nexus`;
- o stack principal foi restaurado em seguida com `docker compose up -d --force-recreate db redis api worker frontend`;
- os bots tenant-aware foram religados com `docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml up -d bot_tenant_a bot_tenant_b bot_tenant_c`;
- nenhum volume foi removido.

## 3. Endpoint De Login Identificado

Endpoint ativo:

```text
POST /api/auth/login
```

Arquivo:

```text
api/src/server.js
```

Fluxo observado:

1. recebe `{ login, password }`;
2. busca usuario em `users` por `(email = $1 OR name = $1)`;
3. exige `active = true`;
4. exclui `role = 'professional'`;
5. compara a senha informada com `password_hash` usando `bcrypt.compare`;
6. retorna `Senha incorreta.` quando o usuario foi encontrado, mas a comparacao falhou.

Consulta relevante, sem hash:

```sql
SELECT *
  FROM users
 WHERE (email = $1 OR name = $1)
   AND active = true
   AND role != 'professional';
```

Observacao:

- `api/src/routes/authRoutes.js` contem um fluxo antigo baseado em `ADMIN_USERNAME`/`ADMIN_PASSWORD_HASH`, mas nao e o fluxo ativo registrado pelo servidor principal.

## 4. Banco Verificado Sem Expor Senha Ou Hash

Tabelas verificadas:

- `users`
- `companies`

Metadados seguros do usuario admin local:

```text
name: Admin
email: admin@lukk.com
role: superadmin
active: true
has_company: true
password_hash_length: 60
password_hash_prefix: $2b$
```

Confirmacoes:

- existe exatamente um usuario admin relevante para `Admin` / `admin@lukk.com`;
- nao ha duplicidade case-insensitive de `name`/`email` nos usuarios;
- o usuario esta ativo;
- o usuario possui `company_id`;
- o papel e `superadmin`;
- o hash tem formato bcrypt esperado;
- nenhum hash foi copiado para este relatorio.

## 5. Testes Diretos Pela API

Foram feitos testes com senha redigida/dummy apenas para diferenciar os caminhos da API:

```text
login=Admin          -> Senha incorreta.
login=admin          -> Usuario nao encontrado ou sem permissao de acesso.
login=admin@lukk.com -> Senha incorreta.
```

Conclusoes:

- `Admin` e `admin@lukk.com` encontram o mesmo usuario e falham somente na senha;
- `admin` minusculo nao encontra usuario, pois a consulta atual e case-sensitive;
- o sintoma reportado nao aponta para erro de frontend;
- o sintoma tambem nao aponta para usuario inativo, papel incorreto ou ausencia de `company_id`.

## 6. Credenciais Esperadas Nos Scripts/Relatorios

Foram revisados seeds, scripts e relatorios sem copiar senha real ou hash para este arquivo.

Evidencias relevantes:

- `infra/init.sql` contem dados seed historicos, mas nao representa necessariamente o estado atual do volume local;
- `scripts/production-validation.sh` possui fluxo que salva o hash original do superadmin, troca temporariamente o hash para uma credencial conhecida de validacao e depois restaura o hash original;
- relatorios anteriores da Fase 8.5 documentam uso de hash conhecido para validacao local/operacional;
- esse historico explica por que pode haver expectativa de uma credencial de validacao que nao corresponde ao hash atual restaurado.

Nenhuma senha real foi registrada neste relatorio.

## 7. Causa Raiz

Classificacao:

- **A. Usuario Admin existe, mas senha testada esta incorreta.**
- Com observacao adicional de **D. Login e case-sensitive**, pois `admin` minusculo nao encontra o usuario `Admin`.

Causa raiz operacional:

- o banco local atual possui um superadmin valido (`Admin` / `admin@lukk.com`), mas o hash armazenado nao corresponde a senha testada na UI;
- ha historico de validacoes que alteravam temporariamente o hash do superadmin e depois restauravam o hash original;
- nao ha, no estado atual, uma credencial admin confirmada e segura para login local sem reset controlado.

Nao foi identificado:

- usuario admin ausente;
- usuario admin duplicado;
- usuario admin inativo;
- usuario sem `company_id`;
- role incorreta;
- hash malformado;
- evidencia de bug bcrypt;
- evidencia de bug frontend no sintoma reportado.

## 8. Correcao Aplicada

Foi adicionada uma ferramenta segura de recuperacao local/lab:

```text
api/scripts/reset-admin-password.js
```

Tambem foi adicionado o script npm:

```text
api/package.json -> admin:password:reset
```

Caracteristicas de seguranca:

- nao contem senha hardcoded;
- nao imprime senha;
- nao imprime hash;
- exige `ADMIN_LOGIN`;
- exige `ADMIN_NEW_PASSWORD`;
- exige `CONFIRM_LOCAL_ADMIN_PASSWORD_RESET=reset-local-admin-password`;
- exige senha com no minimo 12 caracteres;
- recusa usuario inativo;
- recusa usuario com `role = professional`;
- recusa usuario sem `company_id`;
- recusa matches ambiguos;
- em `NODE_ENV=production`, recusa execucao sem `ALLOW_LOCAL_ADMIN_PASSWORD_RESET=true`.

Uso local esperado, com valor sensivel fornecido fora de logs e relatorios:

```bash
docker compose run --rm --no-deps \
  -e ALLOW_LOCAL_ADMIN_PASSWORD_RESET=true \
  -e CONFIRM_LOCAL_ADMIN_PASSWORD_RESET=reset-local-admin-password \
  -e ADMIN_LOGIN=admin@lukk.com \
  -e ADMIN_NEW_PASSWORD \
  api npm run admin:password:reset
```

Importante:

- o script nao foi executado com senha real nesta fase;
- nenhum reset real foi feito no banco durante esta fase;
- a senha alvo deve ser fornecida pelo operador em ambiente local/lab, sem ser escrita em commit, relatorio ou historico compartilhado.

## 9. Validacoes Executadas

Builds:

```text
docker compose build frontend -> sucesso
docker compose build api      -> sucesso
```

Script de reset:

```text
docker compose run --rm --no-deps api npm run admin:password:reset
```

Resultado:

- falhou de forma segura porque `NODE_ENV=production` e `ALLOW_LOCAL_ADMIN_PASSWORD_RESET=true` nao foi fornecido;
- nenhum reset foi executado.

Testes automatizados:

```text
docker compose -f docker-compose.test.yml run --rm api-test npm test
```

Resultado:

```text
239 tests passed
0 failed
```

Healthchecks locais apos restaurar stack principal:

```text
GET http://localhost:8101/health -> 200 OK
HEAD http://localhost:8100/login -> 200 OK
```

## 10. Status Final Do Login

Status final:

- login com credencial real ainda nao foi confirmado nesta fase;
- login com senha redigida/dummy reproduz `Senha incorreta.` para `Admin` e `admin@lukk.com`;
- a causa foi diagnosticada como mismatch entre senha testada e hash atual;
- foi criado caminho seguro para reset local/lab sem hardcodar senha.

Criterio para desbloquear promocao:

- executar reset local/lab com senha definida fora do relatorio, ou localizar a credencial correta;
- validar login pela API e pela UI com a credencial confirmada;
- manter CI #26 verde;
- somente depois disso reavaliar promocao para `production`.

## 11. Riscos Remanescentes

- o login continua case-sensitive; isso pode confundir operadores que tentem `admin` em vez de `Admin` ou email correto;
- o script de validacao de producao ainda contem fluxo de troca temporaria de hash do superadmin, o que deve ser tratado com cuidado em fase propria;
- a credencial admin real nao deve ser registrada em docs, commits, logs ou chat;
- `production` permanece bloqueada ate CI e login admin estarem confirmados.

## 12. Confirmacoes Negativas

Nesta fase:

- nenhum deploy foi executado;
- a VPS nao foi acessada;
- `production` nao foi alterada;
- nenhum workflow manual foi executado;
- nenhum push para `production` foi feito;
- nenhuma migration foi alterada;
- nenhum hash ou senha real foi documentado;
- nenhum bypass de autenticacao foi criado;
- nenhum reset real de senha foi executado.
