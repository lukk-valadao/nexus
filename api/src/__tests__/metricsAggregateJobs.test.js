const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_BACKOFF,
  DEFAULT_JOB_ATTEMPTS,
  DEFAULT_JOB_OPTIONS,
  buildMetricsAggregateJobEnvelope,
  createMetricsAggregateQueue,
  enqueueMetricsAggregateJob,
  processMetricsAggregateJob,
} = require('../jobs/metricsAggregateJobs');

const mockRedis = {
  async set() { return 'OK'; },
  async del() { return 1; },
  async exists() { return 0; },
};

function createMockPool() {
  const jobLogs = [];
  const operationalMetrics = [];
  let appointments = [];

  return {
    jobLogs,
    operationalMetrics,
    setAppointments(list) {
      appointments = list;
    },
    async query(text, params) {
      const sql = String(text || '').toLowerCase();

      if (sql.includes('insert into job_logs')) {
        const row = {
          id: jobLogs.length + 1,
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
        jobLogs.push(row);
        return { rowCount: 1, rows: [row] };
      }

      if (sql.includes('update job_logs')) {
        const [jobId, queueName, companyId, status, attempts, errorMessage, startedAt, finishedAt] = params;
        const row = jobLogs.find((entry) => entry.job_id === jobId && entry.queue_name === queueName && (companyId === null || entry.company_id === companyId));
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

      if (sql.includes('from appointments a')) {
        // Filter appointments matching companyId
        const companyId = params[0];
        const date = params[1];
        const filtered = appointments.filter(app => app.company_id === companyId && app.appointment_date === date);
        return { rowCount: filtered.length, rows: filtered };
      }

      if (sql.includes('insert into company_operational_metrics')) {
        const [companyId, date, metricType, data] = params;
        const entry = {
          company_id: companyId,
          date,
          metric_type: metricType,
          data: JSON.parse(data),
          updated_at: new Date().toISOString(),
        };
        operationalMetrics.push(entry);
        return { rowCount: 1, rows: [entry] };
      }

      throw new Error(`Unexpected query: ${text}`);
    },
  };
}

test('buildMetricsAggregateJobEnvelope requires companyId', () => {
  assert.throws(() => buildMetricsAggregateJobEnvelope({ date: '2026-06-18' }), /companyId is required/);
});

test('buildMetricsAggregateJobEnvelope rejects non-uuid companyId for async jobs', () => {
  assert.throws(
    () => buildMetricsAggregateJobEnvelope({
      companyId: 'company-a',
      date: '2026-06-18',
    }),
    /valid UUID/
  );
});

test('buildMetricsAggregateJobEnvelope requires date/reference', () => {
  assert.throws(() => buildMetricsAggregateJobEnvelope({ companyId: '11111111-1111-4111-8111-111111111111' }), /date\/reference is required/);
});

test('buildMetricsAggregateJobEnvelope resolves standard jobId and envelope', () => {
  const envelope = buildMetricsAggregateJobEnvelope({
    companyId: '11111111-1111-4111-8111-111111111111',
    date: '2026-06-18',
  });

  assert.equal(envelope.jobId, 'metric:daily:11111111-1111-4111-8111-111111111111:2026-06-18');
  assert.equal(envelope.payload.metricType, 'daily');
  assert.equal(envelope.payload.date, '2026-06-18');
});

test('createMetricsAggregateQueue builds the queue with retry defaults', async () => {
  const queue = createMetricsAggregateQueue({
    REDIS_URL: 'redis://127.0.0.1:6399',
  }, {
    createRedisClientImpl: () => ({
      on() {},
      quit() {},
      disconnect() {},
    }),
  });

  assert.equal(queue.name, 'metrics.aggregate');
  assert.equal(queue.opts.defaultJobOptions.attempts, DEFAULT_JOB_ATTEMPTS);
  assert.deepEqual(queue.opts.defaultJobOptions.backoff, DEFAULT_BACKOFF);
  await queue.close();
});

test('enqueueMetricsAggregateJob records a queued log and enqueues to BullMQ', async () => {
  const pool = createMockPool();
  const mockQueue = {
    add: async (name, data, opts) => {
      assert.equal(name, 'metrics_aggregate');
      assert.equal(opts.jobId, data.jobId);
      return { id: data.jobId };
    },
  };

  const result = await enqueueMetricsAggregateJob({
    queue: mockQueue,
    pool,
    companyId: '11111111-1111-4111-8111-111111111111',
    date: '2026-06-18',
  });

  assert.equal(result.queued, true);
  assert.equal(pool.jobLogs.length, 1);
  assert.equal(pool.jobLogs[0].status, 'queued');
  assert.equal(pool.jobLogs[0].job_id, 'metric:daily:11111111-1111-4111-8111-111111111111:2026-06-18');
});

test('processMetricsAggregateJob aggregates metrics tenant-safe and upserts into DB', async () => {
  const pool = createMockPool();
  const companyId = '11111111-1111-4111-8111-111111111111';
  const otherCompanyId = '22222222-2222-2222-2222-222222222222';
  const date = '2026-06-18';

  // Seed mock appointments
  pool.setAppointments([
    // Target company completed appt with financial items
    {
      company_id: companyId,
      appointment_date: date,
      status: 'completed',
      service_name: 'Corte',
      professional_id: 'prof1',
      professional_name: 'Tsoi',
      total_price: 60.00,
      price: 60.00,
      appointment_financial_items: [
        { item_type: 'service', description: 'Corte', quantity: 1, gross_amount: 60.00, commission_amount: 18.00, company_net_amount: 42.00 }
      ],
      appointment_financial_summary: { total_gross_amount: 60.00, total_commission_amount: 18.00, total_company_net_amount: 42.00 }
    },
    // Target company completed appt fallback (no financial items)
    {
      company_id: companyId,
      appointment_date: date,
      status: 'completed',
      service_name: 'Barba',
      professional_id: 'prof1',
      professional_name: 'Tsoi',
      total_price: 30.00,
      price: 30.00,
      appointment_financial_items: null,
      appointment_financial_summary: null
    },
    // Target company cancelled appointment
    {
      company_id: companyId,
      appointment_date: date,
      status: 'cancelled',
      service_name: 'Corte',
      professional_id: 'prof2',
      professional_name: 'Butcher',
      total_price: 60.00,
      price: 60.00
    },
    // Other company appt on the same day (should be isolated/ignored)
    {
      company_id: otherCompanyId,
      appointment_date: date,
      status: 'completed',
      service_name: 'Corte',
      professional_id: 'prof1',
      professional_name: 'Tsoi',
      total_price: 60.00,
      price: 60.00
    }
  ]);

  // Enqueue log first so worker can find and update it
  const jobId = `metric:daily:${companyId}:${date}`;
  pool.jobLogs.push({
    company_id: companyId,
    queue_name: 'metrics.aggregate',
    job_name: 'metrics_aggregate',
    job_id: jobId,
    status: 'queued',
    attempts: 0,
  });

  const job = {
    id: jobId,
    attemptsMade: 0,
    data: {
      jobId,
      companyId,
      payload: {
        metricType: 'daily',
        date,
      },
    },
    opts: {
      attempts: 3,
    },
  };

  const result = await processMetricsAggregateJob({
    job,
    pool,
    logger: { info() {}, error() {} },
    redis: mockRedis,
  });

  assert.equal(result.status, 'completed');
  assert.equal(pool.operationalMetrics.length, 1);
  const metricEntry = pool.operationalMetrics[0];

  assert.equal(metricEntry.company_id, companyId);
  assert.equal(metricEntry.date, date);
  assert.equal(metricEntry.metric_type, 'daily');

  // Verify aggregated metrics details
  const data = metricEntry.data;
  assert.equal(data.appointments.total, 3); // 2 completed + 1 cancelled (other company is excluded)
  assert.equal(data.appointments.by_status.completed, 2);
  assert.equal(data.appointments.by_status.cancelled, 1);

  // Financial aggregates: Corte (60.00 gross, 18.00 commission, 42.00 net) + Barba (30.00 gross, 0 commission, 30.00 net)
  assert.equal(data.financials.gross_revenue, 90.00);
  assert.equal(data.financials.commissions, 18.00);
  assert.equal(data.financials.net_revenue, 72.00);

  // Services: 1 Corte (60.00) + 1 Barba (30.00)
  assert.equal(data.top_services.length, 2);
  assert.equal(data.top_services[0].name, 'Corte');
  assert.equal(data.top_services[0].quantity, 1);
  assert.equal(data.top_services[0].revenue, 60.00);
  assert.equal(data.top_services[1].name, 'Barba');
  assert.equal(data.top_services[1].quantity, 1);
  assert.equal(data.top_services[1].revenue, 30.00);

  // Professionals: Tsoi (2 appointments, 90.00 revenue)
  assert.equal(data.top_professionals.length, 1);
  assert.equal(data.top_professionals[0].name, 'Tsoi');
  assert.equal(data.top_professionals[0].quantity, 2);
  assert.equal(data.top_professionals[0].revenue, 90.00);
  assert.equal(data.top_professionals[0].commission, 18.00);
  assert.equal(data.top_professionals[0].net, 72.00);
});

test('processMetricsAggregateJob transitions to dead_letter on final attempt fail', async () => {
  const pool = createMockPool();
  const companyId = '11111111-1111-4111-8111-111111111111';
  const jobId = `metric:daily:${companyId}:2026-06-18`;

  // Cause pool.query to fail for appointments query
  const queryBackup = pool.query;
  pool.query = async (text, params) => {
    if (text.toLowerCase().includes('from appointments a')) {
      throw new Error('Database connection lost');
    }
    return queryBackup.call(pool, text, params);
  };

  pool.jobLogs.push({
    company_id: companyId,
    queue_name: 'metrics.aggregate',
    job_name: 'metrics_aggregate',
    job_id: jobId,
    status: 'queued',
    attempts: 0,
  });

  const job = {
    id: jobId,
    attemptsMade: 2, // 3rd attempt
    data: {
      jobId,
      companyId,
      payload: {
        metricType: 'daily',
        date: '2026-06-18',
      },
    },
    opts: {
      attempts: 3,
    },
  };

  await assert.rejects(
    () => processMetricsAggregateJob({
      job,
      pool,
      logger: { info() {}, error() {} },
      redis: mockRedis,
    }),
    /Database connection lost/
  );

  const logEntry = pool.jobLogs.find(e => e.job_id === jobId);
  assert.equal(logEntry.status, 'dead_letter');
  assert.equal(logEntry.error_message, 'Database connection lost');
});
