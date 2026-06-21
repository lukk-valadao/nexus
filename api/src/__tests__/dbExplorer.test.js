const test = require('node:test');
const assert = require('node:assert/strict');
const { dbExplorerGuard, dbTableGuard, ALLOWED_TABLES } = require('../server');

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
        }
    };
}

test('dbExplorerGuard blocks access in production environment', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    const req = {
        path: '/api/db/tables',
        user: { role: 'superadmin', id: 'admin-1' },
        tenant: { companyId: 'company-1' }
    };
    const res = mockResponse();
    let nextCalled = false;

    dbExplorerGuard(req, res, () => {
        nextCalled = true;
    });

    process.env.NODE_ENV = originalNodeEnv;

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.match(res.payload.error, /disabled in production/i);
});

test('dbExplorerGuard allows superadmin in development environment', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';

    const req = {
        path: '/api/db/tables',
        user: { role: 'superadmin', id: 'admin-1' },
        tenant: { companyId: 'company-1' }
    };
    const res = mockResponse();
    let nextCalled = false;

    dbExplorerGuard(req, res, () => {
        nextCalled = true;
    });

    process.env.NODE_ENV = originalNodeEnv;

    assert.equal(nextCalled, true);
    assert.equal(res.statusCode, 200); // unmodified
});

test('dbExplorerGuard blocks non-superadmin users (e.g., managers)', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';

    const req = {
        path: '/api/db/tables',
        user: { role: 'manager', id: 'manager-1' },
        tenant: { companyId: 'company-1' }
    };
    const res = mockResponse();
    let nextCalled = false;

    dbExplorerGuard(req, res, () => {
        nextCalled = true;
    });

    process.env.NODE_ENV = originalNodeEnv;

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.match(res.payload.error, /restricted to Superadmins only/i);
});

test('dbTableGuard blocks table names not in allowlist', () => {
    const req = {
        params: { table: 'users' }, // table 'users' is sensitive and blocked
        user: { role: 'superadmin', id: 'admin-1' },
        tenant: { companyId: 'company-1' }
    };
    const res = mockResponse();
    let nextCalled = false;

    dbTableGuard(req, res, () => {
        nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.match(res.payload.error, /not accessible/i);
});

test('dbTableGuard permits table names in allowlist with valid tenant context', () => {
    const req = {
        params: { table: 'appointments' }, // table 'appointments' is allowed
        user: { role: 'superadmin', id: 'admin-1' },
        tenant: { companyId: 'company-1' }
    };
    const res = mockResponse();
    let nextCalled = false;

    dbTableGuard(req, res, () => {
        nextCalled = true;
    });

    assert.equal(nextCalled, true);
});

test('dbTableGuard blocks allowed tables when tenant context is missing', () => {
    const req = {
        params: { table: 'appointments' },
        user: { role: 'superadmin', id: 'admin-1' },
        tenant: { companyId: null } // missing companyId
    };
    const res = mockResponse();
    let nextCalled = false;

    dbTableGuard(req, res, () => {
        nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 409); // requireTenantCompanyId returns 409
});

test('ALLOWED_TABLES allowlist contains only safe business tables and blocks users/sessions/logs', () => {
    assert.ok(ALLOWED_TABLES.includes('appointments'));
    assert.ok(ALLOWED_TABLES.includes('customers'));
    assert.ok(ALLOWED_TABLES.includes('professionals'));
    assert.ok(ALLOWED_TABLES.includes('services'));
    assert.ok(ALLOWED_TABLES.includes('products'));
    assert.ok(ALLOWED_TABLES.includes('leads'));
    assert.ok(ALLOWED_TABLES.includes('settings'));
    
    assert.ok(!ALLOWED_TABLES.includes('users'));
    assert.ok(!ALLOWED_TABLES.includes('sessions'));
    assert.ok(!ALLOWED_TABLES.includes('audit_logs'));
    assert.ok(!ALLOWED_TABLES.includes('security_events'));
    assert.ok(!ALLOWED_TABLES.includes('companies'));
});
