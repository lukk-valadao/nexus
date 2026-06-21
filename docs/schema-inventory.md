# Inventario de Schema

## Escopo e fontes

Este inventario foi montado a partir de:

* `infra/init.sql`
* `api/src/server.js` via `ensureLegacyTables()`
* referencias cruzadas em `api/src/services/*` e `bot/src/services/*`

Observacao critica:

* o schema real nao esta centralizado em uma unica fonte
* `infra/init.sql` nao cobre toda a superficie usada pela API
* a API ainda cria e altera schema em runtime

## Tabelas do baseline principal

| Tabela | Fonte | `company_id` | Observacao |
| --- | --- | --- | --- |
| `ai_suggestions` | `infra/init.sql` | nao | sugestoes de IA globais; risco de mistura entre tenants |
| `appointments` | `infra/init.sql` | sim | tenant-aware parcial; depende de entidades relacionadas ainda globais |
| `appointment_financial_items` | `infra/init.sql` | nao | depende de `appointment_id`; sem escopo explicito proprio |
| `audit_logs` | `infra/init.sql` | nao | auditoria sem escopo de tenant |
| `blocked_slots` | `infra/init.sql` | nao | bloqueios por profissional sem tenant explicito |
| `bot_status` | `infra/init.sql` | nao | status global do bot |
| `companies` | `infra/init.sql` | n/a | cadastro de tenants |
| `customers` | `infra/init.sql` | nao | cliente global; alto risco em SaaS multiempresa |
| `export_recipients` | `infra/init.sql` | nao | destinatarios globais |
| `fallback_logs` | `infra/init.sql` | nao | fallback do bot sem tenant |
| `leads` | `infra/init.sql` | sim | tenant-aware parcial |
| `metrics` | `infra/init.sql` | nao | metricas globais agregadas |
| `products` | `infra/init.sql` | sim | ha seeds com `company_id` nulo |
| `professionals` | `infra/init.sql` | sim | entidade central tenant-aware |
| `refresh_tokens` | `infra/init.sql` | nao | token vinculado a profissional, sem tenant explicito |
| `requests` | `infra/init.sql` | nao | fluxo legado atrelado a `lead_id` |
| `services` | `infra/init.sql` | sim | ha seeds com `company_id` nulo |
| `sessions` | `infra/init.sql` | nao | sessao conversacional global por `phone_id` |
| `settings` | `infra/init.sql` + migration Fase 3 | parcial | possui `company_id` opcional, indices parciais por tenant e fallback global temporario |
| `users` | `infra/init.sql` | sim | auth administrativa ja carrega tenant no schema, nao no JWT |

## Tabelas fora do baseline principal, mas usadas pela API

| Tabela | Origem atual | `company_id` | Observacao |
| --- | --- | --- | --- |
| `daily_report_dispatches` | `ensureLegacyTables()` | nao | controle global de disparo de relatorio |
| `security_events` | `ensureLegacyTables()` | nao | trilha de seguranca sem tenant |
| `security_incidents` | `ensureLegacyTables()` | nao | incidente operacional global |
| `tanto_faz_meta` | `ensureLegacyTables()` | nao | estado global do round robin |
| `tanto_faz_assignments` | `ensureLegacyTables()` | sim | fila com segregacao parcial por tenant |
| `appointment_notifications` | `ensureLegacyTables()` | nao | notificacoes por agendamento sem tenant explicito |

## Mapa de `company_id`

### Tabelas com `company_id`

* `appointments`
* `leads`
* `products`
* `professionals`
* `services`
* `settings`
* `users`
* `tanto_faz_assignments`

### Tabelas sem `company_id` com alto impacto para futuro SaaS

* `customers`
* `sessions`
* `appointment_financial_items`
* `appointment_notifications`
* `audit_logs`
* `fallback_logs`
* `metrics`
* `daily_report_dispatches`
* `security_events`
* `refresh_tokens`

## Matriz de tabelas sem `company_id`

| Tabela | Possui `company_id` | Criticidade tenant-risk | Recomendacao futura | Fase sugerida |
| --- | --- | --- | --- | --- |
| `settings` | parcial | media | concluir remocao do fallback global e avaliar `NOT NULL` apenas apos limpeza total | Fase 4 |
| `customers` | nao | critica | introduzir vinculacao tenant-aware por relacionamento operacional | Fase 4 |
| `sessions` | nao | critica | isolar sessao conversacional por tenant | Fase 4 |
| `appointment_notifications` | nao | alta | carregar `company_id` explicito ou derivado de `appointment_id` em trilha materializada | Fase 4 |
| `appointment_financial_items` | nao | alta | avaliar `company_id` denormalizado para auditoria e performance | Fase 4 |
| `audit_logs` | nao | alta | tornar auditoria tenant-aware | Fase 4 |
| `fallback_logs` | nao | alta | incluir escopo de tenant na trilha do bot | Fase 4 |
| `metrics` | nao | alta | separar metricas globais de metricas por tenant | Fase 4-7 |
| `daily_report_dispatches` | nao | media | segregar disparos por tenant quando o relatorio deixar de ser monoempresa | Fase 5 |
| `security_events` | nao | alta | incluir `company_id` na observabilidade de seguranca | Fase 4-7 |
| `security_incidents` | nao | media | modelar incidencias por tenant afetado | Fase 7 |
| `refresh_tokens` | nao | media | manter derivacao por `professional_id` no curto prazo e avaliar campo explicito depois | Fase 4 |
| `requests` | nao | media | alinhar com escopo de `lead_id` e tenant do lead | Fase 4 |
| `export_recipients` | nao | media | segregar destinatarios administrativos por tenant | Fase 5 |
| `bot_status` | nao | baixa | manter global enquanto houver bot unico | Fase 5 |

## Divergencias relevantes encontradas

### Baseline x runtime

* `infra/init.sql` usa UUID em varias entidades novas
* `ensureLegacyTables()` ainda cria algumas tabelas com chaves `SERIAL` ou estrutura mais antiga
* a API faz `ALTER TABLE`, `DO $$`, triggers e seeds/migracoes durante startup

### Seeds e nulabilidade

* ha seeds em `products` e `services` com `company_id` nulo
* isso conflita com o objetivo futuro de tenant canonicamente obrigatorio nas entidades operacionais

### Estruturas globais legadas

* `customers` e `sessions` permanecem com desenho de tenant unico
* `settings` foi tenantizado na Fase 3, mas ainda preserva linhas globais para compatibilidade
* o bot ainda depende de compatibilidade local para resolver tenant default em mensagens WhatsApp

### `settings` apos a Fase 3

* coluna nova: `settings.company_id UUID NULL`
* indice: `idx_settings_company_id`
* unicidade tenant-aware: `idx_settings_company_category_key` em `(company_id, category, key)` quando `company_id IS NOT NULL`
* unicidade global residual: `idx_settings_global_category_key` em `(category, key)` quando `company_id IS NULL`
* backfill automatico apenas quando existe exatamente uma empresa ativa

### Inconsistencia de tipo em `company_id`

* `tanto_faz_assignments.company_id` esta em `varchar`
* o tenant canonico do restante da base esta em `uuid`
* esta divergencia foi preservada nesta fase para nao alterar comportamento
* a correcao deve entrar como trabalho explicito da Fase 2 ou 4

## Conclusao de governanca

Antes de qualquer expansao funcional, a Fase 1 precisa:

1. congelar o schema real em migration baseline
2. eliminar DDL runtime da inicializacao da API
3. classificar cada tabela como:
   * tenant-aware obrigatoria
   * global de sistema
   * legado a migrar
4. definir obrigatoriedade futura de `company_id` nas entidades operacionais

## Fase 4 - Avanco de tenant-safe queries

Atualizacao registrada apos a Fase 4:

- `customers`, `sessions`, `blocked_slots`, `appointment_notifications`, `daily_report_dispatches`, `security_events`, `fallback_logs`, `metrics`, `ai_suggestions`, `requests`, `refresh_tokens` e `appointment_financial_items` receberam suporte formal a `company_id`
- o contrato de upsert passou a depender de chaves compostas para `customers`, `sessions` e `leads`
- a observabilidade de seguranca agora preserva `company_id`
- permanecem como risco estrutural as tabelas e rotas de uso administrativo global que ainda não sao operacionais por tenant

## Fase 7.2B - Otimização de Índices Multi-Tenant

Atualização registrada após a Fase 7.2B:

- Criados índices compostos em `appointments` para otimizar buscas do bot e dashboard filtrando por `company_id` combinado com `appointment_date`, `status`, `professional_id` e `phone_id` (customer).
- Criados índices compostos em `leads` combinando `company_id` com data de salvamento (`salvo_em DESC`) e ocultação (`oculto`).
- Criado índice composto em `appointment_financial_items` combinando `company_id` com `created_at DESC` para acelerar os fallbacks de agregação financeira.
- Criados índices diretos em `company_id` para cadastros de negócios (`professionals`, `services` e `products`) para remover varreduras sequenciais (`Seq Scan`) cross-tenant nas listagens do painel administrativo.

