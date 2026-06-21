const test = require('node:test');
const assert = require('node:assert/strict');
const redisCacheService = require('../services/redisCacheService');
const appointmentFinanceApiService = require('../services/appointmentFinanceApiService');
const metricsRepository = require('../services/metricsRepository');
const {
  getFinanceStats,
  getFinanceRange,
  getFinanceSummary,
  aggregateFromMetricsRows,
} = require('../services/financeStatsService');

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
    this.queries = [];
  }
  async query(sql, params) {
    this.queries.push({ sql, params });
    return { rows: [] };
  }
}

const VALID_COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const DATE_STR = '2026-06-18';

const mockOperationalMetricsData = {
  appointments: {
    total: 3,
    by_status: { completed: 2, cancelled: 1 }
  },
  financials: {
    gross_revenue: 150,
    commissions: 60,
    net_revenue: 90
  },
  top_services: [
    { name: 'Corte', quantity: 2, revenue: 100 }
  ],
  top_professionals: [
    { id: 'p-01', name: 'Ana', quantity: 2, revenue: 150, commission: 60, net: 90 }
  ]
};

const mockLegacyPayload = {
  summary: {
    total_atendimentos: 2,
    faturamento_bruto: 150,
    comissao_total_pagar: 60,
    receita_liquida_empresa: 90,
    vendas_servicos: 100,
    vendas_produtos: 50,
    ticket_medio: 75
  },
  by_professional: [
    {
      professional_id: 'p-01',
      professional_name: 'Ana',
      total_atendimentos: 2,
      services_sold: 2,
      products_sold: 0,
      faturamento_bruto: 150,
      comissao_total_pagar: 60,
      receita_liquida_empresa: 90,
      ticket_medio: 75
    }
  ],
  commission_by_professional: [
    { professional_id: 'p-01', professional_name: 'Ana', commission_amount: 60 }
  ],
  commission_by_item_type: [
    { item_type: 'service', gross_amount: 100, commission_amount: 60, company_net_amount: 40, quantity_sold: 2 },
    { item_type: 'product', gross_amount: 50, commission_amount: 0, company_net_amount: 50, quantity_sold: 0 }
  ]
};

test('financeStatsService.getFinanceRange serves cache hit, avoiding DB queries', async (t) => {
  const mockRedis = new MockRedis();
  const mockPool = new MockPool();
  const key = redisCacheService.buildFinanceDailyKey(VALID_COMPANY_ID, DATE_STR);

  await mockRedis.set(key, JSON.stringify(mockLegacyPayload));

  const result = await getFinanceRange(mockPool, {
    companyId: VALID_COMPANY_ID,
    startDate: DATE_STR,
    endDate: DATE_STR,
    redis: mockRedis,
    logger: { info() {}, error() {} }
  });

  assert.deepEqual(result, mockLegacyPayload);
  assert.equal(mockPool.queries.length, 0);
});

test('financeStatsService.getFinanceRange handles cache miss, populates cache and falls back to company_operational_metrics', async (t) => {
  const mockRedis = new MockRedis();
  const mockPool = new MockPool();
  const key = redisCacheService.buildFinanceDailyKey(VALID_COMPANY_ID, DATE_STR);

  t.mock.method(metricsRepository, 'findMetricsRange', async () => {
    return [{ date: DATE_STR, data: mockOperationalMetricsData }];
  });

  const result = await getFinanceRange(mockPool, {
    companyId: VALID_COMPANY_ID,
    startDate: DATE_STR,
    endDate: DATE_STR,
    redis: mockRedis,
    logger: { info() {}, error() {} }
  });

  assert.deepEqual(result, mockLegacyPayload);

  // Cache is populated
  const cachedVal = await mockRedis.get(key);
  assert.ok(cachedVal);
  assert.deepEqual(JSON.parse(cachedVal), mockLegacyPayload);
});

test('financeStatsService.getFinanceRange handles active rebuild by serving operational metrics without cache write', async (t) => {
  const mockRedis = new MockRedis();
  const mockPool = new MockPool();
  const key = redisCacheService.buildFinanceDailyKey(VALID_COMPANY_ID, DATE_STR);

  // Mark rebuild flag active
  await redisCacheService.setRebuildFlag(key, 300, { redis: mockRedis, logger: { info() {}, error() {} } });

  t.mock.method(metricsRepository, 'findMetricsRange', async () => {
    return [{ date: DATE_STR, data: mockOperationalMetricsData }];
  });

  const result = await getFinanceRange(mockPool, {
    companyId: VALID_COMPANY_ID,
    startDate: DATE_STR,
    endDate: DATE_STR,
    redis: mockRedis,
    logger: { info() {}, error() {} }
  });

  assert.deepEqual(result, mockLegacyPayload);

  // Redis cache remains null (rebuild flag is set, but cache data key is not written)
  assert.equal(await mockRedis.get(key), null);
});

test('financeStatsService.getFinanceRange falls back to raw PostgreSQL query when cache miss and no operational metrics exist', async (t) => {
  const mockRedis = new MockRedis();
  const mockPool = new MockPool();
  const key = redisCacheService.buildFinanceDailyKey(VALID_COMPANY_ID, DATE_STR);

  t.mock.method(metricsRepository, 'findMetricsRange', async () => {
    return []; // No metrics rows
  });

  let rawCalled = false;
  t.mock.method(appointmentFinanceApiService, 'getFinanceStats', async (pool, filters) => {
    rawCalled = true;
    assert.equal(filters.companyId, VALID_COMPANY_ID);
    assert.equal(filters.startDate, DATE_STR);
    assert.equal(filters.endDate, DATE_STR);
    return mockLegacyPayload;
  });

  const result = await getFinanceRange(mockPool, {
    companyId: VALID_COMPANY_ID,
    startDate: DATE_STR,
    endDate: DATE_STR,
    redis: mockRedis,
    logger: { info() {}, error() {} }
  });

  assert.deepEqual(result, mockLegacyPayload);
  assert.equal(rawCalled, true);

  // Cache gets populated
  const cachedVal = await mockRedis.get(key);
  assert.ok(cachedVal);
  assert.deepEqual(JSON.parse(cachedVal), mockLegacyPayload);
});

test('financeStatsService maintains tenant isolation', async (t) => {
  const mockRedis = new MockRedis();
  const mockPool = new MockPool();

  const key1 = redisCacheService.buildFinanceDailyKey(VALID_COMPANY_ID, DATE_STR);
  const key2 = redisCacheService.buildFinanceDailyKey(OTHER_COMPANY_ID, DATE_STR);

  const payload1 = { ...mockLegacyPayload, summary: { ...mockLegacyPayload.summary, faturamento_bruto: 100 } };
  const payload2 = { ...mockLegacyPayload, summary: { ...mockLegacyPayload.summary, faturamento_bruto: 200 } };

  await mockRedis.set(key1, JSON.stringify(payload1));
  await mockRedis.set(key2, JSON.stringify(payload2));

  const result1 = await getFinanceRange(mockPool, {
    companyId: VALID_COMPANY_ID,
    startDate: DATE_STR,
    endDate: DATE_STR,
    redis: mockRedis,
    logger: { info() {}, error() {} }
  });

  const result2 = await getFinanceRange(mockPool, {
    companyId: OTHER_COMPANY_ID,
    startDate: DATE_STR,
    endDate: DATE_STR,
    redis: mockRedis,
    logger: { info() {}, error() {} }
  });

  assert.equal(result1.summary.faturamento_bruto, 100);
  assert.equal(result2.summary.faturamento_bruto, 200);
});

test('simulated endpoint handler correctly invokes getFinanceStats and responds', async (t) => {
  const mockRedis = new MockRedis();
  const mockPool = new MockPool();

  const key = redisCacheService.buildFinanceDailyKey(VALID_COMPANY_ID, DATE_STR);
  await mockRedis.set(key, JSON.stringify(mockLegacyPayload));

  // Simulated route handler logic
  const handleRequest = async (req, res) => {
    try {
      const companyId = req.tenant.companyId;
      const stats = await getFinanceStats(mockPool, {
        ...req.query,
        companyId,
        redis: mockRedis,
        logger: { info() {}, error() {} }
      });
      res.json(stats);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  };

  const req = {
    query: { startDate: DATE_STR, endDate: DATE_STR },
    tenant: { companyId: VALID_COMPANY_ID },
  };

  let jsonResponse = null;
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { jsonResponse = payload; return this; }
  };

  await handleRequest(req, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(jsonResponse, mockLegacyPayload);
});

test('aggregateFromMetricsRows filters by professional_id correctly', () => {
  const row = {
    date: DATE_STR,
    data: {
      financials: { gross_revenue: 300, commissions: 100, net_revenue: 200 },
      top_services: [{ name: 'Corte', quantity: 2, revenue: 100 }],
      top_professionals: [
        { id: 'p-01', name: 'Ana', quantity: 1, revenue: 100, commission: 40, net: 60 },
        { id: 'p-02', name: 'Bob', quantity: 1, revenue: 200, commission: 60, net: 140 }
      ]
    }
  };

  const result = aggregateFromMetricsRows([row], 'p-01');

  // Verify only Ana's metrics are aggregated
  assert.equal(result.summary.total_atendimentos, 1);
  assert.equal(result.summary.faturamento_bruto, 100);
  assert.equal(result.summary.comissao_total_pagar, 40);
  assert.equal(result.summary.receita_liquida_empresa, 60);
  assert.equal(result.by_professional.length, 1);
  assert.equal(result.by_professional[0].professional_id, 'p-01');
});
