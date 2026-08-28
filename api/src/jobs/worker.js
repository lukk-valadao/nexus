#!/usr/bin/env node

const { Worker } = require('bullmq');
const { Pool } = require('pg');
const {
  DAILY_REPORT_QUEUE_NAME,
  processDailyReportEmailJob,
} = require('./dailyReportJobs');
const {
  NOTIFICATION_DISPATCH_QUEUE_NAME,
  processNotificationDispatchJob,
} = require('./notificationJobs');
const {
  DOCUMENT_EXPORT_QUEUE_NAME,
  processDocumentExportJob,
} = require('./documentExportJobs');
const {
  METRICS_AGGREGATE_QUEUE_NAME,
  processMetricsAggregateJob,
} = require('./metricsAggregateJobs');
const { createRedisClient } = require('./redisConnection');
const { ProfessionalAppointmentNotificationService } = require('../services/ProfessionalAppointmentNotificationService');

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
  const notificationService = new ProfessionalAppointmentNotificationService({
    pool,
    env: process.env,
    logger: console,
  });

  console.log('[WORKER] Starting Nexus worker', {
    queues: [DAILY_REPORT_QUEUE_NAME, NOTIFICATION_DISPATCH_QUEUE_NAME, DOCUMENT_EXPORT_QUEUE_NAME, METRICS_AGGREGATE_QUEUE_NAME],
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

  const notificationWorker = new Worker(
    NOTIFICATION_DISPATCH_QUEUE_NAME,
    async (job) => processNotificationDispatchJob({
      job,
      pool,
      logger: console,
      processNotification: async ({
        companyId,
        notificationType,
        appointmentId,
      }) => {
        const appointment = await notificationService.loadAppointment({
          id: appointmentId,
          company_id: companyId,
        });

        if (!appointment) {
          throw new Error('notification_appointment_not_found');
        }

        if (notificationType === 'rescheduled_appointment') {
          return notificationService.notifyRescheduledAppointment(appointment);
        }

        if (notificationType === 'reminder_24h' || notificationType === 'reminder_2h') {
          return notificationService.notifyReminderEvent(appointment, notificationType);
        }

        return notificationService.notifyNewAppointment(appointment);
      },
    }),
    {
      connection,
      prefix: process.env.BULLMQ_PREFIX || 'nexus',
      concurrency: Number(process.env.JOBS_CONCURRENCY || 1),
    }
  );

  const documentExportWorker = new Worker(
    DOCUMENT_EXPORT_QUEUE_NAME,
    async (job) => processDocumentExportJob({
      job,
      pool,
      logger: console,
    }),
    {
      connection,
      prefix: process.env.BULLMQ_PREFIX || 'nexus',
      concurrency: Number(process.env.JOBS_CONCURRENCY || 1),
    }
  );

  const metricsAggregateWorker = new Worker(
    METRICS_AGGREGATE_QUEUE_NAME,
    async (job) => processMetricsAggregateJob({
      job,
      pool,
      logger: console,
    }),
    {
      connection,
      prefix: process.env.BULLMQ_PREFIX || 'nexus',
      concurrency: Number(process.env.JOBS_CONCURRENCY || 1),
    }
  );

  const workers = [
    { instance: worker, queueName: DAILY_REPORT_QUEUE_NAME },
    { instance: notificationWorker, queueName: NOTIFICATION_DISPATCH_QUEUE_NAME },
    { instance: documentExportWorker, queueName: DOCUMENT_EXPORT_QUEUE_NAME },
    { instance: metricsAggregateWorker, queueName: METRICS_AGGREGATE_QUEUE_NAME },
  ];


  for (const { instance: currentWorker, queueName } of workers) {
    currentWorker.on('ready', () => {
      console.log('[WORKER] Worker ready', { queue: queueName });
    });

    currentWorker.on('error', (error) => {
      console.error('[WORKER] Worker error', error.message);
    });

    currentWorker.on('completed', (job) => {
      console.log('[WORKER] Job completed', {
        company_id: job.data?.companyId || null,
        queue_name: job.queueName,
        job_name: job.name,
        job_id: job.id,
        request_id: job.data?.requestId || null,
      });
    });

    currentWorker.on('failed', (job, error) => {
      console.error('[WORKER] Job failed', {
        company_id: job?.data?.companyId || null,
        queue_name: job?.queueName || null,
        job_name: job?.name || null,
        job_id: job?.id || null,
        request_id: job?.data?.requestId || null,
        error: error.message,
      });
    });
  }

  const shutdown = async () => {
    console.log('[WORKER] Shutting down');
    await Promise.all(workers.map(({ instance }) => instance.close()));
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
