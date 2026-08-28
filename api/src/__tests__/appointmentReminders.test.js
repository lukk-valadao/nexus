const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ProfessionalAppointmentNotificationService,
  buildReminder24hMessage,
  buildReminder2hMessage,
  normalizeWhatsAppDigits,
} = require('../services/ProfessionalAppointmentNotificationService');
const {
  buildNotificationDispatchJobEnvelope,
  requireNotificationType,
} = require('../jobs/notificationJobs');
const {
  findEligibleAppointmentsForReminder,
  scheduleRemindersForEligibleAppointments,
  calculateReminderWindow,
  formatSaoPauloDateTime,
} = require('../services/appointmentReminderSchedulerService');

function createMockPool(seedData = {}) {
  const appointments = seedData.appointments ? [...seedData.appointments] : [];
  const notifications = seedData.notifications ? [...seedData.notifications] : [];
  const botInstances = seedData.botInstances ? [...seedData.botInstances] : [];

  return {
    appointments,
    notifications,
    botInstances,
    async query(text, params = []) {
      const sql = String(text).toLowerCase();

      // SELECT bot_instances
      if (sql.includes('from bot_instances')) {
        const companyId = params[0];
        const rows = botInstances.filter((b) => !companyId || b.company_id === companyId);
        return { rows, rowCount: rows.length };
      }

      // SELECT appointments for scheduler query
      if (sql.includes('from appointments a') && sql.includes('not exists')) {
        const reminderType = params[0];
        const windowStart = params[1];
        const windowEnd = params[2];
        const companyId = params[3] || null;

        const rows = appointments.filter((a) => {
          if (!['scheduled', 'confirmed'].includes(a.status)) return false;
          if (!a.company_id) return false;
          if (companyId && a.company_id !== companyId) return false;
          if (!a.customer_phone && !a.phone_id) return false;

          // Check NOT EXISTS in notifications
          const hasNotification = notifications.some(
            (n) => n.company_id === a.company_id && n.appointment_id === a.id && n.type === reminderType
          );
          if (hasNotification) return false;

          const appointmentTs = `${a.appointment_date} ${a.appointment_time}`;
          if (windowStart && appointmentTs < windowStart) return false;
          if (windowEnd && appointmentTs > windowEnd) return false;

          return true;
        });

        return { rows, rowCount: rows.length };
      }

      // SELECT single appointment
      if (sql.includes('from appointments') && sql.includes('where id = $1')) {
        const id = params[0];
        const companyId = params[1] || null;
        const row = appointments.find((a) => a.id === id && (!companyId || a.company_id === companyId));
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }

      // SELECT appointment_notifications (check existing)
      if (sql.includes('from appointment_notifications') && sql.includes('limit 1')) {
        const companyId = params[0];
        const appointmentId = params[1];
        const type = params[2];

        const row = notifications.find(
          (n) => n.company_id === companyId && n.appointment_id === appointmentId && n.type === type
        );
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }

      // INSERT INTO appointment_notifications
      if (sql.includes('insert into appointment_notifications')) {
        const appointmentId = params[0];
        const companyId = params[1];
        const type = params[2];
        const recipient = params[3];
        const payload = params[4];

        // Check unique conflict on (company_id, appointment_id, type)
        const conflict = notifications.some(
          (n) => n.company_id === companyId && n.appointment_id === appointmentId && n.type === type
        );

        if (conflict) {
          if (sql.includes('do nothing')) {
            return { rows: [], rowCount: 0 };
          }
        }

        const newRow = {
          id: notifications.length + 1,
          appointment_id: appointmentId,
          professional_id: null,
          company_id: companyId,
          type,
          channel: 'whatsapp',
          recipient,
          status: 'pending',
          payload: typeof payload === 'string' ? JSON.parse(payload) : payload,
          created_at: new Date().toISOString(),
          sent_at: null,
          error_message: null,
        };
        notifications.push(newRow);
        return { rows: [newRow], rowCount: 1 };
      }

      // UPDATE appointment_notifications
      if (sql.includes('update appointment_notifications')) {
        const id = params[0];
        const status = params[1];
        const errorMessage = params[3];
        const sentAt = params[4];

        const row = notifications.find((n) => n.id === id);
        if (row) {
          row.status = status;
          if (errorMessage) row.error_message = errorMessage;
          if (sentAt) row.sent_at = sentAt;
          if (status === 'sent' && !row.sent_at) row.sent_at = new Date().toISOString();
        }
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }

      return { rows: [], rowCount: 0 };
    },
  };
}

function createMockQueue() {
  const jobs = [];
  return {
    jobs,
    async add(name, envelope, opts = {}) {
      const existing = jobs.find((j) => j.opts?.jobId === opts.jobId && j.opts?.jobId !== undefined);
      if (existing) {
        return existing;
      }
      const job = {
        id: opts.jobId || `job_${jobs.length + 1}`,
        name,
        data: envelope,
        opts,
        attemptsMade: 0,
      };
      jobs.push(job);
      return job;
    },
  };
}

test.describe('P1.3-B.2 — Infraestrutura de Lembretes Automáticos de Clientes (24h e 2h)', () => {
  const TENANT_A = '11111111-1111-4111-8111-111111111111';
  const TENANT_B = '22222222-2222-4222-8222-222222222222';

  test('A & B — Criação e formato de mensagens para reminder_24h e reminder_2h', () => {
    const apt = {
      id: 'apt-001',
      customer_name: 'Gabriel Martins',
      customer_phone: '11988887777',
      service_name: 'Corte + Barba Terapia',
      professional_name: 'Mestre Navalha',
      appointment_date: '2026-08-22',
      appointment_time: '14:30:00',
    };

    const msg24h = buildReminder24hMessage(apt);
    assert.ok(msg24h.includes('Gabriel Martins'), 'Deve conter nome do cliente');
    assert.ok(msg24h.includes('Corte + Barba Terapia'), 'Deve conter o serviço');
    assert.ok(msg24h.includes('Mestre Navalha'), 'Deve conter o profissional');
    assert.ok(msg24h.includes('22/08/2026') || msg24h.includes('2026-08-22'), 'Deve conter a data formatada');
    assert.ok(msg24h.includes('14:30'), 'Deve conter a hora');

    const msg2h = buildReminder2hMessage(apt);
    assert.ok(msg2h.includes('Gabriel Martins'), 'Deve conter nome do cliente');
    assert.ok(msg2h.includes('2 horas'), 'Deve avisar da janela de 2 horas');
  });

  test('C & D — Elegibilidade: status "scheduled" e "confirmed" são elegíveis', () => {
    const service = new ProfessionalAppointmentNotificationService({ pool: createMockPool() });

    assert.equal(service.isAppointmentEligibleForReminder({ status: 'scheduled' }), true);
    assert.equal(service.isAppointmentEligibleForReminder({ status: 'confirmed' }), true);
  });

  test('E, F, G, H, I, J — Rejeição estrita de status não elegíveis (waiting, calling, in_progress, completed, cancelled, no_show)', async () => {
    const service = new ProfessionalAppointmentNotificationService({ pool: createMockPool() });

    const ineligibleStatuses = ['waiting', 'calling', 'in_progress', 'completed', 'cancelled', 'no_show', 'unknown', ''];

    for (const status of ineligibleStatuses) {
      assert.equal(
        service.isAppointmentEligibleForReminder({ status }),
        false,
        `Status ${status} deve ser rejeitado`
      );

      const enqueueResult = await service.enqueueReminderNotification({
        id: `apt-${status}`,
        status,
        company_id: TENANT_A,
        customer_phone: '11988887777',
      }, 'reminder_24h');

      assert.equal(enqueueResult.status, 'skipped');
      assert.ok(enqueueResult.reason.includes('ineligible_status'));
    }
  });

  test('K — Isolamento estrito por company_id (Multi-Tenancy)', async () => {
    const pool = createMockPool({
      appointments: [
        {
          id: 'apt-A1',
          company_id: TENANT_A,
          customer_name: 'Cliente Tenant A',
          customer_phone: '11988881111',
          appointment_date: '2026-08-22',
          appointment_time: '14:00:00',
          status: 'scheduled',
        },
        {
          id: 'apt-B1',
          company_id: TENANT_B,
          customer_name: 'Cliente Tenant B',
          customer_phone: '11988882222',
          appointment_date: '2026-08-22',
          appointment_time: '14:00:00',
          status: 'scheduled',
        },
      ],
    });

    const now = new Date('2026-08-21T17:00:00.000Z'); // 14:00 em America/Sao_Paulo (24h antes de 22/08 14:00)

    const eligibleA = await findEligibleAppointmentsForReminder(pool, {
      reminderType: 'reminder_24h',
      now,
      companyId: TENANT_A,
    });

    assert.equal(eligibleA.length, 1);
    assert.equal(eligibleA[0].id, 'apt-A1');
    assert.equal(eligibleA[0].company_id, TENANT_A);

    const eligibleB = await findEligibleAppointmentsForReminder(pool, {
      reminderType: 'reminder_24h',
      now,
      companyId: TENANT_B,
    });

    assert.equal(eligibleB.length, 1);
    assert.equal(eligibleB[0].id, 'apt-B1');
    assert.equal(eligibleB[0].company_id, TENANT_B);
  });

  test('L — JobId Determinístico para 24h e 2h', () => {
    const envelope24h = buildNotificationDispatchJobEnvelope({
      companyId: TENANT_A,
      notificationType: 'reminder_24h',
      appointmentId: 'apt-xyz',
    });
    assert.equal(envelope24h.jobId, `reminder:24h:${TENANT_A}:apt-xyz`);

    const envelope2h = buildNotificationDispatchJobEnvelope({
      companyId: TENANT_A,
      notificationType: 'reminder_2h',
      appointmentId: 'apt-xyz',
    });
    assert.equal(envelope2h.jobId, `reminder:2h:${TENANT_A}:apt-xyz`);
  });

  test('M — Barreira 1: Scheduler Query filtra agendamentos com lembrete já existente', async () => {
    const pool = createMockPool({
      appointments: [
        {
          id: 'apt-1',
          company_id: TENANT_A,
          customer_phone: '11988887777',
          appointment_date: '2026-08-22',
          appointment_time: '14:00:00',
          status: 'scheduled',
        },
      ],
      notifications: [
        {
          company_id: TENANT_A,
          appointment_id: 'apt-1',
          type: 'reminder_24h',
          status: 'sent',
        },
      ],
    });

    const now = new Date('2026-08-21T17:00:00.000Z'); // 14:00 em America/Sao_Paulo (24h antes)

    // 24h já foi enviado -> NÃO deve retornar na query
    const eligible24h = await findEligibleAppointmentsForReminder(pool, {
      reminderType: 'reminder_24h',
      now,
      companyId: TENANT_A,
    });
    assert.equal(eligible24h.length, 0, '24h já enviado deve ser filtrado na query');

    // 2h ainda não foi enviado -> deve ser elegível quando a janela chegar
    const eligible2h = await findEligibleAppointmentsForReminder(pool, {
      reminderType: 'reminder_2h',
      now: new Date('2026-08-22T15:00:00.000Z'), // 12:00 em America/Sao_Paulo (2h antes)
      companyId: TENANT_A,
    });
    assert.equal(eligible2h.length, 1, '2h ainda não enviado deve ser retornado');
  });

  test('N — Barreira 2: BullMQ deduplica enfileiramento repetido com mesmo jobId determinístico', async () => {
    const queue = createMockQueue();
    const pool = createMockPool({
      appointments: [
        {
          id: 'apt-bullmq',
          company_id: TENANT_A,
          customer_phone: '11988887777',
          status: 'scheduled',
        },
      ],
    });

    const service = new ProfessionalAppointmentNotificationService({ pool });

    // Primeiro enfileiramento
    const res1 = await service.enqueueReminderNotification({
      id: 'apt-bullmq',
      company_id: TENANT_A,
      customer_phone: '11988887777',
      status: 'scheduled',
    }, 'reminder_24h', { queue });

    assert.equal(res1.queued, true);
    assert.equal(queue.jobs.length, 1);

    // Segundo enfileiramento imediato (mesmo jobId)
    const res2 = await service.enqueueReminderNotification({
      id: 'apt-bullmq',
      company_id: TENANT_A,
      customer_phone: '11988887777',
      status: 'scheduled',
    }, 'reminder_24h', { queue });

    assert.equal(queue.jobs.length, 1, 'Fila não deve ter job duplicado');
  });

  test('O, P — Barreira 3: Concorrência atômica no banco (dois workers executando simultaneamente)', async () => {
    const pool = createMockPool({
      appointments: [
        {
          id: 'apt-concurrent',
          company_id: TENANT_A,
          customer_phone: '11988887777',
          service_name: 'Barba',
          appointment_date: '2026-08-22',
          appointment_time: '10:00:00',
          status: 'scheduled',
        },
      ],
    });

    let botCallsCount = 0;
    const fetchImpl = async () => {
      botCallsCount += 1;
      return { ok: true, json: async () => ({ delivered: true }) };
    };

    const service1 = new ProfessionalAppointmentNotificationService({
      pool,
      fetchImpl,
      env: { INTERNAL_API_KEY: 'test-key', NOTIFICATION_PROVIDER: 'whatsapp' },
    });
    const service2 = new ProfessionalAppointmentNotificationService({
      pool,
      fetchImpl,
      env: { INTERNAL_API_KEY: 'test-key', NOTIFICATION_PROVIDER: 'whatsapp' },
    });

    // Mock bot route resolver
    service1.botRoutingService.resolveRoute = async () => ({
      targetUrl: 'http://bot-tenant-a:3000/internal/professional-notifications',
      routingSource: 'tenant_registry',
      resolvedInstance: { botInstanceId: 'bot-a' },
    });
    service2.botRoutingService.resolveRoute = async () => ({
      targetUrl: 'http://bot-tenant-a:3000/internal/professional-notifications',
      routingSource: 'tenant_registry',
      resolvedInstance: { botInstanceId: 'bot-a' },
    });

    // Executa simultaneamente no Worker 1 e Worker 2
    const [result1, result2] = await Promise.all([
      service1.notifyReminderEvent({ id: 'apt-concurrent', company_id: TENANT_A }, 'reminder_24h'),
      service2.notifyReminderEvent({ id: 'apt-concurrent', company_id: TENANT_A }, 'reminder_24h'),
    ]);

    const sentResults = [result1, result2].filter((r) => r.status === 'sent');
    const skippedResults = [result1, result2].filter((r) => r.status === 'skipped' && r.duplicate === true);

    assert.equal(sentResults.length, 1, 'Apenas 1 worker deve ter efetuado o disparo');
    assert.equal(skippedResults.length, 1, 'O segundo worker concorrente deve ser skipped por duplicidade');
    assert.equal(botCallsCount, 1, 'Bot deve ser chamado exatamente uma vez');
    assert.equal(pool.notifications.length, 1, 'Apenas 1 registro deve existir em appointment_notifications');
  });

  test('Q — Retry de job com falha tenta novamente sem duplicar se bem-sucedido', async () => {
    const pool = createMockPool({
      appointments: [
        {
          id: 'apt-retry',
          company_id: TENANT_A,
          customer_phone: '11988887777',
          status: 'scheduled',
        },
      ],
    });

    let shouldFail = true;
    let attempts = 0;
    const fetchImpl = async () => {
      attempts += 1;
      if (shouldFail) {
        return { ok: false, status: 500, text: async () => 'bot_timeout' };
      }
      return { ok: true, json: async () => ({ delivered: true }) };
    };

    const service = new ProfessionalAppointmentNotificationService({
      pool,
      fetchImpl,
      env: { INTERNAL_API_KEY: 'test-key', NOTIFICATION_PROVIDER: 'whatsapp' },
    });
    service.botRoutingService.resolveRoute = async () => ({
      targetUrl: 'http://bot:3000/internal/professional-notifications',
      routingSource: 'tenant_registry',
      resolvedInstance: { botInstanceId: 'bot-a' },
    });

    // Tentativa 1: Falha
    await assert.rejects(
      async () => service.notifyReminderEvent({ id: 'apt-retry', company_id: TENANT_A }, 'reminder_24h'),
      /bot_notification_failed/
    );

    assert.equal(pool.notifications[0].status, 'failed');
    assert.equal(attempts, 1);

    // Tentativa 2 (Retry do BullMQ): Bot se recuperou
    shouldFail = false;
    const retryResult = await service.notifyReminderEvent({ id: 'apt-retry', company_id: TENANT_A }, 'reminder_24h');

    assert.equal(retryResult.status, 'sent');
    assert.equal(pool.notifications[0].status, 'sent');
    assert.equal(attempts, 2);

    // Tentativa 3 subsequente (job repetido tardiamente): Deve pular pois já está 'sent'
    const thirdAttempt = await service.notifyReminderEvent({ id: 'apt-retry', company_id: TENANT_A }, 'reminder_24h');
    assert.equal(thirdAttempt.status, 'skipped');
    assert.equal(attempts, 2, 'Não deve chamar o bot se já estiver enviado');
  });

  test('R — Bot Offline (bot_not_ready)', async () => {
    const pool = createMockPool({
      appointments: [
        { id: 'apt-offline', company_id: TENANT_A, customer_phone: '11988887777', status: 'scheduled' },
      ],
    });

    const fetchImpl = async () => ({
      ok: false,
      status: 500,
      text: async () => JSON.stringify({ ok: false, error: 'bot_not_ready' }),
    });

    const service = new ProfessionalAppointmentNotificationService({
      pool,
      fetchImpl,
      env: { INTERNAL_API_KEY: 'test-key', NOTIFICATION_PROVIDER: 'whatsapp' },
    });
    service.botRoutingService.resolveRoute = async () => ({
      targetUrl: 'http://bot:3000/internal/professional-notifications',
      routingSource: 'tenant_registry',
      resolvedInstance: { botInstanceId: 'bot-a' },
    });

    await assert.rejects(
      async () => service.notifyReminderEvent({ id: 'apt-offline', company_id: TENANT_A }, 'reminder_24h'),
      /bot_notification_failed:500/
    );

    assert.equal(pool.notifications[0].status, 'failed');
  });

  test('S — Heartbeat Expirado (bot_instance_stale)', async () => {
    const pool = createMockPool({
      appointments: [
        { id: 'apt-stale', company_id: TENANT_A, customer_phone: '11988887777', status: 'scheduled' },
      ],
    });

    const service = new ProfessionalAppointmentNotificationService({
      pool,
      env: { INTERNAL_API_KEY: 'test-key', NOTIFICATION_PROVIDER: 'whatsapp' },
    });
    service.botRoutingService.resolveRoute = async () => {
      throw new Error('bot_instance_stale:bot-a');
    };

    await assert.rejects(
      async () => service.notifyReminderEvent({ id: 'apt-stale', company_id: TENANT_A }, 'reminder_24h'),
      /bot_instance_stale/
    );
  });

  test('T — Número WhatsApp inexistente (whatsapp_number_not_found)', async () => {
    const pool = createMockPool({
      appointments: [
        { id: 'apt-invalid-num', company_id: TENANT_A, customer_phone: '11988887777', status: 'scheduled' },
      ],
    });

    const fetchImpl = async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ ok: false, error: 'whatsapp_number_not_found' }),
    });

    const service = new ProfessionalAppointmentNotificationService({
      pool,
      fetchImpl,
      env: { INTERNAL_API_KEY: 'test-key', NOTIFICATION_PROVIDER: 'whatsapp' },
    });
    service.botRoutingService.resolveRoute = async () => ({
      targetUrl: 'http://bot:3000/internal/professional-notifications',
      routingSource: 'tenant_registry',
      resolvedInstance: { botInstanceId: 'bot-a' },
    });

    await assert.rejects(
      async () => service.notifyReminderEvent({ id: 'apt-invalid-num', company_id: TENANT_A }, 'reminder_24h'),
      /bot_notification_failed:400/
    );

    assert.equal(pool.notifications[0].status, 'failed');
  });

  test('U — Dispatch bem-sucedido marca status "sent" com timestamp', async () => {
    const pool = createMockPool({
      appointments: [
        { id: 'apt-ok', company_id: TENANT_A, customer_phone: '11999998888', status: 'confirmed', service_name: 'Corte' },
      ],
    });

    const service = new ProfessionalAppointmentNotificationService({
      pool,
      fetchImpl: async () => ({ ok: true, json: async () => ({ delivered: true }) }),
      env: { INTERNAL_API_KEY: 'test-key', NOTIFICATION_PROVIDER: 'whatsapp' },
    });
    service.botRoutingService.resolveRoute = async () => ({
      targetUrl: 'http://bot:3000/internal/professional-notifications',
      routingSource: 'tenant_registry',
      resolvedInstance: { botInstanceId: 'bot-a' },
    });

    const result = await service.notifyReminderEvent({ id: 'apt-ok', company_id: TENANT_A }, 'reminder_24h');
    assert.equal(result.status, 'sent');
    assert.equal(pool.notifications[0].status, 'sent');
    assert.ok(pool.notifications[0].sent_at, 'Deve registrar sent_at');
  });

  test('V — 24h e 2h independentes para o mesmo appointment', async () => {
    const pool = createMockPool({
      appointments: [
        { id: 'apt-both', company_id: TENANT_A, customer_phone: '11999998888', status: 'scheduled', service_name: 'Barba' },
      ],
    });

    const service = new ProfessionalAppointmentNotificationService({
      pool,
      fetchImpl: async () => ({ ok: true, json: async () => ({ delivered: true }) }),
      env: { INTERNAL_API_KEY: 'test-key', NOTIFICATION_PROVIDER: 'whatsapp' },
    });
    service.botRoutingService.resolveRoute = async () => ({
      targetUrl: 'http://bot:3000/internal/professional-notifications',
      routingSource: 'tenant_registry',
      resolvedInstance: { botInstanceId: 'bot-a' },
    });

    const res24h = await service.notifyReminderEvent({ id: 'apt-both', company_id: TENANT_A }, 'reminder_24h');
    const res2h = await service.notifyReminderEvent({ id: 'apt-both', company_id: TENANT_A }, 'reminder_2h');

    assert.equal(res24h.status, 'sent');
    assert.equal(res2h.status, 'sent');
    assert.equal(pool.notifications.length, 2, 'Deve ter 2 registros distintos em appointment_notifications');
    assert.equal(pool.notifications[0].type, 'reminder_24h');
    assert.equal(pool.notifications[1].type, 'reminder_2h');
  });

  test('W — Timezone America/Sao_Paulo nos cálculos de data e hora', () => {
    const nowUtc = new Date('2026-08-21T18:30:00.000Z'); // 15:30 em America/Sao_Paulo (UTC-3)
    const formatted = formatSaoPauloDateTime(nowUtc);
    assert.equal(formatted, '2026-08-21 15:30:00');

    const window24h = calculateReminderWindow(nowUtc, 'reminder_24h', 30);
    assert.equal(window24h.target, '2026-08-22 15:30:00');
    assert.equal(window24h.windowStart, '2026-08-22 15:00:00');
    assert.equal(window24h.windowEnd, '2026-08-22 16:00:00');

    const window2h = calculateReminderWindow(nowUtc, 'reminder_2h', 15);
    assert.equal(window2h.target, '2026-08-21 17:30:00');
    assert.equal(window2h.windowStart, '2026-08-21 17:15:00');
    assert.equal(window2h.windowEnd, '2026-08-21 17:45:00');
  });

  test('X — Varredura completa do Scheduler enfileira lembretes elegíveis sem reprocessar existentes', async () => {
    const pool = createMockPool({
      appointments: [
        {
          id: 'apt-tomorow',
          company_id: TENANT_A,
          customer_phone: '11999991111',
          appointment_date: '2026-08-22',
          appointment_time: '15:30:00',
          status: 'scheduled',
        },
        {
          id: 'apt-soon',
          company_id: TENANT_A,
          customer_phone: '11999992222',
          appointment_date: '2026-08-21',
          appointment_time: '17:30:00',
          status: 'confirmed',
        },
      ],
    });

    const queue = createMockQueue();
    const service = new ProfessionalAppointmentNotificationService({ pool });

    const now = new Date('2026-08-21T18:30:00.000Z'); // 15:30 em SP

    const results = await scheduleRemindersForEligibleAppointments({
      pool,
      queue,
      notificationService: service,
      now,
      windowMinutes: 30,
    });

    assert.equal(results.reminder_24h.enqueued, 1, 'Deve enfileirar 1 para 24h');
    assert.equal(results.reminder_2h.enqueued, 1, 'Deve enfileirar 1 para 2h');
    assert.equal(results.totalEnqueued, 2);
    assert.equal(queue.jobs.length, 2);
  });
});
