# Fase 9.0 — Frontend Tenant-aware Audit Report

Data: 2026-06-29
Branch local: `phase/9-0-frontend-tenant-audit`
Escopo: auditoria local do frontend do Nexus, sem deploy, sem VPS, sem alteração de workflows e sem merge em `production`.

## 1. Resumo executivo

O frontend já opera com sessão autenticada e vários endpoints protegidos, mas ainda não possui uma camada explícita e centralizada de tenant-awareness no cliente.

Hoje o isolamento entre tenants depende majoritariamente do backend interpretar corretamente o token enviado em `Authorization: Bearer ...`. O frontend quase nunca envia `company_id` de forma explícita, quase não valida coerência entre usuário autenticado e tenant resolvido, e protege rotas apenas pela existência de sessão, não por escopo de tenant.

O único ponto com consciência de tenant mais clara é `Settings`, especialmente no bloco de status do bot, onde aparecem `currentUser.company_id`, `requestedCompanyId` e `resolvedCompanyId`. Fora isso, dashboard, agendamentos, leads, financeiro, galeria e gestão operacional consomem endpoints genéricos e assumem que o backend já fez a filtragem correta.

Conclusão da auditoria: a base atual é viável para a Fase 9.1, mas precisa de uma camada de autenticação/tenant centralizada no frontend antes de qualquer expansão funcional maior.

## 2. Estado atual do login

Arquivos principais:

- `frontend/src/api.js`
- `frontend/src/pages/Login.jsx`
- `frontend/src/App.jsx`

Estado atual:

- O login envia `POST /api/auth/login` com `{ login, password }`.
- Não existe campo `company_id` no formulário de login.
- Em caso de sucesso, o frontend salva `data.token` e `data.user` em `sessionStorage`.
- As chaves usadas ainda são legadas: `whatabotz_token` e `whatabotz_user`.
- Existe uma rotina de migração que lê `whatabotz_token` do `localStorage`, move para `sessionStorage` e remove `whatabotz_user` legado do `localStorage`.
- O frontend redireciona para `/app` apenas verificando se existe um usuário em sessão.

Implicações:

- O login ainda não é tenant-aware no cliente.
- O backend pode até associar o usuário ao tenant correto, mas o frontend não participa ativamente dessa resolução.
- O uso do identificador legado `whatabotz_*` aumenta confusão conceitual e dificulta a limpeza total do histórico VKBot/Whatabotz.

## 3. Como o frontend identifica o usuário autenticado

Identificação atual:

- `getCurrentUser()` lê `whatabotz_user` do `sessionStorage`.
- `getAuthToken()` lê `whatabotz_token` do `sessionStorage`.
- `fetchWithAuth()` injeta `Authorization: Bearer <token>` em praticamente todas as chamadas privadas.
- `App.jsx` usa `getCurrentUser()` para decidir se renderiza `AppShell` ou se redireciona para `/login`.

Observações:

- Não existe `AuthContext`, `TenantContext` ou store central de tenant no frontend.
- Não existe validação explícita de expiração/claims do JWT no cliente.
- Não existe checagem de consistência entre `user.company_id`, tenant da rota e tenant dos dados renderizados.
- As permissões de interface são feitas por `role` em alguns pontos (`admin`, `superadmin`, `manager`, `professional`), mas sem uma abstração central.

## 4. O frontend conhece ou não o `company_id`?

Resposta curta: conhece de forma parcial e inconsistente.

Achados:

- O frontend quase não referencia `company_id`.
- O uso explícito aparece principalmente em `frontend/src/pages/Settings.jsx`.
- `Settings` utiliza `currentUser?.company_id` como fallback para operações do bot.
- O payload de criação/edição de usuário em `Settings` aceita `company_id`, mas o próprio código comenta que isso normalmente deveria ser gerenciado pelo servidor.

Conclusão:

- O frontend conhece `company_id` apenas em pontos pontuais.
- Não existe uma política uniforme para propagar `company_id` em toda navegação, estado, cache ou chamadas API.
- Para a Fase 9.1, o frontend deve passar a tratar `company_id` como atributo de primeira classe da sessão autenticada.

## 5. Rotas protegidas

Arquivo principal:

- `frontend/src/App.jsx`

Estado atual:

- A proteção das rotas privadas é feita com `user ? <AppShell /> : <Navigate to="/login" replace />`.
- Não há guard por tenant, por empresa ativa, por role mínima por rota ou por coerência de escopo.
- Há guards pontuais dentro de páginas:
  - `RegistrationRequests` restringe por `isAdminLike`.
  - `Database` restringe visualmente para `superadmin`.
  - Algumas ações em `Settings` mudam conforme `role`.

Riscos:

- Usuário autenticado entra em qualquer rota privada do painel.
- O frontend não impede que um usuário de uma empresa tente acessar áreas que deveriam ser segregadas por tenant.
- O modelo atual pressupõe que o backend sempre devolverá somente dados do tenant correto.

## 6. Classificação das telas e módulos

### 6.1 Dashboard

Arquivo:

- `frontend/src/pages/Dashboard.jsx`

Chamadas:

- `/api/metrics`
- `/api/bot/status`
- `/api/appointments?limit=12`
- `/api/leads?limit=12`
- `/api/professionals`
- `/api/professionals/queue-status`
- `/api/attendance-queue/today`

Classificação:

- Parcialmente tenant-safe, mas dependente do backend.

Risco:

- O frontend não passa tenant explícito e não faz qualquer validação cruzada do tenant retornado.

### 6.2 Settings

Arquivo:

- `frontend/src/pages/Settings.jsx`

Chamadas:

- `/api/settings`
- `/api/bot/status`
- `/api/bot/qr/refresh`
- `/api/intelligence/*`
- `/api/professionals`
- `/api/services`
- `/api/products`
- `/api/users`

Classificação:

- Tela mais avançada em tenant-awareness, mas ainda incompleta.

Pontos positivos:

- Usa `currentUser?.company_id` no fluxo do bot.
- Diferencia `requestedCompanyId` e `resolvedCompanyId`.
- Já explicita visualmente o conceito de fallback global observacional.

Pontos de atenção:

- O restante da tela continua consumindo dados genéricos.
- `users`, `professionals`, `services` e `products` dependem do backend para isolamento.
- O modal de usuários ainda permite payload com `company_id`, o que precisa de regra clara na 9.1.

### 6.3 Profissionais

Estado atual:

- Não existe página isolada; o módulo está embutido em `Settings`.
- Rotas legadas `/app/professionals` redirecionam para `/app/settings`.

Classificação:

- Dependente do backend para filtragem tenant-safe.

### 6.4 Serviços

Estado atual:

- Não existe página isolada; está embutido em `Settings`.

Classificação:

- Dependente do backend para filtragem tenant-safe.

### 6.5 Produtos

Estado atual:

- Não existe página isolada; está embutido em `Settings`.

Classificação:

- Dependente do backend para filtragem tenant-safe.

### 6.6 Agendamentos

Arquivo:

- `frontend/src/pages/Appointments.jsx`

Chamadas:

- `/api/appointments`
- `/api/appointments/:id/status`
- `/api/appointments/:id`
- `/api/attendance-queue/walk-in`
- `/api/appointments/:id/items`
- `/api/appointments/:id/receipt`
- `/api/products?activeOnly=true`
- `/api/services?activeOnly=true`
- `/api/professionals`

Classificação:

- Dependente do backend para filtragem tenant-safe.

Risco:

- A página mistura listagem, edição, criação e faturamento sem qualquer noção explícita de tenant no cliente.

### 6.7 Financeiro

Arquivo:

- `frontend/src/pages/Finance.jsx`

Chamadas:

- `/api/finance/stats`
- `/api/reports/daily/pdf`
- `/api/reports/daily/send`

Classificação:

- Dependente do backend para filtragem tenant-safe.

Risco:

- É uma área sensível. Qualquer erro de backend pode expor dados financeiros entre empresas, e o frontend hoje não tem nenhuma barreira adicional.

### 6.8 Relatórios

Estado atual:

- Não existe página dedicada.
- `/app/reports` redireciona para `/app/finance`.

Classificação:

- Herdam a criticidade do módulo financeiro.

### 6.9 Mensagens / Leads

Arquivo:

- `frontend/src/pages/Leads.jsx`

Chamadas:

- `/api/leads`
- `/api/leads/:id/hide`
- `/api/leads/export-email`
- `/api/leads/export-pdf`
- `/api/leads/export-csv`
- `/api/export-recipients`

Classificação:

- Dependente do backend para filtragem tenant-safe.

Risco:

- Exportações e listas de destinatários são especialmente sensíveis a vazamento entre tenants.

### 6.10 Galeria

Arquivo:

- `frontend/src/pages/Gallery.jsx`

Chamadas:

- `/api/gallery/cortes`

Classificação:

- Dependente do backend para filtragem tenant-safe.

Risco:

- Como a edição ocorre localmente antes do save, um retorno incorreto do backend pode fazer o usuário editar catálogo de outra empresa sem perceber.

### 6.11 Banco de Dados

Arquivo:

- `frontend/src/pages/Database.jsx`

Chamadas:

- `/api/db/tables`
- `/api/db/tables/:table/columns`
- `/api/db/tables/:table/rows`

Classificação:

- Área administrativa crítica, não tenant-safe por desenho de frontend.

Risco:

- Mesmo com bloqueio visual para não-`superadmin`, a superfície é altamente sensível.
- Deve permanecer fora do fluxo tenant comum e talvez fora da Fase 9.1 pública.

### 6.12 Solicitações de cadastro

Arquivo:

- `frontend/src/pages/RegistrationRequests.jsx`

Chamadas:

- `/api/admin/registration-requests`
- `/api/admin/registration-requests/:id/approve`
- `/api/admin/registration-requests/:id/reject`

Classificação:

- Global-administrativa, não tenant-safe por definição de negócio.

Observação:

- A página já faz gate por role, mas deve continuar separada das áreas tenant normais.

### 6.13 Flows

Arquivo:

- `frontend/src/pages/Flows.jsx`

Estado atual:

- Placeholder sem integração de dados.

Classificação:

- Neutra nesta fase.

## 7. Chamadas API sem tenant explícito

Achado central da auditoria:

- O frontend quase sempre chama endpoints genéricos autenticados.
- O tenant não aparece na rota, no query param nem em um header dedicado na maioria dos casos.
- A segurança atual depende do backend extrair o tenant a partir do token.

Exceções parciais:

- `Settings` envia `companyId` para `/api/bot/qr/refresh`.
- `Settings` também lê `currentUser.company_id` para raciocínio do bot.

Leitura prática:

- Se o backend estiver impecável, o frontend funciona.
- Se houver qualquer regressão de backend, o frontend não possui trilhos próprios para detectar ou bloquear dados de outro tenant.

## 8. Dados mockados, globais e estados compartilhados

### 8.1 Dados mockados / placeholders

- `Flows.jsx` é apenas placeholder visual.
- `LandingPage.jsx` e `Signup.jsx` contêm conteúdo estático institucional sobre a fase multi-tenant.
- Não encontrei mocks de tenant usados para simulação dentro das telas privadas principais.

### 8.2 Estados globais / compartilhados com risco

- Sessão autenticada centralizada apenas em `sessionStorage`, sem camada formal de contexto.
- `soundEnabled` é salvo em `localStorage` de forma global ao navegador, não por tenant.
- `SoundNotification` e `ShadowSec` abrem `EventSource` com token, mas sem namespace adicional de tenant no cliente.
- `Sidebar` carrega logo via `/api/settings` e assume que a resposta já vem tenant-correta.

### 8.3 Estados locais potencialmente enganadores

- `Gallery` edita lista inteira em memória antes de persistir.
- `Appointments` mantém muitos estados locais de manipulação operacional sem identificação visual do tenant ativo.
- `Dashboard` usa refresh periódico e re-renderiza dados sem mostrar empresa corrente.

## 9. Riscos de exposição entre tenants

### Risco alto

- Financeiro e relatórios: dados sensíveis e sem tenant explícito no frontend.
- Leads e exportações: listas, destinatários e exportações podem vazar dados de clientes.
- CRUD de usuários em `Settings`: risco de criação/edição fora do tenant correto se o backend aceitar payload inadequado.
- Database: área crítica com acesso amplo por natureza.

### Risco médio

- Dashboard: métricas, fila e status do bot dependem 100% do backend.
- Appointments: dados operacionais e de cobrança sem tenant explícito no cliente.
- Gallery: catálogo visual e ordenação salvos em bloco inteiro.

### Risco baixo a médio

- Landing e Signup: conteúdo institucional e formulário público, com pouco risco de exposição entre tenants, mas importante para consistência conceitual.

## 10. Referências legadas ao VKBot / Whatabotz

No frontend:

- Persistência de sessão ainda usa `whatabotz_token` e `whatabotz_user`.
- `Appointments.jsx` ainda chama `getLegacyItems`, embora seja mais um nome de compatibilidade do que um vínculo direto com VKBot.
- Textos em `Settings` mencionam explicitamente remoção de runtime legado e evitam `docker start`, o que indica coexistência recente com fluxos antigos.

Na documentação do repositório:

- Permanecem várias referências a `VKBot` em `docs/`.
- Isso não impacta diretamente a execução do frontend, mas reforça a necessidade de limpeza documental planejada.

Conclusão:

- O frontend já caminhou parte da limpeza de legado, mas a camada de autenticação ainda carrega nomenclatura antiga.

## 11. Usuários administrativos por empresa

Estado atual:

- O frontend trabalha com roles como `superadmin`, `manager` e `professional`.
- Não existe uma abstração clara no cliente para "admin desta empresa" versus "admin global".
- `RegistrationRequests` usa `isAdminLike`, que hoje considera `admin` e `superadmin`.
- `Settings` trata permissões de senha e edição de usuários com regras pontuais baseadas em role.

Risco:

- O modelo de roles ainda parece mais global do que tenant-aware.
- A 9.1 deve distinguir claramente:
  - administração global;
  - administração da empresa autenticada;
  - usuários operacionais da empresa;
  - visualização restrita.

## 12. Lacunas principais encontradas

1. O login ainda não aceita nem exige `company_id`.
2. A sessão não tem uma camada de tenant centralizada no frontend.
3. Rotas protegidas verificam só presença de usuário.
4. O tenant atual não é exibido de forma consistente no shell do app.
5. Quase todas as chamadas privadas dependem exclusivamente do backend para filtragem.
6. Há persistência com nomes legados `whatabotz_*`.
7. Não há mecanismos de invalidação/correção se a sessão armazenar usuário de tenant inconsistente.
8. Não há testes de navegação e isolamento entre tenants.

## 13. Plano de implementação da Fase 9.1

### 13.1 Objetivos da 9.1

- Tornar a sessão explicitamente tenant-aware.
- Garantir guardas de rota mínimas por autenticação e escopo.
- Exibir tenant ativo no shell do frontend.
- Reduzir dependência implícita do backend nos fluxos críticos.
- Preparar limpeza segura do legado `whatabotz_*`.

### 13.2 Ordem sugerida

1. Introduzir uma camada central de sessão/tenant no frontend.
2. Evoluir o login para suportar `company_id` ou identificador equivalente definido pelo backend.
3. Criar guardas de rota reutilizáveis:
   - `RequireAuth`
   - `RequireTenant`
   - `RequireRole`
4. Exibir tenant atual no `Sidebar` ou cabeçalho do `AppShell`.
5. Padronizar um helper de request autenticada que conheça tenant.
6. Revisar telas críticas nesta ordem:
   - dashboard
   - settings
   - leads
   - appointments
   - finance
   - gallery
7. Só depois iniciar remoção das chaves legadas `whatabotz_*`.

### 13.3 Mudanças sugeridas no frontend

- Criar um `AuthSessionProvider` ou `TenantSessionProvider`.
- Normalizar o payload do usuário autenticado com campos obrigatórios mínimos:
  - `id`
  - `role`
  - `company_id`
  - `company_name` ou equivalente, se disponível
- Encapsular leitura/escrita de sessão em um único módulo.
- Padronizar o nome de storage para algo do Nexus, com migração assistida do legado.
- Adicionar telemetria/log local para detectar respostas sem coerência de tenant nas telas críticas.

### 13.4 Fora do escopo da 9.1

- Deploy.
- Mudanças em VPS.
- Alteração de workflows.
- Merge em `production`.
- Aplicação do stash estético do `dev-toolkit`.
- Mistura com itens da Fase 8.8.

## 14. Plano de testes

### 14.1 Testes manuais mínimos

1. Login com usuários de empresas diferentes em sessões separadas.
2. Confirmar tenant ativo visível no shell.
3. Navegar por dashboard, settings, leads, appointments e finance com cada tenant.
4. Confirmar que listas, métricas, exportações e bot status mudam conforme a empresa autenticada.
5. Validar que `superadmin` e administradores por empresa não enxergam a mesma superfície.
6. Validar logout e troca de conta sem reaproveitamento indevido de dados.
7. Validar refresh de página com sessão persistida.
8. Validar SSE/notificações após troca de tenant.

### 14.2 Testes de regressão prioritários

1. Aprovação de solicitações de cadastro continua funcionando.
2. Settings continua carregando logo e status do bot.
3. CRUD de profissionais, serviços, produtos e usuários continua íntegro.
4. Exportações de leads e relatórios continuam operacionais.

### 14.3 Testes automatizados recomendados

- Testes unitários do módulo de sessão.
- Testes de integração das guards de rota.
- Testes E2E de troca de tenant e isolamento visual mínimo.

## 15. Plano de rollback

Como a Fase 9.0 é apenas auditoria e documentação, o rollback é trivial:

1. Reverter apenas o commit do relatório, se necessário.
2. Manter a branch `phase/9-0-frontend-tenant-audit` isolada.
3. Não promover nenhuma mudança funcional desta fase para `production`.

Para a futura 9.1, o plano de rollback sugerido é:

1. Manter a migração de storage reversível.
2. Introduzir guards e provider por commits pequenos.
3. Evitar alterar múltiplos módulos críticos no mesmo commit.
4. Preservar compatibilidade temporária com payload legado até estabilização.

## 16. Critério de conclusão da 9.0

Checklist desta auditoria:

- Frontend auditado: sim.
- Telas críticas classificadas: sim.
- Riscos tenant-aware documentados: sim.
- Plano claro para a Fase 9.1: sim.
- Nenhum deploy executado: sim.

## 17. Recomendação final

Seguir para a Fase 9.1 com foco em infraestrutura de sessão e guards, não em redesign de telas.

Se a equipe tentar começar por mudanças pontuais em dashboard ou settings sem antes centralizar `company_id` e autorização por tenant, o frontend continuará funcional, mas estruturalmente frágil contra regressões de isolamento.
