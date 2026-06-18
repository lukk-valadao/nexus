const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_BACKOFF,
  DEFAULT_JOB_ATTEMPTS,
  DEFAULT_JOB_OPTIONS,
  buildDailyReportEmailJobEnvelope,
  createDailyReportEmailQueue,
  enqueueDailyReportEmailJob,
  processDailyReportEmailJob,
} = require('../jobs/dailyReportJobs');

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

test('buildDailyReportEmailJobEnvelope requires companyId', () => {
  assert.throws(() => buildDailyReportEmailJobEnvelope({ date: '2026-06-09' }), /companyId is required/);
});

test('createDailyReportEmailQueue builds the daily report queue with retry defaults', async () => {
  const queue = createDailyReportEmailQueue({
    REDIS_URL: 'redis://127.0.0.1:6399',
  }, {
    createRedisClientImpl: () => ({
      on() {},
      quit() {},
      disconnect() {},
    }),
  });

  assert.equal(queue.name, 'reports.daily');
  assert.equal(queue.opts.defaultJobOptions.attempts, DEFAULT_JOB_ATTEMPTS);
  assert.deepEqual(queue.opts.defaultJobOptions.backoff, DEFAULT_BACKOFF);
  assert.deepEqual(queue.opts.defaultJobOptions.removeOnComplete, DEFAULT_JOB_OPTIONS.removeOnComplete);
  await queue.close();
});

test('enqueueDailyReportEmailJob records a queued log and preserves retry config', async () => {
  const pool = createJobLogPool();
  let capturedName = null;
  let capturedData = null;
  let capturedOptions = null;
  const companyId = '11111111-1111-4111-8111-111111111111';

  const result = await enqueueDailyReportEmailJob({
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
    date: '2026-06-09',
    to: ['admin@example.com'],
    requestedBy: 'user-1',
    requestId: 'req-1',
    logger: {
      info() {},
      error() {},
    },
  });

  assert.equal(capturedName, 'daily_report_email');
  assert.equal(capturedData.companyId, companyId);
  assert.equal(capturedOptions.attempts, DEFAULT_JOB_ATTEMPTS);
  assert.deepEqual(capturedOptions.backoff, DEFAULT_BACKOFF);
  assert.equal(result.queued, true);
  assert.equal(pool.rows[0].status, 'queued');
  assert.match(pool.rows[0].payload_summary, /11111111-1111-4111-8111-111111111111/);
});

test('processDailyReportEmailJob completes the job and closes the log cycle', async () => {
  const pool = createJobLogPool();
  const companyId = '11111111-1111-4111-8111-111111111111';
  const job = {
    id: 'job-1',
    name: 'daily_report_email',
    queueName: 'reports.daily',
    attemptsMade: 0,
    opts: { attempts: 3 },
    data: {
      jobId: 'job-1',
      companyId,
      payload: { date: '2026-06-09', timezone: 'America/Sao_Paulo', to: ['admin@example.com'] },
      requestId: 'req-1',
    },
  };

  await pool.query(
    `INSERT INTO job_logs (
      company_id, queue_name, job_name, job_id, status, attempts, payload_summary, error_message, request_id, created_at, started_at, finished_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_TIMESTAMP,$10,$11)`,
    [companyId, 'reports.daily', 'daily_report_email', 'job-1', 'queued', 0, '{}', null, 'req-1', null, null]
  );

  const result = await processDailyReportEmailJob({
    job,
    pool,
    logger: {
      info() {},
      error() {},
    },
    buildReport: async (_pool, options) => {
      assert.deepEqual(options, {
        date: '2026-06-09',
        timezone: 'America/Sao_Paulo',
        companyId,
      });
      return { date: '2026-06-09', company: { name: 'Barbearia' }, summary: {}, finance: {} };
    },
    buildPdf: async () => Buffer.from('%PDF'),
    sendEmail: async ({ companyId: sentCompanyId, date }) => {
      assert.equal(sentCompanyId, companyId);
      assert.equal(date, '2026-06-09');
      return {
        recipients: ['admin@example.com'],
        attachment: 'daily-report-2026-06-09.pdf',
      };
    },
  });

  assert.equal(result.status, 'completed');
  assert.equal(pool.rows[0].status, 'completed');
  assert.equal(pool.rows[0].attempts, 1);
});

test('processDailyReportEmailJob marks failures and dead-letter on the final attempt', async () => {
  const pool = createJobLogPool();
  const companyId = '11111111-1111-4111-8111-111111111111';
  const job = {
    id: 'job-2',
    name: 'daily_report_email',
    queueName: 'reports.daily',
    attemptsMade: 2,
    opts: { attempts: 3 },
    data: {
      jobId: 'job-2',
      companyId,
      payload: { date: '2026-06-09', timezone: 'America/Sao_Paulo' },
      requestId: 'req-2',
    },
  };

  await pool.query(
    `INSERT INTO job_logs (
      company_id, queue_name, job_name, job_id, status, attempts, payload_summary, error_message, request_id, created_at, started_at, finished_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_TIMESTAMP,$10,$11)`,
    [companyId, 'reports.daily', 'daily_report_email', 'job-2', 'queued', 0, '{}', null, 'req-2', null, null]
  );

  await assert.rejects(
    () => processDailyReportEmailJob({
      job,
      pool,
      logger: {
        info() {},
        error() {},
      },
      buildReport: async () => {
        throw new Error('smtp timeout');
      },
      buildPdf: async () => Buffer.from('%PDF'),
      sendEmail: async () => {
        throw new Error('smtp timeout');
      },
    }),
    /smtp timeout/
  );

  assert.equal(pool.rows[0].status, 'dead_letter');
  assert.equal(pool.rows[0].attempts, 3);
  assert.equal(pool.rows[0].error_message, 'smtp timeout');
});

test('processDailyReportEmailJob rejects when companyId is missing', async () => {
  await assert.rejects(
    () => processDailyReportEmailJob({
      job: {
        id: 'job-3',
        name: 'daily_report_email',
        queueName: 'reports.daily',
        attemptsMade: 0,
        opts: { attempts: 3 },
        data: {
          jobId: 'job-3',
          payload: { date: '2026-06-09' },
        },
      },
      pool: createJobLogPool(),
      logger: {
        info() {},
        error() {},
      },
    }),
    /companyId is required/
  );
});

test('buildDailyReportEmailJobEnvelope rejects non-uuid companyId for async jobs', () => {
  assert.throws(
    () => buildDailyReportEmailJobEnvelope({
      companyId: 'company-a',
      date: '2026-06-09',
    }),
    /valid UUID/
  );
});
