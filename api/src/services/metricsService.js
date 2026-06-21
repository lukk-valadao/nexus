const redisCacheService = require('./redisCacheService');
const metricsRepository = require('./metricsRepository');

const DEFAULT_TIMEZONE = 'America/Sao_Paulo';

function getLastNDates(n) {
  const dates = [];
  const now = new Date();
  for (let i = 0; i < n; i++) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const dateStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: DEFAULT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
    dates.push(dateStr);
  }
  return dates;
}

function getDatesInRange(startDate, endDate) {
  const dates = [];
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  const current = new Date(start);

  while (current <= end) {
    const year = current.getFullYear();
    const month = String(current.getMonth() + 1).padStart(2, '0');
    const day = String(current.getDate()).padStart(2, '0');
    dates.push(`${year}-${month}-${day}`);
    current.setDate(current.getDate() + 1);
  }
  return dates;
}

function mapMetricRowToLegacy(companyId, date, data) {
  const appointments = data?.appointments || {};
  const byStatus = appointments.by_status || {};
  
  const total = Number(appointments.total || 0);
  const completed = Number(byStatus.completed || 0);
  const cancelled = Number(byStatus.cancelled || 0);
  const noShow = Number(byStatus.no_show || 0);
  const scheduled = Number(byStatus.scheduled || 0);

  return {
    company_id: companyId,
    date: date,
    total_mensagens: total,
    respostas_corretas: completed,
    fluxos_concluidos: completed,
    fallbacks_acionados: cancelled + noShow,
    comandos_globais: 0,
    ia_requests: scheduled,
    intencoes_nao_mapeadas: [],
  };
}

async function getDailyMetrics(pool, { companyId, date, metricType = 'daily', requestId = null, redis = null, logger = console }) {
  const key = redisCacheService.buildMetricsDailyKey(companyId, date);
  const cacheOptions = { requestId, logger, redis };

  const cached = await redisCacheService.getJson(key, cacheOptions);
  if (cached !== null) {
    logger.info(`[METRICS_CACHE_HIT] key=${key} companyId=${companyId} date=${date} requestId=${requestId}`);
    return mapMetricRowToLegacy(companyId, date, cached);
  }

  logger.info(`[METRICS_CACHE_MISS] key=${key} companyId=${companyId} date=${date} requestId=${requestId}`);

  const rebuilding = await redisCacheService.isRebuilding(key, cacheOptions);
  if (rebuilding) {
    logger.info(`[METRICS_CACHE_REBUILD] key=${key} companyId=${companyId} date=${date} requestId=${requestId}`);
    const dbRow = await metricsRepository.findDailyMetric(pool, { companyId, date, metricType });
    const data = dbRow ? dbRow.data : null;
    return mapMetricRowToLegacy(companyId, date, data);
  }

  const dbRow = await metricsRepository.findDailyMetric(pool, { companyId, date, metricType });
  const data = dbRow ? dbRow.data : null;

  if (data !== null) {
    logger.info(`[METRICS_CACHE_POPULATE] key=${key} companyId=${companyId} date=${date} requestId=${requestId}`);
    const ttl = redisCacheService.resolveMetricsTTL('daily', date);
    await redisCacheService.setJson(key, data, ttl, cacheOptions);
  }

  return mapMetricRowToLegacy(companyId, date, data);
}

async function getMetricsRange(pool, { companyId, startDate, endDate, metricType = 'daily', requestId = null, redis = null, logger = console }) {
  const dates = getDatesInRange(startDate, endDate);
  const results = [];
  const misses = [];

  for (const date of dates) {
    const key = redisCacheService.buildMetricsDailyKey(companyId, date);
    const cached = await redisCacheService.getJson(key, { requestId, logger, redis });
    if (cached !== null) {
      results.push(mapMetricRowToLegacy(companyId, date, cached));
    } else {
      misses.push(date);
    }
  }

  if (misses.length > 0) {
    for (const date of misses) {
      const key = redisCacheService.buildMetricsDailyKey(companyId, date);
      const rebuilding = await redisCacheService.isRebuilding(key, { requestId, logger, redis });
      
      const dbRow = await metricsRepository.findDailyMetric(pool, { companyId, date, metricType });
      const data = dbRow ? dbRow.data : null;

      results.push(mapMetricRowToLegacy(companyId, date, data));

      if (data !== null && !rebuilding) {
        const ttl = redisCacheService.resolveMetricsTTL('daily', date);
        await redisCacheService.setJson(key, data, ttl, { requestId, logger, redis });
      }
    }
  }

  results.sort((a, b) => b.date.localeCompare(a.date));
  return results;
}

async function getMetricsSummary(pool, { companyId, limit = 30, metricType = 'daily', requestId = null, redis = null, logger = console }) {
  const dates = getLastNDates(limit);
  const results = [];
  const misses = [];

  for (const date of dates) {
    const key = redisCacheService.buildMetricsDailyKey(companyId, date);
    const cached = await redisCacheService.getJson(key, { requestId, logger, redis });
    if (cached !== null) {
      results.push(mapMetricRowToLegacy(companyId, date, cached));
    } else {
      misses.push(date);
    }
  }

  if (misses.length > 0) {
    for (const date of misses) {
      const key = redisCacheService.buildMetricsDailyKey(companyId, date);
      const rebuilding = await redisCacheService.isRebuilding(key, { requestId, logger, redis });
      
      const dbRow = await metricsRepository.findDailyMetric(pool, { companyId, date, metricType });
      const data = dbRow ? dbRow.data : null;

      results.push(mapMetricRowToLegacy(companyId, date, data));

      if (data !== null && !rebuilding) {
        const ttl = redisCacheService.resolveMetricsTTL('daily', date);
        await redisCacheService.setJson(key, data, ttl, { requestId, logger, redis });
      }
    }
  }

  results.sort((a, b) => b.date.localeCompare(a.date));
  return results;
}

module.exports = {
  getDailyMetrics,
  getMetricsRange,
  getMetricsSummary,
};
