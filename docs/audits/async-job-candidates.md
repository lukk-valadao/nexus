# Async Job Candidates Audit

Data da auditoria: 2026-06-17

## Resumo

A base ja possui fluxos claros que devem sair do request sincrono ou do processo principal da API.
O primeiro candidato real para a Fase 5 e o envio do relatorio diario por email.

## Candidatos

| Tarefa | Arquivo/função atual | Fluxo que chama | Duração estimada | Risco de falha | Precisa de retry? | Precisa de tenant/company_id? | Prioridade | Recomendação |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Envio de relatório diário | `api/src/controllers/dailyReportController.js#createSendDailyReportHandler` e `api/src/server.js` | `/api/reports/daily/send`, `frontend/src/pages/Finance.jsx`, automação em `api/src/services/dailyReportAutomationService.js#runAutomatedDailyReportOnce` | Alta. Gera relatório, PDF e email | Alta. SMTP, carga de consulta e falhas de anexos | Sim | Sim | Alta | Agora |
| Geração de PDF | `api/src/services/dailyReportPdfService.js#buildDailyReportPdf` e `api/src/controllers/dailyReportController.js#createGetDailyReportPdfHandler` | `/api/reports/daily/pdf` | Media/alta | Media. Dependencia de dados do relatório e memoria | Opcional | Sim | Media | Futuro |
| Envio de email | `api/src/services/dailyReportEmailService.js#sendDailyReportEmail` | `createSendDailyReportHandler` e automacao diaria | Media | Alta. SMTP e destinatarios ausentes | Sim | Sim | Alta | Agora |
| Notificações de agendamento | `api/src/services/ProfessionalAppointmentNotificationService.js#enqueueAppointmentNotification` e `#notifyAppointmentEvent` | `api/src/server.js` nos fluxos de criar e reagendar agendamento; worker `notifications.dispatch` | Media | Media/alta. Bot, rede e opt-out do profissional | Sim | Sim | Alta | Agora |
| Agregação de métricas | `api/src/services/appointmentFinanceApiService.js#getFinanceStats` e `api/src/server.js#/api/metrics` | Dashboard, consultas de resumo e relatorios | Media | Media. Volume de consulta e agregacoes | Nao urgente | Sim | Media | Futuro |

## Observações

* O envio do relatório diário concentra o maior custo imediato e já possui um contrato de negócio claro.
* As notificações de agendamento agora possuem fila propria com deduplicacao e fallback sincronico.
* A agregação de métricas pode ganhar fila depois que os jobs de relatório e notificações estiverem estabilizados.
