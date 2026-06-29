const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ProfessionalAppointmentNotificationService,
  buildNotificationMessage,
  buildRescheduledAppointmentMessage,
  isRecipientAllowed,
  parseBooleanEnv,
  resolveAllowlist,
  resolveNotificationProvider,
  isValidWhatsAppDigits,
  normalizeWhatsAppDigits,
} = require('../services/ProfessionalAppointmentNotificationService');

function createFakePool({ appointments = [], professionals = [], botStatuses = [] } = {}) {
  const notificationLogs = [];
  let logId = 1;

  return {
    notificationLogs,
    async query(text, params) {
      const sql = String(text || '').toLowerCase();

      if (sql.includes('select * from bot_status')) {
        const companyId = params[0];
        let rows = botStatuses.filter((item) => item.company_id === companyId);
        if (sql.includes('enabled = true')) {
          rows = rows.filter((item) => item.enabled !== false);
        }
        if (params[1]) {
          rows = rows.filter((item) => item.bot_instance_id === params[1]);
        }
        rows.sort((a, b) => new Date(b.last_heartbeat_at) - new Date(a.last_heartbeat_at));
        return { rowCount: rows.length, rows };
      }

      if (sql.includes('select * from appointments where id = $1')) {
        const appointment = appointments.find((item) => item.id === params[0]);
        return { rowCount: appointment ? 1 : 0, rows: appointment ? [appointment] : [] };
      }

      if (sql.includes('select id, name, phone, whatsapp_number, notify_new_appointments from professionals where id = $1')) {
        const professional = professionals.find((item) => item.id === params[0]);
        return { rowCount: professional ? 1 : 0, rows: professional ? [professional] : [] };
      }

      if (sql.includes('select id') && sql.includes('from appointment_notifications')) {
        const [appointmentId, companyId, professionalId, type] = params;
        const existing = notificationLogs.find((item) =>
          item.appointment_id === appointmentId &&
          item.company_id === companyId &&
          item.professional_id === professionalId &&
          item.type === type
        );
        return existing ? { rowCount: 1, rows: [existing] } : { rowCount: 0, rows: [] };
      }

      if (sql.includes('insert into appointment_notifications') && sql.includes("'pending'")) {
        const [appointmentId, professionalId, companyId, type, recipient, payload] = params;
        const isNewAppointment = type === 'new_appointment';
        const duplicate = isNewAppointment
          ? notificationLogs.find((item) =>
              item.appointment_id === appointmentId &&
              item.professional_id === professionalId &&
              item.type === type &&
              item.company_id === companyId
            )
          : null;

        if (duplicate) return { rowCount: 0, rows: [] };

        const row = {
          id: logId++,
          appointment_id: appointmentId,
          professional_id: professionalId,
          company_id: companyId,
          recipient,
          type,
          status: 'pending',
          payload: JSON.parse(payload),
          error_message: null,
          sent_at: null,
        };
        notificationLogs.push(row);
        return { rowCount: 1, rows: [row] };
      }

      if (sql.includes('insert into appointment_notifications') && sql.includes("'skipped'")) {
        const [appointmentId, professionalId, companyId, type, recipient, payload, errorMessage] = params;
        const existing = notificationLogs.find((item) =>
          item.appointment_id === appointmentId &&
          item.professional_id === professionalId &&
          item.type === type &&
          item.company_id === companyId
        );

        if (existing) {
          existing.status = 'skipped';
          existing.payload = JSON.parse(payload);
          existing.error_message = errorMessage;
          return { rowCount: 1, rows: [existing] };
        }

        const row = {
          id: logId++,
          appointment_id: appointmentId,
          professional_id: professionalId,
          company_id: companyId,
          recipient,
          type,
          status: 'skipped',
          payload: JSON.parse(payload),
          error_message: errorMessage,
          sent_at: null,
        };
        notificationLogs.push(row);
        return { rowCount: 1, rows: [row] };
      }

      if (sql.includes('update appointment_notifications')) {
        const [logIdValue, status, payload, error, sentAt] = params;
        const log = notificationLogs.find((item) => item.id === logIdValue);
        if (!log) return { rowCount: 0, rows: [] };
        log.status = status;
        if (payload) {
          log.payload = JSON.parse(payload);
        }
        log.error_message = error;
        if (status === 'sent') {
          log.sent_at = sentAt || new Date().toISOString();
        }
        return { rowCount: 1, rows: [log] };
      }

      throw new Error(`Unhandled SQL in test fake: ${text}`);
    },
  };
}

function createService({ env = {}, appointments, professionals, botStatuses = [], fetchImpl } = {}) {
  const pool = createFakePool({ appointments, professionals, botStatuses });
  const loggerCalls = {
    error: [],
    warn: [],
    info: [],
  };
  const logger = {
    error(...args) {
      loggerCalls.error.push(args);
    },
    warn(...args) {
      loggerCalls.warn.push(args);
    },
    info(...args) {
      loggerCalls.info.push(args);
    },
  };
  const service = new ProfessionalAppointmentNotificationService({
    pool,
    fetchImpl,
    env: {
      NOTIFICATION_PROVIDER: 'mock',
      ADMIN_API_KEY: 'secret',
      BOT_INTERNAL_URL: 'http://bot:3010/internal/professional-notifications',
      NODE_ENV: 'test',
      ...env,
    },
    logger,
  });

  return { pool, service, loggerCalls };
}

test('buildNotificationMessage renders booking details for the professional', () => {
  const message = buildNotificationMessage({
    customer_name: 'Oslo',
    service_name: 'Combo Total',
    appointment_date: '2026-06-02',
    appointment_time: '11:00:00',
    professional_name: 'Luciano',
    price: 80,
    source: 'web',
    professional_preference: 'any',
  });

  assert.match(message, /Oslo/);
  assert.match(message, /Combo Total/);
  assert.match(message, /11:00/);
  assert.match(message, /Luciano/);
  assert.match(message, /R\$ 80\.00/);
});

test('buildRescheduledAppointmentMessage renders updated schedule details', () => {
  const message = buildRescheduledAppointmentMessage({
    customer_name: 'Oslo',
    service_name: 'Combo Total',
    appointment_date: '2026-06-03',
    appointment_time: '15:30:00',
  });

  assert.match(message, /Agendamento atualizado/);
  assert.match(message, /03\/06\/2026/);
  assert.match(message, /15:30/);
});

test('normalizeWhatsAppDigits prefixes Brazilian local numbers with country code', () => {
  assert.equal(normalizeWhatsAppDigits('41 99566-2156'), '5541995662156');
  assert.equal(normalizeWhatsAppDigits('5541995662156'), '5541995662156');
  assert.equal(isValidWhatsAppDigits('41 99566-2156'), true);
  assert.equal(isValidWhatsAppDigits('12345'), false);
});

test('config helpers support legacy and new environment variable names', () => {
  assert.equal(resolveNotificationProvider({ PROFESSIONAL_NOTIFICATION_PROVIDER: 'whatsapp' }), 'whatsapp');
  assert.equal(resolveNotificationProvider({ NOTIFICATION_PROVIDER: 'mock' }), 'mock');
  assert.equal(parseBooleanEnv('true', false), true);
  assert.equal(parseBooleanEnv('false', true), false);
  assert.deepEqual(
    resolveAllowlist({ WHATSAPP_NOTIFICATION_ALLOWLIST: '5541999999999, (41) 98888-7777' }),
    ['5541999999999', '5541988887777']
  );
  assert.equal(isRecipientAllowed('5541999999999', { WHATSAPP_NOTIFICATION_ALLOWLIST: '5541999999999' }), true);
  assert.equal(isRecipientAllowed('5541888888888', { WHATSAPP_NOTIFICATION_ALLOWLIST: '5541999999999' }), false);
});

test('sends a mock notification for explicit professional bookings', async () => {
  const appointment = {
    id: 'appt-1',
    professional_id: 'prof-1',
    customer_name: 'Cliente',
    service_name: 'Corte',
    appointment_date: '2026-06-02',
    appointment_time: '10:00:00',
    price: 45,
    source: 'web',
    professional_preference: 'explicit',
    status: 'scheduled',
  };
  const professional = {
    id: 'prof-1',
    name: 'Luciano',
    phone: '5541999999999',
    whatsapp_number: '5541999999999',
    notify_new_appointments: true,
  };

  const { pool, service } = createService({ appointments: [appointment], professionals: [professional] });
  const result = await service.notifyNewAppointment(appointment);

  assert.equal(result.status, 'sent');
  assert.equal(result.simulated, true);
  assert.equal(pool.notificationLogs.length, 1);
  assert.equal(pool.notificationLogs[0].status, 'sent');
});

test('sends whatsapp notification through bot endpoint for any bookings', async () => {
  const sentPayloads = [];
  const appointment = {
    id: 'appt-2',
    professional_id: 'prof-2',
    customer_name: 'Cliente 2',
    service_name: 'Combo',
    appointment_date: '2026-06-02',
    appointment_time: '13:00:00',
    price: 90,
    source: 'whatsapp',
    professional_preference: 'any',
    status: 'scheduled',
  };
  const professional = {
    id: 'prof-2',
    name: 'Davi',
    phone: null,
    whatsapp_number: '5541888888888',
    notify_new_appointments: true,
  };

  const { pool, service } = createService({
    appointments: [appointment],
    professionals: [professional],
    env: { NOTIFICATION_PROVIDER: 'whatsapp', NODE_ENV: 'production', ALLOW_LEGACY_BOT_FALLBACK: 'true' },
    fetchImpl: async (url, options) => {
      sentPayloads.push({ url, options });
      return { ok: true, json: async () => ({ success: true }) };
    },
  });

  const result = await service.notifyNewAppointment(appointment);

  assert.equal(result.status, 'sent');
  assert.equal(sentPayloads.length, 1);
  assert.match(sentPayloads[0].options.body, /Cliente 2/);
  assert.equal(pool.notificationLogs[0].status, 'sent');
});

test('skips notification when professional opted out', async () => {
  const appointment = { id: 'appt-3', professional_id: 'prof-3', status: 'scheduled' };
  const professional = {
    id: 'prof-3',
    name: 'Profissional',
    phone: '5541777777777',
    whatsapp_number: null,
    notify_new_appointments: false,
  };

  const { pool, service } = createService({ appointments: [appointment], professionals: [professional] });
  const result = await service.notifyNewAppointment(appointment);

  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'professional_opted_out');
  assert.equal(pool.notificationLogs[0].status, 'skipped');
});

test('skips notification when professional has no valid number', async () => {
  const appointment = { id: 'appt-4', professional_id: 'prof-4', status: 'scheduled' };
  const professional = {
    id: 'prof-4',
    name: 'Sem Numero',
    phone: null,
    whatsapp_number: null,
    notify_new_appointments: true,
  };

  const { pool, service } = createService({ appointments: [appointment], professionals: [professional] });
  const result = await service.notifyNewAppointment(appointment);

  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'missing_professional_phone');
});

test('skips real send when provider is disabled', async () => {
  const appointment = { id: 'appt-5', professional_id: 'prof-5', status: 'scheduled' };
  const professional = {
    id: 'prof-5',
    name: 'Disabled',
    phone: '5541666666666',
    whatsapp_number: null,
    notify_new_appointments: true,
  };

  const { pool, service } = createService({
    appointments: [appointment],
    professionals: [professional],
    env: { NOTIFICATION_PROVIDER: 'disabled' },
  });

  const result = await service.notifyNewAppointment(appointment);

  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'provider_disabled');
  assert.equal(pool.notificationLogs[0].status, 'skipped');
});

test('skips send when PROFESSIONAL_NOTIFICATIONS_ENABLED disables the flow', async () => {
  const appointment = { id: 'appt-disabled', professional_id: 'prof-disabled', status: 'scheduled' };
  const professional = {
    id: 'prof-disabled',
    name: 'Disabled',
    phone: '5541666666666',
    whatsapp_number: null,
    notify_new_appointments: true,
  };

  const { pool, service } = createService({
    appointments: [appointment],
    professionals: [professional],
    env: {
      PROFESSIONAL_NOTIFICATIONS_ENABLED: 'false',
      PROFESSIONAL_NOTIFICATION_PROVIDER: 'whatsapp',
    },
    fetchImpl: async () => {
      throw new Error('should_not_send');
    },
  });

  const result = await service.notifyNewAppointment(appointment);

  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'professional_notifications_disabled');
  assert.equal(pool.notificationLogs[0].status, 'skipped');
  assert.equal(pool.notificationLogs[0].error_message, 'professional_notifications_disabled');
});

test('does not send duplicate notifications for the same appointment and professional', async () => {
  const appointment = { id: 'appt-6', professional_id: 'prof-6', status: 'scheduled' };
  const professional = {
    id: 'prof-6',
    name: 'Dup',
    phone: '5541555555555',
    whatsapp_number: null,
    notify_new_appointments: true,
  };

  const { pool, service } = createService({ appointments: [appointment], professionals: [professional] });

  const first = await service.notifyNewAppointment(appointment);
  const second = await service.notifyNewAppointment(appointment);

  assert.equal(first.status, 'sent');
  assert.equal(second.status, 'skipped');
  assert.equal(second.reason, 'duplicate_notification');
  assert.equal(pool.notificationLogs.length, 1);
});

test('enqueue notification rejects invalid companyId before creating a job', async () => {
  const appointment = {
    id: 'appt-invalid-company',
    professional_id: 'prof-invalid-company',
    company_id: 'company-a',
    status: 'scheduled',
  };
  const professional = {
    id: 'prof-invalid-company',
    name: 'Invalid Company',
    phone: '5541999999999',
    whatsapp_number: null,
    notify_new_appointments: true,
  };

  const { service } = createService({ appointments: [appointment], professionals: [professional] });

  await assert.rejects(
    () => service.enqueueNewAppointmentNotification(appointment, {
      queue: {
        async add() {
          throw new Error('should not be called');
        },
      },
      requestedBy: 'api',
    }),
    /valid UUID/
  );
});

test('fails gracefully when bot rejects the professional number as invalid', async () => {
  const appointment = {
    id: 'appt-invalid-number',
    professional_id: 'prof-invalid-number',
    status: 'scheduled',
    customer_name: 'Cliente',
    service_name: 'Corte',
  };
  const professional = {
    id: 'prof-invalid-number',
    name: 'Numero Invalido',
    phone: '5541222333444',
    whatsapp_number: null,
    notify_new_appointments: true,
  };

  const { pool, service } = createService({
    appointments: [appointment],
    professionals: [professional],
    env: {
      PROFESSIONAL_NOTIFICATION_PROVIDER: 'whatsapp',
      PROFESSIONAL_NOTIFICATIONS_ENABLED: 'true',
      NODE_ENV: 'production',
      ALLOW_LEGACY_BOT_FALLBACK: 'true',
    },
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: 'whatsapp_number_not_found' }),
    }),
  });

  const result = await service.notifyNewAppointment(appointment);

  assert.equal(result.status, 'failed');
  assert.match(result.reason, /bot_notification_failed:400/);
  assert.equal(pool.notificationLogs[0].status, 'failed');
  assert.match(pool.notificationLogs[0].error_message, /bot_notification_failed:400/);
});

test('skips malformed professional whatsapp numbers before calling the bot', async () => {
  const appointment = { id: 'appt-invalid-phone', professional_id: 'prof-invalid-phone', status: 'scheduled' };
  const professional = {
    id: 'prof-invalid-phone',
    name: 'Numero Curto',
    phone: '12345',
    whatsapp_number: null,
    notify_new_appointments: true,
  };

  const { pool, service } = createService({
    appointments: [appointment],
    professionals: [professional],
    env: {
      PROFESSIONAL_NOTIFICATION_PROVIDER: 'whatsapp',
      PROFESSIONAL_NOTIFICATIONS_ENABLED: 'true',
      NODE_ENV: 'production',
    },
    fetchImpl: async () => {
      throw new Error('should_not_send');
    },
  });

  const result = await service.notifyNewAppointment(appointment);

  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'invalid_professional_phone');
  assert.equal(pool.notificationLogs[0].status, 'skipped');
  assert.equal(pool.notificationLogs[0].error_message, 'invalid_professional_phone');
});

test('enforces whatsapp allowlist whenever it is configured', async () => {
  const appointment = { id: 'appt-allowlist', professional_id: 'prof-allowlist', status: 'scheduled' };
  const professional = {
    id: 'prof-allowlist',
    name: 'Fora Lista',
    phone: '5541777777777',
    whatsapp_number: null,
    notify_new_appointments: true,
  };

  const { pool, service } = createService({
    appointments: [appointment],
    professionals: [professional],
    env: {
      PROFESSIONAL_NOTIFICATION_PROVIDER: 'whatsapp',
      PROFESSIONAL_NOTIFICATIONS_ENABLED: 'true',
      NODE_ENV: 'production',
      WHATSAPP_NOTIFICATION_ALLOWLIST: '5541999999999',
    },
    fetchImpl: async () => {
      throw new Error('should_not_send');
    },
  });

  const result = await service.notifyNewAppointment(appointment);

  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'number_not_allowlisted');
  assert.equal(pool.notificationLogs[0].status, 'skipped');
  assert.equal(pool.notificationLogs[0].error_message, 'number_not_allowlisted');
});

test('does not notify cancelled appointments', async () => {
  const appointment = { id: 'appt-7', professional_id: 'prof-7', status: 'cancelled' };
  const professional = {
    id: 'prof-7',
    name: 'Cancelado',
    phone: '5541444444444',
    whatsapp_number: null,
    notify_new_appointments: true,
  };

  const { pool, service } = createService({ appointments: [appointment], professionals: [professional] });
  const result = await service.notifyNewAppointment(appointment);

  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'cancelled_appointment');
});

test('deduplicates rescheduled notifications for the same appointment', async () => {
  const appointment = {
    id: 'appt-8',
    professional_id: 'prof-8',
    customer_name: 'Cliente 8',
    service_name: 'Barba',
    appointment_date: '2026-06-05',
    appointment_time: '16:00:00',
    status: 'scheduled',
  };
  const professional = {
    id: 'prof-8',
    name: 'Reagenda',
    phone: '5541333333333',
    whatsapp_number: null,
    notify_new_appointments: true,
  };

  const { pool, service } = createService({ appointments: [appointment], professionals: [professional] });

  const first = await service.notifyRescheduledAppointment(appointment);
  const second = await service.notifyRescheduledAppointment({
    ...appointment,
    appointment_time: '17:00:00',
  });

  assert.equal(first.status, 'sent');
  assert.equal(second.status, 'skipped');
  assert.equal(second.reason, 'duplicate_notification');
  assert.equal(pool.notificationLogs.length, 1);
  assert.equal(pool.notificationLogs[0].type, 'rescheduled_appointment');
});

test('resolveInstance returns correct destination and dynamic routing success works', async () => {
  const appointment = {
    id: 'appt-route-success',
    company_id: 'e5e8e811-1a3b-48bb-a8a2-710f27914f6b',
    professional_id: 'prof-route-success',
    status: 'scheduled',
    customer_name: 'Success Client',
    service_name: 'Corte',
  };
  const professional = {
    id: 'prof-route-success',
    name: 'Success Prof',
    phone: '5541999999999',
    whatsapp_number: '5541999999999',
    notify_new_appointments: true,
  };
  const botStatuses = [
    {
      company_id: 'e5e8e811-1a3b-48bb-a8a2-710f27914f6b',
      bot_instance_id: 'bot-success',
      internal_host: 'bot_tenant_success',
      internal_port: 3012,
      enabled: true,
      last_heartbeat_at: new Date().toISOString(), // Fresh
      readiness: 'ready',
    }
  ];

  const sentPayloads = [];
  const { service, loggerCalls } = createService({
    appointments: [appointment],
    professionals: [professional],
    botStatuses,
    env: { NOTIFICATION_PROVIDER: 'whatsapp', NODE_ENV: 'production' },
    fetchImpl: async (url, options) => {
      sentPayloads.push({ url, options });
      return { ok: true, json: async () => ({ success: true }) };
    },
  });

  const result = await service.notifyNewAppointment(appointment, { requestId: 'req-success-123' });

  assert.equal(result.status, 'sent');
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].url, 'http://bot_tenant_success:3012/internal/professional-notifications');
  assert.equal(sentPayloads[0].options.headers['x-bot-instance-id'], 'bot-success');
  assert.equal(loggerCalls.warn.length, 0);
  assert.match(loggerCalls.info[0][0], /\[ROUTING SUCCESS\]/);
  assert.equal(loggerCalls.info[0][1].routingSource, 'tenant_registry');
  assert.equal(loggerCalls.info[0][1].companyId, appointment.company_id);
  assert.equal(loggerCalls.info[0][1].botInstanceId, 'bot-success');
  assert.equal(loggerCalls.info[0][1].notificationType, 'new_appointment');
  assert.equal(loggerCalls.info[0][1].appointmentId, appointment.id);
});

test('stale blocks sending', async () => {
  const appointment = {
    id: 'appt-route-stale',
    company_id: 'e5e8e811-1a3b-48bb-a8a2-710f27914f6c',
    professional_id: 'prof-route-stale',
    status: 'scheduled',
    customer_name: 'Stale Client',
    service_name: 'Corte',
  };
  const professional = {
    id: 'prof-route-stale',
    name: 'Stale Prof',
    phone: '5541999999999',
    whatsapp_number: '5541999999999',
    notify_new_appointments: true,
  };
  const botStatuses = [
    {
      company_id: 'e5e8e811-1a3b-48bb-a8a2-710f27914f6c',
      bot_instance_id: 'bot-stale',
      internal_host: 'bot_tenant_stale',
      internal_port: 3012,
      enabled: true,
      last_heartbeat_at: new Date(Date.now() - 70000).toISOString(), // 70s ago -> stale (> 60s)
      readiness: 'ready',
    }
  ];

  const { service, loggerCalls } = createService({
    appointments: [appointment],
    professionals: [professional],
    botStatuses,
    env: { NOTIFICATION_PROVIDER: 'whatsapp', NODE_ENV: 'production' },
    fetchImpl: async () => {
      throw new Error('should not be called');
    },
  });

  const result = await service.notifyNewAppointment(appointment);
  assert.equal(result.status, 'failed');
  assert.match(result.reason, /bot_instance_stale/);
  assert.match(loggerCalls.error[0][0], /\[ROUTING FAILURE\]/);
  assert.equal(loggerCalls.error[0][1].routingSource, 'tenant_registry');
  assert.equal(loggerCalls.error[0][1].botInstanceId, 'bot-stale');
});

test('disabled blocks sending', async () => {
  const appointment = {
    id: 'appt-route-disabled',
    company_id: 'e5e8e811-1a3b-48bb-a8a2-710f27914f6d',
    professional_id: 'prof-route-disabled',
    status: 'scheduled',
    customer_name: 'Disabled Client',
    service_name: 'Corte',
  };
  const professional = {
    id: 'prof-route-disabled',
    name: 'Disabled Prof',
    phone: '5541999999999',
    whatsapp_number: '5541999999999',
    notify_new_appointments: true,
  };
  const botStatuses = [
    {
      company_id: 'e5e8e811-1a3b-48bb-a8a2-710f27914f6d',
      bot_instance_id: 'bot-disabled',
      internal_host: 'bot_tenant_disabled',
      internal_port: 3012,
      enabled: false, // Disabled
      last_heartbeat_at: new Date().toISOString(),
      readiness: 'ready',
    }
  ];

  const { service, loggerCalls } = createService({
    appointments: [appointment],
    professionals: [professional],
    botStatuses,
    env: { NOTIFICATION_PROVIDER: 'whatsapp', NODE_ENV: 'production' },
    fetchImpl: async () => {
      throw new Error('should not be called');
    },
  });

  const result = await service.notifyNewAppointment(appointment);
  assert.equal(result.status, 'failed');
  assert.match(result.reason, /bot_instance_disabled/);
  assert.match(loggerCalls.error[0][0], /\[ROUTING FAILURE\]/);
  assert.equal(loggerCalls.error[0][1].routingSource, 'tenant_registry');
  assert.equal(loggerCalls.error[0][1].botInstanceId, 'bot-disabled');
});

test('fallback legado usa BOT_INTERNAL_URL quando registry nao resolve e fallback esta permitido', async () => {
  const appointment = {
    id: 'appt-route-fallback',
    company_id: 'e5e8e811-1a3b-48bb-a8a2-710f27914f6e',
    professional_id: 'prof-route-fallback',
    status: 'scheduled',
    customer_name: 'Fallback Client',
    service_name: 'Corte',
  };
  const professional = {
    id: 'prof-route-fallback',
    name: 'Fallback Prof',
    phone: '5541999999999',
    whatsapp_number: '5541999999999',
    notify_new_appointments: true,
  };
  const botStatuses = []; // No registered instances

  const sentPayloads = [];
  const { service, loggerCalls } = createService({
    appointments: [appointment],
    professionals: [professional],
    botStatuses,
    env: {
      NOTIFICATION_PROVIDER: 'whatsapp',
      NODE_ENV: 'production',
      BOT_INTERNAL_URL: 'http://fallback-legacy-bot:9999/internal/professional-notifications',
      ALLOW_LEGACY_BOT_FALLBACK: 'true',
    },
    fetchImpl: async (url, options) => {
      sentPayloads.push({ url, options });
      return { ok: true, json: async () => ({ success: true }) };
    },
  });

  const result = await service.notifyNewAppointment(appointment);
  assert.equal(result.status, 'sent');
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].url, 'http://fallback-legacy-bot:9999/internal/professional-notifications');
  assert.equal(loggerCalls.warn[0][1].routingSource, 'legacy_env');
  assert.equal(loggerCalls.warn[0][1].companyId, appointment.company_id);
  assert.equal(loggerCalls.warn[0][1].notificationType, 'new_appointment');
});

test('usa fallback hardcoded quando registry nao resolve, BOT_INTERNAL_URL esta vazio e legado esta permitido', async () => {
  const appointment = {
    id: 'appt-route-default-fallback',
    company_id: 'e5e8e811-1a3b-48bb-a8a2-710f27914f60',
    professional_id: 'prof-route-default-fallback',
    status: 'scheduled',
    customer_name: 'Default Fallback Client',
    service_name: 'Corte',
  };
  const professional = {
    id: 'prof-route-default-fallback',
    name: 'Default Fallback Prof',
    phone: '5541999999999',
    whatsapp_number: '5541999999999',
    notify_new_appointments: true,
  };

  const sentPayloads = [];
  const { service, loggerCalls } = createService({
    appointments: [appointment],
    professionals: [professional],
    botStatuses: [],
    env: {
      NOTIFICATION_PROVIDER: 'whatsapp',
      NODE_ENV: 'production',
      BOT_INTERNAL_URL: '',
      ALLOW_LEGACY_BOT_FALLBACK: 'true',
    },
    fetchImpl: async (url, options) => {
      sentPayloads.push({ url, options });
      return { ok: true, json: async () => ({ success: true }) };
    },
  });

  const result = await service.notifyNewAppointment(appointment);
  assert.equal(result.status, 'sent');
  assert.equal(sentPayloads[0].url, 'http://bot:3010/internal/professional-notifications');
  assert.equal(loggerCalls.warn[0][1].routingSource, 'legacy_default');
  assert.equal(loggerCalls.warn[1][1].routingSource, 'legacy_default');
});

test('ausencia de instancia falha de forma controlada quando fallback legado esta desabilitado', async () => {
  const appointment = {
    id: 'appt-route-missing',
    company_id: 'e5e8e811-1a3b-48bb-a8a2-710f27914f6f',
    professional_id: 'prof-route-missing',
    status: 'scheduled',
    customer_name: 'Missing Client',
    service_name: 'Corte',
  };
  const professional = {
    id: 'prof-route-missing',
    name: 'Missing Prof',
    phone: '5541999999999',
    whatsapp_number: '5541999999999',
    notify_new_appointments: true,
  };
  const botStatuses = []; // No registered instances

  const { service, loggerCalls } = createService({
    appointments: [appointment],
    professionals: [professional],
    botStatuses,
    env: {
      NOTIFICATION_PROVIDER: 'whatsapp',
      NODE_ENV: 'production',
      BOT_INTERNAL_URL: '', // Clear fallback URL
      ALLOW_LEGACY_BOT_FALLBACK: 'false',
    },
    fetchImpl: async () => {
      throw new Error('should not be called');
    },
  });

  const result = await service.notifyNewAppointment(appointment);
  assert.equal(result.status, 'failed');
  assert.match(result.reason, /no_bot_instance_registered/);
  assert.equal(loggerCalls.error[0][1].routingSource, 'unavailable');
  assert.match(loggerCalls.error[0][0], /Legacy fallback disabled/);
  assert.equal(loggerCalls.info[0][1].routingSource, 'unavailable');
});

test('nao usa fallback legado quando registry resolve corretamente', async () => {
  const appointment = {
    id: 'appt-route-no-fallback',
    company_id: 'e5e8e811-1a3b-48bb-a8a2-710f27914f61',
    professional_id: 'prof-route-no-fallback',
    status: 'scheduled',
    customer_name: 'Registry Client',
    service_name: 'Corte',
  };
  const professional = {
    id: 'prof-route-no-fallback',
    name: 'Registry Prof',
    phone: '5541999999999',
    whatsapp_number: '5541999999999',
    notify_new_appointments: true,
  };
  const botStatuses = [
    {
      company_id: 'e5e8e811-1a3b-48bb-a8a2-710f27914f61',
      bot_instance_id: 'bot-no-fallback',
      internal_host: 'bot_tenant_registry',
      internal_port: 3015,
      enabled: true,
      last_heartbeat_at: new Date().toISOString(),
      readiness: 'ready',
    }
  ];

  const sentPayloads = [];
  const { service, loggerCalls } = createService({
    appointments: [appointment],
    professionals: [professional],
    botStatuses,
    env: {
      NOTIFICATION_PROVIDER: 'whatsapp',
      NODE_ENV: 'production',
      BOT_INTERNAL_URL: 'http://fallback-legacy-bot:9999/internal/professional-notifications',
    },
    fetchImpl: async (url, options) => {
      sentPayloads.push({ url, options });
      return { ok: true, json: async () => ({ success: true }) };
    },
  });

  const result = await service.notifyNewAppointment(appointment);
  assert.equal(result.status, 'sent');
  assert.equal(sentPayloads[0].url, 'http://bot_tenant_registry:3015/internal/professional-notifications');
  assert.equal(loggerCalls.warn.length, 0);
});
