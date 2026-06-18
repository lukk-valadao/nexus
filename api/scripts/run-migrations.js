#!/usr/bin/env node

const path = require('path');
const { spawnSync } = require('child_process');

const command = process.argv[2] || 'up';
const extraArgs = process.argv.slice(3);
const migrationsDir = path.resolve(__dirname, '..', 'migrations');
const cliPath = require.resolve('node-pg-migrate/bin/node-pg-migrate');
const migrationsTable = process.env.MIGRATIONS_TABLE || 'nexus_schema_migrations';

const normalizedCommand = command === 'status' ? 'list' : command;

const env = {
  ...process.env,
  PGUSER: process.env.PGUSER || process.env.DB_USER || process.env.POSTGRES_USER,
  PGPASSWORD: process.env.PGPASSWORD || process.env.DB_PASSWORD || process.env.POSTGRES_PASSWORD,
  PGHOST: process.env.PGHOST || process.env.DB_HOST || 'localhost',
  PGPORT: process.env.PGPORT || process.env.DB_PORT || '5432',
  PGDATABASE: process.env.PGDATABASE || process.env.DB_NAME || process.env.POSTGRES_DB,
};

const args = [
  cliPath,
  normalizedCommand,
  '-m',
  migrationsDir,
  '--migrations-table',
  migrationsTable,
  ...extraArgs,
];

const result = spawnSync(process.execPath, args, {
  stdio: 'inherit',
  env,
});

if (result.error) {
  console.error('[MIGRATIONS] Failed to execute node-pg-migrate:', result.error.message);
  process.exit(1);
}

process.exit(result.status === null ? 1 : result.status);
