const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const BotRuntime = require('../runtime/BotRuntime');
const {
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
