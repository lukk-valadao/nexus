const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_BACKOFF,
  DEFAULT_JOB_ATTEMPTS,
  DEFAULT_JOB_OPTIONS,
  NOTIFICATION_DISPATCH_JOB_NAME,
  NOTIFICATION_DISPATCH_QUEUE_NAME,
  buildNotificationDispatchJobEnvelope,
  enqueueNotificationDispatchJob,
  processNotificationDispatchJob,
} = require('../jobs/notificationJobs');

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

test('buildNotificationDispatchJobEnvelope requires valid tenant and ids', () => {
  const envelope = buildNotificationDispatchJobEnvelope({
    companyId: '11111111-1111-4111-8111-111111111111',
    notificationType: 'new_appointment',
    appointmentId: 'appt-1',
    professionalId: 'prof-1',
    requestedBy: 'api',
    requestId: 'req-1',
  });

  assert.equal(envelope.jobId, 'notification:new_appointment:11111111-1111-4111-8111-111111111111:appt-1:prof-1');
  assert.equal(envelope.companyId, '11111111-1111-4111-8111-111111111111');
  assert.equal(envelope.type, 'notification_dispatch');
  assert.equal(envelope.payload.notificationType, 'new_appointment');
  assert.throws(() => buildNotificationDispatchJobEnvelope({
    companyId: 'company-a',
    notificationType: 'new_appointment',
    appointmentId: 'appt-1',
    professionalId: 'prof-1',
  }), /valid UUID/);
  assert.throws(() => buildNotificationDispatchJobEnvelope({
    companyId: '11111111-1111-4111-8111-111111111111',
    notificationType: 'new_appointment',
    appointmentId: '',
    professionalId: 'prof-1',
  }), /appointmentId is required/);
  assert.throws(() => buildNotificationDispatchJobEnvelope({
    companyId: '11111111-1111-4111-8111-111111111111',
    notificationType: 'new_appointment',
    appointmentId: 'appt-1',
    professionalId: '',
  }), /professionalId is required/);
});

test('enqueueNotificationDispatchJob records job logs and retry defaults', async () => {
  const pool = createJobLogPool();
  let capturedName = null;
  let capturedData = null;
  let capturedOptions = null;

  const result = await enqueueNotificationDispatchJob({
    queue: {
      async add(name, data, options) {
        capturedName = name;
        capturedData = data;
        capturedOptions = options;
        return { id: options.jobId };
      },
    },
    pool,
    companyId: '11111111-1111-4111-8111-111111111111',
    notificationType: 'new_appointment',
    appointmentId: 'appt-2',
    professionalId: 'prof-2',
    requestedBy: 'api',
    requestId: 'req-2',
    logger: {
      info() {},
      error() {},
      warn() {},
    },
  });

  assert.equal(capturedName, NOTIFICATION_DISPATCH_JOB_NAME);
  assert.equal(capturedData.payload.notificationType, 'new_appointment');
  assert.equal(capturedOptions.attempts, DEFAULT_JOB_ATTEMPTS);
  assert.deepEqual(capturedOptions.backoff, DEFAULT_BACKOFF);
  assert.equal(result.queued, true);
  assert.equal(pool.rows[0].status, 'queued');
  assert.equal(pool.rows[0].queue_name, NOTIFICATION_DISPATCH_QUEUE_NAME);
});

test('processNotificationDispatchJob updates queued, completed and failed states', async () => {
  const pool = createJobLogPool();
  const job = {
    id: 'job-1',
    name: NOTIFICATION_DISPATCH_JOB_NAME,
    queueName: NOTIFICATION_DISPATCH_QUEUE_NAME,
    attemptsMade: 0,
    opts: { attempts: 3 },
    data: {
      jobId: 'job-1',
      companyId: '11111111-1111-4111-8111-111111111111',
      payload: {
        notificationType: 'new_appointment',
        appointmentId: 'appt-1',
        professionalId: 'prof-1',
      },
      requestId: 'req-1',
      requestedBy: 'api',
    },
  };

  await pool.query(
    `INSERT INTO job_logs (
      company_id, queue_name, job_name, job_id, status, attempts, payload_summary, error_message, request_id, created_at, started_at, finished_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_TIMESTAMP,$10,$11)`,
    ['11111111-1111-4111-8111-111111111111', NOTIFICATION_DISPATCH_QUEUE_NAME, NOTIFICATION_DISPATCH_JOB_NAME, 'job-1', 'queued', 0, '{}', null, 'req-1', null, null]
  );

  const result = await processNotificationDispatchJob({
    job,
    pool,
    logger: {
      info() {},
      error() {},
    },
    processNotification: async ({ notificationType }) => {
      assert.equal(notificationType, 'new_appointment');
      return { status: 'sent' };
    },
  });

  assert.equal(result.status, 'completed');
  assert.equal(pool.rows[0].status, 'completed');

  await pool.query(
    `INSERT INTO job_logs (
      company_id, queue_name, job_name, job_id, status, attempts, payload_summary, error_message, request_id, created_at, started_at, finished_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_TIMESTAMP,$10,$11)`,
    ['11111111-1111-4111-8111-111111111111', NOTIFICATION_DISPATCH_QUEUE_NAME, NOTIFICATION_DISPATCH_JOB_NAME, 'job-2', 'queued', 0, '{}', null, 'req-1', null, null]
  );

  await assert.rejects(
    () => processNotificationDispatchJob({
      job: {
        ...job,
        id: 'job-2',
        attemptsMade: 2,
        data: { ...job.data, jobId: 'job-2' },
      },
      pool,
      logger: {
        info() {},
        error() {},
      },
      processNotification: async () => {
        throw new Error('bot unavailable');
      },
    }),
    /bot unavailable/
  );

  assert.equal(pool.rows[1].status, 'dead_letter');
  assert.equal(pool.rows[1].attempts, 3);
});
