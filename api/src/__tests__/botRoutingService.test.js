const test = require('node:test');
const assert = require('node:assert');
const { BotRoutingService } = require('../services/botRoutingService');

test('BotRoutingService - resolve route with registered tenant bot', async () => {
  const mockPool = {
    query: async (queryStr, params) => {
      // Return a healthy active instance in bot_status
      return {
        rows: [
          {
            id: 1,
            company_id: 'tenant-active-company',
            bot_instance_id: 'bot-123',
            internal_host: 'bot_host',
            internal_port: 3010,
            enabled: true,
            last_heartbeat_at: new Date().toISOString(),
            readiness: 'ready',
          }
        ]
      };
    }
  };

  const service = new BotRoutingService({ pool: mockPool, env: {} });
  const result = await service.resolveRoute('tenant-active-company', {}, { requestId: 'req-1' });

  assert.equal(result.routingSource, 'tenant_registry');
  assert.equal(result.targetUrl, 'http://bot_host:3010/internal/professional-notifications');
  assert.ok(result.resolvedInstance);
});

test('BotRoutingService - resolve route when instance is disabled', async () => {
  const mockPool = {
    query: async (queryStr, params) => {
      return {
        rows: [
          {
            id: 1,
            company_id: 'tenant-disabled-company',
            bot_instance_id: 'bot-123',
            internal_host: 'bot_host',
            internal_port: 3010,
            enabled: false,
            last_heartbeat_at: new Date().toISOString(),
            readiness: 'ready',
          }
        ]
      };
    }
  };

  const service = new BotRoutingService({ pool: mockPool, env: {} });
  await assert.rejects(
    async () => {
      await service.resolveRoute('tenant-disabled-company', {}, { requestId: 'req-2' });
    },
    /bot_instance_disabled/
  );
});

test('BotRoutingService - resolve route with fallback allowed by ALLOW_LEGACY_BOT_FALLBACK=true', async () => {
  const mockPool = {
    query: async () => ({ rows: [] }) // No registered instance
  };

  const service = new BotRoutingService({
    pool: mockPool,
    env: {
      ALLOW_LEGACY_BOT_FALLBACK: 'true',
      BOT_INTERNAL_URL: 'http://my-fallback-host:8080/notifications'
    }
  });

  const result = await service.resolveRoute('tenant-fallback-company', {}, { requestId: 'req-3' });
  assert.equal(result.routingSource, 'legacy_env');
  assert.equal(result.targetUrl, 'http://my-fallback-host:8080/notifications');
});

test('BotRoutingService - resolve route falls back to hardcoded default if BOT_INTERNAL_URL is empty but allowed', async () => {
  const mockPool = {
    query: async () => ({ rows: [] })
  };

  const service = new BotRoutingService({
    pool: mockPool,
    env: {
      ALLOW_LEGACY_BOT_FALLBACK: 'true',
      BOT_INTERNAL_URL: ''
    }
  });

  const result = await service.resolveRoute('tenant-fallback-company', {}, { requestId: 'req-4' });
  assert.equal(result.routingSource, 'legacy_default');
  assert.equal(result.targetUrl, 'http://bot:3010/internal/professional-notifications');
});

test('BotRoutingService - resolve route blocked by ALLOW_LEGACY_BOT_FALLBACK=false throws BOT_NOT_CONFIGURED', async () => {
  const mockPool = {
    query: async () => ({ rows: [] })
  };

  const service = new BotRoutingService({
    pool: mockPool,
    env: {
      ALLOW_LEGACY_BOT_FALLBACK: 'false',
      BOT_INTERNAL_URL: 'http://some-fallback'
    }
  });

  await assert.rejects(
    async () => {
      await service.resolveRoute('tenant-blocked-company', {}, { requestId: 'req-5' });
    },
    (err) => {
      assert.equal(err.code, 'BOT_NOT_CONFIGURED');
      assert.match(err.message, /no_bot_instance_registered/);
      return true;
    }
  );
});

test('BotRoutingService - resolve route blocked by missing ALLOW_LEGACY_BOT_FALLBACK throws BOT_NOT_CONFIGURED', async () => {
  const mockPool = {
    query: async () => ({ rows: [] })
  };

  const service = new BotRoutingService({
    pool: mockPool,
    env: {} // Missing ALLOW_LEGACY_BOT_FALLBACK
  });

  await assert.rejects(
    async () => {
      await service.resolveRoute('tenant-blocked-company', {}, { requestId: 'req-6' });
    },
    (err) => {
      assert.equal(err.code, 'BOT_NOT_CONFIGURED');
      assert.match(err.message, /no_bot_instance_registered/);
      return true;
    }
  );
});
