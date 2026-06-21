const test = require('node:test');
const assert = require('node:assert/strict');

const {
  BotDiscoveryService,
  isStale,
  getInternalBaseUrl,
  mapRow,
} = require('../services/botDiscoveryService');

test('isStale classifies heartbeats correctly based on threshold', () => {
  const now = Date.now();
  
  // Recent heartbeat (10 seconds ago)
  const recentRow = { last_heartbeat_at: new Date(now - 10000).toISOString() };
  assert.equal(isStale(recentRow, 60), false);

  // Stale heartbeat (70 seconds ago)
  const staleRow = { last_heartbeat_at: new Date(now - 70000).toISOString() };
  assert.equal(isStale(staleRow, 60), true);

  // No heartbeat falls back to last_seen
  const lastSeenRow = { last_seen: new Date(now - 15000).toISOString() };
  assert.equal(isStale(lastSeenRow, 60), false);

  // Absent values are treated as stale
  const emptyRow = {};
  assert.equal(isStale(emptyRow, 60), true);
});

test('getInternalBaseUrl builds valid HTTP URLs', () => {
  assert.equal(getInternalBaseUrl({ internal_host: 'my-host', internal_port: 3012 }), 'http://my-host:3012');
  assert.equal(getInternalBaseUrl({ internal_host: 'my-host' }), null);
  assert.equal(getInternalBaseUrl({ internal_port: 3012 }), null);
  assert.equal(getInternalBaseUrl({}), null);
});

test('mapRow normalizes rows correctly', () => {
  const row = {
    company_id: 'c1',
    bot_instance_id: 'inst1',
    status: 'online',
    health: 'healthy',
    readiness: 'ready',
    internal_host: 'host1',
    internal_port: 3010,
    last_heartbeat_at: new Date().toISOString(),
    last_seen: new Date().toISOString(),
    enabled: true,
  };

  const result = mapRow(row, 60);
  assert.equal(result.companyId, 'c1');
  assert.equal(result.botInstanceId, 'inst1');
  assert.equal(result.internalBaseUrl, 'http://host1:3010');
  assert.equal(result.enabled, true);
  assert.equal(result.stale, false);
});

test('BotDiscoveryService.listInstances queries database and maps results', async () => {
  const mockRows = [
    {
      company_id: 'company-1',
      bot_instance_id: 'instance-a',
      status: 'online',
      health: 'healthy',
      readiness: 'ready',
      internal_host: 'bot_tenant_a',
      internal_port: 3010,
      last_heartbeat_at: new Date().toISOString(),
      last_seen: new Date().toISOString(),
      enabled: true,
    },
  ];

  const mockPool = {
    query: async (sql, params) => {
      assert.match(sql, /SELECT \* FROM bot_status/);
      assert.match(sql, /enabled = true/);
      return { rows: mockRows };
    },
  };

  const service = new BotDiscoveryService(mockPool);
  const instances = await service.listInstances();
  
  assert.equal(instances.length, 1);
  assert.equal(instances[0].companyId, 'company-1');
  assert.equal(instances[0].internalBaseUrl, 'http://bot_tenant_a:3010');
  assert.equal(instances[0].stale, false);
});

test('BotDiscoveryService.resolveInstance resolves targeted instance correctly', async () => {
  const mockRows = [
    {
      company_id: 'company-2',
      bot_instance_id: 'instance-b',
      status: 'online',
      health: 'healthy',
      readiness: 'ready',
      internal_host: 'bot_tenant_b',
      internal_port: 3011,
      last_heartbeat_at: new Date(Date.now() - 90000).toISOString(), // older than 60s
      last_seen: new Date(Date.now() - 90000).toISOString(),
      enabled: true,
    },
  ];

  const mockPool = {
    query: async (sql, params) => {
      assert.match(sql, /company_id = \$1/);
      assert.match(sql, /bot_instance_id = \$2/);
      assert.equal(params[0], 'company-2');
      assert.equal(params[1], 'instance-b');
      return { rows: mockRows };
    },
  };

  const service = new BotDiscoveryService(mockPool);
  const instance = await service.resolveInstance('company-2', 'instance-b', { thresholdSeconds: 60 });

  assert.notEqual(instance, null);
  assert.equal(instance.companyId, 'company-2');
  assert.equal(instance.internalBaseUrl, 'http://bot_tenant_b:3011');
  assert.equal(instance.stale, true);
});
