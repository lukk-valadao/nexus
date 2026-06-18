#!/usr/bin/env node

const { Client } = require('pg');

const BASELINE_MIGRATION = '20260615000000_initial_baseline';
const MIGRATIONS_TABLE = process.env.MIGRATIONS_TABLE || 'nexus_schema_migrations';

function buildConnectionConfig() {
  return {
    user: process.env.PGUSER || process.env.DB_USER || process.env.POSTGRES_USER,
    password: process.env.PGPASSWORD || process.env.DB_PASSWORD || process.env.POSTGRES_PASSWORD,
    host: process.env.PGHOST || process.env.DB_HOST || 'localhost',
    port: Number(process.env.PGPORT || process.env.DB_PORT || 5432),
    database: process.env.PGDATABASE || process.env.DB_NAME || process.env.POSTGRES_DB,
  };
}

async function main() {
  const client = new Client(buildConnectionConfig());
  await client.connect();

  try {
    const requiredTables = ['appointments', 'professionals', 'services', 'products', 'users'];
    const existing = await client.query(
      `SELECT table_name
         FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name = ANY($1::text[])`,
      [requiredTables]
    );

    if (existing.rowCount !== requiredTables.length) {
      const present = new Set(existing.rows.map((row) => row.table_name));
      const missing = requiredTables.filter((name) => !present.has(name));
      throw new Error(
        `Cannot mark baseline as applied because required tables are missing: ${missing.join(', ')}`
      );
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS public.${MIGRATIONS_TABLE} (
        id SERIAL PRIMARY KEY,
        name varchar(255) NOT NULL,
        run_on timestamp NOT NULL
      )
    `);

    const alreadyApplied = await client.query(
      `SELECT 1 FROM public.${MIGRATIONS_TABLE} WHERE name = $1 LIMIT 1`,
      [BASELINE_MIGRATION]
    );

    if (alreadyApplied.rowCount > 0) {
      console.log(`[MIGRATIONS] Baseline ${BASELINE_MIGRATION} is already marked as applied.`);
      return;
    }

    await client.query(
      `INSERT INTO public.${MIGRATIONS_TABLE} (name, run_on) VALUES ($1, NOW())`,
      [BASELINE_MIGRATION]
    );

    console.log(`[MIGRATIONS] Baseline ${BASELINE_MIGRATION} marked as applied in ${MIGRATIONS_TABLE}.`);
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('[MIGRATIONS] Failed to mark baseline:', error.message);
  process.exit(1);
});
