const DEFAULT_TIMEZONE = 'America/Sao_Paulo';
const DEFAULT_WINDOW_MINUTES = 30;
const DEFAULT_INTERVAL_MS = 60 * 1000; // 1 minuto

const cleanText = (value) => String(value ?? '').trim();

const parseBoolean = (value) => {
  const normalized = cleanText(value).toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
};

/**
 * Formata um objeto Date para string YYYY-MM-DD HH:MM:SS no timezone especificado (America/Sao_Paulo).
 */
function formatSaoPauloDateTime(date, timeZone = DEFAULT_TIMEZONE) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const map = Object.fromEntries(parts.filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
}

/**
 * Calcula os limites [windowStart, windowEnd] no timezone America/Sao_Paulo
 * para uma janela de lembrete (24h ou 2h antes do agendamento).
 */
function calculateReminderWindow(now = new Date(), reminderType = 'reminder_24h', windowMinutes = DEFAULT_WINDOW_MINUTES, timeZone = DEFAULT_TIMEZONE) {
  const targetOffsetMs = reminderType === 'reminder_24h'
    ? 24 * 60 * 60 * 1000
    : 2 * 60 * 60 * 1000;

  const targetDate = new Date(now.getTime() + targetOffsetMs);
  const windowStart = new Date(targetDate.getTime() - (windowMinutes * 60 * 1000));
  const windowEnd = new Date(targetDate.getTime() + (windowMinutes * 60 * 1000));

  return {
    target: formatSaoPauloDateTime(targetDate, timeZone),
    windowStart: formatSaoPauloDateTime(windowStart, timeZone),
    windowEnd: formatSaoPauloDateTime(windowEnd, timeZone),
  };
}

/**
 * BARREIRA 1 — DATABASE QUERY:
 * Consulta SQL de agendamentos elegíveis com exclusão de agendamentos que já possuem
 * o respectivo registro em appointment_notifications.
 */
async function findEligibleAppointmentsForReminder(pool, {
  reminderType = 'reminder_24h',
  now = new Date(),
  windowMinutes = DEFAULT_WINDOW_MINUTES,
  companyId = null,
  timeZone = DEFAULT_TIMEZONE,
} = {}) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A database pool with query(text, params) is required');
  }

  const { windowStart, windowEnd } = calculateReminderWindow(now, reminderType, windowMinutes, timeZone);

  let query = `
    SELECT a.*
      FROM appointments a
     WHERE a.status IN ('scheduled', 'confirmed')
       AND a.company_id IS NOT NULL
       AND (a.customer_phone IS NOT NULL OR a.phone_id IS NOT NULL)
       AND NOT EXISTS (
           SELECT 1
             FROM appointment_notifications an
            WHERE an.company_id = a.company_id
              AND an.appointment_id = a.id
              AND an.type = $1
       )
       AND ((a.appointment_date || ' ' || a.appointment_time)::timestamp) >= $2::timestamp
       AND ((a.appointment_date || ' ' || a.appointment_time)::timestamp) <= $3::timestamp
  `;

  const params = [reminderType, windowStart, windowEnd];

  if (companyId) {
    params.push(companyId);
    query += ` AND a.company_id = $${params.length}`;
  }

  query += ` ORDER BY a.appointment_date ASC, a.appointment_time ASC`;

  const result = await pool.query(query, params);
  return result.rows || [];
}

/**
 * Executa a varredura e enfileiramento dos lembretes para 24h e 2h.
 */
async function scheduleRemindersForEligibleAppointments({
  pool,
  queue = null,
  notificationService,
  now = new Date(),
  windowMinutes = DEFAULT_WINDOW_MINUTES,
  companyId = null,
  timeZone = DEFAULT_TIMEZONE,
  logger = console,
  requestId = null,
} = {}) {
  if (!notificationService) {
    throw new TypeError('notificationService instance is required');
  }

  const reminderTypes = ['reminder_24h', 'reminder_2h'];
  const results = {
    reminder_24h: { found: 0, enqueued: 0, skipped: 0 },
    reminder_2h: { found: 0, enqueued: 0, skipped: 0 },
    totalEnqueued: 0,
  };

  for (const reminderType of reminderTypes) {
    const eligibleAppointments = await findEligibleAppointmentsForReminder(pool, {
      reminderType,
      now,
      windowMinutes,
      companyId,
      timeZone,
    });

    results[reminderType].found = eligibleAppointments.length;

    for (const appointment of eligibleAppointments) {
      try {
        const enqueueResult = await notificationService.enqueueReminderNotification(appointment, reminderType, {
          queue,
          requestId,
          requestedBy: 'scheduler',
        });

        if (enqueueResult?.queued) {
          results[reminderType].enqueued += 1;
          results.totalEnqueued += 1;
        } else {
          results[reminderType].skipped += 1;
        }
      } catch (err) {
        logger.error?.(`[REMINDER_SCHEDULER] Failed to enqueue ${reminderType} for appointment ${appointment.id}:`, err.message);
        results[reminderType].skipped += 1;
      }
    }
  }

  return results;
}

/**
 * Cria o scheduler periódico para varredura de lembretes automáticos.
 */
function createAppointmentReminderScheduler({
  pool,
  queue = null,
  notificationService,
  env = process.env,
  logger = console,
  intervalMs = DEFAULT_INTERVAL_MS,
  nowFn = () => new Date(),
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  windowMinutes = DEFAULT_WINDOW_MINUTES,
  timeZone = DEFAULT_TIMEZONE,
} = {}) {
  let timer = null;
  let running = false;
  const enabled = parseBoolean(env.CUSTOMER_REMINDERS_SCHEDULER_ENABLED ?? 'true');

  const tick = async () => {
    try {
      await scheduleRemindersForEligibleAppointments({
        pool,
        queue,
        notificationService,
        now: nowFn(),
        windowMinutes,
        timeZone,
        logger,
      });
    } catch (error) {
      logger.error?.(`[REMINDER_SCHEDULER] Unexpected error during reminder scan: ${error.message}`);
    }
  };

  return {
    start() {
      if (!enabled) {
        logger.info?.('[REMINDER_SCHEDULER] Scheduler disabled by configuration.');
        return false;
      }
      if (running) return true;

      timer = setIntervalFn(() => {
        void tick();
      }, intervalMs);
      running = true;

      logger.info?.(`[REMINDER_SCHEDULER] Started reminder scheduler (${timeZone}, interval: ${intervalMs}ms).`);
      void tick();
      return true;
    },
    stop() {
      if (!running) return;
      clearIntervalFn(timer);
      timer = null;
      running = false;
      logger.info?.('[REMINDER_SCHEDULER] Stopped reminder scheduler.');
    },
    isRunning() {
      return running;
    },
  };
}

module.exports = {
  DEFAULT_INTERVAL_MS,
  DEFAULT_TIMEZONE,
  DEFAULT_WINDOW_MINUTES,
  calculateReminderWindow,
  createAppointmentReminderScheduler,
  findEligibleAppointmentsForReminder,
  formatSaoPauloDateTime,
  scheduleRemindersForEligibleAppointments,
};
