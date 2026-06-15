const { buildDailyReport } = require('./dailyReportService');
const { buildDailyReportPdf } = require('./dailyReportPdfService');
const { sendDailyReportEmail, resolveDailyReportRecipients } = require('./dailyReportEmailService');

const DEFAULT_TIMEZONE = 'America/Sao_Paulo';
const DEFAULT_INTERVAL_MS = 30 * 1000;
const DEFAULT_AUTO_SEND_TIME = '20:00';

const cleanText = (value) => String(value ?? '').trim();

const parseBoolean = (value) => {
  const normalized = cleanText(value).toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
};

const parseDailyReportScheduleTime = (value) => {
  const normalized = cleanText(value) || DEFAULT_AUTO_SEND_TIME;
  const match = normalized.match(/^(\d{2}):(\d{2})$/);
  if (!match) {
    throw new Error('DAILY_REPORT_AUTO_SEND_TIME must use HH:MM format');
  }

  const hour = Number(match[1]);
  const minute = Number(match[2]);

  if (hour > 23 || minute > 59) {
    throw new Error('DAILY_REPORT_AUTO_SEND_TIME must be a valid 24h time');
  }

  return {
    label: normalized,
    hour,
    minute,
    minuteOfDay: (hour * 60) + minute,
  };
};

const getLocalDateParts = (date = new Date(), timeZone = DEFAULT_TIMEZONE) => {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const map = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));

  return {
    date: `${map.year}-${map.month}-${map.day}`,
    hour: Number(map.hour),
    minute: Number(map.minute),
  };
};

const getDailyReportDispatchByDate = async (pool, reportDate) => {
  const result = await pool.query(
    `SELECT report_date, status, scheduled_time, timezone, recipients, claimed_at, sent_at, error_message
       FROM daily_report_dispatches
      WHERE report_date = $1`,
    [reportDate]
  );

  return result.rows[0] || null;
};

const claimDailyReportDispatch = async (pool, { reportDate, scheduledTime, timezone, recipients }) => {
  const result = await pool.query(
    `INSERT INTO daily_report_dispatches (
        report_date,
        status,
        scheduled_time,
        timezone,
        recipients
      )
      VALUES ($1, 'sending', $2, $3, $4)
      ON CONFLICT (report_date) DO NOTHING
      RETURNING report_date, status, scheduled_time, timezone, recipients, claimed_at, sent_at, error_message`,
    [reportDate, scheduledTime, timezone, recipients.join(', ')]
  );

  if (result.rowCount > 0) {
    return {
      claimed: true,
      dispatch: result.rows[0],
    };
  }

  return {
    claimed: false,
    dispatch: await getDailyReportDispatchByDate(pool, reportDate),
  };
};

const markDailyReportDispatchSent = async (pool, { reportDate, recipients, subject, attachment }) => {
  await pool.query(
    `UPDATE daily_report_dispatches
        SET status = 'sent',
            sent_at = CURRENT_TIMESTAMP,
            recipients = $2,
            error_message = NULL,
            metadata = jsonb_strip_nulls(
              COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
                'subject', $3,
                'attachment', $4
              )
            )
      WHERE report_date = $1`,
    [reportDate, recipients.join(', '), cleanText(subject), cleanText(attachment)]
  );
};

const markDailyReportDispatchFailed = async (pool, { reportDate, errorMessage }) => {
  await pool.query(
    `UPDATE daily_report_dispatches
        SET status = 'failed',
            error_message = $2
      WHERE report_date = $1`,
    [reportDate, cleanText(errorMessage).slice(0, 1000)]
  );
};

const runAutomatedDailyReportOnce = async ({
  pool,
  env = process.env,
  logger = console,
  now = new Date(),
  timeZone = DEFAULT_TIMEZONE,
  buildReport = buildDailyReport,
  buildPdf = buildDailyReportPdf,
  sendEmail = sendDailyReportEmail,
} = {}) => {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A database pool with query(text, params) is required');
  }

  const schedule = parseDailyReportScheduleTime(env.DAILY_REPORT_AUTO_SEND_TIME);
  const recipients = await resolveDailyReportRecipients(undefined, {
    env,
    pool,
  });

  if (recipients.length === 0) {
    logger.warn('[DAILY_REPORT_AUTO] Skipping automatic send because DAILY_REPORT_EMAIL_TO is empty.');
    return { status: 'skipped_no_recipients' };
  }

  const localNow = getLocalDateParts(now, timeZone);
  const currentMinuteOfDay = (localNow.hour * 60) + localNow.minute;

  if (currentMinuteOfDay < schedule.minuteOfDay) {
    return {
      status: 'skipped_before_schedule',
      reportDate: localNow.date,
      scheduledTime: schedule.label,
    };
  }

  const claim = await claimDailyReportDispatch(pool, {
    reportDate: localNow.date,
    scheduledTime: schedule.label,
    timezone: timeZone,
    recipients,
  });

  if (!claim.claimed) {
    logger.info(`[DAILY_REPORT_AUTO] Skipping automatic send for ${localNow.date} because status is already ${claim.dispatch?.status || 'registered'}.`);
    return {
      status: 'skipped_duplicate',
      reportDate: localNow.date,
      dispatch: claim.dispatch,
    };
  }

  logger.info(`[DAILY_REPORT_AUTO] Starting automatic daily report for ${localNow.date} (${timeZone} ${schedule.label}).`);

  try {
    const report = await buildReport(pool, {
      date: localNow.date,
      timezone: timeZone,
    });
    const pdfBuffer = await buildPdf(report);
    const result = await sendEmail({
      report,
      date: localNow.date,
      pdfBuffer,
      pool,
      env,
    });

    await markDailyReportDispatchSent(pool, {
      reportDate: localNow.date,
      recipients: result.recipients,
      subject: result.subject,
      attachment: result.attachment,
    });

    logger.info(`[DAILY_REPORT_AUTO] Automatic daily report sent for ${localNow.date} to ${result.recipients.join(', ')}.`);
    return {
      status: 'sent',
      reportDate: localNow.date,
      recipients: result.recipients,
    };
  } catch (error) {
    await markDailyReportDispatchFailed(pool, {
      reportDate: localNow.date,
      errorMessage: error.message,
    });
    logger.error(`[DAILY_REPORT_AUTO] Automatic daily report failed for ${localNow.date}: ${error.message}`);
    return {
      status: 'failed',
      reportDate: localNow.date,
      error,
    };
  }
};

const createDailyReportAutomationScheduler = ({
  pool,
  env = process.env,
  logger = console,
  intervalMs = DEFAULT_INTERVAL_MS,
  nowFn = () => new Date(),
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  runOnce = runAutomatedDailyReportOnce,
  timeZone = DEFAULT_TIMEZONE,
} = {}) => {
  let timer = null;
  let running = false;
  let lastTickKey = '';

  const enabled = parseBoolean(env.DAILY_REPORT_AUTO_SEND_ENABLED);
  let schedule;

  try {
    schedule = parseDailyReportScheduleTime(env.DAILY_REPORT_AUTO_SEND_TIME);
  } catch (error) {
    logger.error(`[DAILY_REPORT_AUTO] Scheduler not started: ${error.message}`);
    return {
      start() {
        return false;
      },
      stop() {},
      isRunning() {
        return false;
      },
    };
  }

  const tick = async () => {
    const localNow = getLocalDateParts(nowFn(), timeZone);
    const tickKey = `${localNow.date} ${String(localNow.hour).padStart(2, '0')}:${String(localNow.minute).padStart(2, '0')}`;

    if (tickKey === lastTickKey) return;
    lastTickKey = tickKey;

    try {
      await runOnce({
        pool,
        env,
        logger,
        now: nowFn(),
        timeZone,
      });
    } catch (error) {
      logger.error(`[DAILY_REPORT_AUTO] Unexpected scheduler error: ${error.message}`);
    }
  };

  return {
    start() {
      if (!enabled) {
        logger.info('[DAILY_REPORT_AUTO] Scheduler disabled by DAILY_REPORT_AUTO_SEND_ENABLED.');
        return false;
      }
      if (running) return true;

      timer = setIntervalFn(() => {
        void tick();
      }, intervalMs);
      running = true;

      logger.info(`[DAILY_REPORT_AUTO] Scheduler started for ${timeZone} at ${schedule.label}.`);
      void tick();
      return true;
    },
    stop() {
      if (!running) return;
      clearIntervalFn(timer);
      timer = null;
      running = false;
      logger.info('[DAILY_REPORT_AUTO] Scheduler stopped.');
    },
    isRunning() {
      return running;
    },
  };
};

module.exports = {
  DEFAULT_AUTO_SEND_TIME,
  DEFAULT_INTERVAL_MS,
  DEFAULT_TIMEZONE,
  claimDailyReportDispatch,
  createDailyReportAutomationScheduler,
  getDailyReportDispatchByDate,
  getLocalDateParts,
  markDailyReportDispatchFailed,
  markDailyReportDispatchSent,
  parseDailyReportScheduleTime,
  runAutomatedDailyReportOnce,
};
