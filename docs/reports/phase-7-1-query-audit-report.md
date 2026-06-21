# Relatório de Auditoria de Consultas & Preparação de Escalabilidade (Fase 7.1)

## 1. Resumo Executivo

Este relatório apresenta o inventário completo, a análise de desempenho e a auditoria de isolamento por tenant das consultas de banco de dados do **Nexus**. O objetivo principal desta fase foi mapear gargalos reais e oportunidades de otimização de leitura, visando a futuras arquiteturas com Read Replicas e suporte de multi-tenant em larga escala. 

### Principais Conclusões:
1. **Ausência Crítica de Índices para Tenant-Isolation (`company_id`)**: Diversas tabelas transacionais críticas (como [appointments](file:///home/shadows/Dev-Project/_Bots_/nexus/api/migrations/20260615000000_initial_baseline.js), `professionals`, `services`, `products` e `leads`) possuem a coluna `company_id` mas **não têm índices que comecem com ela**. Isso força o PostgreSQL a realizar varreduras sequenciais (`Seq Scan`) para quase todas as listagens do Dashboard e do Bot em ambientes multi-tenant populados.
2. **Consultas de Estatísticas Altamente Custosas**: O cálculo financeiro de fallback (`getFinanceStats`) executa uma árvore complexa de Common Table Expressions (CTEs) e varre tabelas transacionais inteiras sem índices de tenant adequados.
3. **Falha de Isolamento Crítica no DB Explorer**: O middleware de rotas `/api/db/` permite acesso completo CRUD administrativo (leitura/escrita/deleção) sem filtragem de `company_id` ou verificação de permissão de `superadmin` para qualquer usuário autenticado por JWT.
4. **Anti-pattern de Otimização na Trilha de Segurança**: O uso de cláusulas `WHERE ($1::uuid IS NULL OR company_id = $1)` impede o otimizador do Postgres de empregar indexações diretas de forma consistente.

---

## 2. Inventário de Consultas

As consultas do Nexus dividem-se em quatro grupos principais com diferentes perfis de carga e padrões de acesso:

```mermaid
graph TD
    A[Nexus App] --> B(Dashboard Admin)
    A --> C(WhatsApp Bot)
    A --> D(Relatórios)
    A --> E(Administração & Segurança)
    
    B -->|Métricas/Faturamento| F[(Redis Cache / Postgres fallback)]
    C -->|Agendamentos/Sessões| G[(Postgres Direct)]
    D -->|Exportação assíncrona| H[(BullMQ / Postgres PDF)]
    E -->|Eventos de Segurança| I[(ShadowSec Event Store)]
```

### 2.1. Dashboard

* **Métricas Operacionais**:
  * **Arquivo**: [metricsService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/metricsService.js)
  * **Função**: `getDailyMetrics` / `getMetricsRange` / `getMetricsSummary`
  * **Tabela envolvida**: `company_operational_metrics`
  * **Frequência/Carga**: Altíssima (atualização sob demanda no carregamento inicial do painel).
* **Estatísticas Financeiras**:
  * **Arquivo**: [financeStatsService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/financeStatsService.js)
  * **Função**: `getFinanceStats`
  * **Tabelas envolvidas**: `company_operational_metrics` (via cache/repositório) com fallback para [appointments](file:///home/shadows/Dev-Project/_Bots_/nexus/api/migrations/20260615000000_initial_baseline.js) e `appointment_financial_items` (cálculo complexo via CTEs).
  * **Frequência/Carga**: Média-Alta (protegida por cache com TTL, mas custosa em cache miss).
* **Profissionais**:
  * **Arquivo**: [server.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/server.js) (Linha 2287)
  * **Função**: `GET /api/professionals`
  * **Tabela envolvida**: `professionals`
  * **Frequência/Carga**: Média (dados cadastrais).
* **Serviços**:
  * **Arquivo**: [server.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/server.js) (Linha 2425)
  * **Função**: `GET /api/services`
  * **Tabela envolvida**: `services`
  * **Frequência/Carga**: Média.
* **Produtos**:
  * **Arquivo**: [server.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/server.js) (Linha 2507)
  * **Função**: `GET /api/products`
  * **Tabela envolvida**: `products`
  * **Frequência/Carga**: Média.
* **Clientes & Usuários**:
  * **Arquivo**: [server.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/server.js) (Linha 1800)
  * **Função**: `GET /api/users`
  * **Tabela envolvida**: `users`
  * **Frequência/Carga**: Baixa.
* **Leads**:
  * **Arquivo**: [server.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/server.js) (Linha 1300)
  * **Função**: `GET /api/leads`
  * **Tabelas envolvidas**: `leads` (com LEFT JOIN em `requests`)
  * **Frequência/Carga**: Média (paginado).

### 2.2. Bot (WhatsApp)

* **Agendamento (Leitura/Escrita)**:
  * **Arquivo**: [DatabaseService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/bot/src/services/DatabaseService.js)
  * **Função**: `createAppointment` (via API HTTP post) / `cancelAppointment`
  * **Tabela envolvida**: [appointments](file:///home/shadows/Dev-Project/_Bots_/nexus/api/migrations/20260615000000_initial_baseline.js)
  * **Frequência/Carga**: Alta.
* **Disponibilidade / Agenda**:
  * **Arquivo**: [DatabaseService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/bot/src/services/DatabaseService.js)
  * **Função**: `getAppointmentsByDateRange` / `getBlockedSlotsByDateRange`
  * **Tabelas envolvidas**: [appointments](file:///home/shadows/Dev-Project/_Bots_/nexus/api/migrations/20260615000000_initial_baseline.js), `blocked_slots`
  * **Frequência/Carga**: Altíssima (consultada iterativamente durante conversações de agendamento).
* **Cadastro de Clientes**:
  * **Arquivo**: [DatabaseService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/bot/src/services/DatabaseService.js)
  * **Função**: `getCustomer` / `saveCustomer`
  * **Tabela envolvida**: `customers`
  * **Frequência/Carga**: Média-Alta.
* **Histórico de Atendimentos**:
  * **Arquivo**: [DatabaseService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/bot/src/services/DatabaseService.js)
  * **Função**: `getLastCompletedAppointmentByPhone`
  * **Tabelas envolvidas**: [appointments](file:///home/shadows/Dev-Project/_Bots_/nexus/api/migrations/20260615000000_initial_baseline.js), `services`, `professionals`
  * **Frequência/Carga**: Média (usado no fluxo de recepção e preferência de profissional).
* **Controle de Sessões**:
  * **Arquivo**: [DatabaseService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/bot/src/services/DatabaseService.js)
  * **Função**: `getSession` / `saveSession`
  * **Tabela envolvida**: `sessions`
  * **Frequência/Carga**: Altíssima (consultas e gravações consecutivas a cada mensagem recebida/enviada).

### 2.3. Relatórios

* **Relatório Diário Operacional**:
  * **Arquivo**: [dailyReportService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/dailyReportService.js)
  * **Função**: `getDailyReportData` (três consultas concorrentes via `Promise.all` em agendamentos finalizados, pendentes e status)
  * **Tabela envolvida**: [appointments](file:///home/shadows/Dev-Project/_Bots_/nexus/api/migrations/20260615000000_initial_baseline.js)
  * **Frequência/Carga**: Média-Baixa (usado via Jobs BullMQ ou requisição pontual).
* **Comprovantes**:
  * **Arquivo**: [appointmentReceiptService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/appointmentReceiptService.js)
  * **Função**: `getReceiptData`
  * **Tabelas envolvidas**: [appointments](file:///home/shadows/Dev-Project/_Bots_/nexus/api/migrations/20260615000000_initial_baseline.js) (LEFT JOIN com `professionals` e `appointment_financial_items`)
  * **Frequência/Carga**: Média-Baixa (assíncrono).

### 2.4. Administração e Segurança

* **Configurações (Settings)**:
  * **Arquivo**: [tenantSettingsStore.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/tenantSettingsStore.js)
  * **Função**: `loadAll` / `getSetting` / `upsertSetting`
  * **Tabela envolvida**: `settings`
  * **Frequência/Carga**: Alta (resolução de parâmetros de bot e comportamento de API, minimizada por cache local).
* **Auditoria de Operações**:
  * **Nota**: A tabela `audit_logs` está definida no banco, mas não é escrita ou lida pelo código da API (apenas logs em console são gerados).
* **Segurança e Observabilidade**:
  * **Arquivo**: [eventStore.js](file:///home/shadows/Dev-Project/_Bots_/nexus/packages/shadowsec/observability/eventStore.js)
  * **Função**: `append` / `list` / `summary`
  * **Tabela envolvida**: `security_events`
  * **Frequência/Carga**: Média (trilha ShadowSec).

---

## 3. Consultas Críticas & Evidências de EXPLAIN ANALYZE

Executamos a medição e análise direta de plano de execução nas duas consultas mais pesadas identificadas na arquitetura. As evidências foram obtidas a partir de um banco de testes representativo sob o tenant `83c30ebc-3cca-456c-bf03-7c18aeb34a55`.

### 3.1. Listagem de Agendamentos com Cruzamento Financeiro (Dashboard)
A query padrão do Dashboard lê agendamentos agregando itens financeiros e comissões através de um `LEFT JOIN LATERAL` e ordenação por data decrescente.

```sql
EXPLAIN ANALYZE 
SELECT a.*, p.name as professional_name, COALESCE(financial_items.items, '[]'::jsonb) as financial_items
FROM appointments a 
LEFT JOIN professionals p ON a.professional_id = p.id 
LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('id', id, 'gross_amount', gross_amount, 'commission_amount', commission_amount)) as items
    FROM appointment_financial_items 
    WHERE appointment_id = a.id
) financial_items ON true 
WHERE a.company_id = '83c30ebc-3cca-456c-bf03-7c18aeb34a55';
```

**Resultado do Plano de Execução (Evidência)**:
```text
 Nested Loop Left Join  (cost=8.21..19.81 rows=1 width=2098) (actual time=0.972..1.154 rows=4 loops=1)
   ->  Nested Loop Left Join  (cost=0.00..11.57 rows=1 width=1970) (actual time=0.685..0.718 rows=4 loops=1)
         Join Filter: ((a.professional_id)::text = (p.id)::text)
         Rows Removed by Join Filter: 10
         ->  Seq Scan on appointments a  (cost=0.00..10.50 rows=1 width=1752) (actual time=0.036..0.044 rows=4 loops=1)
               Filter: (company_id = '83c30ebc-3cca-456c-bf03-7c18aeb34a55'::uuid)
               Rows Removed by Filter: 1
         ->  Seq Scan on professionals p  (cost=0.00..1.03 rows=3 width=336) (actual time=0.162..0.162 rows=4 loops=4)
   ->  Aggregate  (cost=8.21..8.23 rows=1 width=64) (actual time=0.105..0.105 rows=1 loops=4)
         ->  Index Scan using idx_appointment_financial_items_appointment_id on appointment_financial_items  (cost=0.14..8.16 rows=1 width=292) (actual time=0.013..0.013 rows=0 loops=4)
               Index Cond: (appointment_id = a.id)
 Planning Time: 14.185 ms
 Execution Time: 1.488 ms
```

#### Análise Técnica da Evidência:
* **Seq Scan em `appointments`**: Ocorre devido à falta de índice com o prefixo `company_id`. Toda a tabela de agendamentos é lida para filtrar os do tenant.
* **Seq Scan em `professionals`**: O Postgres decide ler a tabela `professionals` inteira sequencialmente porque ela é muito pequena (3 linhas), o que é aceitável, mas o Join Filter `((a.professional_id)::text = (p.id)::text)` não aproveita o contexto multi-tenant.
* **Eficiente Lateral Scan**: A busca em `appointment_financial_items` executa corretamente um **Index Scan** rápido `idx_appointment_financial_items_appointment_id` para cada agendamento retornado.

---

### 3.2. Cálculo Complexo de Estatísticas Financeiras (Fallback do Cache)
Ocorre em cache miss de estatísticas agregadas por período, executando múltiplas subconsultas e agregando dados de itens financeiros legados e dedicados.

**Resultado do Plano de Execução (Evidência resumida)**:
```text
 Result  (cost=42.71..42.73 rows=1 width=32) (actual time=0.227..0.237 rows=1 loops=1)
   CTE filtered_appointments
     ->  Nested Loop Left Join  (cost=0.00..11.67 rows=1 width=262) (actual time=0.044..0.046 rows=0 loops=1)
           Join Filter: ((p.id)::text = (a.professional_id)::text)
           ->  Seq Scan on appointments a  (cost=0.00..10.60 rows=1 width=416) (actual time=0.043..0.043 rows=0 loops=1)
                 Filter: (((status)::text = ANY ('{confirmed,completed}'::text[])) AND (company_id = '83c30ebc-3cca-456c-bf03-7c18aeb34a55'::uuid))
                 Rows Removed by Filter: 5
   CTE appointment_totals
     ->  Append  (cost=8.20..30.61 rows=2 width=296) (actual time=0.112..0.117 rows=0 loops=1)
         ...
```

#### Análise Técnica da Evidência:
* O plano depende totalmente da CTE inicial `filtered_appointments`. A falta de índices combinados de `company_id` com `status` ou data força uma filtragem pesada de CPU através de `Seq Scan` em toda a base de agendamentos.
* À medida que a base cresce (ex: 50.000 agendamentos), o custo de `Seq Scan` na CTE crescerá linearmente ($O(N)$), degradando o faturamento do painel caso o cache expire ou o Redis caia.

---

## 4. Auditoria de Índices

Validamos as 12 tabelas críticas indicadas no escopo em relação à presença e tipo dos índices exigidos:

| Tabela | Colunas Auditadas | Situação do Índice | Nome do Índice / Tipo | Comentários |
| :--- | :--- | :--- | :--- | :--- |
| **appointments** | `company_id`<br>`appointment_date`<br>`status`<br>`customer_id` (phone)<br>`professional_id` | **Parcialmente Crítico** | `idx_appointments_date_time` (btree)<br>`idx_appointments_professional` (btree)<br>`idx_appointments_status` (btree)<br>`idx_appointments_phone` (btree) | **Falta índice direto ou composto iniciando com `company_id`**. O campo `customer_id` é representado por `phone_id` e está corretamente indexado. |
| **customers** | `company_id` | **OK** | `idx_customers_company_id` (btree) | Possui também `idx_customers_phone_company` composto. |
| **appointment_financial_items** | `company_id`<br>`appointment_id`<br>`professional_id` | **OK** | `idx_appointment_financial_items_company_id`<br>`idx_appointment_financial_items_appointment_id` | Excelente cobertura para as operações financeiras. |
| **professionals** | `company_id` | **Crítico (Ausente)** | Nulo | Sem indexação para `company_id`. Filtros de isolamento do SaaS executam `Seq Scan`. |
| **services** | `company_id` | **Crítico (Ausente)** | Nulo | Sem indexação. |
| **products** | `company_id` | **Crítico (Ausente)** | Nulo | Sem indexação. |
| **sessions** | `company_id` | **OK** | `idx_sessions_company_id` (btree) | Possui também composto `idx_sessions_phone_company` para o Bot. |
| **leads** | `company_id` | **Crítico (Ausente)** | Nulo | Existe apenas `idx_leads_phone_company(id, company_id)`. Como `id` é a coluna principal, filtros apenas por `company_id` realizam varredura sequencial. |
| **settings** | `company_id` | **OK** | `idx_settings_company_id` (btree) | Cobertura correta incluindo índices condicionais por tenant. |
| **company_operational_metrics** | `company_id`<br>`created_at`<br>`updated_at` | **OK** | `idx_company_operational_metrics_company_date`<br>`idx_company_operational_metrics_company_updated_at` | Totalmente indexada e otimizada. |
| **audit_logs** | `company_id`<br>`created_at`<br>`professional_id` | **Crítico (Ausente)** | Nulo | **A coluna `company_id` sequer existe no banco de dados!** A tabela não possui índices adicionais além da chave primária. |
| **security_events** | `company_id`<br>`created_at` | **OK** | `idx_security_events_company_id`<br>`idx_security_events_created_at` | Cobertura adequada. |

---

## 5. Riscos Identificados & Diagnóstico Tenant-Aware

### 🚨 Risco Crítico #1: Vulnerabilidade e Vulnerabilidade Cruzada no DB Explorer
As rotas de administração de banco de dados (`/api/db/*`) na API administrativa realizam operações de banco dinâmicas completas sem filtrar por `company_id` ou exigir escopo de `superadmin`:
* Qualquer usuário com JWT válido de qualquer tenant pode enviar requisições de DELETE, PUT ou GET para ler as credenciais brutas, senhas de profissionais de outros tenants e dados de configuração.
* Risco iminente de **Vazamento e Destruição de Dados Cross-Tenant**.

### ⚠️ Risco Médio #2: Degradamento Linear por Seq Scan em Listagens de Cadastro
Ao realizar a listagem de profissionais, serviços e produtos, as rotas no painel filtram pelo tenant atual via:
```sql
SELECT * FROM professionals WHERE company_id = $1;
```
Por não haver índices de `company_id` nessas tabelas, o tempo de resposta dessas requisições crescerá de forma puramente linear em relação à soma de registros de todas as empresas do SaaS.

### ⚠️ Risco Médio #3: Cláusulas Otimizáveis e Anti-pattern em Consultas ShadowSec
As consultas agregadoras do ShadowSec usam:
```sql
WHERE ($1::uuid IS NULL OR company_id = $1)
```
Cláusulas condicionais com `OR` desativam o uso eficiente de índices btree complexos no planejador do Postgres, favorecendo varreduras de tabelas parciais ou inteiras.

---

## 6. Growth Review (Estimação de Crescimento)

Caso o sistema cresça para 10, 50, 100 e 500 tenants, sem alterações estruturais, estimamos os seguintes impactos:

```mermaid
gantt
    title Impacto de Performance por Volume de Tenants
    dateFormat  X
    axisFormat %s
    section 10 Tenants
    Listagem de Agendamentos Estável  :active, 0, 10
    section 50 Tenants
    Seq Scan no Dashboard causa Lentidão Perceptível :crit, 10, 50
    section 100 Tenants
    Timeout em Fallbacks Financeiros sem Cache :crit, 50, 100
    section 500 Tenants
    Exaustão de Conexões e Travamento por Locks Contenciosos :crit, 100, 500
```

1. **Quais tabelas crescerão mais?**
   * **`appointment_financial_items`**: Sendo filhos diretos de agendamentos, o volume escalará exponencialmente (ex: 500 tenants $\times$ 30 agendamentos/dia $\times$ 2 itens = **30.000 linhas/dia**).
   * **`appointments`**: Crescimento rápido e massivo, servindo como núcleo do Bot e do Painel.
   * **`sessions`**: Em modo multi-tenant, o número de interações ativas do WhatsApp acumulará milhares de registros diários de estado conversacional.
2. **Quais consultas sofrerão primeiro?**
   * A busca por disponibilidade do Bot (`getAppointmentsByDateRange`): Utilizada continuamente para verificar conflitos de horário. Sem indexação composta eficaz com `company_id`, travará o atendimento conversacional.
   * Endpoints operacionais do Dashboard que listam agendamentos e faturamento por período.
3. **Quais índices serão obrigatórios?**
   * Índice composto `appointments(company_id, appointment_date, status)`
   * Índices individuais `company_id` nas tabelas `professionals`, `services`, `products` e `leads`.

---

## 7. Repository Readiness Review

Os repositórios atuais estão altamente acoplados dentro do arquivo principal [server.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/server.js). A infraestrutura não adota um padrão de repositório formalizado (exceto pontualmente no `metricsRepository`).

### Desafios para Separação de Leitura e Escrita (Read Replicas):
* **Falta de Abstração**: As rotas Express realizam queries brutas diretamente na instância única de `pool`. Para enviar leituras para uma replica, seria necessário duplicar ou alterar o código de faturamento dentro de cada rota individual.
* **Escritas Ocultas em Transações**: Rotas de leitura complexas às vezes iniciam transações de gravação ocultas (ex: atualização de logs de auditoria concorrentes ou geração de sessões no bot), o que causaria falhas imediatas em réplicas somente-leitura.

---

## 8. Observabilidade

Identificamos as seguintes lacunas na rastreabilidade e métricas de banco:

1. **Falta de Rastreamento de Query (Transaction Tracing)**: Consultas diretas via `pool.query` não carregam informações do `requestId` em logs de banco de dados ou comentários de SQL (ex: `/* requestId = ... */`), impossibilitando correlacionar uma query lenta com um usuário específico no Nginx/Express.
2. **Inexistência de Métricas de Latência por Tenant**: A API não expõe dados agregados sobre quais tenants geram maior tempo de processamento de CPU no Postgres.
3. **Falta de Escrita em Audit Log**: A tabela `audit_logs` no banco de dados está desativada na prática, reduzindo a capacidade de auditar manipulações administrativas retroativas.

---

## 9. Prioridade de Ajustes Recomendada para a Fase 7.2

Propomos o seguinte cronograma para a próxima fase técnica:

### Prioridade Alta (Imediata)
* **Correção de Permissões no DB Explorer**: Restringir todas as rotas `/api/db/*` exclusivamente a usuários com papel `superadmin`.
* **Adicionar Índices de Tenant nas Tabelas Críticas**:
  ```sql
  CREATE INDEX idx_appointments_company_id ON appointments(company_id);
  CREATE INDEX idx_professionals_company_id ON professionals(company_id);
  CREATE INDEX idx_services_company_id ON services(company_id);
  CREATE INDEX idx_products_company_id ON products(company_id);
  CREATE INDEX idx_leads_company_id ON leads(company_id);
  ```

### Prioridade Média
* **Refatoração para Cláusula Direta no ShadowSec**: Substituir consultas dinâmicas de OR por queries focadas ou condicionais via código Node.js.
* **Criação da Coluna `company_id` em `audit_logs`**: Ajustar o schema e criar um índice associado.

### Prioridade Baixa (Longo Prazo)
* **Abstração dos Repositórios**: Centralizar acessos a banco em classes que aceitam instâncias separadas de `readPool` e `writePool` em preparação à Read Replicas.

---

## 10. Relatório de Testes e Migrações

Garantimos que nenhum código do sistema foi modificado durante este processo de auditoria. Todas as análises foram realizadas através de ferramentas nativas do banco e inspeções estáticas de código.

* **Resultado da Suíte de Testes**: 193 testes executados com 100% de aproveitamento (0 falhas).
* **Status das Migrações**: Saudável (5 migrations aplicadas de forma consistente).
* **Saúde do Worker**: 100% OK (Banco, Redis e as 4 filas operando no BullMQ).
