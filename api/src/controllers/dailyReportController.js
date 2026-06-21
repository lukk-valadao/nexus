const { buildDailyReport } = require('../services/dailyReportService');
const { buildDailyReportPdf } = require('../services/dailyReportPdfService');
const { sendDailyReportEmail } = require('../services/dailyReportEmailService');
const { requireTenantContext } = require('../middleware/tenantContext');

const DEFAULT_TIMEZONE = 'America/Sao_Paulo';
const UUID_V4_LIKE_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const getSaoPauloCurrentDate = () => {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
};

const isValidDateParam = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

const isValidUuid = (value) => {
  return typeof value === 'string' && UUID_V4_LIKE_REGEX.test(value.trim());
};

const createGetDailyReportHandler = ({
  buildReport = buildDailyReport,
  getCurrentDate = getSaoPauloCurrentDate,
} = {}) => {
  return async function getDailyReportHandler(req, res) {
    const companyId = requireTenantContext(req, res);
    if (!companyId) return undefined;

    const rawDate = typeof req.query?.date === 'string' ? req.query.date.trim() : '';
    const date = rawDate || getCurrentDate();

    if (!isValidDateParam(date)) {
      return res.status(400).json({
        error: 'Invalid date format. Use YYYY-MM-DD.',
      });
    }

    try {
      const report = await buildReport(req.app.locals.pool, {
        date,
        timezone: DEFAULT_TIMEZONE,
        companyId,
      });
      return res.json(report);
    } catch (err) {
      console.error('[DATABASE ERROR]', err.message);
      return res.status(500).json({
        error: 'Failed to build daily report',
      });
    }
  };
};

const createGetDailyReportPdfHandler = ({
  buildReport = buildDailyReport,
  buildPdf = buildDailyReportPdf,
  getCurrentDate = getSaoPauloCurrentDate,
  enqueueJob = null,
  shouldEnqueue = () => false,
} = {}) => {
  return async function getDailyReportPdfHandler(req, res) {
    const companyId = requireTenantContext(req, res);
    if (!companyId) return undefined;

    const rawDate = typeof req.query?.date === 'string' ? req.query.date.trim() : '';
    const date = rawDate || getCurrentDate();

    if (!isValidDateParam(date)) {
      return res.status(400).json({
        error: 'Invalid date format. Use YYYY-MM-DD.',
      });
    }

    if (shouldEnqueue({ req, companyId, date }) && !isValidUuid(companyId)) {
      return res.status(400).json({
        error: 'companyId must be a valid UUID for async jobs.',
      });
    }

    const requestId = req.requestId || req.headers?.['x-request-id'] || null;
    const requestedBy = req.user?.id || req.user?.username || req.auth?.source || null;

    if (shouldEnqueue({ req, companyId, date }) && typeof enqueueJob === 'function') {
      try {
        const result = await enqueueJob({
          pool: req.app.locals.pool,
          companyId,
          exportType: 'daily_report',
          reference: date,
          requestedBy,
          requestId,
        });

        return res.status(202).json({
          success: true,
          status: 'queued',
          message: 'Document export queued successfully.',
          jobId: result.jobId,
          queueName: result.queueName,
        });
      } catch (queueError) {
        console.warn('[JOB] Failed to enqueue daily report PDF, falling back to sync path', {
          companyId,
          date,
          requestId,
          error: queueError.message,
        });
      }
    }

    try {
      const report = await buildReport(req.app.locals.pool, {
        date,
        timezone: DEFAULT_TIMEZONE,
        companyId,
      });
      const pdfBuffer = await buildPdf(report);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="daily-report-${date}.pdf"`);
      return res.send(pdfBuffer);
    } catch (err) {
      console.error('[DATABASE ERROR]', err.message);
      return res.status(500).json({
        error: 'Failed to build daily report pdf',
      });
    }
  };
};


const createSendDailyReportHandler = ({
  buildReport = buildDailyReport,
  buildPdf = buildDailyReportPdf,
  sendEmail = sendDailyReportEmail,
  enqueueJob = null,
  shouldEnqueue = () => false,
  getCurrentDate = getSaoPauloCurrentDate,
} = {}) => {
  return async function sendDailyReportHandler(req, res) {
    const companyId = requireTenantContext(req, res);
    if (!companyId) return undefined;

    const rawDate = typeof req.body?.date === 'string' ? req.body.date.trim() : '';
    const date = rawDate || getCurrentDate();
    const to = Array.isArray(req.body?.to) ? req.body.to : req.body?.to;

    if (!isValidDateParam(date)) {
      return res.status(400).json({
        error: 'Invalid date format. Use YYYY-MM-DD.',
      });
    }

    if (shouldEnqueue({ req, companyId, date }) && !isValidUuid(companyId)) {
      return res.status(400).json({
        error: 'companyId must be a valid UUID for async jobs.',
      });
    }

    const requestId = req.requestId || req.headers?.['x-request-id'] || null;
    const requestedBy = req.user?.id || req.user?.username || req.auth?.source || null;

    if (shouldEnqueue({ req, companyId, date }) && typeof enqueueJob === 'function') {
      try {
        const result = await enqueueJob({
          pool: req.app.locals.pool,
          companyId,
          date,
          to,
          requestedBy,
          requestId,
        });

        return res.status(202).json({
          success: true,
          status: 'queued',
          message: 'Daily report queued successfully.',
          date,
          jobId: result.jobId,
          queueName: result.queueName,
        });
      } catch (queueError) {
        console.warn('[JOB] Failed to enqueue daily report, falling back to sync path', {
          companyId,
          date,
          requestId,
          error: queueError.message,
        });
      }
    }

    try {
      const report = await buildReport(req.app.locals.pool, {
        date,
        timezone: DEFAULT_TIMEZONE,
        companyId,
      });
      const pdfBuffer = await buildPdf(report);
      const result = await sendEmail({
        report,
        date,
        to,
        pdfBuffer,
        pool: req.app.locals.pool,
        companyId,
      });

      return res.json({
        success: true,
        message: 'Daily report sent successfully.',
        date,
        recipients: result.recipients,
        attachment: result.attachment,
      });
    } catch (err) {
      if (err.code === 'DAILY_REPORT_RECIPIENTS_REQUIRED') {
        return res.status(400).json({
          error: 'At least one daily report recipient is required.',
        });
      }

      if (err.code === 'SMTP_NOT_CONFIGURED') {
        return res.status(500).json({
          error: 'SMTP is not configured for daily report delivery.',
        });
      }

      console.error('[DATABASE ERROR]', err.message);
      return res.status(500).json({
        error: 'Failed to send daily report email',
      });
    }
  };
};

module.exports = {
  DEFAULT_TIMEZONE,
  createGetDailyReportHandler,
  createGetDailyReportPdfHandler,
  createSendDailyReportHandler,
  getSaoPauloCurrentDate,
  isValidDateParam,
  isValidUuid,
};
