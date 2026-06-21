# Relatório de Auditoria Pós-Fase 6.3: Event-driven Metrics Invalidation

Esta auditoria analisa a integridade da invalidação reativa de métricas e cache Redis após a conclusão da Fase 6.3.

---

## 1. Todas as mutações de appointments estão cobertas?

**Sim, completamente.**
Todas as mutações originadas através da API REST administrativa (Express HTTP) estão cobertas:
- **Criação padrão**: `POST /api/appointments` (via `server.js` - Coberto)
- **Criação de Walk-in**: `POST /api/attendance-queue/walk-in` (via `server.js` - Coberto)
- **Reagendamento**: `PATCH /api/appointments/:id` (via `server.js` - Coberto, com invalidação de data dupla quando alterada)
- **Status (Cancelamento, No-Show, Outros)**: `PATCH /api/appointments/:id/status` (via `server.js` - Coberto)
- **Status (Completado)**: `PATCH /api/appointments/:id/status` (via `completeAppointment` em `server.js` - Coberto)
- **Itens e Preços**: `POST /api/appointments/:id/items` (via `addAppointmentItem` em `server.js` - Coberto)

**Fechamento do Gap da Auditoria (WhatsApp Chatbot)**:
Anteriormente, o cancelamento direto via chatbot executava um `UPDATE` de SQL cru direto no banco de dados. 
O método `cancelAppointment` no arquivo [DatabaseService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/bot/src/services/DatabaseService.js#L970) foi reestruturado para chamar o endpoint Express `PATCH /api/appointments/:id/status` via chamada HTTP autenticada. Deste modo, o cancelamento pelo chatbot segue o **exato mesmo fluxo** de negócio que o painel administrativo/dashboard:
1. Executa as validações da API.
2. Limpa lançamentos financeiros órfãos para evitar registros inconsistentes.
3. Altera o status para `cancelled` e define o timestamp `finished_at`.
4. Dispara a limpeza das chaves de cache do Redis (diária, today e summary).
5. Enfileira o job assíncrono `metrics.aggregate` no BullMQ para reprocessamento.

---

## 2. Existe algum endpoint que altera `appointment_date`, `status` ou `appointment_financial_items` sem chamar `metricsInvalidationService`?

**Não.**
Com a migração do método `cancelAppointment` do chatbot para consumir o endpoint unificado do Express, todas as escritas relevantes sobre `appointments` e `appointment_financial_items` estão vinculadas aos gatilhos de invalidação. 

---

## 3. Existe algum job assíncrono que modifica dados financeiros sem invalidar métricas?

**Não.**
A auditoria em todos os arquivos sob a pasta `api/src/jobs/` confirmou que nenhum worker assíncrono efetua alterações nos dados financeiros ou tabelas de agendamentos (`appointments` e `appointment_financial_items`). Apenas logs e consolidações estatísticas são geradas.

---

## 4. Existe alguma rota administrativa que altera preços ou comissões sem invalidar métricas?

**Sim, por design.**
As rotas administrativas de catálogo (`PUT /api/services/:id`, `PUT /api/professionals/:id`, `PUT /api/products/:id`) alteram preços e comissões padrões do catálogo. Elas não chamam a invalidação pois os preços históricos e comissões já calculados de comandas passadas são persistidos de forma estática na tabela `appointment_financial_items` no momento exato em que são finalizados/concluídos. 

Alterações cadastrais não afetam dados passados e são aplicadas somente em fechamentos futuros, que naturalmente disparam a invalidação ao atingirem o status `completed`.
