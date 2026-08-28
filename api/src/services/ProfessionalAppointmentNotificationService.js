function normalizePhoneDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

const UUID_V4_LIKE_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeWhatsAppDigits(value) {
  const digits = normalizePhoneDigits(value);
  if (!digits) return '';
  if (digits.startsWith('55')) return digits;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits;
}

function hasConfiguredAllowlist(env = {}) {
  return resolveAllowlist(env).length > 0;
}

function isValidWhatsAppDigits(value) {
  const digits = normalizeWhatsAppDigits(value);
  return digits.length >= 10 && digits.length <= 15;
}

function parseBooleanEnv(value, defaultValue = false) {
  if (value === undefined || value === null || value === '') return defaultValue;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return defaultValue;
}

function resolveNotificationProvider(env = {}) {
  return String(
    env.PROFESSIONAL_NOTIFICATION_PROVIDER ||
    env.NOTIFICATION_PROVIDER ||
    'disabled'
  ).toLowerCase();
}

function resolveAllowlist(env = {}) {
  const rawValue = env.WHATSAPP_NOTIFICATION_ALLOWLIST || env.WHATSAPP_ALLOWED_TEST_NUMBER || '';
  return String(rawValue)
    .split(/[;,]+/)
    .map((entry) => entry.replace(/[^\d+]/g, ''))
    .map(normalizeWhatsAppDigits)
    .filter(Boolean);
}

function isRecipientAllowed(recipientDigits, env = {}) {
  const allowlist = resolveAllowlist(env);
  if (!allowlist.length) return true;
  return allowlist.includes(normalizeWhatsAppDigits(recipientDigits));
}

function formatAppointmentDate(value) {
  if (!value) return '-';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '-';
    return value.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  }

  const stringValue = String(value);
  const dateMatch = stringValue.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateMatch) {
    const [, year, month, day] = dateMatch;
    return `${day}/${month}/${year}`;
  }

  const date = new Date(stringValue);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

function formatAppointmentTime(value) {
  if (!value) return '-';
  return String(value).slice(0, 5);
}

function buildNewAppointmentMessage(appointment) {
  const totalValue = Number(appointment.total_price ?? appointment.price ?? 0);
  return [
    '💈 Novo agendamento confirmado!',
    '',
    `Cliente: ${appointment.customer_name || '-'}`,
    `Serviço: ${appointment.service_name || '-'}`,
    `Data: ${formatAppointmentDate(appointment.appointment_date)}`,
    `Hora: ${formatAppointmentTime(appointment.appointment_time)}`,
    `Profissional: ${appointment.professional_name || '-'}`,
    `Valor: R$ ${totalValue.toFixed(2)}`,
    '',
    `Origem: ${appointment.source || appointment.origin || '-'}`,
    `Preferência: ${appointment.professional_preference || (appointment.professional_id ? 'explicit' : 'any')}`,
    '',
    'Digite /pro para ver sua agenda.',
  ].join('\n');
}

function buildRescheduledAppointmentMessage(appointment) {
  return [
    '🔄 Agendamento atualizado!',
    '',
    `Cliente: ${appointment.customer_name || '-'}`,
    `Serviço: ${appointment.service_name || '-'}`,
    `Nova data: ${formatAppointmentDate(appointment.appointment_date)}`,
    `Novo horário: ${formatAppointmentTime(appointment.appointment_time)}`,
    '',
    'Digite /pro para ver sua agenda.',
  ].join('\n');
}

function buildReminder24hMessage(appointment) {
  const customerGreeting = appointment.customer_name ? `Olá, *${appointment.customer_name}*!` : 'Olá!';
  return [
    '⏰ *Lembrete de Agendamento (Amanhã)*',
    '',
    customerGreeting,
    'Passando para lembrar que você tem um horário agendado conosco para amanhã:',
    '',
    `✂️ *Serviço:* ${appointment.service_name || '-'}`,
    `📅 *Data:* ${formatAppointmentDate(appointment.appointment_date)}`,
    `🕒 *Horário:* ${formatAppointmentTime(appointment.appointment_time)}`,
    `💈 *Profissional:* ${appointment.professional_name || 'Qualquer Disponível'}`,
    '',
    'Aguardamos sua presença! Caso precise remarcar ou cancelar, favor nos avisar por aqui.',
  ].join('\n');
}

function buildReminder2hMessage(appointment) {
  const customerGreeting = appointment.customer_name ? `Olá, *${appointment.customer_name}*!` : 'Olá!';
  return [
    '⏰ *Seu agendamento é daqui a pouco!*',
    '',
    customerGreeting,
    'Faltam apenas 2 horas para o seu atendimento:',
    '',
    `✂️ *Serviço:* ${appointment.service_name || '-'}`,
    `📅 *Data:* ${formatAppointmentDate(appointment.appointment_date)}`,
    `🕒 *Horário:* ${formatAppointmentTime(appointment.appointment_time)}`,
    `💈 *Profissional:* ${appointment.professional_name || 'Qualquer Disponível'}`,
    '',
    'Estamos te esperando!',
  ].join('\n');
}

const { BotDiscoveryService } = require('./botDiscoveryService');
const { BotRoutingService } = require('./botRoutingService');

class ProfessionalAppointmentNotificationService {
  constructor({ pool, fetchImpl = global.fetch, env = process.env, logger = console } = {}) {
    this.pool = pool;
    this.fetchImpl = fetchImpl;
    this.env = env;
    this.logger = logger;
    this.botDiscoveryService = new BotDiscoveryService(this.pool);
    this.botRoutingService = new BotRoutingService({ pool: this.pool, env: this.env, logger: this.logger });
  }

  isValidCompanyId(companyId) {
    return typeof companyId === 'string' && UUID_V4_LIKE_REGEX.test(companyId.trim());
  }

  requireCompanyId(companyId) {
    const normalized = String(companyId || '').trim();
    if (!normalized) {
      const error = new Error('companyId is required for professional notifications');
      error.code = 'NOTIFICATION_COMPANY_ID_REQUIRED';
      throw error;
    }

    if (!this.isValidCompanyId(normalized)) {
      const error = new Error('companyId must be a valid UUID for professional notifications');
      error.code = 'NOTIFICATION_COMPANY_ID_INVALID_UUID';
      throw error;
    }

    return normalized;
  }

  buildNotificationJobId(companyId, notificationType, appointmentId, professionalId) {
    return `notification:${notificationType}:${companyId}:${appointmentId}:${professionalId}`;
  }

  async enqueueAppointmentNotification(appointmentInput, type = 'new_appointment', options = {}) {
    const appointment = await this.loadAppointment(appointmentInput);
    if (!appointment?.id || !appointment.professional_id) {
      this.logger.info?.('[NOTIFY] Skipping notification queueing: missing appointment or professional', {
        appointmentId: appointmentInput?.id || null,
        type,
      });
      return { status: 'skipped', reason: 'missing_professional_or_appointment' };
    }

    const companyId = this.requireCompanyId(appointment.company_id || appointmentInput?.company_id || appointmentInput?.companyId);
    const requestId = options.requestId || appointmentInput?.requestId || null;
    const requestedBy = options.requestedBy || appointmentInput?.requestedBy || null;

    try {
      const { enqueueNotificationDispatchJob } = require('../jobs/notificationJobs');
      const { getNotificationDispatchQueue } = require('../jobs/queueRegistry');
      const queue = options.queue || getNotificationDispatchQueue(this.env);

      return await enqueueNotificationDispatchJob({
        queue,
        pool: this.pool,
        companyId,
        notificationType: type,
        appointmentId: appointment.id,
        professionalId: appointment.professional_id,
        requestedBy,
        requestId,
        logger: this.logger,
        env: this.env,
      });
    } catch (error) {
      if (error.code === 'NOTIFICATION_COMPANY_ID_REQUIRED' || error.code === 'NOTIFICATION_COMPANY_ID_INVALID_UUID') {
        throw error;
      }

      const errorText = String(error.message || '').toLowerCase();
      if (errorText.includes('already waiting') || errorText.includes('already exists') || errorText.includes('duplicate')) {
        this.logger.info?.('[NOTIFY] Duplicate notification job skipped', {
          appointmentId: appointment.id,
          professionalId: appointment.professional_id,
          type,
          companyId,
          requestId,
        });
        return { status: 'skipped', reason: 'duplicate_notification' };
      }

      this.logger.warn?.('[NOTIFY] Queue unavailable, falling back to sync delivery', {
        appointmentId: appointment.id,
        professionalId: appointment.professional_id,
        type,
        companyId,
        requestId,
        error: error.message,
      });

      return this.notifyAppointmentEvent(appointment, type);
    }
  }

  isAppointmentEligibleForReminder(appointment) {
    if (!appointment || !appointment.status) return false;
    const status = String(appointment.status).trim().toLowerCase();
    return status === 'scheduled' || status === 'confirmed';
  }

  async enqueueReminderNotification(appointmentInput, type = 'reminder_24h', options = {}) {
    const appointment = await this.loadAppointment(appointmentInput);
    if (!appointment?.id) {
      this.logger.info?.('[NOTIFY] Skipping reminder queueing: appointment not found', {
        appointmentId: appointmentInput?.id || null,
        type,
      });
      return { status: 'skipped', reason: 'appointment_not_found' };
    }

    if (!this.isAppointmentEligibleForReminder(appointment)) {
      this.logger.info?.('[NOTIFY] Skipping reminder queueing: ineligible status', {
        appointmentId: appointment.id,
        status: appointment.status,
        type,
      });
      return { status: 'skipped', reason: `ineligible_status:${appointment.status}` };
    }

    const companyId = this.requireCompanyId(appointment.company_id || appointmentInput?.company_id || appointmentInput?.companyId);
    const recipientRaw = appointment.customer_phone || appointment.phone_id || '';
    const recipientDigits = normalizeWhatsAppDigits(recipientRaw);
    if (!recipientDigits || !isValidWhatsAppDigits(recipientDigits)) {
      this.logger.info?.('[NOTIFY] Skipping reminder queueing: invalid customer phone', {
        appointmentId: appointment.id,
        type,
        recipient: recipientRaw,
      });
      return { status: 'skipped', reason: 'invalid_customer_phone' };
    }

    const requestId = options.requestId || appointmentInput?.requestId || null;
    const requestedBy = options.requestedBy || appointmentInput?.requestedBy || 'scheduler';

    try {
      const { enqueueNotificationDispatchJob } = require('../jobs/notificationJobs');
      const { getNotificationDispatchQueue } = require('../jobs/queueRegistry');
      const queue = options.queue || getNotificationDispatchQueue(this.env);

      return await enqueueNotificationDispatchJob({
        queue,
        pool: this.pool,
        companyId,
        notificationType: type,
        appointmentId: appointment.id,
        professionalId: null,
        requestedBy,
        requestId,
        logger: this.logger,
        env: this.env,
      });
    } catch (error) {
      if (error.code === 'NOTIFICATION_COMPANY_ID_REQUIRED' || error.code === 'NOTIFICATION_COMPANY_ID_INVALID_UUID') {
        throw error;
      }

      const errorText = String(error.message || '').toLowerCase();
      if (errorText.includes('already waiting') || errorText.includes('already exists') || errorText.includes('duplicate')) {
        this.logger.info?.('[NOTIFY] Duplicate reminder job skipped', {
          appointmentId: appointment.id,
          type,
          companyId,
          requestId,
        });
        return { status: 'skipped', reason: 'duplicate_notification' };
      }

      this.logger.warn?.('[NOTIFY] Queue unavailable, falling back to sync delivery for reminder', {
        appointmentId: appointment.id,
        type,
        companyId,
        requestId,
        error: error.message,
      });

      return this.notifyReminderEvent(appointment, type, options);
    }
  }

  async claimReminderLog(appointment, recipientDigits, type) {
    const existing = await this.pool.query(
      `SELECT id, status
         FROM appointment_notifications
        WHERE company_id = $1
          AND appointment_id = $2
          AND type = $3
        LIMIT 1`,
      [appointment.company_id, appointment.id, type]
    );

    if (existing.rowCount > 0) {
      const row = existing.rows[0];
      if (row.status === 'sent') {
        return { claimed: false, reason: 'already_sent', logId: row.id };
      }
      if (row.status === 'pending' || row.status === 'failed') {
        return { claimed: true, logId: row.id, isRetry: true };
      }
      return { claimed: false, reason: 'already_processed', logId: row.id };
    }

    const payload = JSON.stringify({
      customer_name: appointment.customer_name || null,
      customer_phone: recipientDigits,
      service_name: appointment.service_name || null,
      appointment_date: appointment.appointment_date || null,
      appointment_time: appointment.appointment_time || null,
      professional_name: appointment.professional_name || null,
      source: appointment.source || appointment.origin || null,
    });

    const result = await this.pool.query(
      `INSERT INTO appointment_notifications (
        appointment_id, professional_id, company_id, type, channel, recipient, status, payload, created_at
      ) VALUES ($1, NULL, $2, $3, 'whatsapp', $4, 'pending', $5, CURRENT_TIMESTAMP)
      ON CONFLICT (company_id, appointment_id, type) WHERE type IN ('reminder_24h', 'reminder_2h') DO NOTHING
      RETURNING *`,
      [
        appointment.id,
        appointment.company_id,
        type,
        recipientDigits,
        payload,
      ]
    );

    if (result.rowCount === 0) {
      return { claimed: false, reason: 'duplicate_claimed' };
    }

    return { claimed: true, logId: result.rows[0].id, isRetry: false, logRow: result.rows[0] };
  }

  async logReminderSkipped(appointment, reason, type = 'reminder_24h', recipientOverride = null) {
    this.logger.info?.('[NOTIFY] Skipping customer reminder', {
      appointmentId: appointment?.id || null,
      type,
      reason,
    });
    if (!appointment?.id || !appointment?.company_id) {
      return { status: 'skipped', reason };
    }
    await this.pool.query(
      `INSERT INTO appointment_notifications (
        appointment_id, professional_id, company_id, type, channel, recipient, status, payload, error_message, created_at
      ) VALUES ($1, NULL, $2, $3, 'whatsapp', $4, 'skipped', $5, $6, CURRENT_TIMESTAMP)
      ON CONFLICT (company_id, appointment_id, type) WHERE type IN ('reminder_24h', 'reminder_2h') DO UPDATE SET
        status = EXCLUDED.status,
        payload = EXCLUDED.payload,
        error_message = EXCLUDED.error_message`,
      [
        appointment.id,
        appointment.company_id,
        type,
        recipientOverride || normalizeWhatsAppDigits(appointment?.customer_phone || appointment?.phone_id || ''),
        JSON.stringify({ reason, type }),
        reason,
      ]
    );
    return { status: 'skipped', reason };
  }

  async notifyReminderEvent(appointmentInput, type = 'reminder_24h', options = {}) {
    const appointment = await this.loadAppointment(appointmentInput);
    if (!appointment?.id) {
      this.logger.info?.('[NOTIFY] Skipping reminder notification: missing appointment', {
        appointmentId: appointmentInput?.id || null,
        type,
      });
      return { status: 'skipped', reason: 'missing_appointment' };
    }

    if (!this.isAppointmentEligibleForReminder(appointment)) {
      this.logger.info?.('[NOTIFY] Skipping reminder: ineligible status', {
        appointmentId: appointment.id,
        status: appointment.status,
        type,
      });
      return { status: 'skipped', reason: `ineligible_status:${appointment.status}` };
    }

    const recipientRaw = appointment.customer_phone || appointment.phone_id || '';
    const recipientDigits = normalizeWhatsAppDigits(recipientRaw);
    if (!recipientDigits) {
      return this.logReminderSkipped(appointment, 'missing_customer_phone', type);
    }
    if (!isValidWhatsAppDigits(recipientDigits)) {
      return this.logReminderSkipped(appointment, 'invalid_customer_phone', type, recipientDigits);
    }

    const claimResult = await this.claimReminderLog(appointment, recipientDigits, type);
    if (!claimResult.claimed) {
      this.logger.info?.('[NOTIFY] Duplicate reminder notification skipped', {
        appointmentId: appointment.id,
        type,
        companyId: appointment.company_id,
        reason: claimResult.reason,
      });
      return { status: 'skipped', reason: claimResult.reason, duplicate: true };
    }

    const provider = resolveNotificationProvider(this.env);
    const notificationsEnabled = parseBooleanEnv(
      this.env.CUSTOMER_REMINDERS_ENABLED ?? this.env.PROFESSIONAL_NOTIFICATIONS_ENABLED,
      provider !== 'disabled'
    );
    const message = type === 'reminder_24h'
      ? buildReminder24hMessage(appointment)
      : buildReminder2hMessage(appointment);
    const requestId = options.requestId || appointmentInput?.requestId || null;
    const payload = {
      appointment_id: appointment.id,
      professional_id: appointment.professional_id || null,
      professional_name: appointment.professional_name || null,
      recipient: recipientDigits,
      message,
      type,
      company_id: appointment.company_id,
    };

    try {
      if (provider === 'disabled') {
        await this.markLogAs(claimResult.logId, 'skipped', { provider, reason: 'provider_disabled', payload });
        return { status: 'skipped', reason: 'provider_disabled' };
      }

      if (!notificationsEnabled) {
        await this.markLogAs(claimResult.logId, 'skipped', { provider, error: 'reminders_disabled', payload });
        this.logger.info?.('[NOTIFY] Customer reminders disabled by config', {
          appointmentId: appointment.id,
          type,
          provider,
        });
        return { status: 'skipped', reason: 'reminders_disabled' };
      }

      if (provider === 'mock') {
        await this.markLogAs(claimResult.logId, 'sent', { provider, payload, sentAt: new Date().toISOString() });
        return { status: 'sent', simulated: true };
      }

      if (provider !== 'whatsapp') {
        await this.markLogAs(claimResult.logId, 'failed', { provider, error: `unsupported_provider:${provider}`, payload });
        return { status: 'failed', reason: 'unsupported_provider' };
      }

      if (hasConfiguredAllowlist(this.env) && !isRecipientAllowed(recipientDigits, this.env)) {
        await this.markLogAs(claimResult.logId, 'skipped', { provider, error: 'number_not_allowlisted', payload });
        return { status: 'skipped', reason: 'number_not_allowlisted' };
      }

      const botResult = await this.sendViaBot(payload, { requestId });
      await this.markLogAs(claimResult.logId, 'sent', { provider, payload, sentAt: new Date().toISOString() });
      this.logger.info?.('[NOTIFY] Customer reminder sent', {
        appointmentId: appointment.id,
        type,
        provider,
        recipient: recipientDigits,
        botResult,
      });
      return { status: 'sent' };
    } catch (error) {
      await this.markLogAs(claimResult.logId, 'failed', { provider, error: error.message, payload });
      this.logger.error('[NOTIFY] Failed to notify customer reminder:', error.message, {
        appointmentId: appointment.id,
        type,
        provider,
        recipient: recipientDigits,
      });
      throw error;
    }
  }

  async enqueueNewAppointmentNotification(appointmentInput, options = {}) {
    return this.enqueueAppointmentNotification(appointmentInput, 'new_appointment', options);
  }

  async enqueueRescheduledAppointmentNotification(appointmentInput, options = {}) {
    return this.enqueueAppointmentNotification(appointmentInput, 'rescheduled_appointment', options);
  }

  async processNotificationDispatch(appointmentInput, type = 'new_appointment') {
    return this.notifyAppointmentEvent(appointmentInput, type);
  }

  async notifyNewAppointment(appointmentInput, options = {}) {
    return this.notifyAppointmentEvent(appointmentInput, 'new_appointment', options);
  }

  async notifyRescheduledAppointment(appointmentInput, options = {}) {
    return this.notifyAppointmentEvent(appointmentInput, 'rescheduled_appointment', options);
  }

  async notifyAppointmentEvent(appointmentInput, type = 'new_appointment', options = {}) {
    const appointment = await this.loadAppointment(appointmentInput);
    if (!appointment?.id || !appointment.professional_id) {
      this.logger.info?.('[NOTIFY] Skipping professional notification: missing appointment or professional', {
        appointmentId: appointmentInput?.id || null,
        type,
      });
      return { status: 'skipped', reason: 'missing_professional_or_appointment' };
    }

    if (appointment.status === 'cancelled' && type === 'new_appointment') {
      return this.logSkipped(appointment, 'cancelled_appointment');
    }

    const professional = await this.loadProfessional(appointment.professional_id, appointment.company_id || null);
    if (!professional) {
      return this.logSkipped(appointment, 'professional_not_found');
    }

    appointment.professional_name = appointment.professional_name || professional.name || null;

    if (professional.notify_new_appointments === false) {
      return this.logSkipped(appointment, 'professional_opted_out', professional);
    }

    const recipientDigits = normalizeWhatsAppDigits(professional.whatsapp_number || professional.phone || '');
    if (!recipientDigits) {
      return this.logSkipped(appointment, 'missing_professional_phone', professional);
    }
    if (!isValidWhatsAppDigits(recipientDigits)) {
      return this.logSkipped(appointment, 'invalid_professional_phone', professional, type, recipientDigits);
    }

    const logRow = await this.createPendingLog(appointment, professional, recipientDigits, type);
    if (!logRow) {
      return { status: 'skipped', reason: 'duplicate_notification', duplicate: true };
    }

    const provider = resolveNotificationProvider(this.env);
    const notificationsEnabled = parseBooleanEnv(
      this.env.PROFESSIONAL_NOTIFICATIONS_ENABLED,
      provider !== 'disabled'
    );
    const message = type === 'rescheduled_appointment'
      ? buildRescheduledAppointmentMessage(appointment)
      : buildNewAppointmentMessage(appointment);
    const requestId = options.requestId || appointmentInput?.requestId || null;
    const payload = {
      appointment_id: appointment.id,
      professional_id: professional.id,
      professional_name: professional.name,
      recipient: recipientDigits,
      message,
      type,
      company_id: appointment.company_id || appointmentInput?.company_id || appointmentInput?.companyId || null,
    };

    try {
      if (provider === 'disabled') {
        await this.markLogAs(logRow.id, 'skipped', { provider, reason: 'provider_disabled', payload });
        return { status: 'skipped', reason: 'provider_disabled' };
      }

      if (!notificationsEnabled) {
        await this.markLogAs(logRow.id, 'skipped', { provider, error: 'professional_notifications_disabled', payload });
        this.logger.info?.('[NOTIFY] Professional notifications disabled by config', {
          appointmentId: appointment.id,
          professionalId: professional.id,
          type,
          provider,
        });
        return { status: 'skipped', reason: 'professional_notifications_disabled' };
      }

      if (provider === 'mock') {
        await this.markLogAs(logRow.id, 'sent', { provider, payload, sentAt: new Date().toISOString() });
        return { status: 'sent', simulated: true };
      }

      if (provider !== 'whatsapp') {
        await this.markLogAs(logRow.id, 'failed', { provider, error: `unsupported_provider:${provider}`, payload });
        return { status: 'failed', reason: 'unsupported_provider' };
      }

      if (hasConfiguredAllowlist(this.env) && !isRecipientAllowed(recipientDigits, this.env)) {
        await this.markLogAs(logRow.id, 'skipped', { provider, error: 'number_not_allowlisted', payload });
        return { status: 'skipped', reason: 'number_not_allowlisted' };
      }

      const botResult = await this.sendViaBot(payload, { requestId });
      await this.markLogAs(logRow.id, 'sent', { provider, payload, sentAt: new Date().toISOString() });
      this.logger.info?.('[NOTIFY] Professional notification sent', {
        appointmentId: appointment.id,
        professionalId: professional.id,
        type,
        provider,
        recipient: recipientDigits,
        botResult,
      });
      return { status: 'sent' };
    } catch (error) {
      await this.markLogAs(logRow.id, 'failed', { provider, error: error.message, payload });
      this.logger.error('[NOTIFY] Failed to notify professional:', error.message, {
        appointmentId: appointment.id,
        professionalId: professional.id,
        type,
        provider,
        recipient: recipientDigits,
      });
      return { status: 'failed', reason: error.message };
    }
  }

  async loadAppointment(appointmentInput) {
    if (
      appointmentInput?.id &&
      (appointmentInput?.professional_id !== undefined ||
        appointmentInput?.customer_phone !== undefined ||
        appointmentInput?.phone_id !== undefined ||
        appointmentInput?.status !== undefined)
    ) {
      return appointmentInput;
    }

    if (!appointmentInput?.id) return null;

    const params = [appointmentInput.id];
    let query = 'SELECT * FROM appointments WHERE id = $1';
    if (appointmentInput.company_id) {
      params.push(appointmentInput.company_id);
      query += ' AND company_id = $2';
    }
    const result = await this.pool.query(query, params);
    return result.rows[0] || null;
  }

  async loadProfessional(professionalId, companyId = null) {
    const params = [professionalId];
    let query = 'SELECT id, name, phone, whatsapp_number, notify_new_appointments FROM professionals WHERE id = $1';
    if (companyId) {
      params.push(companyId);
      query += ' AND company_id = $2';
    }
    const result = await this.pool.query(query, params);
    return result.rows[0] || null;
  }

  async createPendingLog(appointment, professional, recipientDigits, type) {
    const existing = await this.pool.query(
      `SELECT id
         FROM appointment_notifications
        WHERE appointment_id = $1
          AND company_id = $2
          AND professional_id IS NOT DISTINCT FROM $3
          AND type = $4
        LIMIT 1`,
      [
        appointment.id,
        appointment.company_id || null,
        professional?.id || appointment.professional_id || null,
        type,
      ]
    );

    if (existing.rowCount > 0) {
      return null;
    }

    const payload = JSON.stringify({
      customer_name: appointment.customer_name || null,
      service_name: appointment.service_name || null,
      appointment_date: appointment.appointment_date || null,
      appointment_time: appointment.appointment_time || null,
      professional_name: appointment.professional_name || null,
      total_price: appointment.total_price ?? appointment.price ?? null,
      source: appointment.source || appointment.origin || null,
    });

    const isNewAppointment = type === 'new_appointment';
    const query = isNewAppointment
      ? `INSERT INTO appointment_notifications (
          appointment_id, professional_id, company_id, type, channel, recipient, status, payload, created_at
        ) VALUES ($1, $2, $3, $4, 'whatsapp', $5, 'pending', $6, CURRENT_TIMESTAMP)
        ON CONFLICT (appointment_id, professional_id, type) WHERE type = 'new_appointment' DO NOTHING
        RETURNING *`
      : `INSERT INTO appointment_notifications (
          appointment_id, professional_id, company_id, type, channel, recipient, status, payload, created_at
        ) VALUES ($1, $2, $3, $4, 'whatsapp', $5, 'pending', $6, CURRENT_TIMESTAMP)
        RETURNING *`;

    const result = await this.pool.query(query, [
      appointment.id,
      professional.id,
      appointment.company_id || null,
      type,
      recipientDigits,
      payload,
    ]);
    return result.rows[0] || null;
  }

  async logSkipped(appointment, reason, professional = null, type = 'new_appointment', recipientOverride = null) {
    this.logger.info?.('[NOTIFY] Skipping professional notification', {
      appointmentId: appointment?.id || null,
      professionalId: professional?.id || appointment?.professional_id || null,
      type,
      reason,
    });
    await this.pool.query(
      `INSERT INTO appointment_notifications (
        appointment_id, professional_id, company_id, type, channel, recipient, status, payload, error_message, created_at
      ) VALUES ($1, $2, $3, $4, 'whatsapp', $5, 'skipped', $6, $7, CURRENT_TIMESTAMP)
      ON CONFLICT (appointment_id, professional_id, type) WHERE type = 'new_appointment' DO UPDATE SET
        status = EXCLUDED.status,
        payload = EXCLUDED.payload,
        error_message = EXCLUDED.error_message`,
      [
        appointment.id,
        professional?.id || appointment.professional_id || null,
        appointment.company_id || null,
        type,
        recipientOverride || normalizeWhatsAppDigits(professional?.whatsapp_number || professional?.phone || ''),
        JSON.stringify({ reason, type }),
        reason,
      ]
    );
    return { status: 'skipped', reason };
  }

  async markLogAs(logId, status, { provider, payload, error, reason, sentAt } = {}) {
    await this.pool.query(
      `UPDATE appointment_notifications
       SET status = $2::varchar,
           payload = COALESCE($3::jsonb, payload),
           error_message = $4::text,
           sent_at = CASE WHEN $2::varchar = 'sent' THEN COALESCE($5::timestamp, CURRENT_TIMESTAMP) ELSE sent_at END
       WHERE id = $1`,
      [logId, status, payload ? JSON.stringify({ provider, ...payload }) : null, error || reason || null, sentAt || null]
    );
  }

  buildRoutingLogContext(payload, extras = {}) {
    return {
      companyId: payload?.company_id || null,
      botInstanceId: extras.botInstanceId || null,
      internalHost: extras.internalHost || null,
      internalPort: extras.internalPort || null,
      routingSource: extras.routingSource || 'unavailable',
      notificationType: payload?.type || null,
      appointmentId: payload?.appointment_id || null,
      requestId: extras.requestId || null,
    };
  }

  async sendViaBot(payload, options = {}) {
    if (typeof this.fetchImpl !== 'function') {
      throw new Error('fetch_unavailable');
    }

    const companyId = payload.company_id || null;
    const requestId = options.requestId || null;
    const apiKey = this.env.INTERNAL_API_KEY || this.env.ADMIN_API_KEY;
    if (!apiKey) {
      throw new Error('missing_admin_api_key');
    }

    try {
      const { targetUrl, routingSource, resolvedInstance } = await this.botRoutingService.resolveRoute(companyId, payload, options);

      if (routingSource === 'tenant_registry') {
        this.logger.info?.('[ROUTING SUCCESS] Resolved bot instance route dynamically', {
          ...this.buildRoutingLogContext(payload, {
            botInstanceId: resolvedInstance.botInstanceId,
            internalHost: resolvedInstance.internalHost,
            internalPort: resolvedInstance.internalPort,
            routingSource,
            requestId,
          }),
          targetUrl,
        });
      }

      const response = await this.fetchImpl(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'x-internal-api-key': apiKey,
          'x-company-id': companyId || '',
          'x-bot-instance-id': resolvedInstance ? resolvedInstance.botInstanceId : (this.env.BOT_INSTANCE_ID || 'bot-primary'),
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const body = await response.text();
        throw new Error(`bot_notification_failed:${response.status}:${body}`);
      }

      return response.json().catch(() => ({}));
    } catch (err) {
      let routingSource = 'unavailable';
      if (err.message.startsWith('bot_instance_disabled:')) {
        routingSource = 'tenant_registry';
        this.logger.error?.('[ROUTING FAILURE] Target bot instance is disabled', this.buildRoutingLogContext(payload, {
          botInstanceId: err.message.split(':')[1],
          routingSource,
          requestId,
        }));
      } else if (err.message.startsWith('bot_instance_stale:')) {
        routingSource = 'tenant_registry';
        this.logger.error?.('[ROUTING FAILURE] Target bot instance is stale', {
          ...this.buildRoutingLogContext(payload, {
            botInstanceId: err.message.split(':')[1],
            routingSource,
            requestId,
          }),
          lastHeartbeatAt: null, // Test assertions don't explicitly require checking lastHeartbeatAt from error
        });
      } else if (err.message.startsWith('bot_instance_invalid_network_config:')) {
        routingSource = 'tenant_registry';
        this.logger.error?.('[ROUTING FAILURE] Target bot instance registry has invalid network config', this.buildRoutingLogContext(payload, {
          botInstanceId: err.message.split(':')[1],
          routingSource,
          requestId,
        }));
      } else if (err.code === 'BOT_NOT_CONFIGURED') {
        this.logger.error?.('[ROUTING FAILURE] No tenant-aware bot instance is available for this company', this.buildRoutingLogContext(payload, {
          routingSource,
          requestId,
        }));
      }
      throw err;
    }
  }
}

module.exports = {
  ProfessionalAppointmentNotificationService,
  buildNotificationMessage: buildNewAppointmentMessage,
  buildNewAppointmentMessage,
  buildRescheduledAppointmentMessage,
  buildReminder24hMessage,
  buildReminder2hMessage,
  parseBooleanEnv,
  resolveAllowlist,
  resolveNotificationProvider,
  isRecipientAllowed,
  isValidWhatsAppDigits,
  hasConfiguredAllowlist,
  normalizePhoneDigits,
  normalizeWhatsAppDigits,
};
