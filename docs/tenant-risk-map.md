# Mapa de Riscos de Tenant

## Objetivo

Registrar os principais riscos da base atual para a evolucao multi-tenant, incluindo SPOFs e impactos de governanca.

## Riscos de isolamento

### R1. JWT sem `company_id`

Estado atual:

* login gera token sem escopo de tenant
* middleware apenas valida autenticacao

Impacto:

* impossibilidade de garantir isolamento por contexto autenticado
* maior chance de aceitar `company_id` arbitrario por parametro ou body

Severidade:

* critica

### R2. `settings` global

Estado atual:

* o bot carrega configuracoes globais
* branding, mensagens e regras nao estao segregados por tenant

Impacto:

* impossibilidade de operar tenants independentes
* alto risco de vazamento de configuracao e comportamento

Severidade:

* critica

### R3. `customers` e `sessions` globais

Estado atual:

* cliente identificado por `phone_id`
* sessao conversacional salva sem `company_id`

Impacto:

* colisao entre tenants que compartilham numeros ou contexto
* historico de conversa sem fronteira logica

Severidade:

* critica

### R4. Auditoria e seguranca sem escopo de tenant

Estado atual:

* `audit_logs`, `security_events` e `fallback_logs` sem `company_id`

Impacto:

* investigacao operacional limitada
* baixa confianca em trilhas LGPD e compliance

Severidade:

* alta

### R5. Schema drift

Estado atual:

* parte do schema esta em `infra/init.sql`
* parte nasce em runtime via `ensureLegacyTables()`

Impacto:

* ambientes divergentes
* dificuldade de rollback, auditoria e reprodutibilidade

Severidade:

* critica

### R6. DB Explorer Genérico (`/api/db/*`)

Estado atual:
* O endpoint `/api/db/*` fornecia acesso CRUD genérico e direto a tabelas do banco de dados, ignorando isolamento de tenant em certos fluxos e permitindo que qualquer usuário autenticado visualizasse ou alterasse dados sensíveis.

Impacto:
* Quebra completa do modelo multi-tenant, permitindo vazamento ou exclusão de dados cross-tenant e exposição de tabelas sensíveis (como `users`, `sessions`, `audit_logs`).

Severidade:
* Crítica (Corrigido na Fase 7.2A)

Mitigação (Fase 7.2A):
* Bloqueio completo do endpoint em ambientes de produção (`NODE_ENV=production`).
* Acesso restrito estritamente a usuários com a role `superadmin` em ambientes de desenvolvimento/teste.
* Criação de uma allowlist estrita de tabelas de negócios (`appointments`, `customers`, `professionals`, etc.), bloqueando explicitamente tabelas de infraestrutura e sensíveis.
* Enforcamento obrigatório de tenant context (`company_id = req.tenant.companyId`) em qualquer consulta dinâmica.

## SPOFs identificados

### S1. VPS unica

Impacto:

* indisponibilidade total de frontend, API, bot e processos auxiliares

Mitigacao atual:

* Docker Compose e pratica de deploy controlado

Evolucao recomendada:

* backup operacional formal
* runbooks de restore
* separar componentes criticos por responsabilidade ao longo da Fase 1 e 2

### S2. PostgreSQL unico

Impacto:

* perda de disponibilidade de toda a operacao

Mitigacao atual:

* backups SQL no repositorio e operacao manual

Evolucao recomendada:

* baseline oficial
* backups externos
* teste de restore
* preparacao para replica de leitura

### S3. Bot unico

Impacto:

* falha do bot derruba atendimento e notificacoes

Mitigacao atual:

* monitoracao basica de status

Evolucao recomendada:

* separar sessao e operacao por tenant somente apos tenant context
* avaliar gateway externo como alvo preferencial

### S4. Observabilidade parcial

Impacto:

* baixa capacidade de diagnostico fino por tenant

Mitigacao atual:

* `security_events`
* SSE
* healthcheck simples

Evolucao recomendada:

* logs estruturados
* metrica por servico e por tenant
* correlacao por trace

## Riscos de LGPD estrutural

### L1. Consentimento inexistente

Impacto:

* base insuficiente para campanhas, relacionamento ativo e automacoes de contato

### L2. Retencao nao formalizada

Impacto:

* dados pessoais podem permanecer sem criterio de ciclo de vida

### L3. Exportacao/exclusao nao modeladas

Impacto:

* baixa capacidade de resposta a direitos do titular

## Mapa de prioridade

Prioridade imediata de Fase 1:

1. schema baseline e migrations
2. JWT e middleware tenant-aware
3. settings por tenant
4. fechamento das queries criticas

Prioridade seguinte:

1. customers e sessions tenant-aware
2. logs e auditoria por tenant
3. jobs, cache e replicas preparados para segregacao

Prioridade Fase 7.2A:

1. Tenant Security Hardening (Isolamento completo do endpoint `/api/db/*` e logs de auditoria detalhados) - **Concluído**

Prioridade Fase 7.2B:

1. Index Optimization (Criação de índices compostos e específicos com `company_id` nas tabelas transacionais e cadastros do banco de dados) - **Concluído**


