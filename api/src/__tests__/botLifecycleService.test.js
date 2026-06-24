const test = require('node:test');
const assert = require('node:assert/strict');
const { BotLifecycleService } = require('../services/botLifecycleService');

function createMocks({ botStatuses = [], containers = [] } = {}) {
  const mockPool = {
    async query(text, params) {
      const sql = String(text || '').toLowerCase();
      if (sql.includes('select * from bot_status')) {
        let rows = [...botStatuses];
        if (params && params[0]) {
          const companyId = params[0];
          rows = rows.filter(item => item.company_id === companyId);
        }
        if (params && params[1]) {
          rows = rows.filter(item => item.bot_instance_id === params[1]);
        }
        return { rows };
      }
      throw new Error(`Unhandled SQL: ${text}`);
    }
  };

  const actionCalls = [];
  const mockDocker = {
    async listContainers() {
      return containers;
    },
    getContainer(id) {
      const c = containers.find(item => item.Id === id);
      return {
        id,
        async inspect() {
          return {
            Id: id,
            Name: c.Names ? c.Names[0] : `/${id}`,
            State: {
              Status: c.State?.Status || 'running',
              Running: c.State?.Running !== false,
              StartedAt: new Date().toISOString(),
              ExitCode: 0
            }
          };
        },
        async start() {
          actionCalls.push({ id, action: 'start' });
        },
        async stop() {
          actionCalls.push({ id, action: 'stop' });
        },
        async restart() {
          actionCalls.push({ id, action: 'restart' });
        },
        async logs(options) {
          const payload = `log line: tail=${options.tail || 100}`;
          const header = Buffer.alloc(8);
          header.writeUInt8(1, 0);
          header.writeUInt32BE(payload.length, 4);
          return Buffer.concat([header, Buffer.from(payload)]);
        }
      };
    }
  };

  return { mockPool, mockDocker, actionCalls };
}

test('resolveContainer resolves by docker labels first', async () => {
  const botStatuses = [
    {
      company_id: 'company-a',
      bot_instance_id: 'inst-a',
      internal_host: 'bot_tenant_a',
      internal_port: 3010,
      enabled: true,
      last_heartbeat_at: new Date().toISOString()
    }
  ];

  const containers = [
    {
      Id: 'cont-123',
      Names: ['/nexus-bot-tenant-a-1'],
      Labels: {
        'nexus.company_id': 'company-a',
        'nexus.bot_instance_id': 'inst-a',
        'com.docker.compose.service': 'bot_tenant_a'
      }
    }
  ];

  const { mockPool, mockDocker } = createMocks({ botStatuses, containers });
  const service = new BotLifecycleService({ pool: mockPool, docker: mockDocker });

  const container = await service.resolveContainer('company-a', 'inst-a');
  assert.equal(container.id, 'cont-123');
});

test('resolveContainer falls back to internalHost if labels missing', async () => {
  const botStatuses = [
    {
      company_id: 'company-b',
      bot_instance_id: 'inst-b',
      internal_host: 'bot_tenant_b',
      internal_port: 3011,
      enabled: true,
      last_heartbeat_at: new Date().toISOString()
    }
  ];

  const containers = [
    {
      Id: 'cont-456',
      Names: ['/nexus-bot-tenant-b-1'],
      Labels: {
        'com.docker.compose.service': 'bot_tenant_b'
      }
    }
  ];

  const { mockPool, mockDocker } = createMocks({ botStatuses, containers });
  const service = new BotLifecycleService({ pool: mockPool, docker: mockDocker });

  const container = await service.resolveContainer('company-b', 'inst-b');
  assert.equal(container.id, 'cont-456');
});

test('getStatus returns detailed observability status', async () => {
  const botStatuses = [
    {
      company_id: 'company-a',
      bot_instance_id: 'inst-a',
      internal_host: 'bot_tenant_a',
      internal_port: 3010,
      enabled: true,
      health: 'healthy',
      readiness: 'ready',
      last_heartbeat_at: new Date().toISOString()
    }
  ];

  const containers = [
    {
      Id: 'cont-123',
      Names: ['/nexus-bot-tenant-a-1'],
      Labels: {
        'nexus.company_id': 'company-a',
        'nexus.bot_instance_id': 'inst-a'
      },
      State: {
        Status: 'running',
        Running: true
      }
    }
  ];

  const { mockPool, mockDocker } = createMocks({ botStatuses, containers });
  const service = new BotLifecycleService({ pool: mockPool, docker: mockDocker });

  const status = await service.getStatus('company-a', 'inst-a');
  assert.equal(status.companyId, 'company-a');
  assert.equal(status.botInstanceId, 'inst-a');
  assert.equal(status.status, 'running');
  assert.equal(status.connectionState, 'disconnected');
  assert.equal(status.health, 'healthy');
  assert.equal(status.readiness, 'ready');
  assert.equal(status.stale, false);
  assert.equal(status.registered, true);
  assert.equal(status.source, 'tenant_registry');
  assert.equal(status.isFallback, false);
  assert.equal(status.requestedCompanyId, 'company-a');
  assert.equal(status.resolvedCompanyId, 'company-a');
  assert.equal(status.tenantRegistered, true);
});

test('getStatus returns registry-safe placeholder when no instance is registered', async () => {
  const { mockPool, mockDocker } = createMocks({ botStatuses: [], containers: [] });
  const service = new BotLifecycleService({ pool: mockPool, docker: mockDocker });

  const status = await service.getStatus('company-missing', null);

  assert.equal(status.registered, false);
  assert.equal(status.status, 'not_configured');
  assert.equal(status.connectionState, 'not_configured');
  assert.equal(status.running, false);
  assert.equal(status.readiness, 'not_ready');
  assert.equal(status.operationalStatus, 'not_configured');
  assert.equal(status.message, 'Bot não configurado para este tenant');
  assert.equal(status.source, 'tenant_registry');
  assert.equal(status.isFallback, false);
  assert.equal(status.requestedCompanyId, 'company-missing');
  assert.equal(status.resolvedCompanyId, null);
  assert.equal(status.tenantRegistered, false);
});

test('getStatus exposes explicit global fallback metadata for superadmin scenarios', async () => {
  const botStatuses = [
    {
      company_id: 'company-a',
      bot_instance_id: 'inst-a',
      internal_host: 'bot_tenant_a',
      internal_port: 3010,
      enabled: true,
      health: 'healthy',
      readiness: 'ready',
      last_heartbeat_at: new Date().toISOString()
    }
  ];

  const containers = [
    {
      Id: 'cont-123',
      Names: ['/nexus-bot-tenant-a-1'],
      Labels: {
        'nexus.company_id': 'company-a',
        'nexus.bot_instance_id': 'inst-a'
      },
      State: {
        Status: 'running',
        Running: true
      }
    }
  ];

  const { mockPool, mockDocker } = createMocks({ botStatuses, containers });
  const service = new BotLifecycleService({ pool: mockPool, docker: mockDocker });

  const status = await service.getStatus('company-missing', null, { allowGlobalFallback: true });

  assert.equal(status.registered, true);
  assert.equal(status.source, 'global_fallback');
  assert.equal(status.isFallback, true);
  assert.equal(status.requestedCompanyId, 'company-missing');
  assert.equal(status.resolvedCompanyId, 'company-a');
  assert.equal(status.tenantRegistered, false);
  assert.equal(status.message, 'Exibindo instância global preferida para observação administrativa. Este tenant não possui bot próprio registrado.');
});

test('controlAction executes start, stop, restart operations', async () => {
  const botStatuses = [
    {
      company_id: 'company-a',
      bot_instance_id: 'inst-a',
      internal_host: 'bot_tenant_a',
      internal_port: 3010,
      enabled: true,
      last_heartbeat_at: new Date().toISOString()
    }
  ];

  const containers = [
    {
      Id: 'cont-123',
      Names: ['/nexus-bot-tenant-a-1'],
      Labels: {
        'nexus.company_id': 'company-a',
        'nexus.bot_instance_id': 'inst-a'
      }
    }
  ];

  const { mockPool, mockDocker, actionCalls } = createMocks({ botStatuses, containers });
  const service = new BotLifecycleService({ pool: mockPool, docker: mockDocker });

  await service.controlAction('company-a', 'inst-a', 'restart');
  await service.controlAction('company-a', 'inst-a', 'stop');
  await service.controlAction('company-a', 'inst-a', 'start');

  assert.equal(actionCalls.length, 3);
  assert.equal(actionCalls[0].action, 'restart');
  assert.equal(actionCalls[1].action, 'stop');
  assert.equal(actionCalls[2].action, 'start');
});

test('controlAction blocks operations on disabled instance', async () => {
  const botStatuses = [
    {
      company_id: 'company-disabled',
      bot_instance_id: 'inst-disabled',
      internal_host: 'bot_tenant_disabled',
      internal_port: 3010,
      enabled: false, // Disabled
      last_heartbeat_at: new Date().toISOString()
    }
  ];

  const containers = [
    {
      Id: 'cont-disabled',
      Names: ['/nexus-bot-tenant-disabled-1'],
      Labels: {
        'nexus.company_id': 'company-disabled',
        'nexus.bot_instance_id': 'inst-disabled'
      }
    }
  ];

  const { mockPool, mockDocker } = createMocks({ botStatuses, containers });
  const service = new BotLifecycleService({ pool: mockPool, docker: mockDocker });

  await assert.rejects(
    () => service.controlAction('company-disabled', 'inst-disabled', 'restart'),
    /is disabled and cannot perform/
  );
});

test('controlAction requires explicit bot target and never falls back to legacy container', async () => {
  const { mockPool, mockDocker } = createMocks({ botStatuses: [], containers: [] });
  const service = new BotLifecycleService({ pool: mockPool, docker: mockDocker });

  await assert.rejects(
    () => service.controlAction(null, null, 'start'),
    /Bot instance target is required/
  );
});

test('resolveContainer throws error on nonexistent instance', async () => {
  const { mockPool, mockDocker } = createMocks({ botStatuses: [], containers: [] });
  const service = new BotLifecycleService({ pool: mockPool, docker: mockDocker });

  await assert.rejects(
    () => service.resolveContainer('nonexistent-company', 'nonexistent-inst'),
    /Bot instance not found/
  );
});

test('getInventory consolidates inventory and aggregates health status correctly', async () => {
  const botStatuses = [
    {
      company_id: 'company-a',
      bot_instance_id: 'inst-a',
      internal_host: 'bot_tenant_a',
      internal_port: 3010,
      enabled: true,
      health: 'healthy',
      readiness: 'ready',
      last_heartbeat_at: new Date().toISOString(),
      stale: false,
    },
    {
      company_id: 'company-b',
      bot_instance_id: 'inst-b',
      internal_host: 'bot_tenant_b',
      internal_port: 3011,
      enabled: false, // disabled
      health: 'unhealthy',
      readiness: 'not_ready',
      last_heartbeat_at: new Date(Date.now() - 70000).toISOString(), // stale
      stale: true,
    }
  ];

  const containers = [
    {
      Id: 'cont-a',
      Names: ['/nexus-bot-tenant-a-1'],
      Labels: {
        'nexus.company_id': 'company-a',
        'nexus.bot_instance_id': 'inst-a'
      },
      State: 'running'
    },
    {
      Id: 'cont-b',
      Names: ['/nexus-bot-tenant-b-1'],
      Labels: {
        'nexus.company_id': 'company-b',
        'nexus.bot_instance_id': 'inst-b'
      },
      State: 'exited'
    }
  ];

  const { mockPool, mockDocker } = createMocks({ botStatuses, containers });
  const service = new BotLifecycleService({ pool: mockPool, docker: mockDocker });

  const inventory = await service.getInventory();

  assert.equal(inventory.summary.total, 2);
  assert.equal(inventory.summary.running, 1);
  assert.equal(inventory.summary.stopped, 1);
  assert.equal(inventory.summary.stale, 1);
  assert.equal(inventory.summary.disabled, 1);
  assert.equal(inventory.summary.ready, 1);
  assert.equal(inventory.summary.not_ready, 1);

  assert.equal(inventory.instances.length, 2);
  assert.equal(inventory.instances[0].companyId, 'company-a');
  assert.equal(inventory.instances[0].status, 'running');
  assert.equal(inventory.instances[1].companyId, 'company-b');
  assert.equal(inventory.instances[1].status, 'exited');
});

test('getLogs returns container logs successfully', async () => {
  const botStatuses = [
    {
      company_id: 'company-a',
      bot_instance_id: 'inst-a',
      internal_host: 'bot_tenant_a',
      internal_port: 3010,
      enabled: true,
      last_heartbeat_at: new Date().toISOString()
    }
  ];

  const containers = [
    {
      Id: 'cont-123',
      Names: ['/nexus-bot-tenant-a-1'],
      Labels: {
        'nexus.company_id': 'company-a',
        'nexus.bot_instance_id': 'inst-a'
      }
    }
  ];

  const { mockPool, mockDocker } = createMocks({ botStatuses, containers });
  const service = new BotLifecycleService({ pool: mockPool, docker: mockDocker });

  const logs = await service.getLogs('company-a', 'inst-a', 250);
  assert.match(logs, /log line: tail=250/);
});
