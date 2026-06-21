#!/usr/bin/env node

const { Client } = require('pg');
const { createRedisClient } = require('../src/jobs/redisConnection');

async function main() {
  const dbPassword = process.env.DB_PASSWORD;
  if (!dbPassword) {
    throw new Error('Missing required environment variable: DB_PASSWORD');
  }

  const client = new Client({
    user: process.env.DB_USER || 'whatabotz',
    host: process.env.DB_HOST || 'localhost',
    database: process.env.DB_NAME || 'whatabotz_data',
    password: dbPassword,
    port: process.env.DB_PORT || 5432,
  });

  const redis = createRedisClient(process.env);

  try {
    await client.connect();
    await client.query('SELECT 1');

    const redisResponse = await redis.ping();
    console.log(JSON.stringify({
      status: 'ok',
      database: 'ok',
      redis: redisResponse,
      queues: ['reports.daily', 'notifications.dispatch', 'exports.documents', 'metrics.aggregate'],
    }));
  } finally {
    await client.end();
    await redis.quit();
  }
}

main().catch((error) => {
  console.error(JSON.stringify({
    status: 'error',
    error: error.message,
  }));
  process.exit(1);
});
