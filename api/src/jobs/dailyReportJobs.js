const crypto = require('crypto');
const { Queue } = require('bullmq');
const { buildDailyReport } = require('../services/dailyReportService');
const { buildDailyReportPdf } = require('../services/dailyReportPdfService');
const { sendDailyReportEmail } = require('../services/dailyReportEmailService');
const { createRedisClient } = require('./redisConnection');
const {
  buildPayloadSummary,
  createJobLog,
  logJobEvent,
  updateJobLog,
} = require('./jobLogger');

const DAILY_REPORT_QUEUE_NAME = 'reports.daily';
const DAILY_REPORT_JOB_NAME = 'daily_report_email';
const DEFAULT_JOB_ATTEMPTS = 3;
const DEFAULT_BACKOFF = {
  type: 'exponential',
  delay: 2000,
};
const UUID_V4_LIKE_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DEFAULT_JOB_OPTIONS = {
  attempts: DEFAULT_JOB_ATTEMPTS,
  backoff: DEFAULT_BACKOFF,
  removeOnComplete: 100,
  removeOnFail: 100,
};

function cleanText(value) {
  return String(value ?? '').trim();
}

function requireCompanyId(companyId) {
  const normalized = cleanText(companyId);
  if (!normalized) {
    const error = new Error('companyId is required for tenant-aware jobs');
    error.code = 'JOB_COMPANY_ID_REQUIRED';
    throw error;
  }
  return normalized;
}

function requireUuidCompanyId(companyId) {
  const normalized = requireCompanyId(companyId);
  if (!UUID_V4_LIKE_REGEX.test(normalized)) {
    const error = new Error('companyId must be a valid UUID for async jobs');
    error.code = 'JOB_COMPANY_ID_INVALID_UUID';
    throw error;
  }
  return normalized;
}

function buildDailyReportEmailJobEnvelope({
  companyId,
  date,
  to = undefined,
  requestedBy = null,
  requestId = null,
  jobId = crypto.randomUUID(),
  timezone = 'America/Sao_Paulo',
}) {
  const normalizedCompanyId = requireUuidCompanyId(companyId);

  return {
    jobId,
    companyId: normalizedCompanyId,
    type: DAILY_REPORT_JOB_NAME,
    payload: {
      date,
      timezone,
      to: Array.isArray(to) ? to.map(cleanText).filter(Boolean) : to,
    },
    requestedBy: cleanText(requestedBy) || null,
    requestId: cleanText(requestId) || null,
  };
}

function createDailyReportEmailQueue(env = process.env, options = {}) {
  const createRedisClientImpl = options.createRedisClientImpl || createRedisClient;
  const connection = createRedisClientImpl(env);

  return new Queue(DAILY_REPORT_QUEUE_NAME, {
    connection,
    prefix: env.BULLMQ_PREFIX || 'nexus',
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
}

async function enqueueDailyReportEmailJob({
  queue,
  pool,
  companyId,
  date,
  to,
  requestedBy = null,
  requestId = null,
  logger = console,
  env = process.env,
  timezone = 'America/Sao_Paulo',
}) {
  const envelope = buildDailyReportEmailJobEnvelope({
    companyId,
    date,
    to,
    requestedBy,
    requestId,
    timezone,
  });

  const payloadSummary = buildPayloadSummary(envelope);
  const inserted = await createJobLog(pool, {
    companyId: envelope.companyId,
    queueName: DAILY_REPORT_QUEUE_NAME,
    jobName: DAILY_REPORT_JOB_NAME,
    jobId: envelope.jobId,
    status: 'queued',
    attempts: 0,
    payloadSummary,
    requestId: envelope.requestId,
  });

  try {
    const job = await queue.add(
      DAILY_REPORT_JOB_NAME,
      envelope,
      {
        jobId: envelope.jobId,
        attempts: DEFAULT_JOB_ATTEMPTS,
        backoff: DEFAULT_BACKOFF,
        removeOnComplete: DEFAULT_JOB_OPTIONS.removeOnComplete,
        removeOnFail: DEFAULT_JOB_OPTIONS.removeOnFail,
      }
    );

    logJobEvent(logger, 'job_queued', {
      companyId: envelope.companyId,
      queueName: DAILY_REPORT_QUEUE_NAME,
      jobName: DAILY_REPORT_JOB_NAME,
      jobId: job.id,
      status: 'queued',
      requestId: envelope.requestId,
      attempts: 0,
    });

    return {
      queued: true,
      jobId: job.id,
      queueName: DAILY_REPORT_QUEUE_NAME,
      jobName: DAILY_REPORT_JOB_NAME,
      logId: inserted?.id || null,
    };
  } catch (error) {
    await updateJobLog(pool, {
      companyId: envelope.companyId,
      queueName: DAILY_REPORT_QUEUE_NAME,
      jobId: envelope.jobId,
      status: 'failed',
      attempts: 0,
      errorMessage: error.message,
      finishedAt: new Date().toISOString(),
    });

    logJobEvent(logger, 'job_enqueue_failed', {
      companyId: envelope.companyId,
      queueName: DAILY_REPORT_QUEUE_NAME,
      jobName: DAILY_REPORT_JOB_NAME,
      jobId: envelope.jobId,
      status: 'failed',
      requestId: envelope.requestId,
      attempts: 0,
      errorMessage: error.message,
    });

    throw error;
  }
}

function isFinalAttempt(job) {
  const maxAttempts = Number(job?.opts?.attempts || DEFAULT_JOB_ATTEMPTS);
  const attemptNumber = Number(job?.attemptsMade || 0) + 1;
  return attemptNumber >= maxAttempts;
}

async function processDailyReportEmailJob({
  job,
  pool,
  env = process.env,
  logger = console,
  buildReport = buildDailyReport,
  buildPdf = buildDailyReportPdf,
  sendEmail = sendDailyReportEmail,
}) {
  const envelope = job?.data || {};
  const companyId = requireUuidCompanyId(envelope.companyId);
  const payload = envelope.payload || {};
  const requestId = cleanText(envelope.requestId) || null;
  const attempts = Number(job?.attemptsMade || 0) + 1;

  await updateJobLog(pool, {
    companyId,
    queueName: DAILY_REPORT_QUEUE_NAME,
    jobId: envelope.jobId || job.id,
    status: 'active',
    attempts,
    startedAt: new Date().toISOString(),
  });

  logJobEvent(logger, 'job_started', {
    companyId,
    queueName: DAILY_REPORT_QUEUE_NAME,
    jobName: DAILY_REPORT_JOB_NAME,
    jobId: envelope.jobId || job.id,
    status: 'active',
    requestId,
    attempts,
  });

  try {
    const report = await buildReport(pool, {
      date: payload.date,
      timezone: payload.timezone || 'America/Sao_Paulo',
      companyId,
    });
    const pdfBuffer = await buildPdf(report);
    const result = await sendEmail({
      report,
      date: payload.date,
      to: payload.to,
      pdfBuffer,
      pool,
      env,
      companyId,
    });

    await updateJobLog(pool, {
      companyId,
      queueName: DAILY_REPORT_QUEUE_NAME,
      jobId: envelope.jobId || job.id,
      status: 'completed',
      attempts,
      finishedAt: new Date().toISOString(),
    });

    logJobEvent(logger, 'job_completed', {
      companyId,
      queueName: DAILY_REPORT_QUEUE_NAME,
      jobName: DAILY_REPORT_JOB_NAME,
      jobId: envelope.jobId || job.id,
      status: 'completed',
      requestId,
      attempts,
    });

    return {
      status: 'completed',
      jobId: envelope.jobId || job.id,
      recipients: result.recipients,
      attachment: result.attachment,
    };
  } catch (error) {
    const status = isFinalAttempt(job) ? 'dead_letter' : 'failed';

    await updateJobLog(pool, {
      companyId,
      queueName: DAILY_REPORT_QUEUE_NAME,
      jobId: envelope.jobId || job.id,
      status,
      attempts,
      errorMessage: error.message,
      finishedAt: new Date().toISOString(),
    });

    logJobEvent(logger, `job_${status}`, {
      companyId,
      queueName: DAILY_REPORT_QUEUE_NAME,
      jobName: DAILY_REPORT_JOB_NAME,
      jobId: envelope.jobId || job.id,
      status,
      requestId,
      attempts,
      errorMessage: error.message,
    });

    throw error;
  }
}

module.exports = {
  DAILY_REPORT_JOB_NAME,
  DAILY_REPORT_QUEUE_NAME,
  DEFAULT_BACKOFF,
  DEFAULT_JOB_ATTEMPTS,
  DEFAULT_JOB_OPTIONS,
  buildDailyReportEmailJobEnvelope,
  createDailyReportEmailQueue,
  enqueueDailyReportEmailJob,
  processDailyReportEmailJob,
  requireCompanyId,
  requireUuidCompanyId,
};
