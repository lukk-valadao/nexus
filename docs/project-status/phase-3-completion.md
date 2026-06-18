# Nexus — Status Arquitetural

Data: 2026-06-15

## Situação Atual

Fase 0 — Governança
Status: Concluída

Fase 1 — Migrations e Baseline
Status: Concluída

Fase 2 — Tenant Context
Status: Concluída

Fase 3 — Settings por Tenant
Status: Concluída e Validada

## Validado

* settings com company_id
* fallback global controlado
* cache por tenant
* invalidação de cache
* tenant-aware API
* tenant-aware bot loader
* observabilidade tenant-aware
* documentação atualizada
* testes API aprovados
* testes Bot aprovados

## Não Executado

* Deploy
* VPS
* Produção
* GitHub Actions
* Fase 4

## Pendências Conhecidas

* fallback global ainda existe por compatibilidade
* customers continuam globais
* sessions continuam globais
* metrics continuam globais
* appointment_notifications continuam globais
* company_id legado ainda não é obrigatório em toda a superfície operacional
* Node 18 no runtime do bot gera warnings de engine

## Próxima Fase

Fase 4 — Tenantização Operacional

Objetivos previstos:

* customers por tenant
* sessions por tenant
* appointment_notifications por tenant
* metrics por tenant
* requests por tenant
* security_events por tenant
* security_incidents por tenant
* redução progressiva de estruturas globais
* preparação para remoção futura do fallback global

## Observação

Parada planejada ao final da Fase 3.

Nenhuma regra de negócio alterada.
Nenhum deploy executado.
Nenhuma alteração em produção.

Fase 4 — Queries Tenant-Safe, não “Tenantização Operacional” genérica.

A minha proposta anterior era compatível, mas mais ampla. O guia que você trouxe é melhor porque dá o foco correto: impedir vazamento de dados nas consultas antes de continuar expandindo multi-tenant.

A ordem sugerida faz sentido:

professionals
services
products
appointments
leads
blocked_slots
appointment_notifications
financial_items
customers
sessions
metrics
daily_report_dispatches
audit_logs
security_events
fallback_logs
ai_suggestions

Eu só teria atenção especial a três blocos:

1. Começar por catálogo e agenda
professionals, services, products, appointments, blocked_slots

Esse é o coração operacional. Se vazar aqui, uma empresa pode ver equipe, serviços, preços ou agenda de outra.

2. Depois relacionamento e comunicação
leads, customers, sessions, appointment_notifications

Aqui mora o risco de LGPD: telefone, nome, histórico de atendimento e sessão de WhatsApp.

3. Por fim rastros e inteligência
metrics, daily_report_dispatches, audit_logs, security_events, fallback_logs, ai_suggestions

São tabelas de leitura, auditoria e IA. Importantes, mas devem vir depois do núcleo operacional.

Então a Fase 4 correta seria:

garantir que toda query relevante filtre por req.tenant.companyId, sem aceitar company_id externo como fonte de verdade, cobrindo leituras, escritas, updates, deletes, relatórios e joins.

O ponto-chave: não basta a rota ter req.tenant; as queries precisam usar esse tenant em todos os SQLs. Essa é a fase onde a muralha encosta no banco.
analise
