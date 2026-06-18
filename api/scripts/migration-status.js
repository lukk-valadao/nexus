#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const migrationsDir = path.resolve(__dirname, '..', 'migrations');
const migrationsTable = process.env.MIGRATIONS_TABLE || 'nexus_schema_migrations';

function buildConnectionConfig() {
  return {
    user: process.env.PGUSER || process.env.DB_USER || process.env.POSTGRES_USER,
    password: process.env.PGPASSWORD || process.env.DB_PASSWORD || process.env.POSTGRES_PASSWORD,
    host: process.env.PGHOST || process.env.DB_HOST || 'localhost',
    port: Number(process.env.PGPORT || process.env.DB_PORT || 5432),
    database: process.env.PGDATABASE || process.env.DB_NAME || process.env.POSTGRES_DB,
  };
}

function listMigrationFiles() {
  return fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(js|sql|ts)$/.test(entry.name))
    .map((entry) => entry.name.replace(/\.(js|sql|ts)$/, ''))
    .sort();
}

async function loadAppliedMigrations(client) {
  const exists = await client.query(
    `SELECT 1
       FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = $1
      LIMIT 1`,
    [migrationsTable]
  );

  if (exists.rowCount === 0) {
    return new Set();
  }

  const result = await client.query(
    `SELECT name
       FROM public.${migrationsTable}
      ORDER BY run_on, id`
  );

  return new Set(result.rows.map((row) => row.name));
}

async function main() {
  const client = new Client(buildConnectionConfig());
  await client.connect();

  try {
    const files = listMigrationFiles();
    const applied = await loadAppliedMigrations(client);

    if (files.length === 0) {
      console.log('[MIGRATIONS] No migration files found.');
      return;
    }

    console.log(`Migrations table: public.${migrationsTable}`);
    for (const file of files) {
      const status = applied.has(file) ? 'applied' : 'pending';
      console.log(`${status.padEnd(8)} ${file}`);
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('[MIGRATIONS] Failed to inspect migration status:', error.message);
  process.exit(1);
});
