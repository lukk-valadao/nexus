# Guia de Engenharia Evolutiva — Nexus

## Princípio central

O Nexus deve ser construído como um sistema evolutivo, observável, seguro e sustentável.

A regra principal é:

> Projetar para o estágio atual, documentando claramente o caminho de evolução.

Não devemos criar uma arquitetura de astronauta no início, mas também não devemos construir algo sem futuro.

O Nexus nasce simples, mas preparado para crescer.

## Atualização da Fase 8.0

O bot passou a ter uma fundação explícita de tenant antes da adoção de múltiplas sessões reais de WhatsApp.

Estratégia atual:

* `1 bot instance -> 1 companyId`
* `COMPANY_ID` define o tenant operacional do processo
* `BOT_INSTANCE_ID` identifica logicamente a instância do bot
* sessão lógica e locks do roteador usam `companyId + botInstanceId + phone`

Estratégias futuras documentadas:

* `1 container/processo por tenant`, mantendo isolamento forte e lifecycle simples
* gateway WhatsApp externo como alternativa para reduzir dependência de múltiplos Chromium/Puppeteer

Decisão arquitetural desta fase:

> Isolar contexto, sessão, loaders e chamadas internas por tenant antes de escalar runtime, QR Code ou containers.

## Atualização da Fase 8.1

O runtime do bot foi consolidado para reduzir ambiguidade operacional antes da multiplicação de instâncias reais.

Estratégia atual:

* `MessageRouter` tenant-aware é o runtime canônico do processo
* `MessageHandler` legado permanece encapsulado apenas para compatibilidade e transição
* autenticação e storage do `whatsapp-web.js` são segregados por `botInstanceId`
* `COMPANY_ID` e `BOT_INSTANCE_ID` são requisitos de boot, com falha explícita se ausentes
* `bot_status` e `sessions` passam a evoluir para modelo composto por `companyId + botInstanceId`

Decisão arquitetural desta fase:

> Consolidar um runtime único e confiável antes de escalar para múltiplos processos, QR Codes ou gateways externos.

## Atualização pós-Fase 8.2

O laboratório multi-bot validou o isolamento de runtime, sessão e storage entre duas instâncias reais no mesmo ambiente.

Aprendizado arquitetural:

* o sistema deixou de ser apenas conceitualmente multi-bot
* a evidência operacional já existe
* a próxima decisão não é sobre adicionar mais código de negócio, mas sobre consolidar a camada operacional

Decisão arquitetural recomendada após a auditoria:

> Antes de onboarding SaaS multiempresa, endurecer discovery, lifecycle, observabilidade e roteamento operacional entre API e múltiplas instâncias do bot.

Formulação correta deste estágio:

> O Nexus validou runtime multi-bot, mas ainda precisa concluir operação multi-bot administrável antes de onboarding SaaS.

---

# 1. Arquitetura evolutiva

O Nexus não deve começar com Kubernetes, microserviços complexos, Kafka, multi-região ou infraestrutura pesada sem necessidade real.

A primeira fase deve ser pragmática:

* uma VPS
* Docker Compose
* API
* Frontend
* Bot
* PostgreSQL
* Redis opcional
* workers simples

Mas a documentação deve prever evolução para:

* múltiplas instâncias de API
* workers separados
* filas
* cache
* réplicas de leitura do banco
* balanceador de carga
* observabilidade centralizada
* backups automatizados
* estratégia de recuperação

---

# 2. Decisões arquiteturais com justificativa

Toda decisão relevante deve responder:

* Qual problema resolve?
* Por que é necessária agora?
* Qual alternativa foi considerada?
* Qual risco reduz?
* Qual custo operacional adiciona?
* Como pode evoluir depois?

Exemplo:

Não implementar RabbitMQ apenas porque é robusto.

Antes perguntar:

* existe processamento assíncrono real?
* existe gargalo?
* existe risco de timeout?
* existe volume suficiente?
* existe necessidade de retry?

Se a resposta ainda for não, documentar como evolução futura.

---

# 3. Multi-tenancy como fundação

O Nexus será multiempresa.

Decisão base:

> company_id será o tenant canônico.

O banco será compartilhado, com separação lógica por `company_id`.

Não criar banco por cliente no início.

Modelo inicial:

```text
PostgreSQL único
└── tabelas compartilhadas
    └── company_id em entidades tenant-aware
```

Toda entidade operacional deve ser pensada com isolamento por empresa.

Exemplos:

* users
* professionals
* services
* products
* customers
* appointments
* financial_items
* settings
* bot_sessions
* audit_logs
* reports
* jobs

Regra:

```sql
WHERE company_id = ?
```

Toda query sensível deve respeitar o tenant.

---

# 4. Banco preparado para réplicas

Mesmo usando um PostgreSQL único no início, o sistema deve ser desenhado para futura separação entre escrita e leitura.

Modelo inicial:

```text
API
↓
PostgreSQL primary
```

Modelo futuro:

```text
API
├── escrita → PostgreSQL primary
└── leitura pesada → PostgreSQL read replica
```

Devem ser preparados desde cedo:

* queries bem indexadas
* separação entre leitura operacional e relatórios
* evitar queries pesadas em requisições críticas
* relatórios via jobs assíncronos
* possibilidade futura de read replicas
* documentação de queries candidatas a réplica

Candidatos futuros para réplica:

* dashboard financeiro
* relatórios diários
* central de inteligência
* métricas históricas
* consultas analíticas
* exportações

---

# 5. Filas e workers

Tarefas pesadas não devem rodar dentro do ciclo principal de requisição HTTP.

Devem ser tratadas como jobs assíncronos.

Candidatos imediatos:

* relatório diário
* geração de PDF
* envio de e-mail
* notificações
* lembretes
* campanhas
* pesquisa de satisfação
* IA analista
* agregação de métricas
* rotinas de LGPD
* limpeza e retenção de dados

Modelo recomendado:

```text
API
↓
Queue
↓
Worker
↓
Banco / E-mail / IA / WhatsApp
```

Implementação inicial sugerida:

* Redis + BullMQ

Evolução futura possível:

* RabbitMQ
* SQS
* Kafka apenas se houver necessidade real de stream/eventos em larga escala

Regra:

> Toda tarefa que puder falhar, demorar ou precisar de retry deve ser job.

---

# 6. Cache como decisão arquitetural

Cache não deve ser usado para esconder query ruim, mas deve ser considerado antes de escalar banco.

Candidatos a cache:

* catálogo de serviços
* catálogo de produtos
* horários disponíveis
* configurações da empresa
* branding do tenant
* mensagens padrão do bot
* permissões do usuário
* métricas agregadas do dashboard
* dados de leitura frequente e baixa mudança

Modelo inicial:

```text
API
↓
Cache Redis
↓
PostgreSQL
```

Regras:

* cache deve ter TTL
* cache deve ser invalidado em alterações críticas
* cache deve ser separado por company_id
* nunca cachear dado sensível sem necessidade
* nunca vazar dado entre tenants

Exemplo de chave:

```text
tenant:1:services:list
tenant:1:settings
tenant:1:dashboard:summary:2026-06-15
```

---

# 7. Identificação de pontos únicos de falha

Todo módulo deve ser avaliado por SPOF.

Pontos críticos iniciais:

* VPS única
* PostgreSQL único
* Bot único
* Redis único
* storage local
* domínio único
* provedor de WhatsApp único
* SMTP único

Para cada SPOF documentar:

* impacto da falha
* detecção
* mitigação atual
* evolução futura

Exemplo:

```text
SPOF: PostgreSQL único
Impacto: sistema inteiro indisponível
Mitigação atual: backup automatizado
Evolução: replica read-only + backup externo + plano de restore
```

---

# 8. Observabilidade obrigatória

Nenhuma funcionalidade relevante termina apenas com “funcionando”.

Ela deve ter:

* logs de aplicação
* logs de erro
* logs de auditoria
* logs de segurança
* métricas operacionais
* healthcheck
* estratégia de alerta
* rastreabilidade por tenant

Logs devem incluir:

* company_id
* user_id quando existir
* request_id
* origem
* ação
* status
* erro controlado quando houver

Métricas importantes:

* mensagens recebidas
* agendamentos criados
* falhas do bot
* tempo médio de resposta
* jobs pendentes
* jobs com erro
* uso por tenant
* consumo de IA
* envio de e-mails
* notificações entregues
* falhas de login

---

# 9. DevSecOps incorporado

Toda funcionalidade deve ser analisada em quatro dimensões:

## Desenvolvimento

Como será implementada?

## Operação

Como será monitorada?

## Segurança

Quais riscos cria?

## Negócio

Qual valor entrega?

Uma entrega só é considerada completa quando possuir:

* documentação
* código
* testes
* deploy
* rollback
* logs
* monitoramento
* riscos conhecidos
* impacto no tenant
* impacto LGPD quando aplicável

---

# 10. LGPD desde a fundação

Como o Nexus atenderá clientes finais via WhatsApp, a LGPD deve ser parte do núcleo.

Devem ser previstos:

* consentimento
* opt-in
* opt-out
* logs de consentimento
* preferências do cliente
* anonimização
* exportação de dados
* exclusão lógica
* política de privacidade
* termos de uso
* retenção de dados

Tabelas futuras:

* customer_consents
* customer_preferences
* customer_consent_logs
* privacy_requests
* data_retention_policies

Regra:

> Nenhuma campanha, lembrete ou relacionamento ativo deve ser implementado sem base de consentimento.

---

# 11. ADR obrigatório

Toda decisão importante deve gerar ADR em:

```text
docs/adr/
```

ADRs iniciais recomendadas:

* ADR-001 — Nexus como produto independente
* ADR-002 — company_id como tenant canônico
* ADR-003 — banco compartilhado multi-tenant
* ADR-004 — migrations formais
* ADR-005 — tenant context via JWT/middleware
* ADR-006 — settings por tenant
* ADR-007 — filas e workers
* ADR-008 — cache Redis
* ADR-009 — banco preparado para réplicas
* ADR-010 — estratégia WhatsApp multi-tenant
* ADR-011 — LGPD e consentimento
* ADR-012 — observabilidade por tenant

---

# 12. Ordem de evolução recomendada

## Fase 0 — Governança

Sem código funcional.

Criar:

* docs/adr/
* docs/multitenancy.md
* docs/schema-inventory.md
* docs/tenant-risk-map.md
* docs/evolutionary-architecture.md
* docs/observability.md
* docs/async-jobs.md
* docs/cache-strategy.md
* docs/database-read-replicas.md

---

## Fase 1 — Migrations e baseline

Objetivo:

> parar a névoa no banco.

Entregas:

* adotar ferramenta de migrations
* criar baseline do schema atual
* remover ou limitar DDL runtime
* documentar schema real
* mapear tabelas sem company_id

---

## Fase 2 — Tenant Context

Objetivo:

> toda request saber de qual empresa está falando.

Entregas:

* JWT com company_id
* middleware tenant-aware
* req.tenant
* guards de tenant
* API key interna com escopo
* logs com company_id

---

## Fase 3 — Settings por tenant

Objetivo:

> separar identidade, horários, bot, mensagens e branding por empresa.

Entregas:

* settings com company_id
* fallback global controlado
* frontend Settings filtrado por tenant
* bot loader tenant-aware
* cache de settings por tenant

---

## Fase 4 — Queries tenant-safe

Objetivo:

> impedir vazamento de dados.

Ordem sugerida:

* professionals
* services
* products
* appointments
* leads
* blocked_slots
* appointment_notifications
* financial_items
* customers
* sessions
* metrics
* daily_report_dispatches
* audit_logs
* security_events
* fallback_logs
* ai_suggestions

---

## Fase 5 — Filas e workers

Objetivo:

> remover tarefas pesadas do fluxo síncrono.

Implementar:

* Redis
* BullMQ
* worker dedicado
* tabela de job logs
* retries
* backoff
* dead-letter strategy simples
* healthcheck do worker

Primeiros jobs:

* envio de relatório diário
* geração de PDF
* envio de e-mail
* notificações
* agregação de métricas

---

## Fase 6 — Cache

Objetivo:

> reduzir carga do banco e acelerar leituras repetidas.

Implementar cache para:

* settings por tenant
* serviços
* produtos
* horários disponíveis
* dashboard summary
* permissões

Regras:

* TTL por tipo de dado
* invalidar ao editar
* chave sempre com company_id
* não cachear dados sensíveis sem necessidade

---

## Fase 7 — Banco preparado para réplicas

Objetivo:

> separar conceitualmente leitura e escrita.

Ainda sem exigir réplica real no início.

Entregas:

* documentar queries de leitura pesada
* criar camada de acesso preparada para read/write split
* evitar relatórios pesados em requests síncronas
* mover analytics para jobs
* revisar índices
* preparar plano futuro de read replica

---

## Fase 8 — Bot multi-tenant

Objetivo:

> fazer o bot operar por empresa sem perder o que já funciona.

Estratégia inicial:

* uma instância WhatsApp por empresa
* mapear instância → company_id
* sessão com company_id
* mensagens e serviços carregados por tenant
* logs por tenant

Estratégia futura:

* gateway WhatsApp externo
* filas para envio
* controle de rate limit
* isolamento operacional por tenant

---

## Fase 9 — Frontend tenant-aware

Objetivo:

> dashboard operar dentro do tenant autenticado.

Entregas:

* login com company_id
* rotas protegidas
* dashboard filtrado pelo tenant
* settings por tenant
* usuários administrativos por empresa
* remoção de referências legadas ao VKBot

---

## Fase 10 — Landing Page e Portal

Objetivo:

> transformar Nexus em produto SaaS apresentável.

Fluxo:

```text
Landing pública
↓
Login / Criar conta / Solicitar demonstração
↓
Portal da empresa
↓
Dashboard autenticado
```

A Landing deve apresentar:

* o produto
* automação WhatsApp
* agendamento inteligente
* gestão
* relatórios
* segurança
* LGPD
* benefícios
* CTA de demonstração
* CTA de login

---

## Fase 11 — LGPD operacional

Objetivo:

> suportar relacionamento com clientes de forma segura.

Entregas:

* consentimentos
* preferências
* opt-in
* opt-out
* logs
* política pública
* exportação
* anonimização
* retenção

---

## Fase 12 — Observabilidade SaaS

Objetivo:

> operar o Nexus como produto.

Entregas:

* logs por tenant
* health por serviço
* status de filas
* dashboard operacional interno
* auditoria
* backup lógico por tenant
* métricas de uso
* alertas

---

# Regra final

Nenhuma funcionalidade relevante deve ser implementada antes de:

1. entendimento do problema
2. documentação do requisito
3. análise arquitetural
4. avaliação de segurança
5. avaliação operacional
6. planejamento de testes
7. planejamento de deploy
8. estratégia de rollback

O código é apenas uma das etapas.

O objetivo do Nexus não é apenas funcionar.

O objetivo é ser:

* evolutivo
* multi-tenant
* observável
* seguro
* documentado
* sustentável
* preparado para escala gradual
