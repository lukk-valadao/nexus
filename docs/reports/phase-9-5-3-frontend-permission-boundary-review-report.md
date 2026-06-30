# Fase 9.5.3 - Frontend Permission Boundary Review Report

Data: 2026-06-29
Branch local: `phase/9-5-1-frontend-role-normalization`
Base auditada: `d71cb99 docs: validate frontend role semantics`
Escopo: revisar as fronteiras de permissao no frontend para confirmar que normalizacao visual de papeis nao foi confundida com autorizacao real, bloqueio de rota sensivel ou isolamento tenant-aware.

## 1. Objetivo

Confirmar localmente que:

- `frontend/src/auth/roles.js` permanece restrito a semantica visual e helpers de compatibilidade;
- o frontend distingue corretamente leitura visual de role, navegacao local e autorizacao real;
- nenhuma tela administrativa depende apenas de label visual para seguranca real;
- APIs sensiveis continuam protegidas pelo backend;
- tenant/company context nao e inferido por role visual;
- qualquer desvio pequeno e claro dentro do escopo seja registrado e corrigido.

## 2. Arquivos auditados

- `frontend/src/App.jsx`
- `frontend/src/api.js`
- `frontend/src/auth/AuthContext.jsx`
- `frontend/src/auth/roles.js`
- `frontend/src/auth/session.js`
- `frontend/src/components/Sidebar.jsx`
- `frontend/src/pages/Database.jsx`
- `frontend/src/pages/Login.jsx`
- `frontend/src/pages/RegistrationRequests.jsx`
- `frontend/src/pages/Settings.jsx`
- `frontend/package.json`

## 3. Mapa de decisoes de acesso no frontend

### 3.1 Sessao e rota privada

`frontend/src/App.jsx`:

- `AuthGate` libera `/app/*` apenas quando `isAuthenticated`, `companyId` e sessao valida existem;
- `GuestGate` impede acesso de usuarios autenticados com `companyId` a `/login` e `/signup`;
- `LegacyAppRedirect` depende apenas de sessao + `companyId`, nao de role;
- nao existe `ProtectedRoute` separado por role;
- portanto, o bloqueio de rota no shell privado e tenant/session-aware, nao role-aware.

`frontend/src/auth/AuthContext.jsx` e `frontend/src/auth/session.js`:

- a sessao so e considerada valida quando existem `token`, `user` e `companyId`;
- `normalizeUser` e `buildAuthSession` exigem `companyId`/`company_id`;
- tenant context vem da sessao autenticada persistida, nao de role visual.

### 3.2 Semantica visual de roles

`frontend/src/auth/roles.js` centraliza:

- normalizacao visual de `superadmin`, `manager/admin -> company_admin`, `staff`, `viewer` e fallback `blocked_panel_user`;
- helpers como `getUserRole`, `isSuperAdmin`, `isAdminLike`, `canAccessAdminPanel`, `canManageSettings`, `canManageUserPassword` e `canManageUserRecord`.

Conclusao:

- `roles.js` e a fonte canonica de interpretacao semantica/local de role;
- essa camada e usada no frontend para UX e compatibilidade;
- ela nao carrega token, tenant ou autorizacao de backend por si so.

### 3.3 Menu e navegacao visivel

`frontend/src/components/Sidebar.jsx`:

- usa `getUserRole(user)` apenas para exibir o label visual do usuario;
- usa `canAccessAdminPanel(user)` apenas para esconder/mostrar o item de menu `Solicitacoes`;
- mostra empresa ativa via payload de `/api/settings` e fallback para `companyId`;
- nao infere tenant pelo role;
- nao faz autorizacao real, apenas composicao de menu.

### 3.4 Paginas administrativas e guards locais

`frontend/src/pages/RegistrationRequests.jsx`:

- usa `canAccessAdminPanel(currentUser)` como gate local de UX;
- quando `allowed` e falso, nem tenta carregar `/api/admin/registration-requests`;
- quando `allowed` e verdadeiro, todas as operacoes sensiveis ainda dependem dos endpoints:
  - `GET /api/admin/registration-requests`
  - `POST /api/admin/registration-requests/:id/approve`
  - `POST /api/admin/registration-requests/:id/reject`
- seguranca real dessas acoes continua no backend.

`frontend/src/pages/Database.jsx`:

- usa `isSuperAdmin(currentUser)` como gate local de UX para a tela de banco;
- todos os acessos e mutacoes continuam indo para endpoints backend sob `/api/db/*`;
- o frontend nao concede permissao real de banco, apenas tenta esconder/bloquear a interface.

`frontend/src/pages/Settings.jsx`:

- depende de sessao valida + `companyId` para abrir a tela;
- usa helpers de role para habilitar/desabilitar acoes de gestao de usuarios;
- exemplos:
  - `canManageSettings(currentUser)` para habilitar criacao/edicao visual;
  - `canManageUserRecord(currentUser, u)` para botao de editar;
  - `canManageUserPassword(currentUser, u)` para troca de senha;
- mesmo assim, as mutacoes seguem via endpoints autenticados como `/api/users`, `/api/users/:id`, `/api/users/:id/password`, `/api/settings/*`, `/api/professionals`, `/api/services` e `/api/products`.

### 3.5 Dependencia explicita de backend para 401/403

`frontend/src/api.js`:

- `fetchWithAuth` injeta `Authorization: Bearer <token>` quando ha sessao;
- em `401` ou `403`, limpa storage e redireciona para `/login`;
- isso demonstra que falhas de autorizacao/autenticacao sao resolvidas pelo backend e consumidas pelo frontend como invalidez de sessao.

Conclusao operacional:

- o frontend ate pode aplicar gates locais de UX;
- a revogacao real de acesso continua dependendo de resposta `401/403` e dos endpoints protegidos no backend.

## 4. Distincao entre semantica visual, navegacao e autorizacao real

### Apenas semantica visual

- `getUserRole(user)` no card do usuario da `Sidebar`
- badges/labels de role em `Settings.jsx`
- textos explicativos de acesso em `RegistrationRequests.jsx`

### Esconde/mostra itens de menu

- item `Solicitacoes` na `Sidebar` via `canAccessAdminPanel(user)`

### Bloqueia navegacao ou uso local no frontend

- `AuthGate` e `GuestGate` em `App.jsx` para sessao e `companyId`
- gate local de `RegistrationRequests.jsx` para evitar abrir a area quando o role nao e administrativo
- gate local de `Database.jsx` para restringir a UX a superadmin
- controles desabilitados em `Settings.jsx` para criacao/edicao/troca de senha

### Depende da autorizacao real do backend

- todas as chamadas autenticadas via `fetchWithAuth`
- invalidacao automatica de sessao em `401/403`
- endpoints sensiveis em `/api/admin/*`, `/api/db/*`, `/api/users*`, `/api/settings*`, `/api/professionals*`, `/api/services*`, `/api/products*`

## 5. Validacoes executadas

### Buscas estaticas

Comandos executados:

- `grep -RInE "role ===|user\\.role|currentUser\\.role|isAdmin|isSuperAdmin|permissions|protected|allowedRoles|403|401" frontend/src`
- `grep -RIn "if (!isSuperAdmin\\|if (isSuperAdmin\\|const allowed =\\|canManageSettings(currentUser)\\|canManageUserPassword(currentUser\\|canManageUserRecord(currentUser" frontend/src`
- `grep -RIn "fetchWithAuth(.*admin\\|/api/admin\\|/api/db\\|/api/settings\\|/api/users\\|/api/auth" frontend/src/pages frontend/src/components frontend/src/App.jsx frontend/src/api.js frontend/src/auth`

### Revisao manual

- leitura de `App.jsx` para gates de sessao, redirecionamento e rotas privadas;
- leitura de `AuthContext.jsx` e `session.js` para validacao tenant-aware;
- leitura de `roles.js` para confirmar escopo semantico local;
- leitura de `Sidebar.jsx`, `RegistrationRequests.jsx`, `Database.jsx` e `Settings.jsx` para mapear fronteiras entre UX local e backend.

### Validacao automatizada local

Build executado:

```bash
docker compose build frontend
```

Resultado:

- build concluido com sucesso;
- nenhuma suite de testes frontend estava disponivel em `frontend/package.json`;
- nenhum deploy foi executado.

## 6. Achados

### 6.1 `roles.js` permanece fora da fronteira de autorizacao real

- nao foram encontrados usos de `roles.js` para derivar `token`;
- nao foram encontrados usos de `roles.js` para derivar `companyId`;
- nao foram encontrados usos de `roles.js` para inferir tenant ativo;
- o arquivo segue sendo camada local de semantica/compatibilidade visual.

### 6.2 Rotas privadas dependem de sessao tenant-aware, nao de role

- o shell `/app/*` exige sessao valida e `companyId`;
- o frontend nao usa `role` para decidir se o usuario pertence a outro tenant;
- tenant isolation continua ancorado na sessao autenticada e no backend.

### 6.3 Menus e acoes administrativas misturam UX local com backend protegido

- a `Sidebar` so altera navegacao visivel;
- `RegistrationRequests`, `Settings` e `Database` usam role para orientar a UX;
- nenhuma dessas paginas substitui a necessidade de backend protegido para dados e mutacoes.

### 6.4 Bug encontrado e corrigido em `Database.jsx`

Desvio identificado:

- o gate local estava escrito como `if (!isSuperAdmin)` em vez de `if (!userIsSuperAdmin)`;
- como `isSuperAdmin` e a propria funcao importada, a condicao nunca bloqueava a renderizacao;
- isso enfraquecia a barreira local de UX para a tela `Database`.

Correcao aplicada:

- ajuste minimo local para usar o booleano correto `userIsSuperAdmin`.

Impacto:

- a tela volta a exibir o bloqueio local esperado para quem nao e `superadmin`;
- a autorizacao real continua sendo responsabilidade do backend via endpoints `/api/db/*`.

### 6.5 Nenhuma evidencia de seguranca baseada apenas em label visual

- nao foi encontrado uso de string exibida em tela como fonte de verdade para acesso;
- os checks locais usam helpers (`canAccessAdminPanel`, `isSuperAdmin`, `canManageUserPassword`, `canManageUserRecord`);
- mesmo esses checks continuam sendo apenas camada cliente e nao substituem a protecao do servidor.

## 7. Riscos remanescentes

- `Sidebar` e `RegistrationRequests` ainda ocultam navegação administrativa por role no cliente; isso melhora UX, mas nao deve ser confundido com protecao suficiente sem backend.
- `Settings.jsx` habilita/desabilita acoes por role no cliente; usuarios com acesso ao console do navegador ainda poderiam tentar chamar handlers ou endpoints manualmente, entao a seguranca depende de backend continuar negando o que nao for permitido.
- `Database.jsx` continua sendo rota montada no app shell; mesmo com gate visual corrigido, a seguranca real continua condicionada aos endpoints `/api/db/*`.
- o frontend nao possui suite automatizada de testes configurada; a validacao desta fase dependeu de build e auditoria estatica/manual.

## 8. Conclusao

Resultado da Fase 9.5.3:

- `frontend/src/auth/roles.js` continua usado apenas para semantica visual/helper compativel: sim
- nenhuma tela administrativa depende apenas de label visual para seguranca real: confirmado
- APIs sensiveis continuam dependendo de backend protegido e resposta `401/403`: confirmado
- tenant/company context nao e inferido por role visual: confirmado
- houve um bug pequeno dentro do escopo na barreira local de `Database.jsx`: sim, corrigido
- nenhuma mudanca de regra real de autorizacao foi introduzida: confirmado

## 9. Confirmacao operacional

Confirmado nesta fase:

- nenhum deploy foi executado;
- nenhuma VPS foi acessada;
- nenhum workflow foi executado;
- nenhum merge foi feito;
- `production` nao foi tocada.
