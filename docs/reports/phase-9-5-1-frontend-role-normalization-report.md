# Fase 9.5.1 — Frontend Role Normalization Report

Data: 2026-06-29
Branch local: `phase/9-5-1-frontend-role-normalization`
Escopo: normalizar no frontend a leitura visual dos papéis de usuário, sem deploy, sem VPS, sem workflows e sem merge em `production`.

## 1. Objetivo

Criar uma camada central no frontend para interpretar roles legadas e convertê-las em papéis canônicos de interface, reduzindo checks espalhados e inconsistentes como:

- `admin`
- `superadmin`
- `manager`
- `professional`
- `isAdminLike`
- comparações manuais por string

## 2. Achado herdado da 9.5.0

A auditoria da 9.5.0 mostrou que:

- o backend de login principal aceita usuários ativos cujo role não seja `professional`;
- o frontend tratava permissões visuais de forma inconsistente;
- `manager` aparecia com peso administrativo em `Settings`, mas não estava alinhado ao helper `isAdminLike`;
- telas diferentes interpretavam `admin`, `manager` e `superadmin` de formas diferentes.

## 3. Papéis canônicos adotados

Camada visual canônica criada no frontend:

- `superadmin`
- `company_admin`
- `staff`
- `viewer`
- `blocked_panel_user`

Esses papéis são visuais e não substituem a autorização do backend.

## 4. Mapeamento de roles legadas

Normalização inicial implementada em `frontend/src/auth/roles.js`:

- `superadmin` -> `superadmin`
- `admin` -> `company_admin`
- `manager` -> `company_admin`
- `staff` -> `staff`
- `viewer` -> `viewer`
- `professional` -> `blocked_panel_user`
- role desconhecida -> `blocked_panel_user`

## 5. Decisão temporária sobre `manager`

Decisão adotada:

- `manager` foi tratado temporariamente como `company_admin`.

Motivo:

- hoje o próprio frontend já concede a `manager` poderes administrativos relevantes em `Settings`;
- a auditoria mostrou que tratar `manager` como operador simples quebraria compatibilidade visual imediata;
- a semântica definitiva deve ser consolidada depois também no backend e na política do produto.

## 6. Funções utilitárias criadas

Arquivo criado:

- `frontend/src/auth/roles.js`

Funções adicionadas:

- `normalizeRole(role)`
- `getUserRole(user)`
- `isSuperAdmin(user)`
- `isCompanyAdmin(user)`
- `isAdminLike(user)`
- `canAccessAdminPanel(user)`
- `canManageSettings(user)`
- `canViewDashboard(user)`
- `canManageUsers(user)`
- `canManageUserPassword(requester, targetUser)`
- `canManageUserRecord(requester, targetUser)`

## 7. Arquivos alterados

- `frontend/src/auth/roles.js`
- `frontend/src/api.js`
- `frontend/src/components/Sidebar.jsx`
- `frontend/src/pages/RegistrationRequests.jsx`
- `frontend/src/pages/Database.jsx`
- `frontend/src/pages/Settings.jsx`
- `docs/reports/phase-9-5-1-frontend-role-normalization-report.md`

## 8. Como a normalização foi aplicada

### `api.js`

- o helper antigo `isAdminLike` passou a delegar para `roles.js`

### `Sidebar.jsx`

- o menu de solicitações administrativas passou a usar `canAccessAdminPanel`
- o papel exibido no card do usuário passou a usar `getUserRole(user)`

### `RegistrationRequests.jsx`

- o gate visual passou a usar `canAccessAdminPanel`
- a role exibida ao usuário passou a usar o papel canônico

### `Database.jsx`

- o bloqueio visual da área passou a usar `isSuperAdmin`
- o acesso continua visualmente restrito ao superadmin

### `Settings.jsx`

- o módulo de usuários passou a usar helpers centrais para:
  - interpretar papel do usuário
  - permitir/impedir alteração de senha
  - permitir/impedir edição visual de usuário
  - permitir/impedir remoção visual de usuário
- o badge de role exibido nos cards de usuário passou a usar o papel canônico
- o botão de criação de novo usuário passou a respeitar `canManageSettings`

## 9. Redução de checagens dispersas

Resultado das buscas após a implementação:

- comparações diretas de role por `===` foram reduzidas a praticamente só a própria camada central em `roles.js`
- o restante que permaneceu está ligado a:
  - valores de formulário legados
  - textos de compatibilidade
  - modelagem operacional que ainda depende de dados brutos do backend

Pontos remanescentes de `manager` fora da camada central:

- opções de formulário em `Settings`
- valor default de role para criação de usuário
- texto de compatibilidade documentado

Esses itens foram mantidos por compatibilidade e não por falta de normalização.

## 10. Limites de segurança visual

Esta fase não transforma frontend em fonte de segurança.

Continua valendo:

- o frontend apenas interpreta papéis para UX e prevenção de ações acidentais;
- a autorização final permanece no backend tenant-safe;
- esconder botão não substitui validação do endpoint;
- uma role canônica visual não é um ACL real do sistema.

## 11. Testes e validações

Buscas executadas:

- `grep -R "role ===" -n frontend/src`
- `grep -R "role ==" -n frontend/src`
- `grep -R "includes(.*role" -n frontend/src`
- `grep -R "manager" -n frontend/src`

Resultado:

- comparações diretas de role foram reduzidas e centralizadas;
- `manager` passou a ser tratado principalmente em `roles.js`;
- usos remanescentes de `manager` estão ligados a compatibilidade de formulário/texto.

Build executado:

```bash
docker compose build frontend
```

Resultado:

- build concluído com sucesso;
- `vite build` passou;
- warning conhecido de chunk grande, sem falha de compilação.

## 12. Rollback

Rollback sugerido:

1. Reverter `frontend/src/auth/roles.js`.
2. Reverter os consumidores migrados.
3. Reverter este relatório.

Como a 9.5.1 não altera backend, deploy, VPS ou workflows, o rollback permanece local e simples.

## 13. Resultado da fase

Checklist da 9.5.1:

- camada central de normalização de roles: sim
- decisão explícita de compatibilidade para `manager`: sim
- helpers visuais usando papéis canônicos: sim
- limites de segurança visual documentados: sim
- build do frontend passou: sim
- relatório versionado: sim
- nenhum deploy, VPS, workflow ou merge em `production`: sim
