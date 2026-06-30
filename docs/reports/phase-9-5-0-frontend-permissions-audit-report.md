# Fase 9.5.0 — Frontend Permissions Audit Report

Data: 2026-06-29
Branch local: `phase/9-5-0-frontend-permissions-audit`
Escopo: auditoria local do modelo atual de usuários administrativos, roles e permissões visuais no frontend, sem deploy, sem VPS, sem workflows e sem merge em `production`.

## 1. Objetivo

Documentar como o frontend representa hoje o usuário autenticado, quais campos realmente estão disponíveis na sessão, quais telas já usam checagens visuais por role e onde existem riscos por depender apenas de bloqueio visual.

Esta fase não implementa novos bloqueios. Ela prepara a Fase 9.5.1.

## 2. Estado atual do usuário autenticado

### No backend de login principal

Rota auditada:

- `api/src/server.js` em `POST /api/auth/login`

Campos retornados no login:

```json
{
  "token": "...",
  "user": {
    "id": "...",
    "name": "...",
    "email": "...",
    "role": "...",
    "company_id": "..."
  },
  "tenant": {
    "companyId": "...",
    "source": "jwt",
    "isInternal": false,
    "scopes": []
  },
  "expiresIn": "8h"
}
```

Regras relevantes:

- o login bloqueia `professional`;
- o login aceita usuários ativos cujo role seja diferente de `professional`;
- o login falha se `company_id` estiver ausente;
- o token JWT é emitido com `id`, `email`, `name`, `role` e `company_id`.

### No token JWT

Origem:

- `api/src/middleware/tenantContext.js`
- `buildDashboardTokenPayload(user)`

Payload assinado:

- `id`
- `email`
- `name`
- `role`
- `company_id`

### No frontend

Arquivos auditados:

- `frontend/src/auth/session.js`
- `frontend/src/auth/AuthContext.jsx`

O frontend normaliza a sessão para:

- `token`
- `user`
- `companyId`
- estados:
  - `isAuthenticated`
  - `isLoading`
  - `isInvalid`

`AuthContext` expõe:

- `isAuthenticated`
- `isLoading`
- `isInvalid`
- `token`
- `user`
- `companyId`
- `session`
- `login`
- `logout`
- `refreshSession`
- `invalidateSession`

## 3. Campos disponíveis no AuthContext

Hoje, o `AuthContext` garante explicitamente:

- `companyId` como obrigatório para sessão válida;
- `user.role` quando vier do backend;
- `user.id`
- `user.name`
- `user.email`
- `user.companyId`
- compatibilidade com `user.company_id`.

Campos que não estão centralizados de forma explícita:

- nome da empresa;
- tipo formal de permissão por tela;
- escopos de autorização de interface;
- separação explícita entre admin global e admin do tenant.

## 4. Papéis encontrados hoje

Papéis observados no backend/frontend:

- `superadmin`
- `admin`
- `manager`
- `professional`
- `barbeiro` aparece como role funcional de profissional em `professionals`, não como role principal de autenticação do painel

### Inconsistências atuais

1. O backend de login principal aceita qualquer role diferente de `professional`, então `manager` entra normalmente.
2. O helper `isAdminLike` do frontend considera apenas:
   - `admin`
   - `superadmin`
3. Em `Settings`, várias permissões visuais relevantes usam `manager` e `superadmin`, não `admin`.
4. Em `RegistrationRequests`, a UI fala em `admin` e `superadmin`, mas o fluxo global de produto e a área de gestão já tratam `manager` como papel importante no tenant.

Conclusão:

- o modelo de roles existe, mas está semanticamente inconsistente entre backend e frontend.

## 5. Telas administrativas existentes

### 5.1 Área de solicitações de cadastro

Arquivo:

- `frontend/src/pages/RegistrationRequests.jsx`

Estado:

- rota dedicada em `/app/admin/registration-requests`
- visibilidade lateral controlada por `isAdminLike(user)`
- acesso visual bloqueado para quem não for `admin` ou `superadmin`

Risco:

- o gate visual não substitui a validação backend da rota `/api/admin/registration-requests`

### 5.2 Database Explorer

Arquivo:

- `frontend/src/pages/Database.jsx`

Estado:

- tela visualmente restrita a `superadmin`
- o componente mostra lock/modal para não autorizados

Risco:

- é uma superfície altamente sensível;
- qualquer erro de validação no backend seria crítico.

### 5.3 Gestão de usuários dentro de Settings

Arquivo:

- `frontend/src/pages/Settings.jsx`

Estado:

- existe CRUD de usuários
- existe alteração de senha
- existe remoção de acesso
- existe proteção visual baseada em role

Regras atuais observadas:

- `superadmin` pode alterar senha de qualquer alvo
- `manager` pode alterar senha de `professional` e `manager`
- UI impede remover o último `superadmin`

Risco:

- é a principal área de administração por empresa hoje no frontend;
- a lógica visual está forte, mas a segurança real precisa continuar 100% no backend.

## 6. Ações sensíveis no frontend

### Alta criticidade

- aprovar ou rejeitar solicitações de cadastro
- explorar banco de dados
- criar, editar e remover usuários
- alterar senha de usuários
- remover acesso de usuários
- editar branding e settings operacionais
- acionar operações do bot e QR refresh

### Média criticidade

- editar profissionais
- editar serviços
- editar produtos
- editar galeria
- alterar inteligência/fallbacks

### Baixa a média criticidade

- dashboard
- visualização de leads
- visualização de agenda
- visualização de métricas

Observação:

- baixa criticidade aqui não significa baixo risco de dado;
- significa que hoje a ação parece mais de leitura do que de administração estrutural.

## 7. Classificação inicial das telas

### Dashboard

- papel mínimo sugerido: `viewer`
- risco atual: dados de leitura dependem do backend tenant-safe

### Settings

- papel mínimo sugerido: `company_admin`
- subáreas internas podem exigir níveis diferentes

### Profissionais

- hoje dentro de `Settings`
- papel mínimo sugerido: `company_admin`

### Serviços

- hoje dentro de `Settings`
- papel mínimo sugerido: `company_admin`

### Produtos

- hoje dentro de `Settings`
- papel mínimo sugerido: `company_admin`

### Agendamentos

- papel mínimo sugerido: `staff`

### Financeiro

- papel mínimo sugerido: `viewer` ou `company_admin`, dependendo da política final

### Relatórios

- hoje redirecionados para financeiro
- papel mínimo sugerido: `viewer`

### Leads

- papel mínimo sugerido: `staff`

### Galeria

- papel mínimo sugerido: `company_admin`

### Usuários

- hoje dentro de `Settings`
- papel mínimo sugerido: `company_admin`

### Bot / Status / QR

- papel mínimo sugerido: `company_admin`
- fallback global observacional deve continuar excepcional e muito bem delimitado

### Área de superadmin

- `Database`
- `RegistrationRequests`
- operações globais do SaaS

papel mínimo sugerido:

- `superadmin`

## 8. Riscos de permissão apenas visual

1. A UI já esconde ou bloqueia ações, mas isso não pode ser interpretado como segurança real.
2. Há inconsistência entre `admin`, `manager` e `superadmin`, o que pode gerar comportamento visual divergente entre telas.
3. O helper `isAdminLike` do frontend está mais estreito que o backend de login, o que pode ocultar ações de usuários que ainda conseguem autenticar no painel.
4. `Settings` concentra muitas ações sensíveis e ainda mistura diferentes níveis de permissão no mesmo componente.
5. O Database Explorer é corretamente tratado como extremo, mas segue exigindo defesa rígida do backend.

## 9. Proposta de papéis mínimos para a próxima fase

Proposta sugerida para evolução, sem implementar ainda:

- `superadmin`
- `company_admin`
- `staff`
- `viewer`

Interpretação inicial:

- `superadmin`: administração global do SaaS
- `company_admin`: administração da empresa/tenant
- `staff`: operação limitada da empresa
- `viewer`: leitura e relatórios

Mapeamento sugerido a partir do estado atual:

- `superadmin` atual -> `superadmin`
- `manager` atual -> provável base de `company_admin`
- `admin` atual -> precisa ser reavaliado; hoje aparece em partes do frontend e backend, mas semanticamente concorre com `manager`
- `professional` atual -> provável base de `staff`

## 10. Proposta para a Fase 9.5.1

### Objetivo da 9.5.1

Padronizar as permissões visuais do frontend sem alterar a segurança do backend.

### Passos sugeridos

1. Criar helpers de papel centralizados no frontend, por exemplo:
   - `isSuperAdmin`
   - `isCompanyAdmin`
   - `canManageUsers`
   - `canViewFinance`
   - `canManageBot`
2. Parar de espalhar checks ad hoc de `currentUser.role === ...`.
3. Revisar `isAdminLike` para alinhar com o modelo decidido.
4. Mapear por tela o papel mínimo esperado.
5. Ajustar visibilidade de botões, links e ações sensíveis.
6. Manter toda decisão final de autorização validada também pelo backend.

## 11. Plano de testes

### Testes manuais

1. Login com usuário `superadmin`.
2. Login com usuário `manager`.
3. Login com usuário `admin`, se existir no ambiente.
4. Confirmar quais menus aparecem para cada role.
5. Confirmar comportamento de:
   - `RegistrationRequests`
   - `Database`
   - gestão de usuários em `Settings`
   - alteração de senha
6. Confirmar que bloquear a UI não substitui o backend:
   - tentar chamar endpoints sensíveis com perfil inadequado

### Testes automatizados sugeridos

1. Testes unitários para helpers de permissionamento visual.
2. Testes de integração de telas com renderização condicional por role.
3. Testes de backend já existentes devem continuar como fonte da segurança real.

## 12. Rollback

Como a 9.5.0 é apenas auditoria documental, rollback é trivial:

1. Reverter apenas o arquivo do relatório.
2. Manter a branch de auditoria isolada.

## 13. Conclusão da auditoria

O modelo atual já possui `role` e `company_id`, mas ainda não possui uma política visual única de permissões no frontend.

O principal problema não é ausência total de role, e sim:

- inconsistência semântica entre `admin` e `manager`;
- checks espalhados e heterogêneos;
- mistura de administração global com administração por tenant em alguns fluxos;
- dependência de bloqueio visual sem camada central de policy UI.

Isso deixa a base pronta para a Fase 9.5.1, que deve consolidar helpers de permissão visual por papel e por contexto de tenant, sem mexer na segurança final do backend.
