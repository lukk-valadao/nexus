const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';

const {
  createTenantAuthMiddleware,
  buildInternalApiKeyRegistry,
  requireInternalScope,
  requireTenantContext,
  buildDashboardTokenPayload,
} = require('../middleware/tenantContext');

function mockResponse() {
  return {
    statusCode: 200,
    payload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.payload = data;
      return this;
    },
  };
}

test('buildDashboardTokenPayload includes company_id when present', () => {
  const payload = buildDashboardTokenPayload({
    id: 'user-1',
    email: 'admin@test.local',
    name: 'Admin',
    role: 'manager',
    company_id: 'company-1',
  });

  assert.equal(payload.company_id, 'company-1');
  assert.equal(payload.role, 'manager');
});

test('buildInternalApiKeyRegistry falls back to ADMIN_API_KEY scopes', () => {
  const registry = buildInternalApiKeyRegistry({
    ADMIN_API_KEY: 'secret',
    ADMIN_API_KEY_SCOPES: 'internal.notify,appointments.write',
  });

  assert.equal(registry.length, 1);
  assert.deepEqual(registry[0].scopes, ['internal.notify', 'appointments.write']);
});

test('buildInternalApiKeyRegistry registers INTERNAL_API_KEY with default scopes', () => {
  const registry = buildInternalApiKeyRegistry({
    INTERNAL_API_KEY: 'internal-secret',
  });

  assert.equal(registry.length, 1);
  assert.equal(registry[0].name, 'internal_api_key');
  assert.equal(registry[0].key, 'internal-secret');
  assert.deepEqual(registry[0].scopes, [
    'internal.notify',
    'internal.professionals.authenticate',
    'internal.professionals.finance.read',
    'appointments.write',
  ]);
});

test('tenant auth resolves req.tenant from JWT company_id', () => {
  const token = jwt.sign(
    { id: 'user-1', role: 'manager', company_id: 'company-1' },
    process.env.JWT_SECRET,
    { expiresIn: '8h' }
  );

  const middleware = createTenantAuthMiddleware({
    jwtSecret: process.env.JWT_SECRET,
    onSecurityEvent() {},
  });

  const req = {
    path: '/api/users',
    headers: { authorization: `Bearer ${token}` },
    query: {},
    params: {},
    body: {},
  };
  const res = mockResponse();
  let nextCalled = false;

  middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.tenant.companyId, 'company-1');
  assert.equal(req.tenant.source, 'jwt');
});

test('tenant auth keeps configured public paths accessible without credentials', () => {
  const middleware = createTenantAuthMiddleware({
    jwtSecret: process.env.JWT_SECRET,
    publicPaths: ['/health'],
    onSecurityEvent() {},
  });

  const req = {
    path: '/health',
    headers: {},
    query: {},
    params: {},
    body: {},
  };
  const res = mockResponse();
  let nextCalled = false;

  middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(res.statusCode, 200);
});

test('tenant auth blocks divergent external company_id', () => {
  const token = jwt.sign(
    { id: 'user-1', role: 'manager', company_id: 'company-1' },
    process.env.JWT_SECRET,
    { expiresIn: '8h' }
  );

  const middleware = createTenantAuthMiddleware({
    jwtSecret: process.env.JWT_SECRET,
    onSecurityEvent() {},
  });

  const req = {
    path: '/api/users',
    headers: { authorization: `Bearer ${token}` },
    query: { company_id: 'company-2' },
    params: {},
    body: {},
  };
  const res = mockResponse();

  middleware(req, res, () => {});

  assert.equal(res.statusCode, 403);
  assert.match(res.payload.error, /Tenant mismatch/i);
});

test('tenant auth does not let matching external company_id overwrite JWT context', () => {
  const token = jwt.sign(
    { id: 'user-1', role: 'manager', company_id: 'company-1' },
    process.env.JWT_SECRET,
    { expiresIn: '8h' }
  );

  const middleware = createTenantAuthMiddleware({
    jwtSecret: process.env.JWT_SECRET,
    onSecurityEvent() {},
  });

  const req = {
    path: '/api/users',
    headers: { authorization: `Bearer ${token}` },
    query: { company_id: 'company-1' },
    params: {},
    body: {},
  };
  const res = mockResponse();
  let nextCalled = false;

  middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.tenant.companyId, 'company-1');
  assert.equal(req.tenant.externalCompanyId, 'company-1');
});

test('internal API key with adequate scope is accepted and resolves req.tenant from header', () => {
  const middleware = createTenantAuthMiddleware({
    jwtSecret: process.env.JWT_SECRET,
    env: {
      ADMIN_API_KEY: 'secret',
      ADMIN_API_KEY_SCOPES: 'internal.notify,appointments.write',
    },
    onSecurityEvent() {},
  });

  const req = {
    path: '/api/appointments',
    headers: {
      'x-api-key': 'secret',
      'x-tenant-id': 'company-1',
    },
    query: {},
    params: {},
    body: {},
  };
  const res = mockResponse();
  let nextCalled = false;

  middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.auth.isInternal, true);
  assert.equal(req.tenant.companyId, 'company-1');
  assert.equal(requireInternalScope(req, res, 'appointments.write'), true);
});

test('internal API key without adequate scope is blocked by guard', () => {
  const req = {
    auth: {
      isInternal: true,
      scopes: ['internal.notify'],
    },
  };
  const res = mockResponse();

  const allowed = requireInternalScope(req, res, 'appointments.write');

  assert.equal(allowed, false);
  assert.equal(res.statusCode, 403);
});

test('request without tenant is blocked by requireTenantContext', () => {
  const req = {
    tenant: {
      companyId: null,
      source: 'jwt',
      isInternal: false,
      scopes: [],
    },
  };
  const res = mockResponse();

  const companyId = requireTenantContext(req, res);

  assert.equal(companyId, null);
  assert.equal(res.statusCode, 409);
});
