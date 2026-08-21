const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');

const {
  BaileysProviderAdapter,
  normalizeJid,
  isMediaPayload,
  isMessageMedia,
  convertMediaToBaileysPayload,
  convertMessageMediaToBaileysPayload,
} = require('../whatsapp/adapter/baileysAdapter');
const mediaHelper = require('../whatsapp/mediaHelper');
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

test('isMediaPayload and isMessageMedia identify valid internal media and legacy media objects', () => {
  // Internal media contract
  assert.equal(isMediaPayload({ type: 'media', mimetype: 'image/jpeg', data: 'aGVsbG8=' }), true);
  assert.equal(isMediaPayload(mediaHelper.fromBase64('image/png', 'aGVsbG8=', 'photo.png')), true);

  // Legacy media structure
  assert.equal(isMessageMedia({ mimetype: 'image/jpeg', data: 'aGVsbG8=' }), true);
  assert.equal(isMessageMedia({ mimetype: 'application/pdf', data: Buffer.from('abc') }), true);

  // Rejections
  assert.equal(isMediaPayload({ text: 'hello' }), false);
  assert.equal(isMediaPayload('hello'), false);
  assert.equal(isMediaPayload(null), false);
});

test('convertMediaToBaileysPayload converts internal media objects and legacy payloads', () => {
  // Image (using internal media helper)
  const imgMedia = mediaHelper.fromBase64('image/png', 'aW1hZ2VkYXRh', 'test.png');
  const imgPayload = convertMediaToBaileysPayload(imgMedia, { caption: 'Foto bonita' });
  assert.equal(Buffer.isBuffer(imgPayload.image), true);
  assert.equal(imgPayload.image.toString('utf-8'), 'imagedata');
  assert.equal(imgPayload.mimetype, 'image/png');
  assert.equal(imgPayload.caption, 'Foto bonita');

  // Video
  const vidMedia = { type: 'media', mimetype: 'video/mp4', data: 'dmlkZW9kYXRh' };
  const vidPayload = convertMediaToBaileysPayload(vidMedia, { caption: 'Video corte', gifPlayback: true });
  assert.equal(Buffer.isBuffer(vidPayload.video), true);
  assert.equal(vidPayload.video.toString('utf-8'), 'videodata');
  assert.equal(vidPayload.mimetype, 'video/mp4');
  assert.equal(vidPayload.caption, 'Video corte');
  assert.equal(vidPayload.gifPlayback, true);

  // Audio (Voice / PTT)
  const audMedia = { type: 'media', mimetype: 'audio/ogg; codecs=opus', data: 'YXVkaW9kYXRh' };
  const audPayload = convertMediaToBaileysPayload(audMedia, { sendAudioAsVoice: true });
  assert.equal(Buffer.isBuffer(audPayload.audio), true);
  assert.equal(audPayload.audio.toString('utf-8'), 'audiodata');
  assert.equal(audPayload.mimetype, 'audio/ogg; codecs=opus');
  assert.equal(audPayload.ptt, true);

  // Document (e.g. license.jwt via mediaHelper.fromBase64)
  const docMedia = mediaHelper.fromBase64('application/octet-stream', 'and0ZGF0YQ==', 'license.jwt');
  const docPayload = convertMediaToBaileysPayload(docMedia);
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

test('BaileysProviderAdapter - sendMessage() with mediaHelper internal media objects converts properly with options', async () => {
  let sent = null;
  const mockChannel = {
    sendMessage: async (target, payload) => {
      sent = { target, payload };
      return { status: 'sent' };
    },
  };

  const adapter = new BaileysProviderAdapter({ channel: mockChannel });

  // Simulating gallery image created via mediaHelper.fromBase64
  const imageMedia = mediaHelper.fromBase64('image/jpeg', Buffer.from('cortefoto').toString('base64'), 'corte.jpg');

  await adapter.sendMessage('5511999999999@c.us', imageMedia, { caption: 'Corte Degradê' });

  assert.equal(sent.target, '5511999999999@s.whatsapp.net');
  assert.equal(Buffer.isBuffer(sent.payload.image), true);
  assert.equal(sent.payload.image.toString('utf-8'), 'cortefoto');
  assert.equal(sent.payload.caption, 'Corte Degradê');
  assert.equal(sent.payload.mimetype, 'image/jpeg');

  // Simulating license document created via mediaHelper.fromBase64
  const licenseMedia = mediaHelper.fromBase64('application/octet-stream', Buffer.from('license-token').toString('base64'), 'license.jwt');

  await adapter.sendMessage('5511999999999@c.us', licenseMedia);

  assert.equal(sent.target, '5511999999999@s.whatsapp.net');
  assert.equal(Buffer.isBuffer(sent.payload.document), true);
  assert.equal(sent.payload.document.toString('utf-8'), 'license-token');
  assert.equal(sent.payload.fileName, 'license.jwt');
});

test('BaileysProviderAdapter - sendMessage() with legacy media payload converts properly with options', async () => {
  let sent = null;
  const mockChannel = {
    sendMessage: async (target, payload) => {
      sent = { target, payload };
      return { status: 'sent' };
    },
  };

  const adapter = new BaileysProviderAdapter({ channel: mockChannel });

  // Simulating legacy media structure
  const legacyMedia = {
    mimetype: 'image/jpeg',
    data: Buffer.from('cortefoto-legacy').toString('base64'),
    filename: 'corte-legacy.jpg',
  };

  await adapter.sendMessage('5511999999999@c.us', legacyMedia, { caption: 'Corte Legacy' });

  assert.equal(sent.target, '5511999999999@s.whatsapp.net');
  assert.equal(Buffer.isBuffer(sent.payload.image), true);
  assert.equal(sent.payload.image.toString('utf-8'), 'cortefoto-legacy');
  assert.equal(sent.payload.caption, 'Corte Legacy');
  assert.equal(sent.payload.mimetype, 'image/jpeg');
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
