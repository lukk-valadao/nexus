const test = require('node:test');
const assert = require('node:assert/strict');

const { createGetAppointmentReceiptHandler } = require('../controllers/appointmentReceiptController');

const createMockRes = () => {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
};

test('appointment receipt endpoint returns success payload for completed appointment with financial items', async () => {
  const expected = {
    appointment_id: 'appt-1',
    receipt_number: 'REC-20260609-AB12CD',
    items: [{ description: 'Corte', quantity: 1, unit_price: 60, gross_amount: 60 }],
    totals: { gross: 60, discount: 0, net: 60 },
  };
  const handler = createGetAppointmentReceiptHandler({
    buildReceipt: async (pool, appointmentId) => {
      assert.equal(pool.name, 'fake-pool');
      assert.equal(appointmentId, 'appt-1');
      return expected;
    },
  });

  const req = { params: { id: 'appt-1' }, tenant: { companyId: 'company-a' }, app: { locals: { pool: { name: 'fake-pool' } } } };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { success: true, receipt: expected });
});

test('appointment receipt endpoint returns success payload for completed appointment fallback case', async () => {
  const expected = {
    appointment_id: 'appt-2',
    receipt_number: 'REC-20260610-EF34GH',
    items: [
      { description: 'Barba', quantity: 1, unit_price: 50, gross_amount: 50 },
      { description: 'Pomada', quantity: 1, unit_price: 20, gross_amount: 20 },
    ],
    totals: { gross: 70, discount: 0, net: 70 },
  };
  const handler = createGetAppointmentReceiptHandler({
    buildReceipt: async () => expected,
  });

  const req = { params: { id: 'appt-2' }, tenant: { companyId: 'company-a' }, app: { locals: { pool: {} } } };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { success: true, receipt: expected });
});

test('appointment receipt endpoint returns appointment_not_found for missing appointment', async () => {
  const handler = createGetAppointmentReceiptHandler({
    buildReceipt: async () => {
      const error = new Error('Appointment not found');
      error.code = 'APPOINTMENT_NOT_FOUND';
      throw error;
    },
  });

  const req = { params: { id: 'missing' }, tenant: { companyId: 'company-a' }, app: { locals: { pool: {} } } };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.body, { success: false, error: 'appointment_not_found' });
});

test('appointment receipt endpoint returns appointment_not_completed for non-completed appointment', async () => {
  const handler = createGetAppointmentReceiptHandler({
    buildReceipt: async () => {
      const error = new Error('Receipt available only for completed appointments');
      error.code = 'APPOINTMENT_NOT_COMPLETED';
      throw error;
    },
  });

  const req = { params: { id: 'draft' }, tenant: { companyId: 'company-a' }, app: { locals: { pool: {} } } };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.body, { success: false, error: 'appointment_not_completed' });
});
