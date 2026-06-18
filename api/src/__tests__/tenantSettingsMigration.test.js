const test = require('node:test');
const assert = require('node:assert/strict');
const { newDb } = require('pg-mem');
const migration = require('../../migrations/20260615010000_tenant_settings_phase3');

test('tenant settings migration applies on a clean legacy settings schema', async () => {
  const mem = newDb();
  const pg = mem.adapters.createPg();
  const pool = new pg.Pool();

  await pool.query(`
    CREATE TABLE companies (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL,
      active BOOLEAN DEFAULT true,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE settings (
      id SERIAL PRIMARY KEY,
      category VARCHAR(50) NOT NULL,
      key VARCHAR(50) NOT NULL,
      value JSONB NOT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT settings_category_key_key UNIQUE (category, key)
    );

    INSERT INTO companies (id, name, active) VALUES
      ('11111111-1111-1111-1111-111111111111', 'Tenant A', true);

    INSERT INTO settings (category, key, value) VALUES
      ('company', 'empresa', '{"nome":"Legacy Global"}');
  `);

  await migration.up({
    sql: (text) => pool.query(text),
  });

  const columns = await pool.query(`
    SELECT column_name
      FROM information_schema.columns
     WHERE table_name = 'settings'
       AND column_name = 'company_id'
  `);
  assert.equal(columns.rowCount, 1);

  const backfill = await pool.query(`SELECT company_id FROM settings WHERE category = 'company' AND key = 'empresa'`);
  assert.equal(backfill.rows[0].company_id, '11111111-1111-1111-1111-111111111111');

  const duplicateTenant = await pool.query(`
    INSERT INTO settings (category, key, value, company_id)
    VALUES ('company', 'empresa', '{"nome":"Tenant Override"}', '11111111-1111-1111-1111-111111111111')
    RETURNING company_id
  `).catch((error) => error);

  assert.match(String(duplicateTenant.message || duplicateTenant), /duplicate|unique/i);

  await pool.end();
});
