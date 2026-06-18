#!/usr/bin/env node

const { Worker } = require('bullmq');
const { Pool } = require('pg');
const {
  DAILY_REPORT_QUEUE_NAME,
  processDailyReportEmailJob,
} = require('./dailyReportJobs');
const { createRedisClient } = require('./redisConnection');

const port = process.env.PORT || 3001;

function createPool(env = process.env) {
  const dbPassword = env.DB_PASSWORD;
  if (!dbPassword) {
    throw new Error('Missing required environment variable: DB_PASSWORD');
  }

  return new Pool({
    user: env.DB_USER || 'whatabotz',
    host: env.DB_HOST || 'localhost',
    database: env.DB_NAME || 'whatabotz_data',
    password: dbPassword,
    port: env.DB_PORT || 5432,
  });
}

async function main() {
  const pool = createPool(process.env);
  const connection = createRedisClient(process.env);

  console.log('[WORKER] Starting Nexus worker', {
    queue: DAILY_REPORT_QUEUE_NAME,
    redis: process.env.REDIS_URL || `${process.env.REDIS_HOST || 'redis'}:${process.env.REDIS_PORT || 6379}`,
    apiPort: port,
  });

  connection.on('ready', () => {
    console.log('[WORKER] Redis connection ready');
  });

  connection.on('error', (error) => {
    console.error('[WORKER] Redis connection error', error.message);
  });

  const worker = new Worker(
    DAILY_REPORT_QUEUE_NAME,
    async (job) => processDailyReportEmailJob({
      job,
      pool,
      env: process.env,
      logger: console,
    }),
    {
      connection,
      prefix: process.env.BULLMQ_PREFIX || 'nexus',
      concurrency: Number(process.env.JOBS_CONCURRENCY || 1),
    }
  );

  worker.on('ready', () => {
    console.log('[WORKER] Worker ready');
  });

  worker.on('error', (error) => {
    console.error('[WORKER] Worker error', error.message);
  });

  worker.on('completed', (job) => {
    console.log('[WORKER] Job completed', {
      company_id: job.data?.companyId || null,
      queue_name: job.queueName,
      job_name: job.name,
      job_id: job.id,
      request_id: job.data?.requestId || null,
    });
  });

  worker.on('failed', (job, error) => {
    console.error('[WORKER] Job failed', {
      company_id: job?.data?.companyId || null,
      queue_name: job?.queueName || null,
      job_name: job?.name || null,
      job_id: job?.id || null,
      request_id: job?.data?.requestId || null,
      error: error.message,
    });
  });

  const shutdown = async () => {
    console.log('[WORKER] Shutting down');
    await worker.close();
    await connection.quit();
    await pool.end();
  };

  process.on('SIGTERM', () => {
    shutdown().catch((error) => {
      console.error('[WORKER] Shutdown failed', error.message);
      process.exit(1);
    });
  });

  process.on('SIGINT', () => {
    shutdown().catch((error) => {
      console.error('[WORKER] Shutdown failed', error.message);
      process.exit(1);
    });
  });
}

main().catch((error) => {
  console.error('[WORKER] Failed to start', error.message);
  process.exit(1);
});
