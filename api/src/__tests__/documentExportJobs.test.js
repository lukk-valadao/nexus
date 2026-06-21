const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_BACKOFF,
  DEFAULT_JOB_ATTEMPTS,
  DEFAULT_JOB_OPTIONS,
  buildDocumentExportJobEnvelope,
  createDocumentExportQueue,
  enqueueDocumentExportJob,
  processDocumentExportJob,
} = require('../jobs/documentExportJobs');

function createJobLogPool() {
  const rows = [];

  return {
    rows,
    async query(text, params) {
      const sql = String(text || '').toLowerCase();

      if (sql.includes('insert into job_logs')) {
        const row = {
          id: rows.length + 1,
          company_id: params[0],
          queue_name: params[1],
          job_name: params[2],
          job_id: params[3],
          status: params[4],
          attempts: params[5],
          payload_summary: params[6],
          error_message: params[7],
          request_id: params[8],
          created_at: new Date().toISOString(),
          started_at: params[9],
          finished_at: params[10],
        };
        rows.push(row);
        return { rowCount: 1, rows: [row] };
      }

      if (sql.includes('update job_logs')) {
        const [jobId, queueName, companyId, status, attempts, errorMessage, startedAt, finishedAt] = params;
        const row = rows.find((entry) => entry.job_id === jobId && entry.queue_name === queueName && (companyId === null || entry.company_id === companyId));
        if (!row) {
          return { rowCount: 0, rows: [] };
        }

        row.status = status;
        row.attempts = attempts ?? row.attempts;
        row.error_message = errorMessage;
        row.started_at = startedAt ?? row.started_at;
        row.finished_at = finishedAt ?? row.finished_at;
        return { rowCount: 1, rows: [row] };
      }

      throw new Error(`Unexpected query: ${text}`);
    },
  };
}

test('buildDocumentExportJobEnvelope requires companyId', () => {
  assert.throws(() => buildDocumentExportJobEnvelope({ exportType: 'receipt', entityId: '123' }), /companyId is required/);
});

test('buildDocumentExportJobEnvelope rejects non-uuid companyId for async jobs', () => {
  assert.throws(
    () => buildDocumentExportJobEnvelope({
      companyId: 'company-a',
      exportType: 'receipt',
      entityId: '123',
    }),
    /valid UUID/
  );
});

test('buildDocumentExportJobEnvelope requires entityId or reference', () => {
  assert.throws(() => buildDocumentExportJobEnvelope({ companyId: '11111111-1111-4111-8111-111111111111', exportType: 'receipt' }), /entityId or reference\/date is required/);
});

test('createDocumentExportQueue builds the document export queue with retry defaults', async () => {
  const queue = createDocumentExportQueue({
    REDIS_URL: 'redis://127.0.0.1:6399',
  }, {
    createRedisClientImpl: () => ({
      on() {},
      quit() {},
      disconnect() {},
    }),
  });

  assert.equal(queue.name, 'exports.documents');
  assert.equal(queue.opts.defaultJobOptions.attempts, DEFAULT_JOB_ATTEMPTS);
  assert.deepEqual(queue.opts.defaultJobOptions.backoff, DEFAULT_BACKOFF);
  assert.deepEqual(queue.opts.defaultJobOptions.removeOnComplete, DEFAULT_JOB_OPTIONS.removeOnComplete);
  await queue.close();
});

test('enqueueDocumentExportJob records a queued log and preserves retry config', async () => {
  const pool = createJobLogPool();
  let capturedName = null;
  let capturedData = null;
  let capturedOptions = null;
  const companyId = '11111111-1111-4111-8111-111111111111';

  const result = await enqueueDocumentExportJob({
    queue: {
      async add(name, data, options) {
        capturedName = name;
        capturedData = data;
        capturedOptions = options;
        return { id: data.jobId };
      },
    },
    pool,
    companyId,
    exportType: 'receipt',
    entityId: 'appt-123',
    requestedBy: 'user-1',
    requestId: 'req-1',
    logger: {
      info() {},
      error() {},
    },
  });

  assert.equal(capturedName, 'document_export');
  assert.equal(capturedData.companyId, companyId);
  assert.equal(capturedOptions.attempts, DEFAULT_JOB_ATTEMPTS);
  assert.deepEqual(capturedOptions.backoff, DEFAULT_BACKOFF);
  assert.equal(result.queued, true);
  assert.equal(pool.rows[0].status, 'queued');
  assert.match(pool.rows[0].payload_summary, /export:receipt:11111111-1111-4111-8111-111111111111:appt-123/);
});

test('processDocumentExportJob completes the receipt job and closes the log cycle', async () => {
  const pool = createJobLogPool();
  const companyId = '11111111-1111-4111-8111-111111111111';
  const jobId = `export:receipt:${companyId}:appt-123`;
  const job = {
    id: jobId,
    name: 'document_export',
    queueName: 'exports.documents',
    attemptsMade: 0,
    opts: { attempts: 3 },
    data: {
      jobId,
      companyId,
      payload: { exportType: 'receipt', entityId: 'appt-123' },
      requestId: 'req-1',
    },
  };

  await pool.query(
    `INSERT INTO job_logs (
      company_id, queue_name, job_name, job_id, status, attempts, payload_summary, error_message, request_id, created_at, started_at, finished_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_TIMESTAMP,$10,$11)`,
    [companyId, 'exports.documents', 'document_export', jobId, 'queued', 0, '{}', null, 'req-1', null, null]
  );

  const result = await processDocumentExportJob({
    job,
    pool,
    logger: {
      info() {},
      error() {},
    },
    buildReceipt: async (_pool, entityId, options) => {
      assert.equal(entityId, 'appt-123');
      assert.equal(options.companyId, companyId);
      return { appointment_id: 'appt-123', business_name: 'Test' };
    },
    buildReceiptPdf: async (receipt) => {
      assert.equal(receipt.appointment_id, 'appt-123');
      return Buffer.from('%PDF mocked receipt');
    },
  });

  assert.equal(result.status, 'completed');
  assert.equal(result.filename, 'receipt-appt-123.pdf');
  assert.equal(pool.rows[0].status, 'completed');
  assert.equal(pool.rows[0].attempts, 1);
});

test('processDocumentExportJob completes the daily_report job and closes the log cycle', async () => {
  const pool = createJobLogPool();
  const companyId = '11111111-1111-4111-8111-111111111111';
  const jobId = `export:daily_report:${companyId}:2026-06-18`;
  const job = {
    id: jobId,
    name: 'document_export',
    queueName: 'exports.documents',
    attemptsMade: 0,
    opts: { attempts: 3 },
    data: {
      jobId,
      companyId,
      payload: { exportType: 'daily_report', reference: '2026-06-18' },
      requestId: 'req-2',
    },
  };

  await pool.query(
    `INSERT INTO job_logs (
      company_id, queue_name, job_name, job_id, status, attempts, payload_summary, error_message, request_id, created_at, started_at, finished_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_TIMESTAMP,$10,$11)`,
    [companyId, 'exports.documents', 'document_export', jobId, 'queued', 0, '{}', null, 'req-2', null, null]
  );

  const result = await processDocumentExportJob({
    job,
    pool,
    logger: {
      info() {},
      error() {},
    },
    buildReport: async (_pool, options) => {
      assert.equal(options.date, '2026-06-18');
      assert.equal(options.companyId, companyId);
      return { date: '2026-06-18' };
    },
    buildReportPdf: async (report) => {
      assert.equal(report.date, '2026-06-18');
      return Buffer.from('%PDF mocked report');
    },
  });

  assert.equal(result.status, 'completed');
  assert.equal(result.filename, 'daily-report-2026-06-18.pdf');
  assert.equal(pool.rows[0].status, 'completed');
  assert.equal(pool.rows[0].attempts, 1);
});

test('processDocumentExportJob marks failures and dead-letter on the final attempt', async () => {
  const pool = createJobLogPool();
  const companyId = '11111111-1111-4111-8111-111111111111';
  const jobId = `export:receipt:${companyId}:appt-123`;
  const job = {
    id: jobId,
    name: 'document_export',
    queueName: 'exports.documents',
    attemptsMade: 2,
    opts: { attempts: 3 },
    data: {
      jobId,
      companyId,
      payload: { exportType: 'receipt', entityId: 'appt-123' },
      requestId: 'req-3',
    },
  };

  await pool.query(
    `INSERT INTO job_logs (
      company_id, queue_name, job_name, job_id, status, attempts, payload_summary, error_message, request_id, created_at, started_at, finished_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_TIMESTAMP,$10,$11)`,
    [companyId, 'exports.documents', 'document_export', jobId, 'queued', 0, '{}', null, 'req-3', null, null]
  );

  await assert.rejects(
    () => processDocumentExportJob({
      job,
      pool,
      logger: {
        info() {},
        error() {},
      },
      buildReceipt: async () => {
        throw new Error('database timeout');
      },
    }),
    /database timeout/
  );

  assert.equal(pool.rows[0].status, 'dead_letter');
  assert.equal(pool.rows[0].attempts, 3);
  assert.equal(pool.rows[0].error_message, 'database timeout');
});
