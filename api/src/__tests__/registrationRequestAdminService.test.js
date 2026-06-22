const test = require('node:test');
const assert = require('node:assert/strict');
const { newDb } = require('pg-mem');
const bcrypt = require('bcryptjs');

const {
  listRegistrationRequests,
  approveRegistrationRequest,
  rejectRegistrationRequest,
} = require('../services/registrationRequestAdminService');

async function createFixture() {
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
      name VARCHAR(160) NOT NULL,
      slug VARCHAR(160) NOT NULL UNIQUE,
      active BOOLEAN DEFAULT true,
      metadata JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE users (
      id UUID PRIMARY KEY,
      company_id UUID REFERENCES companies(id) ON DELETE CASCADE,
      professional_id VARCHAR(50),
      name VARCHAR(160) NOT NULL,
      email VARCHAR(160) UNIQUE,
      password_hash TEXT NOT NULL,
      role VARCHAR(50) NOT NULL,
      active BOOLEAN DEFAULT true,
      metadata JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      cargo VARCHAR(120),
      CONSTRAINT users_role_check CHECK (role IN ('superadmin', 'admin', 'manager', 'professional'))
    );

    CREATE TABLE company_registration_requests (
      id UUID PRIMARY KEY,
      company_name VARCHAR(160) NOT NULL,
      company_slug VARCHAR(160) NOT NULL,
      contact_name VARCHAR(160) NOT NULL,
      contact_email VARCHAR(160) NOT NULL,
      contact_phone VARCHAR(40),
      whatsapp_number VARCHAR(40),
      requested_plan VARCHAR(80) NOT NULL DEFAULT 'manual_review',
      status VARCHAR(40) NOT NULL DEFAULT 'pending_activation',
      notes TEXT,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMP,
      review_notes TEXT,
      approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
      approved_at TIMESTAMP,
      rejected_by UUID REFERENCES users(id) ON DELETE SET NULL,
      rejected_at TIMESTAMP,
      rejection_reason TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const adminPasswordHash = await bcrypt.hash('admin-1234', 4);
  await pool.query(
    `INSERT INTO companies (id, name, slug, active)
     VALUES ('83c30ebc-3cca-456c-bf03-7c18aeb34a55', 'Tenant Base', 'tenant-base', true)`
  );
  await pool.query(
    `INSERT INTO users (id, company_id, name, email, password_hash, role, active, cargo)
     VALUES ('942a74ea-e4e9-48ce-be9e-5830762345d3', '83c30ebc-3cca-456c-bf03-7c18aeb34a55', 'Admin', 'admin@lukk.com', $1, 'superadmin', true, 'Owner')`,
    [adminPasswordHash]
  );
  await pool.query(`
    INSERT INTO company_registration_requests (
      id,
      company_name,
      company_slug,
      contact_name,
      contact_email,
      contact_phone,
      whatsapp_number,
      requested_plan,
      status,
      notes,
      metadata
    ) VALUES (
      '7db6633c-71dd-45fc-afce-757f5afc884c',
      'Teste1',
      'teste1',
      'Lukk',
      'lukk@gmail.com',
      '41995662156',
      '41995662156',
      'manual_review',
      'pending_activation',
      'Aguardando analise',
      '{"source":"public_signup","entryLayer":"phase_8_5"}'::jsonb
    )
  `);

  return { pool };
}

test('listRegistrationRequests retorna a fila ordenada', async () => {
  const { pool } = await createFixture();
  const requests = await listRegistrationRequests(pool);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].companyName, 'Teste1');
  assert.equal(requests[0].status, 'pending_activation');

  await pool.end();
});

test('approveRegistrationRequest cria company e usuario inicial sem side effects extras', async () => {
  const { pool } = await createFixture();

  const result = await approveRegistrationRequest(
    pool,
    '7db6633c-71dd-45fc-afce-757f5afc884c',
    { id: '942a74ea-e4e9-48ce-be9e-5830762345d3', role: 'superadmin' },
    { temporaryPassword: 'TempPass123!', reviewNotes: 'Liberado para validacao manual.' }
  );

  assert.equal(result.request.status, 'approved');
  assert.equal(result.company.slug, 'teste1');
  assert.equal(result.user.email, 'lukk@gmail.com');
  assert.equal(result.user.role, 'manager');
  assert.equal(result.temporaryPassword, 'TempPass123!');
  assert.equal(result.generatedPassword, false);

  const companyCount = await pool.query(`SELECT COUNT(*)::int AS count FROM companies WHERE slug = 'teste1'`);
  const userCount = await pool.query(`SELECT COUNT(*)::int AS count FROM users WHERE lower(email) = lower('lukk@gmail.com')`);
  const requestRes = await pool.query(`SELECT status, approved_by, rejected_at FROM company_registration_requests WHERE id = '7db6633c-71dd-45fc-afce-757f5afc884c'`);

  assert.equal(companyCount.rows[0].count, 1);
  assert.equal(userCount.rows[0].count, 1);
  assert.equal(requestRes.rows[0].status, 'approved');
  assert.equal(requestRes.rows[0].approved_by, '942a74ea-e4e9-48ce-be9e-5830762345d3');
  assert.equal(requestRes.rows[0].rejected_at, null);

  await pool.end();
});

test('rejectRegistrationRequest registra motivo opcional', async () => {
  const { pool } = await createFixture();

  const result = await rejectRegistrationRequest(
    pool,
    '7db6633c-71dd-45fc-afce-757f5afc884c',
    { id: '942a74ea-e4e9-48ce-be9e-5830762345d3', role: 'admin' },
    { reason: 'Duplicado comercial', reviewNotes: 'Ja existe negociacao anterior.' }
  );

  assert.equal(result.request.status, 'rejected');
  assert.equal(result.request.rejectionReason, 'Duplicado comercial');

  const requestRes = await pool.query(`SELECT status, rejected_by, rejection_reason FROM company_registration_requests WHERE id = '7db6633c-71dd-45fc-afce-757f5afc884c'`);
  assert.equal(requestRes.rows[0].status, 'rejected');
  assert.equal(requestRes.rows[0].rejected_by, '942a74ea-e4e9-48ce-be9e-5830762345d3');
  assert.equal(requestRes.rows[0].rejection_reason, 'Duplicado comercial');

  await pool.end();
});
