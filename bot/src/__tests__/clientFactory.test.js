const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');

const { createWhatsAppClient, resolveProviderName } = require('../whatsapp/clientFactory');
const { BaileysProviderAdapter } = require('../whatsapp/adapter/baileysAdapter');
const { BaileysWhatsAppChannel } = require('../whatsapp/BaileysWhatsAppChannel');
const RecoveryManager = require('../runtime/RecoveryManager');
const { ConnectionStateManager } = require('../runtime/ConnectionStateManager');
const QRManager = require('../runtime/QRManager');
const connectionStates = require('../runtime/connectionStates');

test('resolveProviderName returns wwebjs by default and normalizes valid values', () => {
  assert.equal(resolveProviderName(), 'wwebjs');
  assert.equal(resolveProviderName(''), 'wwebjs');
  assert.equal(resolveProviderName(null), 'wwebjs');
  assert.equal(resolveProviderName('wwebjs'), 'wwebjs');
  assert.equal(resolveProviderName('WWEBJS'), 'wwebjs');
  assert.equal(resolveProviderName('baileys'), 'baileys');
  assert.equal(resolveProviderName('  Baileys  '), 'baileys');
});

test('resolveProviderName throws deterministic error on unsupported provider', () => {
  assert.throws(
    () => resolveProviderName('telegram'),
    (err) => err.code === 'INVALID_WHATSAPP_PROVIDER' && err.message.includes('Unsupported WhatsApp provider')
  );
  assert.throws(
    () => resolveProviderName('venom'),
    (err) => err.code === 'INVALID_WHATSAPP_PROVIDER'
  );
});

test('createWhatsAppClient returns wwebjs client by default and does not instantiate Baileys', () => {
  let wwebjsCreated = false;
  let baileysCreated = false;

  const client = createWhatsAppClient({
    wwebjsClientFactory: () => {
      wwebjsCreated = true;
      return { provider: 'mock_wwebjs', initialize: async () => {} };
    },
    baileysAdapterFactory: () => {
      baileysCreated = true;
      return { provider: 'mock_baileys' };
    },
  });

  assert.equal(wwebjsCreated, true);
  assert.equal(baileysCreated, false);
  assert.equal(client.provider, 'mock_wwebjs');
});

test('createWhatsAppClient returns wwebjs client when provider is explicitly wwebjs', () => {
  let wwebjsCreated = false;
  let baileysCreated = false;

  const client = createWhatsAppClient({
    provider: 'wwebjs',
    wwebjsClientFactory: () => {
      wwebjsCreated = true;
      return { provider: 'mock_wwebjs' };
    },
    baileysAdapterFactory: () => {
      baileysCreated = true;
      return { provider: 'mock_baileys' };
    },
  });

  assert.equal(wwebjsCreated, true);
  assert.equal(baileysCreated, false);
  assert.equal(client.provider, 'mock_wwebjs');
});

test('createWhatsAppClient returns BaileysProviderAdapter when provider is explicitly baileys and does not instantiate wwebjs', () => {
  let wwebjsCreated = false;
  let baileysCreated = false;

  const client = createWhatsAppClient({
    provider: 'baileys',
    wwebjsClientFactory: () => {
      wwebjsCreated = true;
      return { provider: 'mock_wwebjs' };
    },
    baileysAdapterFactory: () => {
      baileysCreated = true;
      return { provider: 'mock_baileys', refreshQR: async () => ({ qr: 'mock-qr' }) };
    },
  });

  assert.equal(wwebjsCreated, false);
  assert.equal(baileysCreated, true);
  assert.equal(client.provider, 'mock_baileys');
});

test('createWhatsAppClient instantiates real BaileysProviderAdapter when factory is omitted', () => {
  const qrManager = new QRManager();
  const connectionStateManager = new ConnectionStateManager();

  const client = createWhatsAppClient({
    provider: 'baileys',
    qrManager,
    connectionStateManager,
  });

  assert.equal(client instanceof BaileysProviderAdapter, true);
  assert.equal(typeof client.initialize, 'function');
  assert.equal(typeof client.start, 'function');
  assert.equal(typeof client.stop, 'function');
  assert.equal(typeof client.sendMessage, 'function');
  assert.equal(typeof client.getChatById, 'function');
  assert.equal(typeof client.getNumberId, 'function');
  assert.equal(typeof client.refreshQR, 'function');
});

test('createWhatsAppClient throws deterministic error on invalid provider', () => {
  assert.throws(
    () => createWhatsAppClient({ provider: 'invalid-provider' }),
    (err) => err.code === 'INVALID_WHATSAPP_PROVIDER'
  );
});

test('BaileysProviderAdapter refreshQR does not access or require pupPage', async () => {
  const qrManager = new QRManager();
  qrManager.setCurrentQR('baileys-qr-123');

  const channel = new BaileysWhatsAppChannel({ qrManager });
  const adapter = new BaileysProviderAdapter({ channel });

  assert.equal(adapter.pupPage, undefined);

  const refreshResult = await adapter.refreshQR();
  assert.equal(refreshResult.requested, false);
  assert.equal(refreshResult.qr, 'baileys-qr-123');
  assert.equal(refreshResult.provider, 'baileys');
});

test('RecoveryManager is fully compatible with BaileysProviderAdapter lifecycle', async () => {
  let initCalls = 0;
  const mockChannel = {
    start: async () => {
      initCalls += 1;
      return { connected: true };
    },
    stop: async () => {},
  };

  const adapter = new BaileysProviderAdapter({ channel: mockChannel });
  const connectionStateManager = new ConnectionStateManager();
  let persistedStatus = null;

  const recoveryManager = new RecoveryManager({
    client: adapter,
    connectionStateManager,
    persistConnectionStatus: async (status) => {
      persistedStatus = status;
    },
    maxAttempts: 3,
  });

  assert.equal(typeof adapter.initialize, 'function');

  // Execute recovery cycle which calls client.initialize()
  await recoveryManager.executeRecovery('test_reason');

  assert.equal(initCalls, 1);
  assert.equal(connectionStateManager.getState(), connectionStates.RECOVERING);
  assert.equal(persistedStatus.connectionState, connectionStates.RECOVERING);
});

test('Listeners are attached without duplication when using BaileysProviderAdapter', () => {
  const ev = new EventEmitter();
  const channel = new BaileysWhatsAppChannel();
  const adapter = new BaileysProviderAdapter({ channel });

  let messageEventsCount = 0;
  adapter.on('message', () => {
    messageEventsCount += 1;
  });

  channel.registerSocketListeners({ ev });

  ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{
      key: { id: 'm-100', remoteJid: '5511999999999@s.whatsapp.net', fromMe: false },
      message: { conversation: 'Single message delivery' },
      messageTimestamp: 1700000000,
    }],
  });

  assert.equal(messageEventsCount, 1);

  // Calling registerSocketListeners again should be idempotent and not add duplicate listeners
  channel.registerSocketListeners({ ev });

  ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{
      key: { id: 'm-101', remoteJid: '5511999999999@s.whatsapp.net', fromMe: false },
      message: { conversation: 'Second message' },
      messageTimestamp: 1700000001,
    }],
  });

  assert.equal(messageEventsCount, 2);
});
