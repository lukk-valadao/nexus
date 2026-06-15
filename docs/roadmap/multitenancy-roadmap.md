Roadmap recomendado
Fase 0 — Governança

Sem código funcional.

Criar:

docs/adr/
docs/multitenancy.md
docs/schema-inventory.md
docs/tenant-risk-map.md

ADRs mínimos:

ADR-001 company_id como tenant canônico
ADR-002 modelo banco compartilhado + tenant_id
ADR-003 resolução de tenant por JWT/middleware
ADR-004 settings por tenant
ADR-005 estratégia WhatsApp multi-tenant
ADR-006 migrations formais
Fase 1 — Migrations e baseline

Objetivo: parar a névoa no banco.

Entregas:

adotar ferramenta de migrations
criar migration baseline
remover/limitar DDL runtime
documentar schema real
Fase 2 — Tenant Context

Objetivo: toda request saber “de qual empresa estou falando”.

Entregas:

JWT com company_id
middleware tenant-aware
req.tenant
guards de tenant
API key interna com escopo
Fase 3 — Settings por tenant

Objetivo: separar identidade, horários, bot, mensagens e branding por empresa.

Entregas:

settings com company_id
fallback global opcional
frontend Settings filtrado por tenant
bot loader tenant-aware
Fase 4 — Queries tenant-safe

Objetivo: impedir vazamento de dados.

Ordem:

professionals
services
products
appointments
leads
blocked_slots
appointment_notifications
financial_items

Depois:

customers
sessions
metrics
daily_report_dispatches
audit_logs
security_events
fallback_logs
ai_suggestions
Fase 5 — Bot multi-tenant

Aqui sim decidir:

A) múltiplas instâncias whatsapp-web.js
B) gateway WhatsApp externo

Minha inclinação: gateway externo, porque o Nexus quer virar SaaS. Manter vários Puppeteers na VPS pode virar castelo de cartas: RAM, sessões, QR Code, queda de browser, volume, isolamento.

Fase 6 — LGPD e Relacionamento

Antes de campanhas.

Entregas:

customer_consents
customer_preferences
customer_consent_logs
opt-in
opt-out
política acessível no menu
retorno 30/45/60 dias com consentimento
Fase 7 — Observabilidade e operação SaaS

Entregas:

logs por tenant
health por serviço
fila/job status
auditoria
backup por tenant lógico
métricas de uso
Minha decisão técnica principal

Eu seguiria com:

Banco compartilhado + company_id como tenant_id canônico

Não criaria banco por cliente nem schema por cliente agora.

E também adotaria esta regra de ouro:

Antes de nova feature grande:
migrations + tenant context + settings tenant-aware.

Sem isso, qualquer evolução futura — IA, campanha, central de inteligência, multiempresa — vai nascer em cima de areia movediça.