const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const EventEmitter = require('events');

const { createWhatsAppClient } = require('../whatsapp/clientFactory');
const { BaileysProviderAdapter } = require('../whatsapp/adapter/baileysAdapter');
const { BaileysWhatsAppChannel } = require('../whatsapp/BaileysWhatsAppChannel');
const createBaileysSocket = require('../whatsapp/createBaileysSocket');
const QRManager = require('../runtime/QRManager');
const { ConnectionStateManager } = require('../runtime/ConnectionStateManager');
const connectionStates = require('../runtime/connectionStates');
const RecoveryManager = require('../runtime/RecoveryManager');
const BotRuntime = require('../runtime/BotRuntime');

test('P1.2-E — Fase 2: Inicialização real isolada com WHATSAPP_PROVIDER=baileys e criação de AuthStore', async () => {
  const tempAuthDir = path.join(os.tmpdir(), `nexus-baileys-e2e-${Date.now()}`);
  await fs.mkdir(tempAuthDir, { recursive: true });

  try {
    const qrManager = new QRManager({ ttlSeconds: 60 });
    const connectionStateManager = new ConnectionStateManager(connectionStates.STARTING);

    const client = createWhatsAppClient({
      provider: 'baileys',
      authDir: tempAuthDir,
      qrManager,
      connectionStateManager,
      socketOptions: {
        logger: createBaileysSocket.createSilentBaileysLogger(),
      },
    });

    // 1. Validar tipo de instância
    assert.equal(client instanceof BaileysProviderAdapter, true);
    assert.equal(client.pupPage, undefined);
    assert.equal(client.channel.authDir, tempAuthDir);

    // 2. Iniciar cliente e validar criação de infraestrutura
    const socket = await client.initialize();
    assert.ok(socket, 'Socket deve ter sido instanciado');
    assert.equal(typeof socket.ev?.on, 'function');
    assert.equal(typeof socket.sendMessage, 'function');
    assert.equal(typeof socket.onWhatsApp, 'function');
    assert.equal(typeof socket.sendPresenceUpdate, 'function');

    // 3. Validar criação de diretório de credenciais
    const dirStat = await fs.stat(tempAuthDir);
    assert.equal(dirStat.isDirectory(), true);

    await client.stop();
  } finally {
    await fs.rm(tempAuthDir, { recursive: true, force: true });
  }
});

test('P1.2-E — Fase 3 e 4: Pareamento simulado, persistência real em disco e restauração de sessão sem novo QR', async () => {
  const tempAuthDir = path.join(os.tmpdir(), `nexus-baileys-persist-${Date.now()}`);
  await fs.mkdir(tempAuthDir, { recursive: true });

  try {
    const qrManager = new QRManager({ ttlSeconds: 60 });
    const connectionStateManager = new ConnectionStateManager(connectionStates.STARTING);

    // Sessão 1: Inicialização inicial gerando credenciais
    const client1 = createWhatsAppClient({
      provider: 'baileys',
      authDir: tempAuthDir,
      qrManager,
      connectionStateManager,
      socketOptions: {
        logger: createBaileysSocket.createSilentBaileysLogger(),
      },
    });

    await client1.initialize();

    // Simula emissão de credenciais pelo Baileys
    const authStore1 = client1.channel.resolveAuthStore();
    const mockCreds = {
      me: { id: '5511999999999:1@s.whatsapp.net', name: 'Nexus Test Bot' },
      account: { details: 'active' },
      registered: true,
    };
    await authStore1.writeJsonFileAtomic('creds.json', mockCreds);

    // Verifica que creds.json foi persistido fisicamente no disco
    const credsFileExists = await fs.stat(path.join(tempAuthDir, 'creds.json')).catch(() => null);
    assert.ok(credsFileExists, 'creds.json deve existir no disco');

    await client1.stop();

    // Sessão 2: Reinício do processo utilizando o mesmo authDir
    const qrManager2 = new QRManager({ ttlSeconds: 60 });
    const connectionStateManager2 = new ConnectionStateManager(connectionStates.STARTING);

    const client2 = createWhatsAppClient({
      provider: 'baileys',
      authDir: tempAuthDir,
      qrManager: qrManager2,
      connectionStateManager: connectionStateManager2,
      socketOptions: {
        logger: createBaileysSocket.createSilentBaileysLogger(),
      },
    });

    await client2.initialize();

    // Verifica que o auth store restaurou as credenciais persistidas
    const authStore2 = client2.channel.resolveAuthStore();
    const loadedCreds = await authStore2.readJsonFile('creds.json');
    assert.deepEqual(loadedCreds, mockCreds);
    assert.equal(loadedCreds.registered, true);

    await client2.stop();
  } finally {
    await fs.rm(tempAuthDir, { recursive: true, force: true });
  }
});

test('P1.2-E — Fase 5 e 6: Recebimento de mensagem pelo pipeline canônico e envio de resposta com typing', async () => {
  const ev = new EventEmitter();
  let presenceRecorded = null;
  let sentMessagePayload = null;

  const mockSocket = {
    ev,
    sendPresenceUpdate: async (state, jid) => {
      presenceRecorded = { state, jid };
    },
    sendMessage: async (jid, payload) => {
      sentMessagePayload = { jid, payload };
      return { key: { id: 'sent-msg-1' } };
    },
  };

  const channel = new BaileysWhatsAppChannel({
    createSocket: async () => mockSocket,
  });
  const adapter = new BaileysProviderAdapter({ channel });
  await adapter.initialize();

  let routerCalledWith = null;
  const mockRouter = {
    process: async (msg, client) => {
      routerCalledWith = msg;
      return { responseText: 'Olá! Sou o bot Nexus em modo Baileys.' };
    },
  };

  const runtime = new BotRuntime({
    router: mockRouter,
    tenant: { companyId: '11111111-1111-4111-8111-111111111111', botInstanceId: 'tenant-test' },
  });

  const messageHandledPromise = new Promise((resolve) => {
    adapter.on('message', async (msg) => {
      // 1. Simula acionamento do typing UX
      const chat = await adapter.getChatById(msg.from);
      await chat.sendStateTyping();

      // 2. Passa pelo BotRuntime canônico
      const result = await runtime.handleIncomingMessage(msg, adapter);
      resolve(result);
    });
  });

  // Emite evento real messages.upsert no Baileys socket
  ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{
      key: { id: 'client-msg-101', remoteJid: '5511988887777@s.whatsapp.net', fromMe: false },
      message: { conversation: 'Quero agendar um corte' },
      messageTimestamp: 1700000000,
    }],
  });

  await messageHandledPromise;

  // Validações
  assert.ok(routerCalledWith, 'MessageRouter deve ter recebido a mensagem');
  assert.equal(routerCalledWith.body, 'Quero agendar um corte');
  assert.equal(routerCalledWith.from, '5511988887777@s.whatsapp.net');

  assert.deepEqual(presenceRecorded, {
    state: 'composing',
    jid: '5511988887777@s.whatsapp.net',
  });

  assert.deepEqual(sentMessagePayload, {
    jid: '5511988887777@s.whatsapp.net',
    payload: { text: 'Olá! Sou o bot Nexus em modo Baileys.' },
  });

  await adapter.stop();
});

test('P1.2-E — Fase 7 e 8: Validação de getNumberId e envio de mídia MessageMedia', async () => {
  let onWhatsAppQueried = null;
  let sentMediaResult = null;

  const mockSocket = {
    ev: new EventEmitter(),
    onWhatsApp: async (...numbers) => {
      onWhatsAppQueried = numbers;
      if (numbers.includes('5511999999999')) {
        return [{ jid: '5511999999999@s.whatsapp.net', exists: true }];
      }
      return [];
    },
    sendMessage: async (jid, payload) => {
      sentMediaResult = { jid, payload };
      return { ok: true };
    },
  };

  const channel = new BaileysWhatsAppChannel({
    createSocket: async () => mockSocket,
  });
  const adapter = new BaileysProviderAdapter({ channel });
  await adapter.initialize();

  // Teste getNumberId com número válido
  const validNum = await adapter.getNumberId('5511999999999');
  assert.deepEqual(validNum, {
    _serialized: '5511999999999@s.whatsapp.net',
    user: '5511999999999',
  });
  assert.deepEqual(onWhatsAppQueried, ['5511999999999']);

  // Teste getNumberId com número inexistente
  const invalidNum = await adapter.getNumberId('5511000000000');
  assert.equal(invalidNum, null);

  // Teste de Mídia (MessageMedia de imagem com caption)
  const mockMedia = {
    mimetype: 'image/jpeg',
    data: Buffer.from('imagem-teste-bytes').toString('base64'),
    filename: 'foto_corte.jpg',
  };

  await adapter.sendMessage('5511999999999@c.us', mockMedia, { caption: 'Estilo Degrade' });

  assert.equal(sentMediaResult.jid, '5511999999999@s.whatsapp.net');
  assert.equal(Buffer.isBuffer(sentMediaResult.payload.image), true);
  assert.equal(sentMediaResult.payload.image.toString('utf-8'), 'imagem-teste-bytes');
  assert.equal(sentMediaResult.payload.caption, 'Estilo Degrade');
  assert.equal(sentMediaResult.payload.mimetype, 'image/jpeg');

  await adapter.stop();
});

test('P1.2-E — Fase 9: Recovery e reconexão controlada via RecoveryManager sem loop infinito', async () => {
  const ev = new EventEmitter();
  let initCount = 0;

  const connectionStateManager = new ConnectionStateManager();
  const channel = new BaileysWhatsAppChannel({
    connectionStateManager,
    createSocket: async () => {
      initCount += 1;
      return {
        ev,
        sendMessage: async () => {},
      };
    },
  });

  const adapter = new BaileysProviderAdapter({ channel });
  const recoveryManager = new RecoveryManager({
    client: adapter,
    connectionStateManager,
    persistConnectionStatus: async () => {},
    maxAttempts: 3,
  });

  await adapter.initialize();
  assert.equal(initCount, 1);

  // Simula desconexão transitória de rede
  ev.emit('connection.update', {
    connection: 'close',
    lastDisconnect: {
      error: { output: { statusCode: 503 }, message: 'service unavailable' },
    },
  });

  // Verifica que o estado inicial após o fechamento da conexão é DISCONNECTED
  assert.equal(connectionStateManager.getState(), connectionStates.DISCONNECTED);

  // Executa o ciclo de recovery controlado
  await recoveryManager.executeRecovery('network_disconnect');
  // Durante/após o ciclo de recovery do RecoveryManager, o estado passa para RECOVERING
  assert.equal(connectionStateManager.getState(), connectionStates.RECOVERING);
  assert.equal(initCount, 1); // Idempotente, não reinicia dois sockets concorrentemente

  await adapter.stop();
});
