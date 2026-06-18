const test = require('node:test');
const assert = require('node:assert/strict');
const { newDb } = require('pg-mem');
const { createTenantSettingsStore } = require('../services/tenantSettingsStore');

async function createStoreFixture() {
  const mem = newDb();
  mem.public.registerFunction({
    name: 'current_timestamp',
    returns: 'timestamp',
    implementation: () => new Date(),
  });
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
      company_id UUID,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    INSERT INTO companies (id, name, active) VALUES
      ('11111111-1111-1111-1111-111111111111', 'Tenant A', true),
      ('22222222-2222-2222-2222-222222222222', 'Tenant B', true)
  `);

  const fallbackEvents = [];
  const store = createTenantSettingsStore({
    query: (text, params) => pool.query(text, params),
    ttlMs: 60_000,
    fallbackLogger: (payload) => fallbackEvents.push(payload),
  });

  return { pool, store, fallbackEvents };
}

test('tenant settings prefer company rows and use global fallback only when needed', async () => {
  const { pool, store, fallbackEvents } = await createStoreFixture();
  await pool.query(`
    INSERT INTO settings (category, key, value, company_id) VALUES
      ('company', 'empresa', '{"nome":"Global"}', NULL),
      ('messages', 'greetings', '{"boas_vindas":["global"]}', NULL),
      ('company', 'empresa', '{"nome":"Tenant A"}', '11111111-1111-1111-1111-111111111111')
  `);

  const result = await store.loadAll({
    companyId: '11111111-1111-1111-1111-111111111111',
    allowGlobalFallback: true,
  });

  assert.equal(result.configs.company.empresa.nome, 'Tenant A');
  assert.deepEqual(result.configs.messages.greetings.boas_vindas, ['global']);
  assert.equal(result.metadata.usedGlobalFallback, true);
  assert.equal(fallbackEvents.length, 1);

  await pool.end();
});

test('tenant settings do not cross-leak between companies', async () => {
  const { pool, store } = await createStoreFixture();
  await pool.query(`
    INSERT INTO settings (category, key, value, company_id) VALUES
      ('company', 'empresa', '{"nome":"Tenant A"}', '11111111-1111-1111-1111-111111111111'),
      ('company', 'empresa', '{"nome":"Tenant B"}', '22222222-2222-2222-2222-222222222222')
  `);

  const tenantA = await store.getSetting({
    companyId: '11111111-1111-1111-1111-111111111111',
    category: 'company',
    key: 'empresa',
    allowGlobalFallback: false,
  });
  const tenantB = await store.getSetting({
    companyId: '22222222-2222-2222-2222-222222222222',
    category: 'company',
    key: 'empresa',
    allowGlobalFallback: false,
  });

  assert.equal(tenantA.value.nome, 'Tenant A');
  assert.equal(tenantB.value.nome, 'Tenant B');

  await pool.end();
});

test('saving tenant settings invalidates cache for the affected tenant only', async () => {
  const { pool, store } = await createStoreFixture();
  await pool.query(`
    INSERT INTO settings (category, key, value, company_id) VALUES
      ('company', 'empresa', '{"nome":"Tenant A"}', '11111111-1111-1111-1111-111111111111'),
      ('company', 'empresa', '{"nome":"Tenant B"}', '22222222-2222-2222-2222-222222222222')
  `);

  await store.loadAll({ companyId: '11111111-1111-1111-1111-111111111111' });
  await store.loadAll({ companyId: '22222222-2222-2222-2222-222222222222' });

  await store.upsertSetting({
    companyId: '11111111-1111-1111-1111-111111111111',
    category: 'company',
    key: 'empresa',
    value: { nome: 'Tenant A Updated' },
  });

  const tenantA = await store.getSetting({
    companyId: '11111111-1111-1111-1111-111111111111',
    category: 'company',
    key: 'empresa',
  });
  const tenantB = await store.getSetting({
    companyId: '22222222-2222-2222-2222-222222222222',
    category: 'company',
    key: 'empresa',
  });

  assert.equal(tenantA.value.nome, 'Tenant A Updated');
  assert.equal(tenantB.value.nome, 'Tenant B');

  await pool.end();
});
