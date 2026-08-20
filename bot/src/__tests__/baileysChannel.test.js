const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');

const { BaileysWhatsAppChannel } = require('../whatsapp/BaileysWhatsAppChannel');
const QRManager = require('../runtime/QRManager');
const { ConnectionStateManager } = require('../runtime/ConnectionStateManager');
const connectionStates = require('../runtime/connectionStates');
const { BaileysAuthStore } = require('../whatsapp/baileysAuthStore');

test('BaileysWhatsAppChannel maps QR and open states into Nexus runtime states', async () => {
  const ev = new EventEmitter();
  const qrManager = new QRManager();
  const connectionStateManager = new ConnectionStateManager();
  const channel = new BaileysWhatsAppChannel({
    qrManager,
    connectionStateManager,
    persistConnectionStatus: async () => {},
  });

  channel.registerSocketListeners({ ev });

  ev.emit('connection.update', { qr: 'abc123' });
  assert.equal(qrManager.getCurrentQR(), 'abc123');
  assert.equal(connectionStateManager.getState(), connectionStates.WAITING_QR);

  ev.emit('connection.update', { connection: 'open' });
  assert.equal(connectionStateManager.getState(), connectionStates.READY);
});

test('BaileysWhatsAppChannel normalizes messages for the Nexus pipeline', async () => {
  const ev = new EventEmitter();
  const seenMessages = [];

  const channel = new BaileysWhatsAppChannel({
    onMessage: (msg) => seenMessages.push(msg),
  });

  channel.registerSocketListeners({ ev });
  ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{
      key: { id: 'msg-1', remoteJid: '5511999999999@s.whatsapp.net', fromMe: false },
      message: { conversation: 'Olá nexus' },
      messageTimestamp: 1700000000,
    }],
  });

  assert.equal(seenMessages.length, 1);
  assert.equal(seenMessages[0].from, '5511999999999@s.whatsapp.net');
  assert.equal(seenMessages[0].body, 'Olá nexus');
  assert.equal(seenMessages[0].fromMe, false);
  assert.equal(seenMessages[0].messageId, 'msg-1');
});

test('BaileysWhatsAppChannel sends text payloads through the underlying socket', async () => {
  let sent = null;
  const socket = {
    ev: new EventEmitter(),
    sendMessage: async (jid, payload) => {
      sent = { jid, payload };
      return { ok: true };
    },
  };

  const channel = new BaileysWhatsAppChannel();
  channel.socket = socket;
  channel.status = 'connected';

  const result = await channel.sendMessage('5511999999999@s.whatsapp.net', { text: 'hello' });

  assert.deepEqual(result, { ok: true });
  assert.equal(sent.jid, '5511999999999@s.whatsapp.net');
  assert.equal(sent.payload.text, 'hello');
});

test('BaileysWhatsAppChannel maps disconnect reason to auth_failure when logged out', async () => {
  const ev = new EventEmitter();
  const connectionStateManager = new ConnectionStateManager();
  const channel = new BaileysWhatsAppChannel({
    connectionStateManager,
    persistConnectionStatus: async () => {},
  });

  channel.registerSocketListeners({ ev });
  ev.emit('connection.update', {
    connection: 'close',
    lastDisconnect: {
      error: {
        output: { statusCode: 401 },
        message: 'logged out',
      },
    },
  });

  assert.equal(connectionStateManager.getState(), connectionStates.AUTH_FAILURE);
});

test('BaileysAuthStore keeps tenant and bot instance isolated by default', async () => {
  const store = new BaileysAuthStore({
    env: { COMPANY_ID: 'tenant-42', BOT_INSTANCE_ID: 'bot-7' },
    runtimeDir: '/tmp/nexus-runtime',
  });

  assert.match(store.getAuthDir(), /tenant-42_bot-7$/);
});
