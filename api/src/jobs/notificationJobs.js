const { Queue } = require('bullmq');
const { createRedisClient } = require('./redisConnection');
const {
  buildPayloadSummary,
  createJobLog,
  logJobEvent,
  updateJobLog,
} = require('./jobLogger');

const NOTIFICATION_DISPATCH_QUEUE_NAME = 'notifications.dispatch';
const NOTIFICATION_DISPATCH_JOB_NAME = 'notification_dispatch';
const DEFAULT_JOB_ATTEMPTS = 3;
const DEFAULT_BACKOFF = {
  type: 'exponential',
  delay: 2000,
};

const SUPPORTED_NOTIFICATION_TYPES = new Set([
  'new_appointment',
  'rescheduled_appointment',
  'reminder_24h',
  'reminder_2h',
]);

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
    const error = new Error('companyId is required for notification jobs');
    error.code = 'NOTIFICATION_COMPANY_ID_REQUIRED';
    throw error;
  }

  if (!UUID_V4_LIKE_REGEX.test(normalized)) {
    const error = new Error('companyId must be a valid UUID for notification jobs');
    error.code = 'NOTIFICATION_COMPANY_ID_INVALID_UUID';
    throw error;
  }

  return normalized;
}

function requireNotificationType(notificationType) {
  const normalized = cleanText(notificationType);
  if (!SUPPORTED_NOTIFICATION_TYPES.has(normalized)) {
    const error = new Error(`Unsupported notification type: ${notificationType}`);
    error.code = 'NOTIFICATION_TYPE_INVALID';
    throw error;
  }
  return normalized;
}

function requireEntityId(value, fieldName) {
  const normalized = cleanText(value);
  if (!normalized) {
    const error = new Error(`${fieldName} is required for notification jobs`);
    error.code = `${fieldName.toUpperCase()}_REQUIRED`;
    throw error;
  }
  return normalized;
}

function buildNotificationDispatchJobEnvelope({
  companyId,
  notificationType,
  appointmentId,
  professionalId = null,
  requestId = null,
  requestedBy = 'api',
  jobId = null,
}) {
  const normalizedCompanyId = requireCompanyId(companyId);
  const normalizedNotificationType = requireNotificationType(notificationType);
  const normalizedAppointmentId = requireEntityId(appointmentId, 'appointmentId');
  const normalizedRequestedBy = cleanText(requestedBy) || 'api';
  const normalizedRequestId = cleanText(requestId) || null;

  let resolvedJobId = jobId;
  let normalizedProfessionalId = null;

  if (normalizedNotificationType === 'reminder_24h') {
    resolvedJobId = resolvedJobId || `reminder:24h:${normalizedCompanyId}:${normalizedAppointmentId}`;
    normalizedProfessionalId = professionalId ? cleanText(professionalId) : null;
  } else if (normalizedNotificationType === 'reminder_2h') {
    resolvedJobId = resolvedJobId || `reminder:2h:${normalizedCompanyId}:${normalizedAppointmentId}`;
    normalizedProfessionalId = professionalId ? cleanText(professionalId) : null;
  } else {
    normalizedProfessionalId = requireEntityId(professionalId, 'professionalId');
    resolvedJobId = resolvedJobId || `notification:${normalizedNotificationType}:${normalizedCompanyId}:${normalizedAppointmentId}:${normalizedProfessionalId}`;
  }

  return {
    jobId: resolvedJobId,
    companyId: normalizedCompanyId,
    type: NOTIFICATION_DISPATCH_JOB_NAME,
    payload: {
      notificationType: normalizedNotificationType,
      appointmentId: normalizedAppointmentId,
      professionalId: normalizedProfessionalId,
    },
    requestedBy: normalizedRequestedBy,
    requestId: normalizedRequestId,
  };
}

function createNotificationDispatchQueue(env = process.env, options = {}) {
  const createRedisClientImpl = options.createRedisClientImpl || createRedisClient;
  const connection = createRedisClientImpl(env);

  return new Queue(NOTIFICATION_DISPATCH_QUEUE_NAME, {
    connection,
    prefix: env.BULLMQ_PREFIX || 'nexus',
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
}

async function enqueueNotificationDispatchJob({
  queue = null,
  pool,
  companyId,
  notificationType,
  appointmentId,
  professionalId,
  requestedBy = 'api',
  requestId = null,
  logger = console,
  env = process.env,
}) {
  const envelope = buildNotificationDispatchJobEnvelope({
    companyId,
    notificationType,
    appointmentId,
    professionalId,
    requestedBy,
    requestId,
  });

  const queueInstance = queue || createNotificationDispatchQueue(env);
  const shouldCloseQueue = !queue;
  const payloadSummary = buildPayloadSummary(envelope);
  const inserted = await createJobLog(pool, {
    companyId: envelope.companyId,
    queueName: NOTIFICATION_DISPATCH_QUEUE_NAME,
    jobName: NOTIFICATION_DISPATCH_JOB_NAME,
    jobId: envelope.jobId,
    status: 'queued',
    attempts: 0,
    payloadSummary,
    requestId: envelope.requestId,
  });

  try {
    const job = await queueInstance.add(
      NOTIFICATION_DISPATCH_JOB_NAME,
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
      queueName: NOTIFICATION_DISPATCH_QUEUE_NAME,
      jobName: NOTIFICATION_DISPATCH_JOB_NAME,
      jobId: job.id,
      status: 'queued',
      requestId: envelope.requestId,
      attempts: 0,
    });

    return {
      queued: true,
      jobId: job.id,
      queueName: NOTIFICATION_DISPATCH_QUEUE_NAME,
      jobName: NOTIFICATION_DISPATCH_JOB_NAME,
      logId: inserted?.id || null,
    };
  } catch (error) {
    await updateJobLog(pool, {
      companyId: envelope.companyId,
      queueName: NOTIFICATION_DISPATCH_QUEUE_NAME,
      jobId: envelope.jobId,
      status: 'failed',
      attempts: 0,
      errorMessage: error.message,
      finishedAt: new Date().toISOString(),
    });

    logJobEvent(logger, 'job_enqueue_failed', {
      companyId: envelope.companyId,
      queueName: NOTIFICATION_DISPATCH_QUEUE_NAME,
      jobName: NOTIFICATION_DISPATCH_JOB_NAME,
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

async function processNotificationDispatchJob({
  job,
  pool,
  logger = console,
  processNotification,
}) {
  const envelope = job?.data || {};
  const payload = envelope.payload || {};
  const companyId = requireCompanyId(envelope.companyId);
  const notificationType = requireNotificationType(payload.notificationType);
  const appointmentId = requireEntityId(payload.appointmentId, 'appointmentId');
  const professionalId = payload.professionalId ? cleanText(payload.professionalId) : null;
  const requestId = cleanText(envelope.requestId) || null;
  const attempts = Number(job?.attemptsMade || 0) + 1;

  await updateJobLog(pool, {
    companyId,
    queueName: NOTIFICATION_DISPATCH_QUEUE_NAME,
    jobId: envelope.jobId || job.id,
    status: 'active',
    attempts,
    startedAt: new Date().toISOString(),
  });

  logJobEvent(logger, 'job_started', {
    companyId,
    queueName: NOTIFICATION_DISPATCH_QUEUE_NAME,
    jobName: NOTIFICATION_DISPATCH_JOB_NAME,
    jobId: envelope.jobId || job.id,
    status: 'active',
    requestId,
    attempts,
  });

  try {
    const result = await processNotification({
      companyId,
      notificationType,
      appointmentId,
      professionalId,
      requestId,
      requestedBy: cleanText(envelope.requestedBy) || 'api',
    });

    if (result?.status === 'failed') {
      throw new Error(result.reason || 'notification_dispatch_failed');
    }

    const finalStatus = result?.status === 'skipped' ? 'completed' : 'completed';
    await updateJobLog(pool, {
      companyId,
      queueName: NOTIFICATION_DISPATCH_QUEUE_NAME,
      jobId: envelope.jobId || job.id,
      status: finalStatus,
      attempts,
      finishedAt: new Date().toISOString(),
    });

    logJobEvent(logger, 'job_completed', {
      companyId,
      queueName: NOTIFICATION_DISPATCH_QUEUE_NAME,
      jobName: NOTIFICATION_DISPATCH_JOB_NAME,
      jobId: envelope.jobId || job.id,
      status: finalStatus,
      requestId,
      attempts,
    });

    return {
      status: finalStatus,
      jobId: envelope.jobId || job.id,
      notificationType,
      appointmentId,
      professionalId,
    };
  } catch (error) {
    const status = isFinalAttempt(job) ? 'dead_letter' : 'failed';

    await updateJobLog(pool, {
      companyId,
      queueName: NOTIFICATION_DISPATCH_QUEUE_NAME,
      jobId: envelope.jobId || job.id,
      status,
      attempts,
      errorMessage: error.message,
      finishedAt: new Date().toISOString(),
    });

    logJobEvent(logger, `job_${status}`, {
      companyId,
      queueName: NOTIFICATION_DISPATCH_QUEUE_NAME,
      jobName: NOTIFICATION_DISPATCH_JOB_NAME,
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
  NOTIFICATION_DISPATCH_JOB_NAME,
  NOTIFICATION_DISPATCH_QUEUE_NAME,
  SUPPORTED_NOTIFICATION_TYPES,
  buildNotificationDispatchJobEnvelope,
  createNotificationDispatchQueue,
  enqueueNotificationDispatchJob,
  processNotificationDispatchJob,
  requireCompanyId,
  requireNotificationType,
};
