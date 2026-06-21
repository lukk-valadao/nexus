const test = require('node:test');
const assert = require('node:assert/strict');

process.env.BOT_DEFAULT_COMPANY_ID = process.env.BOT_DEFAULT_COMPANY_ID || '11111111-1111-4111-8111-111111111111';

const db = require('../services/DatabaseService');

test('getLastCompletedAppointmentByPhone returns normalized last completed appointment', async () => {
  const originalQuery = db.pool.query;
  db.pool.query = async (text, params) => {
    assert.match(text, /FROM appointments a/);
    assert.equal(params[0], '5511999990000@c.us');
    assert.equal(params[1], process.env.BOT_DEFAULT_COMPANY_ID);
    return {
      rowCount: 1,
      rows: [{
        id: 'appt-1',
        phone_id: '5511999990000@c.us',
        customer_name: 'Oslo',
        service_id: 'svc-1',
        service_name: 'Corte',
        professional_id: 'davi',
        professional_name: 'Davi',
        appointment_date: '2026-06-01',
        appointment_time: '10:00:00',
        last_service_name: 'Corte',
        last_professional_name: 'Davi',
        last_professional_active: true,
      }]
    };
  };

  try {
    const result = await db.getLastCompletedAppointmentByPhone('5511999990000@c.us');
    assert.equal(result.appointment_id, 'appt-1');
    assert.equal(result.last_service.id, 'svc-1');
    assert.equal(result.last_service.name, 'Corte');
    assert.equal(result.last_professional.id, 'davi');
    assert.equal(result.last_professional.name, 'Davi');
    assert.equal(result.last_professional.active, true);
  } finally {
    db.pool.query = originalQuery;
  }
});

test('getLastCompletedAppointmentByPhone returns null when no history', async () => {
  const originalQuery = db.pool.query;
  db.pool.query = async () => ({ rowCount: 0, rows: [] });

  try {
    const result = await db.getLastCompletedAppointmentByPhone('no-history@c.us');
    assert.equal(result, null);
  } finally {
    db.pool.query = originalQuery;
  }
});

test('findPhoneOwner returns professional when number is already linked', async () => {
  const originalQuery = db.pool.query;
  let callCount = 0;
  db.pool.query = async (_text, params) => {
    callCount += 1;
    assert.deepEqual(
      [...params[0]].sort(),
      ['4195662156', '41995662156', '554195662156', '5541995662156'].sort()
    );
    assert.equal(params[2], process.env.BOT_DEFAULT_COMPANY_ID);
    if (callCount === 1) {
      return {
        rowCount: 1,
        rows: [{ owner_type: 'professional', owner_id: 'barba_negra', owner_name: 'barba Negra' }],
      };
    }
    return { rowCount: 0, rows: [] };
  };

  try {
    const owner = await db.findPhoneOwner('+55 (41) 99566-2156');
    assert.equal(owner.owner_type, 'professional');
    assert.equal(owner.owner_id, 'barba_negra');
  } finally {
    db.pool.query = originalQuery;
  }
});

test('saveCustomer rejects whatsapp already linked to another record', async () => {
  const originalFindPhoneOwner = db.findPhoneOwner;
  db.findPhoneOwner = async () => ({ owner_type: 'professional', owner_id: 'barba_negra', owner_name: 'barba Negra' });

  try {
    await assert.rejects(
      () => db.saveCustomer({
        phone_id: '5511999990000@c.us',
        name: 'Oslo',
        whatsapp: '41995662156',
      }),
      (error) => error.code === 'PHONE_ALREADY_IN_USE'
    );
  } finally {
    db.findPhoneOwner = originalFindPhoneOwner;
  }
});

test('_buildInternalApiHeaders includes companyId and botInstanceId', async () => {
  const originalBotInstanceId = process.env.BOT_INSTANCE_ID;
  const originalInternalApiKey = process.env.INTERNAL_API_KEY;
  process.env.BOT_INSTANCE_ID = 'tenant-a';
  process.env.INTERNAL_API_KEY = 'internal-secret';

  try {
    const headers = db._buildInternalApiHeaders('11111111-1111-4111-8111-111111111111');
    assert.equal(headers['x-company-id'], '11111111-1111-4111-8111-111111111111');
    assert.equal(headers['x-tenant-id'], '11111111-1111-4111-8111-111111111111');
    assert.equal(headers['x-bot-instance-id'], 'tenant-a');
    assert.equal(headers['x-internal-api-key'], 'internal-secret');
  } finally {
    process.env.BOT_INSTANCE_ID = originalBotInstanceId;
    process.env.INTERNAL_API_KEY = originalInternalApiKey;
  }
});
