const { Queue } = require('bullmq');
const { createRedisClient } = require('./redisConnection');
const {
  buildPayloadSummary,
  createJobLog,
  logJobEvent,
  updateJobLog,
} = require('./jobLogger');
const redisCacheService = require('../services/redisCacheService');


const METRICS_AGGREGATE_QUEUE_NAME = 'metrics.aggregate';
const METRICS_AGGREGATE_JOB_NAME = 'metrics_aggregate';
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
    const error = new Error('companyId is required for metrics aggregation jobs');
    error.code = 'METRICS_COMPANY_ID_REQUIRED';
    throw error;
  }

  if (!UUID_V4_LIKE_REGEX.test(normalized)) {
    const error = new Error('companyId must be a valid UUID for metrics aggregation jobs');
    error.code = 'METRICS_COMPANY_ID_INVALID_UUID';
    throw error;
  }

  return normalized;
}

function buildMetricsAggregateJobEnvelope({
  companyId,
  metricType = 'daily',
  date,
  requestId = null,
  requestedBy = 'api',
  jobId = null,
}) {
  const normalizedCompanyId = requireCompanyId(companyId);
  const normalizedScope = cleanText(metricType || 'daily');
  const normalizedReference = cleanText(date);
  const normalizedRequestedBy = cleanText(requestedBy) || 'api';
  const normalizedRequestId = cleanText(requestId) || null;

  if (!normalizedReference) {
    const error = new Error('date/reference is required for metrics aggregation jobs');
    error.code = 'METRICS_REFERENCE_REQUIRED';
    throw error;
  }

  const resolvedJobId = jobId || `metric:${normalizedScope}:${normalizedCompanyId}:${normalizedReference}`;

  return {
    jobId: resolvedJobId,
    companyId: normalizedCompanyId,
    type: METRICS_AGGREGATE_JOB_NAME,
    payload: {
      metricType: normalizedScope,
      date: normalizedReference,
    },
    requestedBy: normalizedRequestedBy,
    requestId: normalizedRequestId,
  };
}

function createMetricsAggregateQueue(env = process.env, options = {}) {
  const createRedisClientImpl = options.createRedisClientImpl || createRedisClient;
  const connection = createRedisClientImpl(env);

  return new Queue(METRICS_AGGREGATE_QUEUE_NAME, {
    connection,
    prefix: env.BULLMQ_PREFIX || 'nexus',
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
}

async function enqueueMetricsAggregateJob({
  queue = null,
  pool,
  companyId,
  metricType = 'daily',
  date,
  requestedBy = 'api',
  requestId = null,
  logger = console,
  env = process.env,
}) {
  const envelope = buildMetricsAggregateJobEnvelope({
    companyId,
    metricType,
    date,
    requestedBy,
    requestId,
  });

  const queueInstance = queue || createMetricsAggregateQueue(env);
  const shouldCloseQueue = !queue;
  const payloadSummary = buildPayloadSummary(envelope);
  const inserted = await createJobLog(pool, {
    companyId: envelope.companyId,
    queueName: METRICS_AGGREGATE_QUEUE_NAME,
    jobName: METRICS_AGGREGATE_JOB_NAME,
    jobId: envelope.jobId,
    status: 'queued',
    attempts: 0,
    payloadSummary,
    requestId: envelope.requestId,
  });

  try {
    const job = await queueInstance.add(
      METRICS_AGGREGATE_JOB_NAME,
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
      queueName: METRICS_AGGREGATE_QUEUE_NAME,
      jobName: METRICS_AGGREGATE_JOB_NAME,
      jobId: job.id,
      status: 'queued',
      requestId: envelope.requestId,
      attempts: 0,
    });

    return {
      queued: true,
      jobId: job.id,
      queueName: METRICS_AGGREGATE_QUEUE_NAME,
      jobName: METRICS_AGGREGATE_JOB_NAME,
      logId: inserted?.id || null,
    };
  } catch (error) {
    await updateJobLog(pool, {
      companyId: envelope.companyId,
      queueName: METRICS_AGGREGATE_QUEUE_NAME,
      jobId: envelope.jobId,
      status: 'failed',
      attempts: 0,
      errorMessage: error.message,
      finishedAt: new Date().toISOString(),
    });

    logJobEvent(logger, 'job_enqueue_failed', {
      companyId: envelope.companyId,
      queueName: METRICS_AGGREGATE_QUEUE_NAME,
      jobName: METRICS_AGGREGATE_JOB_NAME,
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

async function aggregateOperationalMetrics(pool, { companyId, date }) {
  const appointmentsResult = await pool.query(
    `SELECT
        a.id,
        a.status,
        a.service_name,
        a.professional_id,
        a.professional_name,
        COALESCE(a.total_price, 0)::numeric AS total_price,
        COALESCE(a.price, 0)::numeric AS price,
        financial_summary.items AS appointment_financial_items,
        financial_summary.summary AS appointment_financial_summary
     FROM appointments a
     LEFT JOIN LATERAL (
         SELECT
             jsonb_agg(jsonb_build_object(
                 'item_type', item_type,
                 'description', description,
                 'quantity', quantity,
                 'unit_price', unit_price,
                 'gross_amount', gross_amount,
                 'commission_amount', commission_amount,
                 'company_net_amount', company_net_amount
             )) AS items,
             jsonb_build_object(
                 'total_gross_amount', COALESCE(SUM(gross_amount), 0),
                 'total_commission_amount', COALESCE(SUM(commission_amount), 0),
                 'total_company_net_amount', COALESCE(SUM(company_net_amount), 0)
             ) AS summary
         FROM appointment_financial_items
         WHERE appointment_id = a.id AND company_id = $1
     ) financial_summary ON true
     WHERE a.company_id = $1 AND a.appointment_date = $2`,
    [companyId, date]
  );

  const appointments = appointmentsResult.rows || [];

  const total = appointments.length;
  const byStatus = {};
  for (const app of appointments) {
    byStatus[app.status] = (byStatus[app.status] || 0) + 1;
  }

  let grossRevenue = 0;
  let commissions = 0;
  let netRevenue = 0;

  const serviceMap = new Map();
  const professionalMap = new Map();

  const toNumber = (val) => {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const roundMoney = (val) => Number(toNumber(val).toFixed(2));

  for (const app of appointments) {
    if (app.status !== 'completed') {
      continue;
    }

    const finItems = app.appointment_financial_items || [];
    const finSummary = app.appointment_financial_summary || {
      total_gross_amount: 0,
      total_commission_amount: 0,
      total_company_net_amount: 0
    };

    let appGross = 0;
    let appCommission = 0;
    let appNet = 0;

    let itemsToProcess = [];

    if (finItems.length > 0 && finSummary.total_gross_amount > 0) {
      appGross = roundMoney(finSummary.total_gross_amount);
      appCommission = roundMoney(finSummary.total_commission_amount);
      appNet = roundMoney(finSummary.total_company_net_amount);
      itemsToProcess = finItems.filter(Boolean);
    } else {
      appGross = roundMoney(app.total_price || app.price);
      appCommission = 0;
      appNet = appGross;
      itemsToProcess = [{
        item_type: 'service',
        description: app.service_name || 'Serviço',
        quantity: 1,
        gross_amount: appGross,
        commission_amount: 0,
        company_net_amount: appGross
      }];
    }

    grossRevenue = roundMoney(grossRevenue + appGross);
    commissions = roundMoney(commissions + appCommission);
    netRevenue = roundMoney(netRevenue + appNet);

    const profId = app.professional_id || 'unassigned';
    const profName = app.professional_name || 'Profissional';
    const currentProf = professionalMap.get(profId) || {
      id: profId,
      name: profName,
      quantity: 0,
      revenue: 0,
      commission: 0,
      net: 0
    };
    currentProf.quantity += 1;
    currentProf.revenue = roundMoney(currentProf.revenue + appGross);
    currentProf.commission = roundMoney(currentProf.commission + appCommission);
    currentProf.net = roundMoney(currentProf.net + appNet);
    professionalMap.set(profId, currentProf);

    for (const item of itemsToProcess) {
      if (item && item.item_type === 'service') {
        const desc = item.description || 'Serviço';
        const currentSvc = serviceMap.get(desc) || {
          name: desc,
          quantity: 0,
          revenue: 0
        };
        currentSvc.quantity += toNumber(item.quantity || 1);
        currentSvc.revenue = roundMoney(currentSvc.revenue + toNumber(item.gross_amount));
        serviceMap.set(desc, currentSvc);
      }
    }
  }

  const topServices = Array.from(serviceMap.values()).sort((a, b) => {
    if (b.quantity !== a.quantity) return b.quantity - a.quantity;
    return b.revenue - a.revenue;
  });

  const topProfessionals = Array.from(professionalMap.values()).sort((a, b) => {
    if (b.quantity !== a.quantity) return b.quantity - a.quantity;
    return b.revenue - a.revenue;
  });

  return {
    appointments: {
      total,
      by_status: byStatus
    },
    financials: {
      gross_revenue: grossRevenue,
      commissions,
      net_revenue: netRevenue
    },
    top_services: topServices,
    top_professionals: topProfessionals
  };
}

async function processMetricsAggregateJob({
  job,
  pool,
  logger = console,
  redis = null,
}) {
  const envelope = job?.data || {};
  const payload = envelope.payload || {};
  const companyId = requireCompanyId(envelope.companyId);
  const metricType = cleanText(payload.metricType) || 'daily';
  const date = cleanText(payload.date);
  const requestId = cleanText(envelope.requestId) || null;
  const attempts = Number(job?.attemptsMade || 0) + 1;

  if (!date) {
    throw new Error('date is required for metrics aggregation processing');
  }

  await updateJobLog(pool, {
    companyId,
    queueName: METRICS_AGGREGATE_QUEUE_NAME,
    jobId: envelope.jobId || job.id,
    status: 'active',
    attempts,
    startedAt: new Date().toISOString(),
  });

  logJobEvent(logger, 'job_started', {
    companyId,
    queueName: METRICS_AGGREGATE_QUEUE_NAME,
    jobName: METRICS_AGGREGATE_JOB_NAME,
    jobId: envelope.jobId || job.id,
    status: 'active',
    requestId,
    attempts,
  });

  const cacheKey = redisCacheService.buildMetricsDailyKey(companyId, date);
  // Set rebuild flag for up to 300 seconds while calculating
  await redisCacheService.setRebuildFlag(cacheKey, 300, { requestId, logger, redisClient: redis });

  try {
    const aggregatedData = await aggregateOperationalMetrics(pool, { companyId, date });

    await pool.query(
      `INSERT INTO company_operational_metrics (company_id, date, metric_type, data, updated_at)
       VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
       ON CONFLICT (company_id, date, metric_type)
       DO UPDATE SET data = EXCLUDED.data, updated_at = CURRENT_TIMESTAMP`,
      [companyId, date, metricType, JSON.stringify(aggregatedData)]
    );

    // Save aggregated data to cache and clear rebuild flag
    const ttl = redisCacheService.resolveMetricsTTL('daily', date);
    await redisCacheService.setJson(cacheKey, aggregatedData, ttl, { requestId, logger, redisClient: redis });
    await redisCacheService.clearRebuildFlag(cacheKey, { requestId, logger, redisClient: redis });

    await updateJobLog(pool, {
      companyId,
      queueName: METRICS_AGGREGATE_QUEUE_NAME,
      jobId: envelope.jobId || job.id,
      status: 'completed',
      attempts,
      finishedAt: new Date().toISOString(),
    });

    logJobEvent(logger, 'job_completed', {
      companyId,
      queueName: METRICS_AGGREGATE_QUEUE_NAME,
      jobName: METRICS_AGGREGATE_JOB_NAME,
      jobId: envelope.jobId || job.id,
      status: 'completed',
      requestId,
      attempts,
    });

    return {
      status: 'completed',
      jobId: envelope.jobId || job.id,
      metricType,
      date,
      data: aggregatedData,
    };
  } catch (error) {
    // Clear rebuild flag on failure
    await redisCacheService.clearRebuildFlag(cacheKey, { requestId, logger, redisClient: redis }).catch(() => {});

    const status = isFinalAttempt(job) ? 'dead_letter' : 'failed';

    await updateJobLog(pool, {
      companyId,
      queueName: METRICS_AGGREGATE_QUEUE_NAME,
      jobId: envelope.jobId || job.id,
      status,
      attempts,
      errorMessage: error.message,
      finishedAt: new Date().toISOString(),
    });

    logJobEvent(logger, `job_${status}`, {
      companyId,
      queueName: METRICS_AGGREGATE_QUEUE_NAME,
      jobName: METRICS_AGGREGATE_JOB_NAME,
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
  METRICS_AGGREGATE_QUEUE_NAME,
  METRICS_AGGREGATE_JOB_NAME,
  DEFAULT_BACKOFF,
  DEFAULT_JOB_ATTEMPTS,
  DEFAULT_JOB_OPTIONS,
  requireCompanyId,
  buildMetricsAggregateJobEnvelope,
  createMetricsAggregateQueue,
  enqueueMetricsAggregateJob,
  processMetricsAggregateJob,
};
