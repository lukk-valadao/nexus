const databaseRouter = require('../db/databaseRouter');

const UUID_V4_LIKE_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateCompanyId(companyId) {
  if (typeof companyId !== 'string') {
    throw new Error('companyId must be a string');
  }
  const clean = companyId.trim();
  if (!UUID_V4_LIKE_REGEX.test(clean)) {
    throw new Error('Invalid companyId format (must be a valid UUID)');
  }
  return clean;
}

async function performRead(pool, query, params) {
  const isProdPool = !pool || pool === databaseRouter.getReadPool() || pool === databaseRouter.getWritePool() || pool.constructor.name === 'Pool';
  if (isProdPool) {
    return databaseRouter.queryRead(query, params);
  }
  return pool.query(query, params);
}

async function findDailyMetric(pool, { companyId, date, metricType = 'daily' }) {
  const cleanCompanyId = validateCompanyId(companyId);
  if (typeof date !== 'string' || !date.trim()) {
    throw new Error('date is required for findDailyMetric');
  }

  const query = `
    SELECT data, date, updated_at
    FROM company_operational_metrics
    WHERE company_id = $1 AND date = $2 AND metric_type = $3
    LIMIT 1
  `;
  const result = await performRead(pool, query, [cleanCompanyId, date.trim(), metricType]);
  return result.rows[0] || null;
}

async function findMetricsRange(pool, { companyId, startDate, endDate, metricType = 'daily' }) {
  const cleanCompanyId = validateCompanyId(companyId);
  if (typeof startDate !== 'string' || !startDate.trim()) {
    throw new Error('startDate is required for findMetricsRange');
  }
  if (typeof endDate !== 'string' || !endDate.trim()) {
    throw new Error('endDate is required for findMetricsRange');
  }

  const query = `
    SELECT data, date, updated_at
    FROM company_operational_metrics
    WHERE company_id = $1 AND date >= $2 AND date <= $3 AND metric_type = $4
    ORDER BY date DESC
  `;
  const result = await performRead(pool, query, [cleanCompanyId, startDate.trim(), endDate.trim(), metricType]);
  return result.rows || [];
}

async function findLatestMetrics(pool, { companyId, limit = 30, metricType = 'daily' }) {
  const cleanCompanyId = validateCompanyId(companyId);
  const query = `
    SELECT data, date, updated_at
    FROM company_operational_metrics
    WHERE company_id = $1 AND metric_type = $2
    ORDER BY date DESC
    LIMIT $3
  `;
  const result = await performRead(pool, query, [cleanCompanyId, metricType, limit]);
  return result.rows || [];
}

module.exports = {
  findDailyMetric,
  findMetricsRange,
  findLatestMetrics,
};
