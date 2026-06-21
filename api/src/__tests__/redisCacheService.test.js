const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateCompanyId,
  validateKeyNamespace,
  buildMetricsDailyKey,
  buildMetricsTodayKey,
  buildMetricsSummaryKey,
  buildRebuildingKey,
  resolveMetricsTTL,
  getJson,
  setJson,
  deleteKey,
  getOrSetJson,
  setRebuildFlag,
  clearRebuildFlag,
  isRebuilding,
} = require('../services/redisCacheService');

class MockRedis {
  constructor() {
    this.store = new Map();
    this.ttls = new Map();
  }

  async get(key) {
    if (!this.store.has(key)) return null;
    const expiry = this.ttls.get(key);
    if (expiry && expiry < Date.now()) {
      this.store.delete(key);
      this.ttls.delete(key);
      return null;
    }
    return this.store.get(key);
  }

  async set(key, value, mode, ttl) {
    this.store.set(key, value);
    if (mode === 'EX' && typeof ttl === 'number') {
      this.ttls.set(key, Date.now() + ttl * 1000);
    } else {
      this.ttls.delete(key);
    }
    return 'OK';
  }

  async del(key) {
    const deleted = this.store.delete(key) ? 1 : 0;
    this.ttls.delete(key);
    return deleted;
  }

  async exists(key) {
    const expiry = this.ttls.get(key);
    const expired = expiry && expiry < Date.now();
    if (expired) {
      this.store.delete(key);
      this.ttls.delete(key);
    }
    return this.store.has(key) ? 1 : 0;
  }
}

function createMockLogger() {
  const infos = [];
  const errors = [];
  return {
    infos,
    errors,
    info(...args) {
      infos.push(args.join(' '));
    },
    error(...args) {
      errors.push(args.join(' '));
    },
  };
}

const VALID_COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const INVALID_COMPANY_ID = 'company-123';

test('validateCompanyId works for valid UUID and throws for invalid', () => {
  assert.equal(validateCompanyId(VALID_COMPANY_ID), VALID_COMPANY_ID);
  assert.throws(() => validateCompanyId(INVALID_COMPANY_ID), /Invalid companyId/);
  assert.throws(() => validateCompanyId(null), /must be a string/);
});

test('validateKeyNamespace enforces correct format', () => {
  const validKey = `nexus:company:${VALID_COMPANY_ID}:metrics:daily:2026-06-18`;
  const invalidKey1 = `company:${VALID_COMPANY_ID}:metrics`;
  const invalidKey2 = `nexus:company:${INVALID_COMPANY_ID}:metrics`;

  assert.doesNotThrow(() => validateKeyNamespace(validKey));
  assert.throws(() => validateKeyNamespace(invalidKey1), /start with namespace/);
  assert.throws(() => validateKeyNamespace(invalidKey2), /contains invalid companyId/);
});

test('buildMetricsDailyKey constructs correct key', () => {
  const key = buildMetricsDailyKey(VALID_COMPANY_ID, '2026-06-18');
  assert.equal(key, `nexus:company:${VALID_COMPANY_ID}:metrics:daily:2026-06-18`);
  assert.throws(() => buildMetricsDailyKey(INVALID_COMPANY_ID, '2026-06-18'), /Invalid companyId/);
  assert.throws(() => buildMetricsDailyKey(VALID_COMPANY_ID, ''), /date is required/);
});

test('buildMetricsTodayKey constructs correct key', () => {
  const key = buildMetricsTodayKey(VALID_COMPANY_ID);
  assert.equal(key, `nexus:company:${VALID_COMPANY_ID}:metrics:today`);
});

test('buildMetricsSummaryKey constructs correct key', () => {
  const key = buildMetricsSummaryKey(VALID_COMPANY_ID);
  assert.equal(key, `nexus:company:${VALID_COMPANY_ID}:metrics:summary`);
});

test('buildRebuildingKey constructs correct key', () => {
  const baseKey = `nexus:company:${VALID_COMPANY_ID}:metrics:daily:2026-06-18`;
  assert.equal(buildRebuildingKey(baseKey), `${baseKey}:rebuilding`);
  // Ensure it doesn't double-append
  assert.equal(buildRebuildingKey(`${baseKey}:rebuilding`), `${baseKey}:rebuilding`);
});

test('resolveMetricsTTL resolves correctly for all cases', () => {
  assert.equal(resolveMetricsTTL('today'), 300);
  assert.equal(resolveMetricsTTL('past'), 604800);
  assert.equal(resolveMetricsTTL('summary'), 1800);
  assert.equal(resolveMetricsTTL('range'), 900);

  // resolveMetricsTTL with 'daily'
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  assert.equal(resolveMetricsTTL('daily', todayStr), 300);

  // Past date
  assert.equal(resolveMetricsTTL('daily', '2020-01-01'), 604800);

  assert.throws(() => resolveMetricsTTL('daily'), /date is required/);
  assert.throws(() => resolveMetricsTTL('unknown'), /Unknown metrics TTL/);
});

test('getJson logs CACHE_MISS and returns null when key not in cache', async () => {
  const mockRedis = new MockRedis();
  const logger = createMockLogger();
  const key = `nexus:company:${VALID_COMPANY_ID}:metrics:today`;

  const result = await getJson(key, { redis: mockRedis, logger, requestId: 'req-1' });
  assert.equal(result, null);
  assert.ok(logger.infos[0].includes('CACHE_MISS'));
  assert.ok(logger.infos[0].includes('companyId=' + VALID_COMPANY_ID));
  assert.ok(logger.infos[0].includes('requestId=req-1'));
});

test('setJson caches values and logs CACHE_SET, getJson logs CACHE_HIT and returns parsed JSON', async () => {
  const mockRedis = new MockRedis();
  const logger = createMockLogger();
  const key = `nexus:company:${VALID_COMPANY_ID}:metrics:today`;
  const payload = { faturamento: 1500, appointments: 12 };

  const setSuccess = await setJson(key, payload, 300, { redis: mockRedis, logger, requestId: 'req-2' });
  assert.equal(setSuccess, true);
  assert.ok(logger.infos[0].includes('CACHE_SET'));
  assert.ok(logger.infos[0].includes('ttl=300'));

  const result = await getJson(key, { redis: mockRedis, logger, requestId: 'req-3' });
  assert.deepEqual(result, payload);
  assert.ok(logger.infos[1].includes('CACHE_HIT'));
  assert.ok(logger.infos[1].includes('requestId=req-3'));
});

test('deleteKey deletes key and logs CACHE_DELETE', async () => {
  const mockRedis = new MockRedis();
  const logger = createMockLogger();
  const key = `nexus:company:${VALID_COMPANY_ID}:metrics:today`;

  await setJson(key, { value: 1 }, null, { redis: mockRedis, logger });
  const deleted = await deleteKey(key, { redis: mockRedis, logger, requestId: 'req-4' });
  assert.equal(deleted, true);
  assert.ok(logger.infos.some(log => log.includes('CACHE_DELETE')));

  const result = await getJson(key, { redis: mockRedis, logger });
  assert.equal(result, null);
});

test('setRebuildFlag, isRebuilding and clearRebuildFlag operate correctly', async () => {
  const mockRedis = new MockRedis();
  const logger = createMockLogger();
  const key = `nexus:company:${VALID_COMPANY_ID}:metrics:daily:2026-06-18`;

  // Pre-conditions
  assert.equal(await isRebuilding(key, { redis: mockRedis, logger }), false);

  // Set rebuilding flag
  const startSuccess = await setRebuildFlag(key, 120, { redis: mockRedis, logger, requestId: 'req-5' });
  assert.equal(startSuccess, true);
  assert.ok(logger.infos.some(log => log.includes('CACHE_REBUILD_START')));

  // Check state
  assert.equal(await isRebuilding(key, { redis: mockRedis, logger }), true);

  // Clear rebuilding flag
  const endSuccess = await clearRebuildFlag(key, { redis: mockRedis, logger, requestId: 'req-6' });
  assert.equal(endSuccess, true);
  assert.ok(logger.infos.some(log => log.includes('CACHE_REBUILD_END')));

  // Post-conditions
  assert.equal(await isRebuilding(key, { redis: mockRedis, logger }), false);
});

test('getOrSetJson returns cached value on CACHE_HIT', async () => {
  const mockRedis = new MockRedis();
  const logger = createMockLogger();
  const key = `nexus:company:${VALID_COMPANY_ID}:metrics:today`;
  const cachedVal = { source: 'cache' };

  await setJson(key, cachedVal, 300, { redis: mockRedis, logger });

  let called = false;
  const result = await getOrSetJson(key, async () => {
    called = true;
    return { source: 'database' };
  }, 300, { redis: mockRedis, logger });

  assert.deepEqual(result, cachedVal);
  assert.equal(called, false);
});

test('getOrSetJson calls fetchFn and sets cache on CACHE_MISS', async () => {
  const mockRedis = new MockRedis();
  const logger = createMockLogger();
  const key = `nexus:company:${VALID_COMPANY_ID}:metrics:today`;
  const dbVal = { source: 'database' };

  let called = false;
  const result = await getOrSetJson(key, async () => {
    called = true;
    return dbVal;
  }, 300, { redis: mockRedis, logger });

  assert.deepEqual(result, dbVal);
  assert.equal(called, true);

  // Verify it was cached
  const inCache = await getJson(key, { redis: mockRedis, logger });
  assert.deepEqual(inCache, dbVal);
});

test('getOrSetJson bypasses setJson if rebuilding is active', async () => {
  const mockRedis = new MockRedis();
  const logger = createMockLogger();
  const key = `nexus:company:${VALID_COMPANY_ID}:metrics:today`;
  const dbVal = { source: 'database' };

  // Set rebuilding flag active
  await setRebuildFlag(key, 120, { redis: mockRedis, logger });

  let called = false;
  const result = await getOrSetJson(key, async () => {
    called = true;
    return dbVal;
  }, 300, { redis: mockRedis, logger });

  assert.deepEqual(result, dbVal);
  assert.equal(called, true);

  // Verify it was NOT cached because rebuild was active
  const inCache = await getJson(key, { redis: mockRedis, logger });
  assert.equal(inCache, null);
});

test('tenants isolation: keys built for different tenants do not overlap', async () => {
  const mockRedis = new MockRedis();
  const logger = createMockLogger();

  const key1 = buildMetricsDailyKey(VALID_COMPANY_ID, '2026-06-18');
  const key2 = buildMetricsDailyKey(OTHER_COMPANY_ID, '2026-06-18');

  await setJson(key1, { company: 'company-1' }, 300, { redis: mockRedis, logger });
  await setJson(key2, { company: 'company-2' }, 300, { redis: mockRedis, logger });

  const res1 = await getJson(key1, { redis: mockRedis, logger });
  const res2 = await getJson(key2, { redis: mockRedis, logger });

  assert.equal(res1.company, 'company-1');
  assert.equal(res2.company, 'company-2');
});
