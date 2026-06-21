const test = require('node:test');
const assert = require('node:assert/strict');

const SessionManager = require('../state/sessionManager');
const AvailabilityService = require('../services/AvailabilityService');
const { BotTenantContext } = require('../tenant/BotTenantContext');

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

class TenantAwareDbMock {
  constructor() {
    this.sessions = new Map();
    this.customers = new Map();
  }

  _key(phone, companyId, botInstanceId = 'default') {
    return `${companyId}:${botInstanceId}:${phone}`;
  }

  async getSession(phone, companyId, botInstanceId) {
    return this.sessions.get(this._key(phone, companyId, botInstanceId)) || null;
  }

  async saveSession(phone, session, companyId, botInstanceId) {
    this.sessions.set(this._key(phone, companyId, botInstanceId), JSON.parse(JSON.stringify(session)));
  }

  async getCustomer(phone, companyId, botInstanceId) {
    return this.customers.get(this._key(phone, companyId, botInstanceId)) || null;
  }
}

test('BotTenantContext exige companyId UUID válido', async () => {
  const context = new BotTenantContext({ env: {} });

  assert.throws(
    () => context.resolveCompanyId({ companyId: 'tenant-a' }),
    /valid UUID/i
  );

  assert.equal(context.resolveCompanyId({ companyId: TENANT_A }), TENANT_A);
});

test('SessionManager separa sessões do mesmo telefone em tenants e bot instances diferentes', async () => {
  const dbMock = new TenantAwareDbMock();
  const sessionManager = new SessionManager(
    dbMock,
    new BotTenantContext({
      env: {
        COMPANY_ID: TENANT_A,
        BOT_INSTANCE_ID: 'bot-a',
      },
    })
  );
  const phone = '5511999990000@c.us';

  const sessionA = await sessionManager.loadSession({ phone, companyId: TENANT_A, botInstanceId: 'bot-a' });
  sessionA.nome = 'Cliente A';
  await sessionManager.saveSession({ phone, companyId: TENANT_A, botInstanceId: 'bot-a' }, sessionA);

  const sessionB = await sessionManager.loadSession({ phone, companyId: TENANT_A, botInstanceId: 'bot-b' });
  assert.equal(sessionB.nome, null);
  sessionB.nome = 'Cliente B';
  await sessionManager.saveSession({ phone, companyId: TENANT_A, botInstanceId: 'bot-b' }, sessionB);

  const reloadedA = await sessionManager.loadSession({ phone, companyId: TENANT_A, botInstanceId: 'bot-a' });
  const reloadedB = await sessionManager.loadSession({ phone, companyId: TENANT_A, botInstanceId: 'bot-b' });

  assert.equal(reloadedA.nome, 'Cliente A');
  assert.equal(reloadedB.nome, 'Cliente B');
  assert.notEqual(reloadedA.__tenant.sessionKey, reloadedB.__tenant.sessionKey);
});

test('AvailabilityService exige companyId explícito para loaders operacionais', async () => {
  const service = new AvailabilityService({});

  await assert.rejects(
    () => service.getServices(),
    /requires explicit companyId/i
  );
});
