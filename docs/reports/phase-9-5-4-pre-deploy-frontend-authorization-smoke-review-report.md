# Fase 9.5.4 - Pre-Deploy Frontend Authorization Smoke Review Report

Data: 2026-06-29
Branch local: `phase/9-5-1-frontend-role-normalization`
Escopo: revisao final local pre-deploy da linha 9.5, focada em smoke check de autorizacao visual, navegacao frontend e preservacao da fronteira real de acesso no backend.

## 1. Objetivo

Confirmar, antes de qualquer push ou integracao, que:

- os commits da linha 9.5 estao presentes e na ordem correta;
- o build do frontend continua passando localmente;
- os pontos afetados pela linha 9.5 seguem coerentes em UX, navegacao e sessao tenant-aware;
- `frontend/src/auth/roles.js` nao virou fonte de autorizacao sensivel;
- o bug corrigido em `frontend/src/pages/Database.jsx` permanece corrigido;
- nao houve contaminacao da linha 9.5 com backend, migrations, workflow, deploy ou producao.

## 2. Commits revisados

Historico local validado com `git log --oneline -5`:

1. `fe7b3f7 docs: review frontend permission boundaries`
2. `d71cb99 docs: validate frontend role semantics`
3. `33e6d1d feat: normalize frontend role semantics`

Confirmacao:

- os tres commits da linha 9.5 estao presentes no topo do historico local;
- a ordem entre implementacao, validacao documental e revisao de fronteira esta correta;
- `git status -sb` iniciou e terminou limpo.

## 3. Arquivos impactados

Arquivos alterados pela linha 9.5:

- `frontend/src/auth/roles.js`
- `frontend/src/api.js`
- `frontend/src/components/Sidebar.jsx`
- `frontend/src/pages/Database.jsx`
- `frontend/src/pages/RegistrationRequests.jsx`
- `frontend/src/pages/Settings.jsx`
- `docs/reports/phase-9-5-1-frontend-role-normalization-report.md`
- `docs/reports/phase-9-5-2-frontend-role-semantics-validation-report.md`
- `docs/reports/phase-9-5-3-frontend-permission-boundary-review-report.md`

Confirmacao negativa:

- nenhum arquivo de backend foi alterado pela linha 9.5;
- nenhuma migration foi alterada pela linha 9.5;
- nenhum workflow foi alterado pela linha 9.5;
- nenhum script de deploy foi alterado pela linha 9.5;
- nenhum Docker de producao foi alterado pela linha 9.5.

Observacao:

- `git diff --stat origin/master..HEAD` mostra outras fases locais acumuladas no branch, incluindo documentacao operacional e hardening anteriores;
- dentro da linha 9.5 especificamente, os commits revisados permanecem restritos a frontend e documentacao de auditoria.

## 4. Validacoes executadas

### Historico e estado local

Comandos executados:

- `git status -sb`
- `git log --oneline -5`
- `git show --stat --oneline 33e6d1d`
- `git show --stat --oneline d71cb99`
- `git show --stat --oneline fe7b3f7`
- `git show --name-only --format=medium 33e6d1d d71cb99 fe7b3f7`
- `git rev-parse --verify origin/master`
- `git diff --stat origin/master..HEAD`

Resultados:

- `origin/master` estava disponivel localmente;
- a comparacao acumulada foi feita sem push, merge ou qualquer acao remota destrutiva;
- a arvore permaneceu limpa.

### Build local

Comando executado:

```bash
docker compose build frontend
```

Resultado:

- build concluido com sucesso;
- a imagem `nexus-frontend` foi gerada localmente;
- nao houve deploy.

### Testes

- `frontend/package.json` continua sem script `test`;
- nao havia suite automatizada frontend para execucao nesta fase.

## 5. Smoke Review Dos Pontos Afetados

### Sidebar

Arquivo revisado: `frontend/src/components/Sidebar.jsx`

Confirmacoes:

- usa `getUserRole(user)` apenas para exibir label visual do usuario;
- usa `canAccessAdminPanel(user)` apenas para esconder/mostrar o item de menu `Solicitacoes`;
- o tenant exibido vem de `/api/settings` ou de `companyId`, nao do role;
- nao promove autorizacao real.

Status do smoke review:

- ok para navegacao visual;
- sem evidencia de confusao entre label visual e seguranca real.

### Database

Arquivo revisado: `frontend/src/pages/Database.jsx`

Confirmacoes:

- continua usando endpoints backend sob `/api/db/*` para dados e mutacoes;
- o bloqueio local para nao-superadmin voltou a depender do booleano correto `userIsSuperAdmin`;
- a rota continua existindo no app shell, mas a seguranca real segue no backend.

Status do smoke review:

- bug local de guard permanece corrigido;
- comportamento coerente com gate visual + backend protegido.

### Settings

Arquivo revisado: `frontend/src/pages/Settings.jsx`

Confirmacoes:

- a tela depende de `isAuthenticated`, `isInvalid` e `companyId`;
- o tenant context continua vindo da sessao e dos dados do backend;
- os helpers `canManageSettings`, `canManageUserRecord` e `canManageUserPassword` continuam restritos a UX local;
- operacoes sensiveis seguem passando por endpoints autenticados como `/api/settings`, `/api/users`, `/api/users/:id/password`, `/api/professionals`, `/api/services` e `/api/products`.

Status do smoke review:

- ok;
- nenhuma evidencia de autorizacao sensivel movida para `roles.js`.

### RegistrationRequests

Arquivo revisado: `frontend/src/pages/RegistrationRequests.jsx`

Confirmacoes:

- `allowed = canAccessAdminPanel(currentUser)` continua sendo gate local de UX;
- usuarios nao administrativos nao disparam a carga de `/api/admin/registration-requests`;
- aprovacao e rejeicao continuam dependendo de endpoints administrativos do backend.

Status do smoke review:

- ok;
- seguranca real continua no backend.

### Login

Arquivo revisado: `frontend/src/pages/Login.jsx`

Confirmacoes:

- mensagens de `session-invalid` e `auth-required` seguem coerentes com os redirects de `App.jsx`;
- o login continua dependendo de `useAuth().login`, que exige sessao valida com `companyId`;
- nenhuma role visual participa da autenticacao.

Status do smoke review:

- ok;
- preservado o fluxo tenant-aware.

### App e protected routes

Arquivo revisado: `frontend/src/App.jsx`

Confirmacoes:

- `AuthGate` protege o shell privado por sessao valida e `companyId`;
- `GuestGate` evita acesso a `/login` e `/signup` quando ja existe sessao valida;
- `LegacyAppRedirect` tambem depende de sessao + `companyId`;
- nao surgiu `ProtectedRoute` role-aware sensivel na linha 9.5.

Status do smoke review:

- ok;
- fronteira de rota privada continua centrada em sessao tenant-aware, nao em role visual.

### fetchWithAuth / API helper

Arquivo revisado: `frontend/src/api.js`

Confirmacoes:

- `fetchWithAuth` injeta o bearer token quando existe sessao;
- `401` e `403` continuam limpando storage e redirecionando para `/login`;
- o helper legado `isAdminLike` apenas delega para `roles.js`;
- `roles.js` nao injeta autenticacao, tenant ou autorizacao real.

Status do smoke review:

- ok;
- a fronteira real de falha de autorizacao permanece no backend.

## 6. Confirmacao Do Bug Corrigido Em Database.jsx

Bug previamente identificado:

- o guard local usava `if (!isSuperAdmin)` em vez do booleano derivado `userIsSuperAdmin`.

Estado atual confirmado:

- o codigo agora usa `if (!userIsSuperAdmin)`;
- o bloqueio visual local para usuarios nao-superadmin permanece ativo;
- nao houve alteracao de regra real de autorizacao no backend.

## 7. Riscos Remanescentes

- `Sidebar`, `RegistrationRequests` e partes de `Settings` continuam usando role para UX local; isso ajuda navegacao, mas nao substitui controle servidor.
- `Database.jsx` continua exposta como rota do app shell; a protecao efetiva continua dependente de backend negar acessos indevidos em `/api/db/*`.
- o frontend segue sem suite automatizada de testes; a confianca desta fase dependeu de build e auditoria manual/estatica.
- o diff acumulado do branch contra `origin/master` inclui outras fases alem da 9.5; portanto, qualquer futura integracao deve considerar o conjunto completo ja presente no branch, nao apenas esta linha.

## 8. Recomendacao Final

Recomendacao para push/integração:

- apto para push/integracao, do ponto de vista da linha 9.5.

Justificativa:

- os tres commits da linha 9.5 estao presentes e ordenados corretamente;
- o build frontend passou novamente;
- o bug local de `Database.jsx` permanece corrigido;
- `roles.js` segue restrito a semantica visual/helper local;
- a fronteira real de autorizacao continua no backend via sessao tenant-aware, token, `companyId` e tratamento de `401/403`;
- nao foi detectada contaminacao da linha 9.5 com backend, migrations, workflow, deploy ou producao.

## 9. Confirmacao Operacional

Confirmado nesta fase:

- nenhum deploy foi executado;
- nenhuma VPS foi acessada;
- nenhum workflow foi executado;
- nenhum merge foi feito;
- nenhum push foi executado;
- `production` nao foi tocada.
