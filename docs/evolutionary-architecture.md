# Nexus — Fase 0 de Governança Arquitetural (Registro de Fundação)

> [!NOTE]
> Este documento registra o baseline de governança arquitetural aprovado no início do Nexus (Fase 0).
> Para o guia completo e contínuo de evolução da arquitetura do Nexus, consulte [docs/architecture/evolutionary-architecture.md](architecture/evolutionary-architecture.md).

## Objetivo

Este documento consolida a diretriz arquitetural aprovada para o Nexus antes de qualquer expansao funcional.

Nesta fase:

* nao implementar novas funcionalidades
* nao iniciar multi-tenant operacional
* nao alterar regras de negocio
* nao iniciar landing page, onboarding ou refatoracoes estruturais

O objetivo e registrar o estado atual, os riscos e a ordem de evolucao segura.

## Fontes auditadas

Referencias obrigatorias:

* `docs/architecture/evolutionary-architecture.md`
* `docs/roadmap/strategic-roadmap.md`
* `docs/roadmap/multitenancy-roadmap.md`
* `docs/operations/nexus-operations-guide.md`
* `docs/development/engineering-guidelines.md`

Referencias adicionais identificadas:

* `infra/init.sql`
* `api/src/server.js`
* `api/src/services/queueService.js`
* `bot/src/services/DatabaseService.js`
* `packages/shadowsec/observability/*`
* `docs/security/reports/security-audit-report.md`

## Estado atual resumido

O Nexus opera hoje como uma plataforma unica com:

* API Node/Express
* Bot WhatsApp acoplado ao dominio operacional
* Frontend React
* PostgreSQL unico
* deploy via Docker Compose em VPS unica

Ja existem sinais parciais de preparacao multi-tenant:

* tabela `companies`
* `company_id` em `appointments`, `leads`, `products`, `professionals`, `services` e `users`
* logica da fila "Tanto Faz" com `company_id`

Mas o isolamento ainda e incompleto porque:

* o JWT historico nao carregava `company_id`; a Fase 2 corrigiu isso para novas sessoes
* o middleware de auth apenas valida token e expoe `req.user`
* varias queries seguem globais
* o schema ainda mistura tabelas tenant-aware e tabelas globais
* a API ainda cria/ajusta schema em runtime com `ensureLegacyTables()`

## Principios aprovados

### 1. Evolucao pragmatica

O Nexus deve continuar simples no estagio atual:

* VPS unica
* Docker Compose
* PostgreSQL primary unico
* Redis somente quando introduzido por necessidade real

Mas toda decisao nova deve preservar o caminho de evolucao para:

* workers separados
* filas assicronas
* cache por tenant
* replicas de leitura
* observabilidade centralizada
* operacao SaaS multiempresa

### 2. `company_id` como tenant canonico

O tenant logico do Nexus sera identificado por `company_id`.

Diretriz aprovada:

* banco compartilhado
* separacao logica por `company_id`
* sem banco por cliente nesta fase
* sem schema por cliente nesta fase

### 3. Baseline antes de expansao

O schema real precisa deixar de depender de criacao/adaptacao em runtime.

Conclusao da auditoria:

* `infra/init.sql` e somente parte da verdade
* `api/src/server.js` ainda materializa tabelas, indices, triggers e migracoes legadas em runtime
* existem divergencias de tipos e chaves entre baseline e runtime

### 4. Observabilidade obrigatoria

Toda evolucao futura precisa ser rastreavel por:

* `company_id`
* `user_id`
* `request_id` ou `trace_id`
* servico de origem
* acao executada
* status e erro

### 5. LGPD estrutural

Nao ha base estrutural suficiente para relacionamento ativo multi-tenant com conformidade.

Antes de campanhas, onboarding SaaS ou relacionamento automatizado, o Nexus precisa de:

* consentimento rastreavel
* preferencias por cliente
* politicas de retencao
* trilha de exclusao/exportacao
* classificacao minima de dados pessoais

## Decisoes arquiteturais aprovadas

As decisoes desta fase ficam registradas em `docs/adr/ADR-001` ate `ADR-012`.

Resumo:

* ADR-001 - Nexus como produto independente
* ADR-002 - `company_id` como tenant canonico
* ADR-003 - banco compartilhado multi-tenant
* ADR-004 - migrations formais e fim do DDL runtime
* ADR-005 - tenant context via JWT e middleware
* ADR-006 - settings por tenant com fallback controlado
* ADR-007 - jobs assincronos via fila e worker
* ADR-008 - cache Redis por tenant
* ADR-009 - banco preparado para read replicas
* ADR-010 - estrategia WhatsApp multi-tenant
* ADR-011 - LGPD estrutural e consentimento
* ADR-012 - observabilidade por tenant

## Riscos centrais identificados

### Isolamento de tenant

Risco atual:

* vazamento cruzado de dados por queries sem filtro
* autenticacao historicamente sem escopo de tenant; agora parcialmente endurecida por JWT/API key scoped
* configuracoes globais em `settings`

### Banco de dados

Risco atual:

* schema drift entre `infra/init.sql` e `ensureLegacyTables()`
* colunas e tabelas ainda sem `company_id`
* seeds e artefatos legados coexistindo com estrutura futura

### Operacao

Risco atual:

* VPS unica e PostgreSQL unico como SPOFs
* bot unico como gargalo e ponto de indisponibilidade
* tarefas pesadas ainda parcialmente no fluxo sincrono

### LGPD

Risco atual:

* ausencia de tabelas de consentimento
* ausencia de politica estrutural de retencao/exclusao
* logs e sessoes sem classificacao tenant-aware e privacy-aware

## Ordem aprovada para a Fase 1

Somente apos a aprovacao desta Fase 0:

1. adotar ferramenta de migrations
2. congelar baseline do schema real
3. remover DDL runtime da API
4. introduzir tenant context no JWT e middleware
5. migrar settings para modelo tenant-aware
6. tornar queries criticas tenant-safe
7. introduzir fila e cache com segregacao por tenant

## Avanco da Fase 2

Itens ja aplicados:

* JWT do dashboard com `company_id`
* middleware tenant-aware em `api/src/middleware/tenantContext.js`
* `req.tenant` padronizado
* API keys internas com escopo
* logs de seguranca com metadados tenant-aware
* endurecimento inicial em `users`, `professionals`, `services`, `products`, `appointments` e fila operacional

Itens ainda pendentes para fases seguintes:

* eliminar compatibilidade com registros legados `company_id IS NULL`
* isolar `settings`, `customers`, `sessions`, `requests`, `metrics` e eventos historicos
* propagar tenant guard para recibos, relatorios e outras rotas ainda globais

## Documentos complementares desta fase

* `docs/multitenancy.md`
* `docs/schema-inventory.md`
* `docs/tenant-risk-map.md`
* `docs/observability.md`
* `docs/async-jobs.md`
* `docs/cache-strategy.md`
* `docs/database-read-replicas.md`
* `phase-7-3-read-write-split-preparation-report.md`

## Avanço da Fase 7.3 - Read/Write Split Preparation

Atualização registrada após a Fase 7.3:

* Criada a camada de roteamento lógica `api/src/db/databaseRouter.js` que expõe `getReadPool()`, `getWritePool()`, `queryRead()` e `queryWrite()`.
* Preparadas e testadas as variáveis de ambiente `DATABASE_URL`, `DATABASE_READ_URL` e `DATABASE_WRITE_URL` para suportar conexões físicas segregadas no futuro.
* Migrados com sucesso dois fluxos piloto críticos de leitura (`metricsRepository` e fallbacks de `appointmentFinanceApiService`) para utilizar `queryRead`, pavimentando o caminho para réplicas sem alteração de comportamento de negócio.

