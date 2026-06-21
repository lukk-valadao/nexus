const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_TIMEZONE,
  createGetDailyReportHandler,
  createGetDailyReportPdfHandler,
  createSendDailyReportHandler,
  isValidDateParam,
} = require('../controllers/dailyReportController');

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

test('daily report endpoint returns report for explicit date', async () => {
  const expected = {
    date: '2026-06-09',
    timezone: DEFAULT_TIMEZONE,
    company: { name: 'Barbearia', phone: '', address: '', instagram: '' },
    summary: { completed_count: 0, cancelled_count: 0, no_show_count: 0, scheduled_tomorrow_count: 0 },
    finance: { gross: 0, commissions: 0, company_net: 0, average_ticket: 0 },
    professionals: [],
    services: [],
    products: [],
    tomorrowSchedule: [],
    alerts: [],
  };

  const handler = createGetDailyReportHandler({
    buildReport: async (pool, options) => {
      assert.equal(pool.name, 'fake-pool');
      assert.deepEqual(options, {
        date: '2026-06-09',
        timezone: DEFAULT_TIMEZONE,
        companyId: 'company-a',
      });
      return expected;
    },
  });

  const req = {
    query: { date: '2026-06-09' },
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: { name: 'fake-pool' } } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, expected);
});

test('daily report endpoint uses Sao Paulo current date when query param is omitted', async () => {
  const handler = createGetDailyReportHandler({
    getCurrentDate: () => '2026-06-10',
    buildReport: async (_pool, options) => {
      assert.deepEqual(options, {
        date: '2026-06-10',
        timezone: DEFAULT_TIMEZONE,
        companyId: 'company-a',
      });
      return { date: options.date, timezone: options.timezone };
    },
  });

  const req = {
    query: {},
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    date: '2026-06-10',
    timezone: DEFAULT_TIMEZONE,
  });
});

test('daily report endpoint rejects invalid date format', async () => {
  const handler = createGetDailyReportHandler({
    buildReport: async () => {
      throw new Error('should not be called');
    },
  });

  const req = {
    query: { date: '10-06-2026' },
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, {
    error: 'Invalid date format. Use YYYY-MM-DD.',
  });
});

test('daily report endpoint returns 500 when service fails', async () => {
  const handler = createGetDailyReportHandler({
    buildReport: async () => {
      throw new Error('db unavailable');
    },
  });

  const req = {
    query: { date: '2026-06-09' },
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, {
    error: 'Failed to build daily report',
  });
});

test('daily report pdf endpoint returns application/pdf buffer with attachment header', async () => {
  const report = { date: '2026-06-09', timezone: DEFAULT_TIMEZONE };
  const pdfBuffer = Buffer.from('%PDF-1.7 mocked content');
  const handler = createGetDailyReportPdfHandler({
    buildReport: async (_pool, options) => {
      assert.deepEqual(options, {
        date: '2026-06-09',
        timezone: DEFAULT_TIMEZONE,
        companyId: 'company-a',
      });
      return report;
    },
    buildPdf: async (input) => {
      assert.deepEqual(input, report);
      return pdfBuffer;
    },
  });

  const req = {
    query: { date: '2026-06-09' },
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'application/pdf');
  assert.equal(res.headers['Content-Disposition'], 'attachment; filename="daily-report-2026-06-09.pdf"');
  assert.equal(res.body, pdfBuffer);
});

test('daily report pdf endpoint rejects invalid date format', async () => {
  const handler = createGetDailyReportPdfHandler({
    buildReport: async () => {
      throw new Error('should not be called');
    },
  });

  const req = {
    query: { date: '2026/06/09' },
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, {
    error: 'Invalid date format. Use YYYY-MM-DD.',
  });
});

test('daily report pdf endpoint returns 500 when pdf generation fails', async () => {
  const handler = createGetDailyReportPdfHandler({
    buildReport: async () => ({ date: '2026-06-09', timezone: DEFAULT_TIMEZONE }),
    buildPdf: async () => {
      throw new Error('pdf failed');
    },
  });

  const req = {
    query: { date: '2026-06-09' },
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, {
    error: 'Failed to build daily report pdf',
  });
});

test('daily report send endpoint sends email using report and generated pdf', async () => {
  const report = {
    date: '2026-06-09',
    timezone: DEFAULT_TIMEZONE,
    summary: { completed_count: 4, cancelled_count: 1, no_show_count: 0 },
    finance: { gross: 320, commissions: 120, company_net: 200 },
  };
  const pdfBuffer = Buffer.from('%PDF-1.7 send content');
  const handler = createSendDailyReportHandler({
    buildReport: async (_pool, options) => {
      assert.deepEqual(options, {
        date: '2026-06-09',
        timezone: DEFAULT_TIMEZONE,
        companyId: 'company-a',
      });
      return report;
    },
    buildPdf: async (input) => {
      assert.deepEqual(input, report);
      return pdfBuffer;
    },
    sendEmail: async ({ report: inputReport, date, to, pdfBuffer: inputPdf }) => {
      assert.deepEqual(inputReport, report);
      assert.equal(date, '2026-06-09');
      assert.deepEqual(to, ['admin@exemplo.com']);
      assert.equal(inputPdf.slice(0, 4).toString('utf8'), '%PDF');
      return {
        recipients: ['admin@exemplo.com'],
        attachment: 'daily-report-2026-06-09.pdf',
      };
    },
  });

  const req = {
    body: {
      date: '2026-06-09',
      to: ['admin@exemplo.com'],
    },
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true,
    message: 'Daily report sent successfully.',
    date: '2026-06-09',
    recipients: ['admin@exemplo.com'],
    attachment: 'daily-report-2026-06-09.pdf',
  });
});

test('daily report send endpoint uses Sao Paulo current date when payload date is omitted', async () => {
  const handler = createSendDailyReportHandler({
    getCurrentDate: () => '2026-06-10',
    buildReport: async (_pool, options) => {
      assert.deepEqual(options, {
        date: '2026-06-10',
        timezone: DEFAULT_TIMEZONE,
        companyId: 'company-a',
      });
      return { date: options.date, timezone: options.timezone };
    },
    buildPdf: async () => Buffer.from('%PDF-1.7 send content'),
    sendEmail: async ({ date, to }) => {
      assert.equal(date, '2026-06-10');
      assert.equal(to, undefined);
      return {
        recipients: ['owner@barbearia.com'],
        attachment: 'daily-report-2026-06-10.pdf',
      };
    },
  });

  const req = {
    body: {},
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true,
    message: 'Daily report sent successfully.',
    date: '2026-06-10',
    recipients: ['owner@barbearia.com'],
    attachment: 'daily-report-2026-06-10.pdf',
  });
});

test('daily report send endpoint returns 400 for invalid date', async () => {
  const handler = createSendDailyReportHandler({
    buildReport: async () => {
      throw new Error('should not be called');
    },
  });

  const req = {
    body: { date: '09-06-2026', to: ['admin@exemplo.com'] },
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, {
    error: 'Invalid date format. Use YYYY-MM-DD.',
  });
});

test('daily report send endpoint returns 400 when no recipients are available', async () => {
  const handler = createSendDailyReportHandler({
    buildReport: async () => ({ date: '2026-06-09', timezone: DEFAULT_TIMEZONE }),
    buildPdf: async () => Buffer.from('%PDF-1.7 send content'),
    sendEmail: async () => {
      const error = new Error('At least one daily report recipient is required');
      error.code = 'DAILY_REPORT_RECIPIENTS_REQUIRED';
      throw error;
    },
  });

  const req = {
    body: { date: '2026-06-09' },
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, {
    error: 'At least one daily report recipient is required.',
  });
});

test('daily report send endpoint returns 500 when send fails', async () => {
  const handler = createSendDailyReportHandler({
    buildReport: async () => ({ date: '2026-06-09', timezone: DEFAULT_TIMEZONE }),
    buildPdf: async () => Buffer.from('%PDF-1.7 send content'),
    sendEmail: async () => {
      throw new Error('smtp timeout');
    },
  });

  const req = {
    body: { date: '2026-06-09', to: ['admin@exemplo.com'] },
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, {
    error: 'Failed to send daily report email',
  });
});

test('daily report send endpoint returns 500 when SMTP config is missing', async () => {
  const handler = createSendDailyReportHandler({
    buildReport: async () => ({ date: '2026-06-09', timezone: DEFAULT_TIMEZONE }),
    buildPdf: async () => Buffer.from('%PDF-1.7 send content'),
    sendEmail: async () => {
      const error = new Error('SMTP configuration is incomplete');
      error.code = 'SMTP_NOT_CONFIGURED';
      throw error;
    },
  });

  const req = {
    body: { date: '2026-06-09', to: ['admin@exemplo.com'] },
    tenant: { companyId: 'company-a' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, {
    error: 'SMTP is not configured for daily report delivery.',
  });
});

test('daily report send endpoint enqueues a job when async mode is enabled', async () => {
  const handler = createSendDailyReportHandler({
    enqueueJob: async ({ companyId, date, to, requestedBy, requestId }) => {
      assert.equal(companyId, '11111111-1111-4111-8111-111111111111');
      assert.equal(date, '2026-06-09');
      assert.deepEqual(to, ['admin@exemplo.com']);
      assert.equal(requestedBy, 'user-1');
      assert.equal(requestId, 'req-123');
      return {
        jobId: 'job-123',
        queueName: 'reports.daily',
      };
    },
    shouldEnqueue: () => true,
    buildReport: async () => {
      throw new Error('should not be called');
    },
  });

  const req = {
    body: { date: '2026-06-09', to: ['admin@exemplo.com'] },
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
    message: 'Daily report queued successfully.',
    date: '2026-06-09',
    jobId: 'job-123',
    queueName: 'reports.daily',
  });
});

test('daily report send endpoint rejects async jobs when companyId is not a UUID', async () => {
  const enqueueJob = async () => {
    throw new Error('should not be called');
  };
  const handler = createSendDailyReportHandler({
    enqueueJob,
    shouldEnqueue: () => true,
    buildReport: async () => {
      throw new Error('should not be called');
    },
  });

  const req = {
    body: { date: '2026-06-09', to: ['admin@exemplo.com'] },
    tenant: { companyId: 'company-a' },
    requestId: 'req-123',
    user: { id: 'user-1' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, {
    error: 'companyId must be a valid UUID for async jobs.',
  });
});

test('daily report pdf endpoint enqueues a job when async mode is enabled', async () => {
  const handler = createGetDailyReportPdfHandler({
    enqueueJob: async ({ companyId, exportType, reference, requestedBy, requestId }) => {
      assert.equal(companyId, '11111111-1111-4111-8111-111111111111');
      assert.equal(exportType, 'daily_report');
      assert.equal(reference, '2026-06-09');
      assert.equal(requestedBy, 'user-1');
      assert.equal(requestId, 'req-123');
      return {
        jobId: 'job-123',
        queueName: 'exports.documents',
      };
    },
    shouldEnqueue: () => true,
    buildReport: async () => {
      throw new Error('should not be called');
    },
  });

  const req = {
    query: { date: '2026-06-09' },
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

test('daily report pdf endpoint rejects async jobs when companyId is not a UUID', async () => {
  const handler = createGetDailyReportPdfHandler({
    enqueueJob: async () => {
      throw new Error('should not be called');
    },
    shouldEnqueue: () => true,
    buildReport: async () => {
      throw new Error('should not be called');
    },
  });

  const req = {
    query: { date: '2026-06-09' },
    tenant: { companyId: 'company-a' },
    requestId: 'req-123',
    user: { id: 'user-1' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, {
    error: 'companyId must be a valid UUID for async jobs.',
  });
});

test('daily report pdf endpoint falls back to sync rendering when enqueue fails', async () => {
  const pdfBuffer = Buffer.from('%PDF-1.7 mocked content');
  const handler = createGetDailyReportPdfHandler({
    enqueueJob: async () => {
      throw new Error('redis offline');
    },
    shouldEnqueue: () => true,
    buildReport: async () => {
      return { date: '2026-06-09' };
    },
    buildPdf: async () => pdfBuffer,
  });

  const req = {
    query: { date: '2026-06-09' },
    tenant: { companyId: '11111111-1111-4111-8111-111111111111' },
    app: { locals: { pool: {} } },
  };
  const res = createMockRes();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'application/pdf');
  assert.equal(res.body, pdfBuffer);
});

test('isValidDateParam validates YYYY-MM-DD dates strictly', () => {
  assert.equal(isValidDateParam('2026-06-09'), true);
  assert.equal(isValidDateParam('2026-02-30'), false);
  assert.equal(isValidDateParam('09-06-2026'), false);
});

