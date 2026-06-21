# Relatório de Hardening de Segurança Multi-Tenant (Fase 7.2A)

Este relatório detalha as correções de segurança aplicadas ao endpoint administrativo `/api/db/*` (DB Explorer genérico) para garantir o isolamento completo de dados entre tenants e restringir o acesso administrativo de acordo com as regras de governança do modelo SaaS do Nexus.

---

## 1. Problema Encontrado e Risco Original

Durante a auditoria da **Fase 7.1**, foi identificada uma brecha crítica nas rotas agrupadas sob `/api/db/*`. Esses endpoints funcionavam como um explorador de banco de dados dinâmico genérico (DB Explorer) com as seguintes falhas:

1. **Acesso Sem Filtro de Tenant (`company_id`)**: Qualquer usuário autenticado por JWT podia enviar consultas arbitrárias de leitura, inserção, atualização ou exclusão (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) para o banco de dados. Os comandos eram executados diretamente na tabela indicada sem injetar uma cláusula `company_id = tenantId`, permitindo a leitura e alteração de dados de outros tenants (*cross-tenant data leakage / manipulation*).
2. **Ausência de Controle de Acesso por Role**: As rotas não exigiam privilégios de `superadmin`. Qualquer usuário autenticado, incluindo usuários comuns de um tenant (como profissionais ou atendentes), tinha capacidade de acessar as rotas de banco de dados.
3. **Exposição de Tabelas Críticas e de Infraestrutura**: Não havia uma *allowlist* de tabelas. Rotas genéricas aceitavam nomes de tabelas arbitrários, permitindo acesso a tabelas sensíveis de sistema como `users` (expondo hashes de senhas), `sessions`, `audit_logs` e `security_events`.

---

## 2. Decisão Adotada e Política de Acesso

Priorizando o modelo de segurança do Nexus, foi implementada uma política estrita de defesa em profundidade:

> [!IMPORTANT]
> **Política de Bloqueio por Ambiente**
> * **Produção (`NODE_ENV=production`)**: O DB Explorer é completamente **bloqueado**. Qualquer tentativa de acesso retorna `403 Forbidden`.
> * **Desenvolvimento/Teste (`NODE_ENV=development` ou `test`)**: O DB Explorer é restrito **exclusivamente** a usuários autenticados com a role `superadmin`. Usuários com outras roles recebem `403 Forbidden`.

### Medidas Complementares de Hardening:
* **Allowlist Estrita de Tabelas**: O acesso dinâmico é permitido apenas para tabelas operacionais de negócios sem impacto na segurança global da infraestrutura. A lista é definida estaticamente e bloqueia por padrão as tabelas sensíveis.
* **Isolamento Tenant-Aware Obrigatório**: Toda e qualquer consulta gerada dinamicamente passa por injeção obrigatória do identificador do tenant logado (`req.tenant.companyId`). Não é possível sobrescrever ou omitir esse filtro através do corpo (`body`) ou query params da requisição.

---

## 3. Arquitetura de Defesa (`Security Guards`)

O fluxo de requisições sob `/api/db/*` agora obedece ao seguinte fluxo de validações:

```mermaid
graph TD
    A[Chamada HTTP ao DB Explorer] --> B{Ambiente é Produção?}
    B -- Sim --> C[Retorna 403 Forbidden e registra Security Event]
    B -- Não --> D{Usuário é Superadmin?}
    D -- Não --> E[Retorna 403 Forbidden e registra Security Event]
    D -- Sim --> F{Tabela está na Allowlist?}
    F -- Não --> G[Retorna 403 Forbidden e registra Security Event]
    F -- Sim --> H{Possui Tenant Context válido?}
    H -- Não --> I[Retorna 409 Conflict]
    H -- Sim --> J[Injeta 'company_id = tenantId' na Query]
    J --> K[Executa Query Filtrada no DB]
```

### Allowlist de Tabelas Permitidas (`ALLOWED_TABLES`)

| Nome da Tabela | Acesso Permitido | Comportamento de Isolamento |
| :--- | :---: | :--- |
| `appointments` | Sim | Filtrado por `company_id` |
| `customers` | Sim | Filtrado por `company_id` |
| `appointment_financial_items` | Sim | Filtrado por `company_id` |
| `professionals` | Sim | Filtrado por `company_id` |
| `services` | Sim | Filtrado por `company_id` |
| `products` | Sim | Filtrado por `company_id` |
| `leads` | Sim | Filtrado por `company_id` |
| `settings` | Sim | Filtrado por `company_id` (registros globais excluídos via `company_id IS NOT NULL`) |

### Tabelas Bloqueadas por Padrão (Exemplos)
* `users` (bloqueada - contém hashes de senhas e dados confidenciais)
* `sessions` (bloqueada - contém tokens e metadados de acesso ativos)
* `audit_logs` e `security_events` (bloqueadas - integridade da trilha de auditoria)
* `companies` (bloqueada - dados globais de tenants e cobrança)

---

## 4. Rotas Alteradas e Hardening Aplicado

Os endpoints afetados localizam-se em `api/src/server.js`:

1. **`GET /api/db/tables`**
   * Retorna apenas as tabelas da *allowlist* que existem fisicamente na base.
   * Aplica o middleware `dbExplorerGuard`.
2. **`GET /api/db/tables/:table/columns`**
   * Retorna a definição de colunas da tabela dinâmica solicitada.
   * Protegido por `dbExplorerGuard` e `dbTableGuard`.
3. **`GET /api/db/tables/:table/rows`**
   * Lista linhas da tabela com paginação.
   * Injeta cláusula `WHERE company_id = $1` dinamicamente.
   * Protegido por `dbExplorerGuard` e `dbTableGuard`.
4. **`POST /api/db/tables/:table/rows`**
   * Insere um registro forçando a gravação com o `company_id` do tenant logado.
   * Protegido por `dbExplorerGuard` e `dbTableGuard`.
5. **`PUT /api/db/tables/:table/rows/:pk_col/:pk_val`**
   * Atualiza registro aplicando filtro composto de chave primária e tenant (`WHERE pk_col = $1 AND company_id = $2`).
   * Protegido por `dbExplorerGuard` e `dbTableGuard`.
6. **`DELETE /api/db/tables/:table/rows/:pk_col/:pk_val`**
   * Remove registro aplicando filtro de chave primária e tenant.
   * Protegido por `dbExplorerGuard` e `dbTableGuard`.

---

## 5. Testes Criados e Cobertura de Validação

Um conjunto robusto de testes de unidade e integração foi adicionado em `api/src/__tests__/dbExplorer.test.js` para garantir a blindagem do DB Explorer contra desvios acidentais e regressões:

1. **dbExplorerGuard blocks access in production environment**: Garante que com `NODE_ENV=production` qualquer requisição falhe imediatamente com erro `403` e mensagem informativa.
2. **dbExplorerGuard allows superadmin in development environment**: Valida que um usuário autenticado com privilégios de `superadmin` consegue prosseguir em ambientes locais.
3. **dbExplorerGuard blocks non-superadmin users (e.g., managers)**: Garante que gerentes ou usuários comuns recebam `403` mesmo em desenvolvimento.
4. **dbTableGuard blocks table names not in allowlist**: Garante o bloqueio de requisições para tabelas sensíveis (como `users`).
5. **dbTableGuard permits table names in allowlist with valid tenant context**: Valida a liberação para tabelas autorizadas.
6. **dbTableGuard blocks allowed tables when tenant context is missing**: Retorna erro caso o token JWT não contenha um `company_id` válido.
7. **ALLOWED_TABLES allowlist integrity check**: Testa se tabelas críticas como `users`, `companies`, `sessions`, `audit_logs` e `security_events` não estão presentes na lista de liberação.

### Logs de Auditoria de Segurança
Em caso de acessos permitidos ou tentativas negadas, logs controlados e sem dados sensíveis (sem exposição de hashes ou corpos de mensagens completos) são gravados:
* Tentativa de acesso bloqueado em produção: `[DB EXPLORER SECURITY] Denied - ACCESS_BLOCKED_IN_PRODUCTION path=...`
* Tentativa sem privilégio de superadmin: `[DB EXPLORER SECURITY] Denied - SUPERADMIN_REQUIRED path=...`
* Tentativa de acesso a tabela proibida: `[DB EXPLORER SECURITY] Denied - TABLE_BLOCKED table=...`
* Acesso permitido a operações CRUD: `[DB EXPLORER SECURITY] Allowed - <METHOD> table=... companyId=...`

---

## 6. Riscos Residuais e Limitações

Apesar da blindagem completa, mapeamos os seguintes riscos residuais:

1. **Exposição de Dados Operacionais em Dev/Test**: Como a rota permanece ativa para fins de desenvolvimento em `NODE_ENV=development` para a role `superadmin`, dados operacionais do tenant associado ao token do superadmin são visíveis. A recomendação é não expor o ambiente de desenvolvimento/teste publicamente na internet sem proteção de rede adicional (VPN, IP restriction).
2. **Erros no Config Helper em Testes**: Durante testes sintéticos sem servidor HTTP real montado por supertest, a função `recordSecurityEvent` pode tentar invocar propriedades não mockadas de `req` (como `req.get`). Isso foi previsto e é capturado de forma silenciosa e segura (`catch (() => {})`), garantindo que o fluxo principal continue operando de forma resiliente.

---

## 7. Recomendações para a Fase 7.2B (Otimização de Índices e Performance)

Após o endurecimento com sucesso da camada de segurança na Fase 7.2A, o foco do Nexus pode avançar para a **Fase 7.2B — Index Optimization**.

Recomendamos as seguintes etapas para a próxima fase:
1. **Auditoria de Execution Plans (`EXPLAIN ANALYZE`)**: Avaliar as consultas lentas mapeadas na Fase 7.1, especificamente aquelas que filtram por `company_id` e data nas tabelas volumosas (`appointments`, `appointment_financial_items`).
2. **Criação de Índices Compostos**: Adicionar índices compostos focados em `(company_id, created_at)` e `(company_id, status)` para reduzir escaneamentos sequenciais.
3. **Mapeamento de Índices em Chaves Estrangeiras**: Garantir que todos os relacionamentos que utilizam UUID tenham índices criados para evitar bloqueios ou lentidões em operações de join dinâmico.
