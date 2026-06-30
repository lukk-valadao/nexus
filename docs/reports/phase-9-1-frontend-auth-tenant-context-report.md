# Fase 9.1 — Frontend Auth Tenant Context Report

Data: 2026-06-29
Branch local: `phase/9-1-frontend-auth-tenant-context`
Escopo: centralização da sessão autenticada tenant-aware no frontend, sem deploy, sem VPS, sem alteração de workflows e sem merge em `production`.

## 1. Objetivo

Criar uma fonte central de sessão autenticada no frontend com tenant obrigatório, reduzindo a dependência de checagens dispersas em `sessionStorage` e removendo o uso operacional direto das chaves legadas `whatabotz_*`.

## 2. Arquivos alterados

- `frontend/src/api.js`
- `frontend/src/main.jsx`
- `frontend/src/App.jsx`
- `frontend/src/pages/Login.jsx`
- `frontend/src/auth/session.js`
- `frontend/src/auth/AuthContext.jsx`
- `docs/reports/phase-9-1-frontend-auth-tenant-context-report.md`

## 3. Modelo de sessão adotado

Modelo lógico usado no frontend:

```ts
type AuthSession = {
  token: string;
  user: {
    companyId: string;
    company_id?: string;
    id?: string;
    name?: string;
    email?: string;
    role?: string;
  };
  companyId: string;
};
```

Regras aplicadas:

- `token` é obrigatório.
- `companyId` é obrigatório.
- `user.companyId` é obrigatório.
- Se o backend devolver `company_id`, o frontend normaliza para `companyId` e preserva compatibilidade com `company_id`.
- Se a resposta autenticada vier sem `companyId`, a sessão é considerada inválida.

## 4. Chaves de storage antigas e novas

Novas chaves:

- `nexus_auth_token`
- `nexus_auth_user`
- `nexus_company_id`

Chaves legadas tratadas por migração temporária:

- `whatabotz_token`
- `whatabotz_user`
- `whatabotz_company_id`

Comportamento adotado:

- O frontend tenta hidratar primeiro as chaves novas.
- Se não houver sessão nova válida, tenta migrar a sessão legada.
- Ao persistir uma sessão válida, grava nas chaves `nexus_*`.
- No logout e na invalidação, limpa chaves novas e legadas.

## 5. Comportamento de login

Estado final:

- `Login.jsx` passou a usar `useAuth().login`.
- `AuthProvider` executa a autenticação via `performLoginRequest`.
- A resposta do backend é normalizada para `AuthSession`.
- Se `companyId` estiver ausente, o login falha com erro explícito de sessão inválida.
- Se a sessão for válida, o frontend persiste as novas chaves `nexus_*`.

## 6. Comportamento de logout

Estado final:

- O logout limpa:
  - `nexus_auth_token`
  - `nexus_auth_user`
  - `nexus_company_id`
  - `whatabotz_token`
  - `whatabotz_user`
  - `whatabotz_company_id`
- Depois da limpeza, o frontend redireciona para `/login`.

## 7. Comportamento da rota protegida

Estado final:

- As rotas privadas agora passam por `AuthGate`.
- O gate espera a hidratação da sessão terminar.
- A sessão só é aceita se houver:
  - autenticação válida;
  - `companyId`;
  - usuário normalizado com `companyId`.
- Sem isso, o usuário é redirecionado para `/login`.

Complementos:

- `GuestGate` impede que usuário já autenticado com sessão tenant-aware válida veja `/login` ou `/signup`.
- `LegacyAppRedirect` também passou a respeitar o estado central de autenticação.

## 8. Comportamento de hidratação e invalidação

Sessão central:

- `AuthProvider` hidrata a sessão na inicialização do app.
- O provider expõe:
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

Invalidação:

- `fetchWithAuth` continua anexando `Authorization: Bearer ...`.
- Em `401` ou `403`, a sessão é limpa e o usuário é redirecionado para `/login`.

## 9. Riscos residuais

1. As telas de negócio ainda dependem do backend para filtrar tenant corretamente.
2. O frontend ainda não exibe o tenant ativo no shell de forma consistente.
3. A maior parte das páginas ainda consome `getCurrentUser()` e helpers compatíveis, não diretamente o contexto.
4. Se existirem usuários válidos no backend sem `company_id`, agora eles serão bloqueados no frontend até o payload ser ajustado.
5. O stream SSE ainda usa apenas token no cliente; a revisão profunda disso fica para subfases posteriores.

## 10. Testes executados

Validação realizada:

- Revisão estrutural do fluxo de autenticação e rotas.
- Verificação de que o uso operacional direto de `whatabotz_*` saiu de `api.js` e foi isolado apenas para migração temporária em `frontend/src/auth/session.js`.
- Build do frontend executado com sucesso via `docker compose build frontend`.

Resultado do build:

- `vite build` concluído com sucesso dentro da imagem Docker do frontend.
- O build emitiu apenas warning de chunk grande após minificação, sem falhar a compilação.

Validações manuais ainda recomendadas:

1. Login com usuário válido.
2. Confirmar gravação de `nexus_auth_token`, `nexus_auth_user` e `nexus_company_id`.
3. Recarregar a página e confirmar sessão preservada.
4. Remover `nexus_company_id` e validar retorno ao login após nova hidratação.
5. Executar logout e confirmar limpeza das chaves novas e legadas.
6. Confirmar bloqueio de rotas privadas sem sessão tenant-aware válida.

## 11. Rollback

Rollback sugerido desta fase:

1. Reverter os arquivos de `frontend/src/auth/`.
2. Reverter os ajustes em `api.js`, `main.jsx`, `App.jsx` e `Login.jsx`.
3. Preservar a branch `phase/9-1-frontend-auth-tenant-context` isolada até validação local completa.

## 12. Resultado da fase

Checklist da 9.1 nesta implementação:

- Fonte central de sessão autenticada: sim.
- `companyId` obrigatório na sessão frontend: sim.
- Rotas protegidas exigem sessão tenant-aware: sim.
- Logout limpa chaves novas e legadas: sim.
- Uso operacional direto de `whatabotz_*` removido do fluxo principal: sim.
- Build do frontend executado: sim, via `docker compose build frontend`.
- Relatório da fase criado: sim.
- Nenhum deploy executado: sim.
