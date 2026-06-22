const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const BotRuntime = require('../runtime/BotRuntime');
const {
  resolveBotInternalPort,
  resolveBotSessionPath,
  resolveRuntimeConfig,
} = require('../runtime/runtimeConfig');

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';

test('runtime canônico usa MessageRouter e não duplica com runtime legado', async () => {
  const sent = [];
  const routerCalls = [];
  let legacyCalls = 0;

  const runtime = new BotRuntime({
    router: {
      async process(msg) {
        routerCalls.push(msg.body);
        return {
          responseText: `echo:${msg.body}`,
          nextStage: 'menu',
          nextFlow: null,
        };
      },
    },
    tenant: {
      companyId: COMPANY_ID,
      botInstanceId: 'bot-primary',
    },
    legacyHandler: {
      async process() {
        legacyCalls += 1;
      },
    },
    logger: {
      info() {},
    },
  });

  await runtime.handleIncomingMessage(
    { from: '5511999990000@c.us', body: 'oi', fromMe: false },
    { sendMessage: async (_to, text) => sent.push(text) }
  );

  assert.deepEqual(routerCalls, ['oi']);
  assert.equal(legacyCalls, 0);
  assert.deepEqual(sent, ['echo:oi']);
});

test('BOT_INSTANCE_ID ausente falha cedo', async () => {
  assert.throws(
    () => resolveRuntimeConfig({
      env: {
        COMPANY_ID,
        INTERNAL_API_KEY: 'secret',
        API_BASE_URL: 'http://api:3001',
      },
      cwd: '/tmp/nexus-bot',
    }),
    /BOT_INSTANCE_ID is required/i
  );
});

test('session path é derivado por botInstanceId quando BOT_SESSION_PATH não é informado', async () => {
  const derived = resolveBotSessionPath({
    env: {},
    cwd: '/tmp/nexus-bot',
    botInstanceId: 'bot-tenant-a',
  });

  assert.equal(derived, path.resolve('/tmp/nexus-bot', '.sessions', 'bot-tenant-a'));
});

test('bot instances diferentes geram session paths diferentes', async () => {
  const pathA = resolveBotSessionPath({
    env: {},
    cwd: '/tmp/nexus-bot',
    botInstanceId: 'tenant-a',
  });
  const pathB = resolveBotSessionPath({
    env: {},
    cwd: '/tmp/nexus-bot',
    botInstanceId: 'tenant-b',
  });

  assert.notEqual(pathA, pathB);
});

test('BOT_INTERNAL_PORT inválida falha cedo', async () => {
  assert.throws(
    () => resolveBotInternalPort({ BOT_INTERNAL_PORT: '70000' }),
    /BOT_INTERNAL_PORT must be an integer/i
  );
});

test('resolveRuntimeConfig inclui runtime e porta interna válidos', async () => {
  const result = resolveRuntimeConfig({
    env: {
      COMPANY_ID,
      BOT_INSTANCE_ID: 'tenant-a',
      BOT_INTERNAL_PORT: '3011',
      INTERNAL_API_KEY: 'secret',
      API_BASE_URL: 'http://api:3001',
    },
    cwd: '/tmp/nexus-bot',
  });

  assert.equal(result.runtimeName, 'message-router');
  assert.equal(result.internalPort, 3011);
});

test('resolveRuntimeConfig resolve BOT_INTERNAL_HOST customizado', async () => {
  const result = resolveRuntimeConfig({
    env: {
      COMPANY_ID,
      BOT_INSTANCE_ID: 'tenant-a',
      BOT_INTERNAL_HOST: 'bot-host-custom',
      INTERNAL_API_KEY: 'secret',
    },
    cwd: '/tmp/nexus-bot',
  });
  assert.equal(result.internalHost, 'bot-host-custom');
});

test('resolveRuntimeConfig fallback de BOT_INTERNAL_HOST em Docker', async () => {
  const os = require('os');
  const result = resolveRuntimeConfig({
    env: {
      COMPANY_ID,
      BOT_INSTANCE_ID: 'tenant-a',
      DB_HOST: 'db', // Simula ambiente Docker
      INTERNAL_API_KEY: 'secret',
    },
    cwd: '/tmp/nexus-bot',
  });
  assert.equal(result.internalHost, os.hostname());
});

test('DatabaseService.updateBotStatus persiste os novos campos internal_host e readiness', async () => {
  const db = require('../services/DatabaseService');
  const originalQuery = db.pool.query;

  try {
    let queryExecuted = false;
    db.pool.query = async (text, params) => {
      if (text.includes('INSERT INTO bot_status')) {
        queryExecuted = true;
        // params: companyId, botInstanceId, status, qr_code, qrRequired, health, runtime, sessionPath, internalPort, internalHost, readiness, connectionState, stateChangedAt, lastHeartbeatAt
        assert.equal(params[0], COMPANY_ID);
        assert.equal(params[1], 'tenant-a');
        assert.equal(params[9], 'bot-host-custom');
        assert.equal(params[10], 'ready');
        assert.equal(params[11], 'ready');
      }
      return { rowCount: 1, rows: [] };
    };

    await db.updateBotStatus('online', null, {
      companyId: COMPANY_ID,
      botInstanceId: 'tenant-a',
      internalHost: 'bot-host-custom',
      connectionState: 'ready',
    });

    assert.equal(queryExecuted, true);
  } finally {
    db.pool.query = originalQuery;
  }
});

test('DatabaseService.updateBotStatus persiste os campos de auto-recovery', async () => {
  const db = require('../services/DatabaseService');
  const originalQuery = db.pool.query;

  try {
    let queryExecuted = false;
    const now = new Date();
    db.pool.query = async (text, params) => {
      if (text.includes('INSERT INTO bot_status')) {
        queryExecuted = true;
        // params: companyId, botInstanceId, status, qr_code, qrRequired, health, runtime, sessionPath, internalPort, internalHost, readiness, connectionState, stateChangedAt, lastHeartbeatAt, recoveryAttempts, lastRecoveryAt, sessionCorrupted
        assert.equal(params[0], COMPANY_ID);
        assert.equal(params[1], 'tenant-a');
        assert.equal(params[14], 3);
        assert.deepEqual(params[15], now);
        assert.equal(params[16], true);
      }
      return { rowCount: 1, rows: [] };
    };

    await db.updateBotStatus('online', null, {
      companyId: COMPANY_ID,
      botInstanceId: 'tenant-a',
      connectionState: 'recovering',
      recoveryAttempts: 3,
      lastRecoveryAt: now,
      sessionCorrupted: true,
    });

    assert.equal(queryExecuted, true);
  } finally {
    db.pool.query = originalQuery;
  }
});
