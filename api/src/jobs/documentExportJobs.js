const { Queue } = require('bullmq');
const { createRedisClient } = require('./redisConnection');
const {
  buildPayloadSummary,
  createJobLog,
  logJobEvent,
  updateJobLog,
} = require('./jobLogger');

const { buildAppointmentReceipt } = require('../services/appointmentReceiptService');
const { buildAppointmentReceiptPdf } = require('../services/appointmentReceiptPdfService');
const { buildDailyReport } = require('../services/dailyReportService');
const { buildDailyReportPdf } = require('../services/dailyReportPdfService');

const DOCUMENT_EXPORT_QUEUE_NAME = 'exports.documents';
const DOCUMENT_EXPORT_JOB_NAME = 'document_export';
const DEFAULT_JOB_ATTEMPTS = 3;
const DEFAULT_BACKOFF = {
  type: 'exponential',
  delay: 2000,
};

const SUPPORTED_EXPORT_TYPES = new Set(['receipt', 'daily_report']);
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
    const error = new Error('companyId is required for document export jobs');
    error.code = 'EXPORT_COMPANY_ID_REQUIRED';
    throw error;
  }

  if (!UUID_V4_LIKE_REGEX.test(normalized)) {
    const error = new Error('companyId must be a valid UUID for document export jobs');
    error.code = 'EXPORT_COMPANY_ID_INVALID_UUID';
    throw error;
  }

  return normalized;
}

function requireExportType(exportType) {
  const normalized = cleanText(exportType);
  if (!SUPPORTED_EXPORT_TYPES.has(normalized)) {
    const error = new Error(`Unsupported export type: ${exportType}`);
    error.code = 'EXPORT_TYPE_INVALID';
    throw error;
  }
  return normalized;
}

function buildDocumentExportJobEnvelope({
  companyId,
  exportType,
  entityId = null,
  reference = null,
  requestId = null,
  requestedBy = 'api',
  jobId = null,
}) {
  const normalizedCompanyId = requireCompanyId(companyId);
  const normalizedExportType = requireExportType(exportType);
  const normalizedRequestedBy = cleanText(requestedBy) || 'api';
  const normalizedRequestId = cleanText(requestId) || null;

  const keyVal = cleanText(entityId || reference);
  if (!keyVal) {
    const error = new Error('entityId or reference/date is required for document export jobs');
    error.code = 'EXPORT_REFERENCE_REQUIRED';
    throw error;
  }

  const resolvedJobId = jobId || `export:${normalizedExportType}:${normalizedCompanyId}:${keyVal}`;

  return {
    jobId: resolvedJobId,
    companyId: normalizedCompanyId,
    type: DOCUMENT_EXPORT_JOB_NAME,
    payload: {
      exportType: normalizedExportType,
      entityId: cleanText(entityId) || null,
      reference: cleanText(reference) || null,
    },
    requestedBy: normalizedRequestedBy,
    requestId: normalizedRequestId,
  };
}

function createDocumentExportQueue(env = process.env, options = {}) {
  const createRedisClientImpl = options.createRedisClientImpl || createRedisClient;
  const connection = createRedisClientImpl(env);

  return new Queue(DOCUMENT_EXPORT_QUEUE_NAME, {
    connection,
    prefix: env.BULLMQ_PREFIX || 'nexus',
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
}

async function enqueueDocumentExportJob({
  queue = null,
  pool,
  companyId,
  exportType,
  entityId = null,
  reference = null,
  requestedBy = 'api',
  requestId = null,
  logger = console,
  env = process.env,
}) {
  const envelope = buildDocumentExportJobEnvelope({
    companyId,
    exportType,
    entityId,
    reference,
    requestedBy,
    requestId,
  });

  const queueInstance = queue || createDocumentExportQueue(env);
  const shouldCloseQueue = !queue;
  const payloadSummary = buildPayloadSummary(envelope);
  const inserted = await createJobLog(pool, {
    companyId: envelope.companyId,
    queueName: DOCUMENT_EXPORT_QUEUE_NAME,
    jobName: DOCUMENT_EXPORT_JOB_NAME,
    jobId: envelope.jobId,
    status: 'queued',
    attempts: 0,
    payloadSummary,
    requestId: envelope.requestId,
  });

  try {
    const job = await queueInstance.add(
      DOCUMENT_EXPORT_JOB_NAME,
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
      queueName: DOCUMENT_EXPORT_QUEUE_NAME,
      jobName: DOCUMENT_EXPORT_JOB_NAME,
      jobId: job.id,
      status: 'queued',
      requestId: envelope.requestId,
      attempts: 0,
    });

    return {
      queued: true,
      jobId: job.id,
      queueName: DOCUMENT_EXPORT_QUEUE_NAME,
      jobName: DOCUMENT_EXPORT_JOB_NAME,
      logId: inserted?.id || null,
    };
  } catch (error) {
    await updateJobLog(pool, {
      companyId: envelope.companyId,
      queueName: DOCUMENT_EXPORT_QUEUE_NAME,
      jobId: envelope.jobId,
      status: 'failed',
      attempts: 0,
      errorMessage: error.message,
      finishedAt: new Date().toISOString(),
    });

    logJobEvent(logger, 'job_enqueue_failed', {
      companyId: envelope.companyId,
      queueName: DOCUMENT_EXPORT_QUEUE_NAME,
      jobName: DOCUMENT_EXPORT_JOB_NAME,
      jobId: envelope.jobId,
      status: 'failed',
      requestId: envelope.requestId,
      attempts: 0,
      errorMessage: error.message,
    });

    throw error;
  } finally {
    if (shouldCloseQueue) {
      await queueInstance.close().catch(() => {});
    }
  }
}

function isFinalAttempt(job) {
  const maxAttempts = Number(job?.opts?.attempts || DEFAULT_JOB_ATTEMPTS);
  const attemptNumber = Number(job?.attemptsMade || 0) + 1;
  return attemptNumber >= maxAttempts;
}

async function processDocumentExportJob({
  job,
  pool,
  logger = console,
  buildReceipt = buildAppointmentReceipt,
  buildReceiptPdf = buildAppointmentReceiptPdf,
  buildReport = buildDailyReport,
  buildReportPdf = buildDailyReportPdf,
}) {
  const envelope = job?.data || {};
  const payload = envelope.payload || {};
  const companyId = requireCompanyId(envelope.companyId);
  const exportType = requireExportType(payload.exportType);
  const entityId = payload.entityId ? cleanText(payload.entityId) : null;
  const reference = payload.reference ? cleanText(payload.reference) : null;
  const requestId = cleanText(envelope.requestId) || null;
  const attempts = Number(job?.attemptsMade || 0) + 1;

  await updateJobLog(pool, {
    companyId,
    queueName: DOCUMENT_EXPORT_QUEUE_NAME,
    jobId: envelope.jobId || job.id,
    status: 'active',
    attempts,
    startedAt: new Date().toISOString(),
  });

  logJobEvent(logger, 'job_started', {
    companyId,
    queueName: DOCUMENT_EXPORT_QUEUE_NAME,
    jobName: DOCUMENT_EXPORT_JOB_NAME,
    jobId: envelope.jobId || job.id,
    status: 'active',
    requestId,
    attempts,
  });

  try {
    let pdfBuffer;
    let filename;

    if (exportType === 'receipt') {
      if (!entityId) {
        throw new Error('entityId is required for receipt exports');
      }
      const receipt = await buildReceipt(pool, entityId, { companyId });
      pdfBuffer = await buildReceiptPdf(receipt);
      filename = `receipt-${entityId}.pdf`;
    } else if (exportType === 'daily_report') {
      const dateVal = reference || entityId;
      if (!dateVal) {
        throw new Error('reference/date is required for daily_report exports');
      }
      const report = await buildReport(pool, {
        date: dateVal,
        timezone: 'America/Sao_Paulo',
        companyId,
      });
      pdfBuffer = await buildReportPdf(report);
      filename = `daily-report-${dateVal}.pdf`;
    } else {
      throw new Error(`Unsupported export type: ${exportType}`);
    }

    await updateJobLog(pool, {
      companyId,
      queueName: DOCUMENT_EXPORT_QUEUE_NAME,
      jobId: envelope.jobId || job.id,
      status: 'completed',
      attempts,
      finishedAt: new Date().toISOString(),
    });

    logJobEvent(logger, 'job_completed', {
      companyId,
      queueName: DOCUMENT_EXPORT_QUEUE_NAME,
      jobName: DOCUMENT_EXPORT_JOB_NAME,
      jobId: envelope.jobId || job.id,
      status: 'completed',
      requestId,
      attempts,
    });

    return {
      status: 'completed',
      jobId: envelope.jobId || job.id,
      exportType,
      filename,
      size: pdfBuffer.length,
    };
  } catch (error) {
    const status = isFinalAttempt(job) ? 'dead_letter' : 'failed';

    await updateJobLog(pool, {
      companyId,
      queueName: DOCUMENT_EXPORT_QUEUE_NAME,
      jobId: envelope.jobId || job.id,
      status,
      attempts,
      errorMessage: error.message,
      finishedAt: new Date().toISOString(),
    });

    logJobEvent(logger, `job_${status}`, {
      companyId,
      queueName: DOCUMENT_EXPORT_QUEUE_NAME,
      jobName: DOCUMENT_EXPORT_JOB_NAME,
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
  DEFAULT_BACKOFF,
  DEFAULT_JOB_ATTEMPTS,
  DEFAULT_JOB_OPTIONS,
  DOCUMENT_EXPORT_JOB_NAME,
  DOCUMENT_EXPORT_QUEUE_NAME,
  buildDocumentExportJobEnvelope,
  createDocumentExportQueue,
  enqueueDocumentExportJob,
  processDocumentExportJob,
  requireCompanyId,
  requireExportType,
};
