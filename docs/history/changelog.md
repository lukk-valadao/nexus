# Changelog

## 2026-06-02

Atualização da documentação do projeto com os principais avanços e diagnósticos desta sessão.

### Novas implementações e correções

- Documentado o novo fluxo de notificações de profissionais via WhatsApp:
  - criação da tabela `appointment_notifications`
  - serviço `ProfessionalAppointmentNotificationService`
  - suporte aos eventos `new_appointment` e `rescheduled_appointment`
  - anti-duplicidade para `new_appointment`
  - múltiplos registros válidos para `rescheduled_appointment`
  - integração entre API e bot via endpoint interno
  - endpoint interno de notificações em `bot/index.js`
  - logs de envio e status de notificação: `pending`, `sent`, `failed`

- Registrado o fluxo de reagendamento:
  - `PATCH /api/appointments/:id`
  - campos suportados: `appointment_date`, `appointment_time`, `end_time`, `duration_min`, `professional_id`
  - fluxo completo: frontend → PATCH → backend → Notification Service → Bot → WhatsApp profissional

- Documentado o frontend de agenda:
  - `frontend/src/pages/Appointments.jsx`
  - botão `Reagendar`
  - modal de edição de agendamento
  - atualização da lista de agendamentos
  - preservação de filtros existentes
  - feedback visual para o usuário

- Registrado o problema de `Fila Real` em produção:
  - endpoint `GET /api/professionals/queue-status`
  - rebuild necessário para restaurar o funcionamento
  - observação sobre build desatualizado em ambiente de produção

- Documentado a correção do bot:
  - problema `bot_not_ready`
  - causa raiz: estado interno de prontidão fora de sincronia com o WhatsApp real
  - correção: introdução e uso de `botReady`
  - sincronização nos eventos `ready`, `qr` e `disconnected`
  - problema de status simultâneo `online + qr_code` corrigido com limpeza de `qr_code` ao entrar em `online` ou `offline`

### Validação

- PASSOU
  - criação de agendamento
  - reagendamento
  - integração API → Bot
  - gravação em `appointment_notifications`
  - correção do `bot_not_ready`
  - recuperação da Fila Real

- PENDENTE
  - validação final de envio WhatsApp para profissional
  - erro atual: `No LID for user`
  - hipótese atual: problema de resolução do destinatário WhatsApp

- NÃO IMPLEMENTADO
  - normalização E.164 para `whatsapp_number`
  - validação de números no cadastro
  - uso de `client.getNumberId`
  - melhoria de logs de resolução de destinatário

### Incidente operacional local

- Disco chegou a 100% de ocupação
- BuildKit falhando com `no space left on device`
- Ações realizadas:
  - `docker builder prune`
  - `docker system prune`
  - limpeza de cache
- Recuperação de aproximadamente `2 GB`
- Lição aprendida: não usar rebuild completo com menos de `2 GB` livres na partição raiz.
