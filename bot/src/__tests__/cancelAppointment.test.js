const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const db = require('../services/DatabaseService');

const VALID_COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const APPOINTMENT_ID = '33333333-3333-3333-3333-333333333333';

test('chatbot cancelAppointment calls API and updates notes (invalidates cache & enqueues job)', async (t) => {
  // Mock axios.patch
  let patchParams = null;
  t.mock.method(axios, 'patch', async (url, data, config) => {
    patchParams = { url, data, config };
    return { data: { status: 'cancelled' } };
  });

  // Mock DB query for notes update
  let querySql = null;
  let queryParams = null;
  const originalQuery = db.pool.query;
  db.pool.query = async (text, params) => {
    querySql = text;
    queryParams = params;
    return {
      rowCount: 1,
      rows: [{ id: APPOINTMENT_ID, status: 'cancelled', notes: { cancelled_by: 'cliente' } }]
    };
  };

  try {
    const result = await db.cancelAppointment(APPOINTMENT_ID, 'cliente', VALID_COMPANY_ID);

    // Verify axios call (triggers cache invalidation and aggregation enqueuing on API)
    assert.ok(patchParams);
    assert.match(patchParams.url, new RegExp(`/api/appointments/${APPOINTMENT_ID}/status`));
    assert.deepEqual(patchParams.data, { status: 'cancelled' });
    assert.equal(patchParams.config.headers['x-tenant-id'], VALID_COMPANY_ID);
    assert.equal(patchParams.config.headers['x-company-id'], VALID_COMPANY_ID);
    assert.equal(patchParams.config.headers['x-api-key'], process.env.ADMIN_API_KEY || '');
    assert.equal(patchParams.config.headers['x-internal-api-key'], process.env.INTERNAL_API_KEY || process.env.ADMIN_API_KEY || '');
    assert.equal(patchParams.config.headers['x-bot-instance-id'], process.env.BOT_INSTANCE_ID || undefined);

    // Verify raw SQL notes update query
    assert.ok(querySql);
    assert.match(querySql, /UPDATE appointments/);
    assert.match(querySql, /SET notes = jsonb_set/);
    assert.equal(queryParams[0], APPOINTMENT_ID);
    assert.equal(queryParams[1], JSON.stringify('cliente'));
    assert.equal(queryParams[2], VALID_COMPANY_ID);

    assert.equal(result.status, 'cancelled');
    assert.deepEqual(result.notes, { cancelled_by: 'cliente' });
  } finally {
    db.pool.query = originalQuery;
  }
});

test('chatbot cancelAppointment preserves tenant isolation', async (t) => {
  t.mock.method(axios, 'patch', async () => ({ data: {} }));

  const companyIdsQueried = [];
  const originalQuery = db.pool.query;
  db.pool.query = async (text, params) => {
    companyIdsQueried.push(params[2]);
    return { rowCount: 1, rows: [{ id: APPOINTMENT_ID }] };
  };

  try {
    await db.cancelAppointment(APPOINTMENT_ID, 'cliente', VALID_COMPANY_ID);
    await db.cancelAppointment(APPOINTMENT_ID, 'cliente', OTHER_COMPANY_ID);

    assert.equal(companyIdsQueried[0], VALID_COMPANY_ID);
    assert.equal(companyIdsQueried[1], OTHER_COMPANY_ID);
  } finally {
    db.pool.query = originalQuery;
  }
});
