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
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
      return this;
    },
    send(payload) {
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

test('appointment receipt endpoint enqueues a job when async mode is enabled', async () => {
  const handler = createGetAppointmentReceiptHandler({
    enqueueJob: async ({ companyId, exportType, entityId, requestedBy, requestId }) => {
      assert.equal(companyId, '11111111-1111-4111-8111-111111111111');
      assert.equal(exportType, 'receipt');
      assert.equal(entityId, 'appt-1');
      assert.equal(requestedBy, 'user-1');
      assert.equal(requestId, 'req-123');
      return {
        jobId: 'job-123',
        queueName: 'exports.documents',
      };
    },
    shouldEnqueue: () => true,
  });

  const req = {
    params: { id: 'appt-1' },
    tenant: { companyId: '11111111-1111-4111-8111-111111111111' },
    requestId: 'req-123',
    user: { id: 'user-1' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 202);
  assert.deepEqual(res.body, {
    success: true,
    status: 'queued',
    message: 'Document export queued successfully.',
    jobId: 'job-123',
    queueName: 'exports.documents',
  });
});

test('appointment receipt endpoint rejects async jobs when companyId is not a UUID', async () => {
  const handler = createGetAppointmentReceiptHandler({
    enqueueJob: async () => {
      throw new Error('should not be called');
    },
    shouldEnqueue: () => true,
  });

  const req = {
    params: { id: 'appt-1' },
    tenant: { companyId: 'company-a' },
    requestId: 'req-123',
    user: { id: 'user-1' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, {
    success: false,
    error: 'companyId must be a valid UUID for async jobs.',
  });
});

test('appointment receipt endpoint falls back to sync rendering when enqueue fails', async () => {
  const expected = {
    appointment_id: 'appt-1',
    receipt_number: 'REC-20260609-AB12CD',
  };
  const handler = createGetAppointmentReceiptHandler({
    enqueueJob: async () => {
      throw new Error('redis offline');
    },
    shouldEnqueue: () => true,
    buildReceipt: async () => expected,
  });

  const req = {
    params: { id: 'appt-1' },
    tenant: { companyId: '11111111-1111-4111-8111-111111111111' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { success: true, receipt: expected });
});

test('appointment receipt endpoint generates a sync PDF when format=pdf is specified', async () => {
  const expectedReceipt = {
    appointment_id: 'appt-1',
    receipt_number: 'REC-20260609-AB12CD',
  };
  const pdfBuffer = Buffer.from('%PDF-1.7 receipt pdf');
  const handler = createGetAppointmentReceiptHandler({
    buildReceipt: async () => expectedReceipt,
    buildReceiptPdf: async (receipt) => {
      assert.deepEqual(receipt, expectedReceipt);
      return pdfBuffer;
    },
  });

  const req = {
    params: { id: 'appt-1' },
    query: { format: 'pdf' },
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'application/pdf');
  assert.equal(res.body, pdfBuffer);
});

