const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');

const {
  BaileysProviderAdapter,
  normalizeJid,
  isMessageMedia,
  convertMessageMediaToBaileysPayload,
} = require('../whatsapp/adapter/baileysAdapter');
const { BaileysWhatsAppChannel } = require('../whatsapp/BaileysWhatsAppChannel');
const connectionStates = require('../runtime/connectionStates');
const QRManager = require('../runtime/QRManager');
const { ConnectionStateManager } = require('../runtime/ConnectionStateManager');

test('normalizeJid correctly handles various JID formats and raw phone numbers', () => {
  assert.equal(normalizeJid('5511999999999@c.us'), '5511999999999@s.whatsapp.net');
  assert.equal(normalizeJid('5511999999999@s.whatsapp.net'), '5511999999999@s.whatsapp.net');
  assert.equal(normalizeJid('5511999999999:2@s.whatsapp.net'), '5511999999999@s.whatsapp.net');
  assert.equal(normalizeJid('120363025555555555@g.us'), '120363025555555555@g.us');
  assert.equal(normalizeJid('5511999999999'), '5511999999999@s.whatsapp.net');
  assert.equal(normalizeJid('+55 (11) 99999-9999'), '5511999999999@s.whatsapp.net');
  assert.equal(normalizeJid(''), null);
  assert.equal(normalizeJid(null), null);
});

test('isMessageMedia identifies valid media objects and rejects regular payloads', () => {
  assert.equal(isMessageMedia({ mimetype: 'image/jpeg', data: 'aGVsbG8=' }), true);
  assert.equal(isMessageMedia({ mimetype: 'application/pdf', data: Buffer.from('abc') }), true);
  assert.equal(isMessageMedia({ text: 'hello' }), false);
  assert.equal(isMessageMedia('hello'), false);
  assert.equal(isMessageMedia(null), false);
});

test('convertMessageMediaToBaileysPayload converts image, video, audio and documents', () => {
  // Image
  const imgMedia = { mimetype: 'image/png', data: 'aW1hZ2VkYXRh', filename: 'test.png' };
  const imgPayload = convertMessageMediaToBaileysPayload(imgMedia, { caption: 'Foto bonita' });
  assert.equal(Buffer.isBuffer(imgPayload.image), true);
  assert.equal(imgPayload.image.toString('utf-8'), 'imagedata');
  assert.equal(imgPayload.mimetype, 'image/png');
  assert.equal(imgPayload.caption, 'Foto bonita');

  // Video
  const vidMedia = { mimetype: 'video/mp4', data: 'dmlkZW9kYXRh' };
  const vidPayload = convertMessageMediaToBaileysPayload(vidMedia, { caption: 'Video corte', gifPlayback: true });
  assert.equal(Buffer.isBuffer(vidPayload.video), true);
  assert.equal(vidPayload.video.toString('utf-8'), 'videodata');
  assert.equal(vidPayload.mimetype, 'video/mp4');
  assert.equal(vidPayload.caption, 'Video corte');
  assert.equal(vidPayload.gifPlayback, true);

  // Audio (Voice / PTT)
  const audMedia = { mimetype: 'audio/ogg; codecs=opus', data: 'YXVkaW9kYXRh' };
  const audPayload = convertMessageMediaToBaileysPayload(audMedia, { sendAudioAsVoice: true });
  assert.equal(Buffer.isBuffer(audPayload.audio), true);
  assert.equal(audPayload.audio.toString('utf-8'), 'audiodata');
  assert.equal(audPayload.mimetype, 'audio/ogg; codecs=opus');
  assert.equal(audPayload.ptt, true);

  // Document (e.g. license.jwt)
  const docMedia = { mimetype: 'application/octet-stream', data: 'and0ZGF0YQ==', filename: 'license.jwt' };
  const docPayload = convertMessageMediaToBaileysPayload(docMedia);
  assert.equal(Buffer.isBuffer(docPayload.document), true);
  assert.equal(docPayload.document.toString('utf-8'), 'jwtdata');
  assert.equal(docPayload.mimetype, 'application/octet-stream');
  assert.equal(docPayload.fileName, 'license.jwt');
});

test('BaileysProviderAdapter - initialize() and start() delegate to channel.start()', async () => {
  let startCalls = 0;
  const mockChannel = {
    start: async () => {
      startCalls += 1;
      return { mockSocket: true };
    },
    stop: async () => {},
  };

  const adapter = new BaileysProviderAdapter({ channel: mockChannel });

  const resInit = await adapter.initialize();
  assert.deepEqual(resInit, { mockSocket: true });
  assert.equal(startCalls, 1);

  const resStart = await adapter.start();
  assert.deepEqual(resStart, { mockSocket: true });
  assert.equal(startCalls, 2);
});

test('BaileysProviderAdapter - stop() delegates to channel.stop()', async () => {
  let stopCalls = 0;
  const mockChannel = {
    start: async () => {},
    stop: async () => {
      stopCalls += 1;
      return null;
    },
  };

  const adapter = new BaileysProviderAdapter({ channel: mockChannel });
  const res = await adapter.stop();

  assert.equal(res, null);
  assert.equal(stopCalls, 1);
});

test('BaileysProviderAdapter - sendMessage() with text normalizes target and wraps text payload', async () => {
  let sent = null;
  const mockChannel = {
    sendMessage: async (target, payload) => {
      sent = { target, payload };
      return { status: 'sent', messageId: 'msg-123' };
    },
  };

  const adapter = new BaileysProviderAdapter({ channel: mockChannel });
  const result = await adapter.sendMessage('5511999999999@c.us', 'Olá mundo!');

  assert.deepEqual(result, { status: 'sent', messageId: 'msg-123' });
  assert.equal(sent.target, '5511999999999@s.whatsapp.net');
  assert.deepEqual(sent.payload, { text: 'Olá mundo!' });
});

test('BaileysProviderAdapter - sendMessage() with structured Baileys payload preserves payload intact', async () => {
  let sent = null;
  const mockChannel = {
    sendMessage: async (target, payload) => {
      sent = { target, payload };
      return { status: 'sent' };
    },
  };

  const adapter = new BaileysProviderAdapter({ channel: mockChannel });
  const customPayload = { text: 'Mensagem customizada', mentions: ['5511888888888@s.whatsapp.net'] };

  await adapter.sendMessage('5511999999999@s.whatsapp.net', customPayload);

  assert.equal(sent.target, '5511999999999@s.whatsapp.net');
  assert.deepEqual(sent.payload, customPayload);
});

test('BaileysProviderAdapter - sendMessage() with MessageMedia converts properly with options', async () => {
  let sent = null;
  const mockChannel = {
    sendMessage: async (target, payload) => {
      sent = { target, payload };
      return { status: 'sent' };
    },
  };

  const adapter = new BaileysProviderAdapter({ channel: mockChannel });

  // Simulating gallery image send from messageHandler.js
  const imageMedia = {
    mimetype: 'image/jpeg',
    data: Buffer.from('cortefoto').toString('base64'),
    filename: 'corte.jpg',
  };

  await adapter.sendMessage('5511999999999@c.us', imageMedia, { caption: 'Corte Degradê' });

  assert.equal(sent.target, '5511999999999@s.whatsapp.net');
  assert.equal(Buffer.isBuffer(sent.payload.image), true);
  assert.equal(sent.payload.image.toString('utf-8'), 'cortefoto');
  assert.equal(sent.payload.caption, 'Corte Degradê');
  assert.equal(sent.payload.mimetype, 'image/jpeg');

  // Simulating license document send from messageHandler.js
  const licenseMedia = {
    mimetype: 'application/octet-stream',
    data: Buffer.from('license-token').toString('base64'),
    filename: 'license.jwt',
  };

  await adapter.sendMessage('5511999999999@c.us', licenseMedia);

  assert.equal(sent.target, '5511999999999@s.whatsapp.net');
  assert.equal(Buffer.isBuffer(sent.payload.document), true);
  assert.equal(sent.payload.document.toString('utf-8'), 'license-token');
  assert.equal(sent.payload.fileName, 'license.jwt');
});

test('BaileysProviderAdapter - getChatById() returns chat object with working sendStateTyping()', async () => {
  let presenceUpdate = null;
  const mockSocket = {
    sendPresenceUpdate: async (type, jid) => {
      presenceUpdate = { type, jid };
    },
  };

  const mockChannel = {
    socket: mockSocket,
  };

  const adapter = new BaileysProviderAdapter({ channel: mockChannel });
  const chat = await adapter.getChatById('5511999999999@c.us');

  assert.equal(chat.id, '5511999999999@s.whatsapp.net');
  assert.equal(typeof chat.sendStateTyping, 'function');

  await chat.sendStateTyping();

  assert.deepEqual(presenceUpdate, {
    type: 'composing',
    jid: '5511999999999@s.whatsapp.net',
  });
});

test('BaileysProviderAdapter - getNumberId() queries socket.onWhatsApp and returns _serialized', async () => {
  let queriedNumbers = null;
  const mockSocket = {
    onWhatsApp: async (...numbers) => {
      queriedNumbers = numbers;
      if (numbers.includes('5511999999999')) {
        return [{ jid: '5511999999999@s.whatsapp.net', exists: true }];
      }
      return [];
    },
  };

  const mockChannel = {
    socket: mockSocket,
  };

  const adapter = new BaileysProviderAdapter({ channel: mockChannel });

  // Valid number registered on WhatsApp
  const result = await adapter.getNumberId('5511999999999');
  assert.deepEqual(result, {
    _serialized: '5511999999999@s.whatsapp.net',
    user: '5511999999999',
  });
  assert.deepEqual(queriedNumbers, ['5511999999999']);

  // Unregistered number
  const unregResult = await adapter.getNumberId('5511000000000');
  assert.equal(unregResult, null);

  // Empty number
  const emptyResult = await adapter.getNumberId('');
  assert.equal(emptyResult, null);
});

test('BaileysProviderAdapter - refreshQR() returns current QR safely without Puppeteer DOM', async () => {
  const qrManager = new QRManager();
  qrManager.setCurrentQR('mock-qr-code-data');

  const mockChannel = {
    qrManager,
  };

  const adapter = new BaileysProviderAdapter({ channel: mockChannel });
  const result = await adapter.refreshQR();

  assert.equal(result.requested, false);
  assert.equal(result.qr, 'mock-qr-code-data');
  assert.equal(result.provider, 'baileys');
});

test('BaileysProviderAdapter - EventEmitter forwards message, qr, ready, and disconnected events', async () => {
  const ev = new EventEmitter();
  const qrManager = new QRManager();
  const connectionStateManager = new ConnectionStateManager();

  const channel = new BaileysWhatsAppChannel({
    qrManager,
    connectionStateManager,
    persistConnectionStatus: async () => {},
  });

  const adapter = new BaileysProviderAdapter({ channel });

  const receivedEvents = [];
  adapter.on('qr', (qr) => receivedEvents.push({ event: 'qr', qr }));
  adapter.on('ready', () => receivedEvents.push({ event: 'ready' }));
  adapter.on('auth_failure', (reason) => receivedEvents.push({ event: 'auth_failure', reason }));
  adapter.on('disconnected', (reason) => receivedEvents.push({ event: 'disconnected', reason }));
  adapter.on('message', (msg) => receivedEvents.push({ event: 'message', msg }));

  channel.registerSocketListeners({ ev });

  // 1. QR Event
  ev.emit('connection.update', { qr: 'test-qr-123' });
  assert.equal(receivedEvents.some(e => e.event === 'qr' && e.qr === 'test-qr-123'), true);

  // 2. Ready Event
  ev.emit('connection.update', { connection: 'open' });
  assert.equal(receivedEvents.some(e => e.event === 'ready'), true);

  // 3. Message Event
  ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{
      key: { id: 'm-1', remoteJid: '5511999999999@s.whatsapp.net', fromMe: false },
      message: { conversation: 'Teste de mensagem adapter' },
      messageTimestamp: 1700000000,
    }],
  });
  assert.equal(receivedEvents.some(e => e.event === 'message' && e.msg.body === 'Teste de mensagem adapter'), true);

  // 4. Disconnect Event
  ev.emit('connection.update', {
    connection: 'close',
    lastDisconnect: {
      error: {
        output: { statusCode: 440 },
        message: 'replaced',
      },
    },
  });
  assert.equal(receivedEvents.some(e => e.event === 'disconnected'), true);
});

test('BaileysProviderAdapter - deterministic error handling when socket is missing/not ready', async () => {
  const emptyChannel = new BaileysWhatsAppChannel();
  const adapter = new BaileysProviderAdapter({ channel: emptyChannel });

  // 1. sendMessage should reject deterministically
  await assert.rejects(
    async () => adapter.sendMessage('5511999999999@s.whatsapp.net', 'test'),
    (err) => err.code === 'baileys_socket_not_ready'
  );

  // 2. getChatById -> sendStateTyping should reject deterministically
  const chat = await adapter.getChatById('5511999999999@s.whatsapp.net');
  await assert.rejects(
    async () => chat.sendStateTyping(),
    (err) => err.code === 'baileys_socket_not_ready'
  );

  // 3. getNumberId should reject deterministically
  await assert.rejects(
    async () => adapter.getNumberId('5511999999999'),
    (err) => err.code === 'baileys_socket_not_ready'
  );

  // 4. Invalid recipient JID rejects deterministically
  await assert.rejects(
    async () => adapter.sendMessage('', 'test'),
    (err) => err.code === 'invalid_recipient_jid'
  );
});
