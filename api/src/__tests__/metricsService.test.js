const test = require('node:test');
const assert = require('node:assert/strict');
const redisCacheService = require('../services/redisCacheService');
const {
  getDailyMetrics,
  getMetricsRange,
  getMetricsSummary,
} = require('../services/metricsService');

class MockRedis {
  constructor() {
    this.store = new Map();
  }

  async get(key) {
    return this.store.get(key) || null;
  }

  async set(key, value, mode, ttl) {
    this.store.set(key, value);
    return 'OK';
  }

  async del(key) {
    return this.store.delete(key) ? 1 : 0;
  }

  async exists(key) {
    return this.store.has(key) ? 1 : 0;
  }
}

class MockPool {
  constructor() {
    this.rows = [];
    this.queries = [];
  }

  async query(sql, params) {
    this.queries.push({ sql, params });
    if (sql.includes('SELECT data, date, updated_at')) {
      const companyId = params[0];
      const date = params[1];
      const match = this.rows.find(
        (r) => r.company_id === companyId && r.date === date
      );
      return { rows: match ? [match] : [] };
    }
    return { rows: [] };
  }
}

const VALID_COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const DATE_STR = '2026-06-18';

const mockPayload = {
  appointments: {
    total: 15,
    by_status: {
      completed: 10,
      cancelled: 3,
      no_show: 2,
      scheduled: 5,
    },
  },
  financials: {
    gross_revenue: 500,
    commissions: 150,
    net_revenue: 350,
  },
};

test('metricsService.getDailyMetrics serves cache hit, preserving legacy contract', async () => {
  const mockRedis = new MockRedis();
  const mockPool = new MockPool();
  const key = redisCacheService.buildMetricsDailyKey(VALID_COMPANY_ID, DATE_STR);

  // Cache is warm
  await mockRedis.set(key, JSON.stringify(mockPayload));

  const result = await getDailyMetrics(mockPool, {
    companyId: VALID_COMPANY_ID,
    date: DATE_STR,
    redis: mockRedis,
    logger: { info() {}, error() {} },
  });

  // Verify legacy format properties
  assert.equal(result.company_id, VALID_COMPANY_ID);
  assert.equal(result.date, DATE_STR);
  assert.equal(result.total_mensagens, 15);
  assert.equal(result.respostas_corretas, 10);
  assert.equal(result.fluxos_concluidos, 10);
  assert.equal(result.fallbacks_acionados, 5); // cancelled (3) + no_show (2)
  assert.equal(result.ia_requests, 5); // scheduled (5)
  assert.equal(result.comandos_globais, 0);
  assert.deepEqual(result.intencoes_nao_mapeadas, []);

  // Ensure DB was not queried
  assert.equal(mockPool.queries.length, 0);
});

test('metricsService.getDailyMetrics handles cache miss, populates cache and falls back to Postgres', async () => {
  const mockRedis = new MockRedis();
  const mockPool = new MockPool();
  const key = redisCacheService.buildMetricsDailyKey(VALID_COMPANY_ID, DATE_STR);

  // DB contains data
  mockPool.rows.push({
    company_id: VALID_COMPANY_ID,
    date: DATE_STR,
    data: mockPayload,
  });

  const result = await getDailyMetrics(mockPool, {
    companyId: VALID_COMPANY_ID,
    date: DATE_STR,
    redis: mockRedis,
    logger: { info() {}, error() {} },
  });

  // Verify result
  assert.equal(result.total_mensagens, 15);
  assert.equal(result.respostas_corretas, 10);

  // Verify DB was queried
  assert.equal(mockPool.queries.length, 1);

  // Verify Redis was populated
  const cacheValStr = await mockRedis.get(key);
  assert.ok(cacheValStr);
  assert.deepEqual(JSON.parse(cacheValStr), mockPayload);
});

test('metricsService.getDailyMetrics handles active rebuild by bypassing cache populate and serving Postgres data', async () => {
  const mockRedis = new MockRedis();
  const mockPool = new MockPool();
  const key = redisCacheService.buildMetricsDailyKey(VALID_COMPANY_ID, DATE_STR);

  // Active rebuild flag
  await redisCacheService.setRebuildFlag(key, 300, { redis: mockRedis, logger: { info() {}, error() {} } });

  // DB contains data
  mockPool.rows.push({
    company_id: VALID_COMPANY_ID,
    date: DATE_STR,
    data: mockPayload,
  });

  const result = await getDailyMetrics(mockPool, {
    companyId: VALID_COMPANY_ID,
    date: DATE_STR,
    redis: mockRedis,
    logger: { info() {}, error() {} },
  });

  assert.equal(result.total_mensagens, 15);

  // Verify Redis cache was NOT populated (key should still be empty, only rebuild flag exists)
  assert.equal(await mockRedis.get(key), null);
});

test('tenants isolation: metricsService isolates calls across tenants', async () => {
  const mockRedis = new MockRedis();
  const mockPool = new MockPool();

  const key1 = redisCacheService.buildMetricsDailyKey(VALID_COMPANY_ID, DATE_STR);
  const key2 = redisCacheService.buildMetricsDailyKey(OTHER_COMPANY_ID, DATE_STR);

  await mockRedis.set(key1, JSON.stringify({ ...mockPayload, appointments: { total: 10 } }));
  await mockRedis.set(key2, JSON.stringify({ ...mockPayload, appointments: { total: 20 } }));

  const res1 = await getDailyMetrics(mockPool, {
    companyId: VALID_COMPANY_ID,
    date: DATE_STR,
    redis: mockRedis,
    logger: { info() {}, error() {} },
  });

  const res2 = await getDailyMetrics(mockPool, {
    companyId: OTHER_COMPANY_ID,
    date: DATE_STR,
    redis: mockRedis,
    logger: { info() {}, error() {} },
  });

  assert.equal(res1.total_mensagens, 10);
  assert.equal(res2.total_mensagens, 20);
});

test('metricsService.getMetricsRange returns list of mapped metrics in range', async () => {
  const mockRedis = new MockRedis();
  const mockPool = new MockPool();

  const day1 = '2026-06-17';
  const day2 = '2026-06-18';

  const key1 = redisCacheService.buildMetricsDailyKey(VALID_COMPANY_ID, day1);
  const key2 = redisCacheService.buildMetricsDailyKey(VALID_COMPANY_ID, day2);

  await mockRedis.set(key1, JSON.stringify({ ...mockPayload, appointments: { total: 5 } }));
  await mockRedis.set(key2, JSON.stringify({ ...mockPayload, appointments: { total: 8 } }));

  const results = await getMetricsRange(mockPool, {
    companyId: VALID_COMPANY_ID,
    startDate: day1,
    endDate: day2,
    redis: mockRedis,
    logger: { info() {}, error() {} },
  });

  assert.equal(results.length, 2);
  // Order should be descending (newest first)
  assert.equal(results[0].date, day2);
  assert.equal(results[0].total_mensagens, 8);
  assert.equal(results[1].date, day1);
  assert.equal(results[1].total_mensagens, 5);
});

test('metricsService.getMetricsSummary returns metrics sorted descending up to limit', async () => {
  const mockRedis = new MockRedis();
  const mockPool = new MockPool();

  const results = await getMetricsSummary(mockPool, {
    companyId: VALID_COMPANY_ID,
    limit: 5,
    redis: mockRedis,
    logger: { info() {}, error() {} },
  });

  // Limit was 5, so we should get 5 dates
  assert.equal(results.length, 5);
  // Verification of legacy keys presence
  for (const row of results) {
    assert.ok(row.date);
    assert.equal(row.company_id, VALID_COMPANY_ID);
    assert.ok(typeof row.total_mensagens === 'number');
    assert.ok(typeof row.respostas_corretas === 'number');
    assert.ok(typeof row.fluxos_concluidos === 'number');
    assert.ok(typeof row.fallbacks_acionados === 'number');
    assert.ok(typeof row.ia_requests === 'number');
  }
  // Dates should be sorted desc
  assert.ok(results[0].date > results[1].date);
});
