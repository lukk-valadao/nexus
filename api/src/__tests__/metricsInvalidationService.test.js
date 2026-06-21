const test = require('node:test');
const assert = require('node:assert/strict');
const redisCacheService = require('../services/redisCacheService');
const metricsAggregateJobs = require('../jobs/metricsAggregateJobs');
const { invalidateMetrics, formatDate } = require('../services/metricsInvalidationService');

const VALID_COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const INVALID_COMPANY_ID = 'not-a-uuid';
const DATE_STR = '2026-06-19';

function createMockPool() {
  return {
    async query(sql, params) {
      return { rowCount: 1, rows: [{ id: 1 }] };
    }
  };
}

test('formatDate correctly parses Date objects and string inputs', () => {
  const dateObj = new Date('2026-06-19T12:00:00Z'); // Note timezone America/Sao_Paulo offset
  // Date object formatted in America/Sao_Paulo:
  // 2026-06-19T12:00:00Z is 2026-06-19 09:00:00 in Sao Paulo
  assert.equal(formatDate(dateObj), '2026-06-19');

  assert.equal(formatDate('2026-06-19T21:00:00-03:00'), '2026-06-19');
  assert.equal(formatDate('2026-06-19'), '2026-06-19');
  assert.equal(formatDate(null), null);
});

test('invalidation on create/update: deletes cache keys and enqueues job with valid companyId and date', async (t) => {
  const deletedKeys = [];
  t.mock.method(redisCacheService, 'deleteKey', async (key) => {
    deletedKeys.push(key);
    return true;
  });

  let enqueued = null;
  t.mock.method(metricsAggregateJobs, 'enqueueMetricsAggregateJob', async (opts) => {
    enqueued = opts;
    return { queued: true, jobId: 'mock-job-id' };
  });

  const mockPool = createMockPool();
  const result = await invalidateMetrics(mockPool, {
    companyId: VALID_COMPANY_ID,
    date: DATE_STR,
  });

  assert.equal(result.invalidated, true);
  assert.equal(result.companyId, VALID_COMPANY_ID);
  assert.equal(result.date, DATE_STR);
  assert.equal(result.enqueued, true);

  // Deletes daily, today, and summary keys
  assert.equal(deletedKeys.length, 3);
  assert.ok(deletedKeys.includes(`nexus:company:${VALID_COMPANY_ID}:metrics:daily:${DATE_STR}`));
  assert.ok(deletedKeys.includes(`nexus:company:${VALID_COMPANY_ID}:metrics:today`));
  assert.ok(deletedKeys.includes(`nexus:company:${VALID_COMPANY_ID}:metrics:summary`));

  // Enqueues metrics.aggregate
  assert.ok(enqueued);
  assert.equal(enqueued.companyId, VALID_COMPANY_ID);
  assert.equal(enqueued.date, DATE_STR);
});

test('invalidation resolves details from DB when only appointmentId is provided', async (t) => {
  const deletedKeys = [];
  t.mock.method(redisCacheService, 'deleteKey', async (key) => {
    deletedKeys.push(key);
    return true;
  });

  let enqueued = null;
  t.mock.method(metricsAggregateJobs, 'enqueueMetricsAggregateJob', async (opts) => {
    enqueued = opts;
    return { queued: true, jobId: 'mock-job-id' };
  });

  const appointmentId = '33333333-3333-3333-3333-333333333333';
  let resolvedFromDb = false;

  const mockPool = {
    async query(sql, params) {
      if (sql.includes('SELECT company_id, appointment_date FROM appointments')) {
        resolvedFromDb = true;
        assert.equal(params[0], appointmentId);
        return {
          rowCount: 1,
          rows: [{
            company_id: VALID_COMPANY_ID,
            appointment_date: DATE_STR,
          }],
        };
      }
      return { rowCount: 1, rows: [{ id: 1 }] };
    },
  };

  const result = await invalidateMetrics(mockPool, { appointmentId });

  assert.equal(result.invalidated, true);
  assert.equal(resolvedFromDb, true);
  assert.equal(result.companyId, VALID_COMPANY_ID);
  assert.equal(result.date, DATE_STR);
  assert.equal(result.enqueued, true);
  assert.equal(deletedKeys.length, 3);
  assert.ok(deletedKeys.includes(`nexus:company:${VALID_COMPANY_ID}:metrics:daily:${DATE_STR}`));
});

test('invalidation maintains isolation between tenants', async (t) => {
  const deletedKeys = [];
  t.mock.method(redisCacheService, 'deleteKey', async (key) => {
    deletedKeys.push(key);
    return true;
  });

  t.mock.method(metricsAggregateJobs, 'enqueueMetricsAggregateJob', async (opts) => {
    return { queued: true, jobId: 'mock-job-id' };
  });

  const mockPool = createMockPool();

  // Invalidate tenant 1
  await invalidateMetrics(mockPool, { companyId: VALID_COMPANY_ID, date: DATE_STR });
  assert.ok(deletedKeys.includes(`nexus:company:${VALID_COMPANY_ID}:metrics:daily:${DATE_STR}`));
  assert.ok(!deletedKeys.includes(`nexus:company:${OTHER_COMPANY_ID}:metrics:daily:${DATE_STR}`));

  // Invalidate tenant 2
  await invalidateMetrics(mockPool, { companyId: OTHER_COMPANY_ID, date: DATE_STR });
  assert.ok(deletedKeys.includes(`nexus:company:${OTHER_COMPANY_ID}:metrics:daily:${DATE_STR}`));
});

test('invalidation does not enqueue without valid companyId or date', async (t) => {
  let enqueuedCalled = false;
  t.mock.method(metricsAggregateJobs, 'enqueueMetricsAggregateJob', async () => {
    enqueuedCalled = true;
    return { queued: true };
  });

  const mockPool = createMockPool();

  // Test invalid companyId
  const result1 = await invalidateMetrics(mockPool, { companyId: INVALID_COMPANY_ID, date: DATE_STR });
  assert.equal(result1.invalidated, false);
  assert.equal(result1.reason, 'invalid_company_id');
  assert.equal(enqueuedCalled, false);

  // Test missing companyId
  const result2 = await invalidateMetrics(mockPool, { companyId: null, date: DATE_STR });
  assert.equal(result2.invalidated, false);
  assert.equal(result2.reason, 'missing_company_id');
  assert.equal(enqueuedCalled, false);

  // Test invalid date
  const result3 = await invalidateMetrics(mockPool, { companyId: VALID_COMPANY_ID, date: 'invalid-date' });
  assert.equal(result3.invalidated, false);
  assert.equal(result3.reason, 'invalid_date');
  assert.equal(enqueuedCalled, false);
});

test('invalidation handles Redis offline gracefully and still enqueues the job (fallback safety)', async (t) => {
  t.mock.method(redisCacheService, 'deleteKey', async () => {
    throw new Error('Redis connection lost');
  });

  let enqueued = false;
  t.mock.method(metricsAggregateJobs, 'enqueueMetricsAggregateJob', async () => {
    enqueued = true;
    return { queued: true };
  });

  const mockPool = createMockPool();
  const result = await invalidateMetrics(mockPool, { companyId: VALID_COMPANY_ID, date: DATE_STR });

  assert.equal(result.invalidated, true);
  assert.equal(result.enqueued, true);
  assert.equal(enqueued, true); // Still enqueued even if Redis cache clear failed
});
