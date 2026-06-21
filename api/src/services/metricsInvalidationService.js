const redisCacheService = require('./redisCacheService');
const metricsAggregateJobs = require('../jobs/metricsAggregateJobs');

// Robust helper to format date as YYYY-MM-DD in America/Sao_Paulo timezone
function formatDate(date) {
  if (!date) return null;
  if (date instanceof Date) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }
  const str = String(date).trim();
  return str.slice(0, 10);
}

/**
 * Main service function to invalidate metrics cache and enqueue aggregation job.
 * Handles database queries inside a transaction if client/pool is provided.
 */
async function invalidateMetrics(poolOrClient, { companyId, date, appointmentId, requestId = null, logger = console }) {
  let resolvedCompanyId = companyId;
  let resolvedDate = formatDate(date);

  // If we only have appointmentId and missing companyId or date, fetch it from database
  if (appointmentId && (!resolvedCompanyId || !resolvedDate)) {
    try {
      const res = await poolOrClient.query(
        'SELECT company_id, appointment_date FROM appointments WHERE id = $1',
        [appointmentId]
      );
      if (res.rowCount > 0) {
        resolvedCompanyId = resolvedCompanyId || res.rows[0].company_id;
        resolvedDate = resolvedDate || formatDate(res.rows[0].appointment_date);
      } else {
        logger.warn(`[METRICS_INVALIDATION] Appointment not found for ID: ${appointmentId}`);
      }
    } catch (dbErr) {
      logger.error(`[METRICS_INVALIDATION] Failed to query appointment: ${dbErr.message}`);
    }
  }

  // Validate companyId
  if (!resolvedCompanyId) {
    logger.warn('[METRICS_INVALIDATION] Missing or invalid companyId, skipping invalidation');
    return { invalidated: false, reason: 'missing_company_id' };
  }

  try {
    redisCacheService.validateCompanyId(resolvedCompanyId);
  } catch (err) {
    logger.warn(`[METRICS_INVALIDATION] Invalid companyId format: ${resolvedCompanyId}, skipping: ${err.message}`);
    return { invalidated: false, reason: 'invalid_company_id' };
  }

  // Validate date
  if (!resolvedDate || !/^\d{4}-\d{2}-\d{2}$/.test(resolvedDate)) {
    logger.warn(`[METRICS_INVALIDATION] Missing or invalid date, skipping invalidation: ${resolvedDate}`);
    return { invalidated: false, reason: 'invalid_date' };
  }

  // 1. Delete daily cache key
  const dailyKey = redisCacheService.buildMetricsDailyKey(resolvedCompanyId, resolvedDate);
  
  // 2. Delete range-related caches (today and summary keys as defined in cache strategy)
  const todayKey = redisCacheService.buildMetricsTodayKey(resolvedCompanyId);
  const summaryKey = redisCacheService.buildMetricsSummaryKey(resolvedCompanyId);

  // We should gracefully handle Redis issues (non-blocking fallback)
  // "não quebra fallback se Redis estiver indisponível"
  try {
    const dailyDeleted = await redisCacheService.deleteKey(dailyKey, { requestId, logger });
    const todayDeleted = await redisCacheService.deleteKey(todayKey, { requestId, logger });
    const summaryDeleted = await redisCacheService.deleteKey(summaryKey, { requestId, logger });

    logger.info(
      `[METRICS_INVALIDATION] Cache deleted: companyId=${resolvedCompanyId} date=${resolvedDate} dailyKey=${dailyKey} (deleted=${dailyDeleted}) todayKey=${todayKey} (deleted=${todayDeleted}) summaryKey=${summaryKey} (deleted=${summaryDeleted})`
    );
  } catch (redisErr) {
    logger.error(`[METRICS_INVALIDATION] Redis cache deletion failed: ${redisErr.message}`);
    // DO NOT throw error here, continue so job enqueuing or API response doesn't break
  }

  // 3. Enqueue metrics.aggregate job
  let enqueued = false;
  let jobId = null;
  try {
    const jobResult = await metricsAggregateJobs.enqueueMetricsAggregateJob({
      pool: poolOrClient, // passing pool/client to register job log in DB
      companyId: resolvedCompanyId,
      date: resolvedDate,
      requestId,
      logger,
    });
    enqueued = jobResult.queued;
    jobId = jobResult.jobId;
    logger.info(`[METRICS_INVALIDATION] Job enqueued successfully: companyId=${resolvedCompanyId} date=${resolvedDate} jobId=${jobId}`);
  } catch (jobErr) {
    logger.error(`[METRICS_INVALIDATION] Failed to enqueue metrics aggregation job: ${jobErr.message}`);
    // DO NOT rethrow if we want fallback safety
  }

  return {
    invalidated: true,
    companyId: resolvedCompanyId,
    date: resolvedDate,
    enqueued,
    jobId,
  };
}

module.exports = {
  invalidateMetrics,
  formatDate,
};
