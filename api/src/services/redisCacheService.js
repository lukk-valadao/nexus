const { createRedisClient } = require('../jobs/redisConnection');

const DEFAULT_TIMEZONE = 'America/Sao_Paulo';
const UUID_V4_LIKE_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let sharedRedisClient = null;

function getRedisClient(env = process.env) {
  if (!sharedRedisClient) {
    sharedRedisClient = createRedisClient(env);
  }
  return sharedRedisClient;
}

async function closeRedisClient() {
  if (sharedRedisClient) {
    await sharedRedisClient.quit().catch(() => {});
    sharedRedisClient = null;
  }
}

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

function validateKeyNamespace(key) {
  if (typeof key !== 'string') {
    throw new Error('Redis key must be a string');
  }
  const parts = key.split(':');
  if (parts[0] !== 'nexus' || parts[1] !== 'company') {
    throw new Error('Redis key must start with namespace "nexus:company"');
  }
  const companyId = parts[2];
  if (!UUID_V4_LIKE_REGEX.test(companyId)) {
    throw new Error('Redis key contains invalid companyId UUID');
  }
}

function extractCompanyId(key) {
  const parts = key.split(':');
  return parts[2] || null;
}

function buildMetricsDailyKey(companyId, date) {
  const cleanCompanyId = validateCompanyId(companyId);
  if (typeof date !== 'string' || !date.trim()) {
    throw new Error('date is required to build metrics daily key');
  }
  return `nexus:company:${cleanCompanyId}:metrics:daily:${date.trim()}`;
}

function buildMetricsTodayKey(companyId) {
  const cleanCompanyId = validateCompanyId(companyId);
  return `nexus:company:${cleanCompanyId}:metrics:today`;
}

function buildMetricsSummaryKey(companyId) {
  const cleanCompanyId = validateCompanyId(companyId);
  return `nexus:company:${cleanCompanyId}:metrics:summary`;
}

function buildRebuildingKey(key) {
  validateKeyNamespace(key);
  return key.endsWith(':rebuilding') ? key : `${key}:rebuilding`;
}

const getSaoPauloCurrentDate = () => {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
};

function resolveMetricsTTL(type, date = null) {
  const normalizedType = String(type || '').trim().toLowerCase();

  if (normalizedType === 'today') {
    return 300; // 300 seconds
  }
  if (normalizedType === 'past') {
    return 604800; // 7 days
  }
  if (normalizedType === 'summary') {
    return 1800; // 30 minutes
  }
  if (normalizedType === 'range') {
    return 900; // 15 minutes
  }

  if (normalizedType === 'daily') {
    if (!date) {
      throw new Error('date is required to resolve TTL for "daily" type');
    }
    const todayStr = getSaoPauloCurrentDate();
    if (date === todayStr) {
      return 300;
    }
    if (date < todayStr) {
      return 604800; // 7 days
    }
    return 300; // Future dates default to same as today
  }

  throw new Error(`Unknown metrics TTL type: ${type}`);
}

async function getJson(key, options = {}) {
  validateKeyNamespace(key);
  const redis = options.redis || options.redisClient || getRedisClient(options.env);
  const companyId = extractCompanyId(key);
  const requestId = options.requestId || null;
  const logger = options.logger || console;

  try {
    const valueStr = await redis.get(key);
    if (valueStr === null) {
      logger.info(`[CACHE_MISS] key=${key} companyId=${companyId} requestId=${requestId}`);
      return null;
    }
    logger.info(`[CACHE_HIT] key=${key} companyId=${companyId} requestId=${requestId}`);
    return JSON.parse(valueStr);
  } catch (error) {
    logger.error(`Error in getJson for key ${key}:`, error.message);
    return null;
  }
}

async function setJson(key, value, ttl, options = {}) {
  validateKeyNamespace(key);
  if (value === undefined) {
    throw new Error('Cannot cache undefined value');
  }
  const redis = options.redis || options.redisClient || getRedisClient(options.env);
  const companyId = extractCompanyId(key);
  const requestId = options.requestId || null;
  const logger = options.logger || console;
  const serialized = JSON.stringify(value);

  try {
    if (ttl) {
      await redis.set(key, serialized, 'EX', ttl);
    } else {
      await redis.set(key, serialized);
    }
    logger.info(`[CACHE_SET] key=${key} companyId=${companyId} requestId=${requestId} ttl=${ttl || 'none'}`);
    return true;
  } catch (error) {
    logger.error(`Error in setJson for key ${key}:`, error.message);
    return false;
  }
}

async function deleteKey(key, options = {}) {
  validateKeyNamespace(key);
  const redis = options.redis || options.redisClient || getRedisClient(options.env);
  const companyId = extractCompanyId(key);
  const requestId = options.requestId || null;
  const logger = options.logger || console;

  try {
    const deleted = await redis.del(key);
    logger.info(`[CACHE_DELETE] key=${key} companyId=${companyId} requestId=${requestId}`);
    return deleted > 0;
  } catch (error) {
    logger.error(`Error in deleteKey for key ${key}:`, error.message);
    return false;
  }
}

async function setRebuildFlag(key, ttl, options = {}) {
  validateKeyNamespace(key);
  const rebuildingKey = buildRebuildingKey(key);
  const redis = options.redis || options.redisClient || getRedisClient(options.env);
  const companyId = extractCompanyId(key);
  const requestId = options.requestId || null;
  const logger = options.logger || console;

  try {
    if (ttl) {
      await redis.set(rebuildingKey, 'true', 'EX', ttl);
    } else {
      await redis.set(rebuildingKey, 'true');
    }
    logger.info(`[CACHE_REBUILD_START] key=${key} rebuildingKey=${rebuildingKey} companyId=${companyId} requestId=${requestId} ttl=${ttl || 'none'}`);
    return true;
  } catch (error) {
    logger.error(`Error in setRebuildFlag for key ${key}:`, error.message);
    return false;
  }
}

async function clearRebuildFlag(key, options = {}) {
  validateKeyNamespace(key);
  const rebuildingKey = buildRebuildingKey(key);
  const redis = options.redis || options.redisClient || getRedisClient(options.env);
  const companyId = extractCompanyId(key);
  const requestId = options.requestId || null;
  const logger = options.logger || console;

  try {
    const deleted = await redis.del(rebuildingKey);
    logger.info(`[CACHE_REBUILD_END] key=${key} rebuildingKey=${rebuildingKey} companyId=${companyId} requestId=${requestId}`);
    return deleted > 0;
  } catch (error) {
    logger.error(`Error in clearRebuildFlag for key ${key}:`, error.message);
    return false;
  }
}

async function isRebuilding(key, options = {}) {
  validateKeyNamespace(key);
  const rebuildingKey = buildRebuildingKey(key);
  const redis = options.redis || options.redisClient || getRedisClient(options.env);

  try {
    const exists = await redis.exists(rebuildingKey);
    return exists > 0;
  } catch (error) {
    const logger = options.logger || console;
    logger.error(`Error in isRebuilding for key ${key}:`, error.message);
    return false;
  }
}

async function getOrSetJson(key, fetchFn, ttl, options = {}) {
  validateKeyNamespace(key);
  const cached = await getJson(key, options);
  if (cached !== null) {
    return cached;
  }

  const rebuilding = await isRebuilding(key, options);
  const value = await fetchFn();

  if (rebuilding) {
    // Avoid writing to cache if another thread is currently rebuilding
    return value;
  }

  await setJson(key, value, ttl, options);
  return value;
}

function buildFinanceDailyKey(companyId, date) {
  const cleanCompanyId = validateCompanyId(companyId);
  if (typeof date !== 'string' || !date.trim()) {
    throw new Error('date is required to build finance daily key');
  }
  return `nexus:company:${cleanCompanyId}:finance:daily:${date.trim()}`;
}

function buildFinanceRangeKey(companyId, hash) {
  const cleanCompanyId = validateCompanyId(companyId);
  if (typeof hash !== 'string' || !hash.trim()) {
    throw new Error('hash is required to build finance range key');
  }
  return `nexus:company:${cleanCompanyId}:finance:range:${hash.trim()}`;
}

function buildFinanceSummaryKey(companyId) {
  const cleanCompanyId = validateCompanyId(companyId);
  return `nexus:company:${cleanCompanyId}:finance:summary`;
}

function resolveFinanceTTL(type) {
  const normalizedType = String(type || '').trim().toLowerCase();
  if (normalizedType === 'daily' || normalizedType === 'today') {
    return 300; // 300 seconds
  }
  if (normalizedType === 'range') {
    return 900; // 900 seconds
  }
  if (normalizedType === 'summary') {
    return 1800; // 1800 seconds
  }
  throw new Error(`Unknown finance TTL type: ${type}`);
}

module.exports = {
  getRedisClient,
  closeRedisClient,
  validateCompanyId,
  validateKeyNamespace,
  buildMetricsDailyKey,
  buildMetricsTodayKey,
  buildMetricsSummaryKey,
  buildFinanceDailyKey,
  buildFinanceRangeKey,
  buildFinanceSummaryKey,
  buildRebuildingKey,
  resolveMetricsTTL,
  resolveFinanceTTL,
  getJson,
  setJson,
  deleteKey,
  getOrSetJson,
  setRebuildFlag,
  clearRebuildFlag,
  isRebuilding,
};

