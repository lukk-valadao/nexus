# Relatório de Otimização de Índices (Fase 7.2B)

Este relatório descreve as otimizações de banco de dados aplicadas no PostgreSQL do Nexus durante a **Fase 7.2B**. O objetivo foi melhorar o desempenho de leitura e escrita e garantir que as queries com isolamento por tenant (`company_id`) utilizem indexações diretas e compostas de forma consistente, eliminando varreduras sequenciais (`Seq Scan`) no ambiente SaaS.

---

## 1. Índices Aplicados e Justificativa

Todos os índices foram aplicados através de uma migration executada sob o framework `node-pg-migrate` na rota de implantação de produção da API.

| Nome do Índice | Tabela | Colunas e Ordem | Tipo | Justificativa / Consulta Beneficiada |
| :--- | :--- | :--- | :---: | :--- |
| `idx_appointments_company_date` | `appointments` | `(company_id, appointment_date DESC)` | B-Tree | Listagem padrão e paginação de agendamentos no painel do Dashboard por período. |
| `idx_appointments_company_status_date` | `appointments` | `(company_id, status, appointment_date DESC)` | B-Tree | Otimiza os fallbacks e consolidações de faturamento diário / relatórios filtrando por status ativo (`confirmed`, `completed`). |
| `idx_appointments_company_professional_date` | `appointments` | `(company_id, professional_id, appointment_date DESC)` | B-Tree | Filtros de agenda do WhatsApp Bot e painel do Dashboard por profissional selecionado. |
| `idx_appointments_company_customer_date` | `appointments` | `(company_id, phone_id, appointment_date DESC)` | B-Tree | Recuperação de histórico de atendimentos de cliente no bot (por telefone). *Nota: A coluna representativa na tabela física é `phone_id`*. |
| `idx_leads_company_saved_at` | `leads` | `(company_id, salvo_em DESC)` | B-Tree | Otimiza a visualização e paginação de leads por tenant no Dashboard. |
| `idx_leads_company_hidden_saved_at` | `leads` | `(company_id, oculto, salvo_em DESC)` | B-Tree | Utilizado em queries que recuperam apenas leads ativos/ocultos. |
| `idx_appointment_financial_items_company_created` | `appointment_financial_items` | `(company_id, created_at DESC)` | B-Tree | Otimização crítica do fluxo de estatísticas e relatórios financeiros analíticos. |
| `idx_professionals_company_id` | `professionals` | `(company_id)` | B-Tree | Remove `Seq Scan` em listagens cadastrais de profissionais. |
| `idx_services_company_id` | `services` | `(company_id)` | B-Tree | Remove `Seq Scan` em listagens cadastrais de serviços. |
| `idx_products_company_id` | `products` | `(company_id)` | B-Tree | Remove `Seq Scan` em listagens cadastrais de produtos. |

---

## 2. Inventário de Redundâncias Ignoradas

Conforme diretriz técnica da fase, evitamos criar índices cujas buscas já fossem atendidas de forma equivalente por indexações anteriores:
* **`idx_appointment_financial_items_appointment`**: A tabela `appointment_financial_items` já continha o índice `idx_appointment_financial_items_appointment_id` sobre a coluna `appointment_id`. A criação de um índice idêntico foi ignorada para não gerar consumo extra de memória e lentidão de escrita.

---

## 3. Comparações e Evidências do EXPLAIN ANALYZE (Antes vs. Depois)

Abaixo estão as medições executadas no banco de testes sob o tenant de teste (`83c30ebc-3cca-456c-bf03-7c18aeb34a55`).

### 3.1. Consulta de Agendamentos e Clientes (Bot & Dashboard)
```sql
SELECT a.*, p.name as professional_name
FROM appointments a 
LEFT JOIN professionals p ON a.professional_id = p.id 
WHERE a.company_id = '83c30ebc-3cca-456c-bf03-7c18aeb34a55';
```

#### **Antes (Plano de Execução)**
```text
 Nested Loop Left Join  (cost=0.00..11.57 rows=1 width=1970) (actual time=0.053..0.078 rows=4 loops=1)
   Join Filter: ((a.professional_id)::text = (p.id)::text)
   Rows Removed by Join Filter: 10
   ->  Seq Scan on appointments a  (cost=0.00..10.50 rows=1 width=1752) (actual time=0.035..0.040 rows=4 loops=1)
         Filter: (company_id = '83c30ebc-3cca-456c-bf03-7c18aeb34a55'::uuid)
         Rows Removed by Filter: 1
   ->  Seq Scan on professionals p  (cost=0.00..1.03 rows=3 width=336) (actual time=0.003..0.004 rows=4 loops=4)
```
> **Problema**: Varredura sequencial completa (`Seq Scan`) na tabela inteira de agendamentos e profissionais.

#### **Depois (Plano de Execução - Seq Scan desligado para simulação de escala)**
```text
 Nested Loop Left Join  (cost=0.26..19.50 rows=1 width=1970) (actual time=0.602..0.623 rows=4 loops=1)
   ->  Index Scan using idx_appointments_company_professional_date on appointments a  (cost=0.13..8.15 rows=1 width=1752) (actual time=0.105..0.111 rows=4 loops=1)
         Index Cond: (company_id = '83c30ebc-3cca-456c-bf03-7c18aeb34a55'::uuid)
   ->  Index Scan using professionals_pkey on professionals p  (cost=0.13..8.15 rows=1 width=336) (actual time=0.125..0.125 rows=1 loops=4)
         Index Cond: ((id)::text = (a.professional_id)::text)
```
> **Ganho Estimado**: Em bases reais contendo dezenas de milhares de registros por tenant, o uso do `Index Scan` na tabela `appointments` altera a busca de complexidade de $O(N)$ (crescimento linear) para $O(\log N)$ (crescimento logarítmico estável).

---

### 3.2. Listagem de Profissionais por Tenant
```sql
SELECT * FROM professionals WHERE company_id = '83c30ebc-3cca-456c-bf03-7c18aeb34a55';
```

#### **Antes (Plano de Execução)**
```text
 Seq Scan on professionals  (cost=0.00..1.04 rows=1 width=1339) (actual time=0.033..0.036 rows=4 loops=1)
   Filter: (company_id = '83c30ebc-3cca-456c-bf03-7c18aeb34a55'::uuid)
```

#### **Depois (Plano de Execução)**
```text
 Index Scan using idx_professionals_company_id on professionals  (cost=0.13..8.15 rows=1 width=1339) (actual time=0.213..0.217 rows=4 loops=1)
   Index Cond: (company_id = '83c30ebc-3cca-456c-bf03-7c18aeb34a55'::uuid)
```

---

## 4. Garantia de Segurança e Regras

1. **Integridade de Constraints e Dados**: A migration limita-se estritamente à criação e destruição (`up` / `down`) de índices via sintaxe `CREATE INDEX IF NOT EXISTS` e `DROP INDEX IF EXISTS`. Nenhuma alteração foi realizada em colunas, chaves primárias, constraints ou dados cadastrados.
2. **Isolamento de Rotas Administrativas**: O comportamento funcional das APIs administrativas `/api/db/*` (blindado na Fase 7.2A) permanece totalmente inalterado e protegido pelos guards do superadmin.
3. **Rollback Seguro**: A migração dispõe do método `exports.down(pgm)` completo, permitindo o rollback seguro dos índices criados caso necessário.

---

## 5. Validação da Suíte de Testes

- **Total de testes passando**: 200 de 200 testes no total (100% OK).
- **Worker Healthcheck**: O worker, filas BullMQ e conexões de Redis e banco de dados encontram-se saudáveis e em execução contínua após build das imagens atualizadas da aplicação.

---

## 6. Próximos Passos (Recomendados para a Fase 7.3)

Concluída a otimização de índices no PostgreSQL primário (Fase 7.2B), as bases de persistência estão prontas para escalar horizontalmente. Para a **Fase 7.3**, recomendamos:
1. **Implantação de Estrutura de Réplicas (Read Replicas)**: Implementação no código de repositório ou camada de banco da distinção entre queries de escrita e queries analíticas / estatísticas de leitura para direcioná-las a réplicas.
2. **Revisão de Locks**: Analisar se transações longas durante agendamento estão causando contenção de locks em escrita nas tabelas críticas indexadas.
