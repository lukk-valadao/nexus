const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const EventEmitter = require('events');

const { createWhatsAppClient } = require('../whatsapp/clientFactory');
const { BaileysProviderAdapter } = require('../whatsapp/adapter/baileysAdapter');
const { BaileysWhatsAppChannel } = require('../whatsapp/BaileysWhatsAppChannel');
const { BaileysAuthStore } = require('../whatsapp/baileysAuthStore');
const createBaileysSocket = require('../whatsapp/createBaileysSocket');
const QRManager = require('../runtime/QRManager');
const { ConnectionStateManager } = require('../runtime/ConnectionStateManager');
const connectionStates = require('../runtime/connectionStates');
const RecoveryManager = require('../runtime/RecoveryManager');
const BotRuntime = require('../runtime/BotRuntime');

test('P1.2-H — E2E-01/02/03: Fluxo Completo de Recebimento, Processamento e Resposta sem Duplicidade', async () => {
  const ev = new EventEmitter();
  const sentMessages = [];
  const processedIncoming = [];

  const mockSocket = {
    ev,
    sendMessage: async (jid, payload) => {
      sentMessages.push({ jid, payload, timestamp: Date.now() });
      return { key: { id: `resp-${Date.now()}` } };
    },
    sendPresenceUpdate: async () => {},
  };

  const channel = new BaileysWhatsAppChannel({
    createSocket: async () => mockSocket,
    env: { COMPANY_ID: '11111111-1111-4111-8111-111111111111', BOT_INSTANCE_ID: 'staging-bot-1' },
  });
  const adapter = new BaileysProviderAdapter({ channel });

  const router = {
    process: async (msg) => {
      processedIncoming.push(msg);
      return { responseText: `Olá! Bem-vindo ao Nexus Staging. Você disse: "${msg.body}"` };
    },
  };

  const runtime = new BotRuntime({
    router,
    tenant: { companyId: '11111111-1111-4111-8111-111111111111', botInstanceId: 'staging-bot-1' },
  });

  adapter.on('message', async (msg) => {
    await runtime.handleIncomingMessage(msg, adapter);
  });

  await adapter.initialize();

  // Simula recebimento de mensagem real do WhatsApp
  const clientJid = '5511999887766@s.whatsapp.net';
  const testMessage = {
    key: { id: 'msg-e2e-100', remoteJid: clientJid, fromMe: false },
    message: { conversation: 'Quais os horários disponíveis amanhã?' },
    messageTimestamp: 1700000000,
  };

  ev.emit('messages.upsert', {
    type: 'notify',
    messages: [testMessage],
  });

  // Aguarda resolução no loop assíncrono
  await new Promise((resolve) => setTimeout(resolve, 50));

  // Validações E2E: Exatamente 1 entrada -> 1 processamento -> 1 resposta
  assert.equal(processedIncoming.length, 1, 'Exatamente uma mensagem deve ter sido processada');
  assert.equal(processedIncoming[0].from, clientJid);
  assert.equal(processedIncoming[0].body, 'Quais os horários disponíveis amanhã?');

  assert.equal(sentMessages.length, 1, 'Exatamente uma resposta deve ter sido enviada');
  assert.equal(sentMessages[0].jid, clientJid);
  assert.equal(sentMessages[0].payload.text, 'Olá! Bem-vindo ao Nexus Staging. Você disse: "Quais os horários disponíveis amanhã?"');

  await adapter.stop();
});

test('P1.2-H — E2E-04: Fluxo de Negócio Representativo (Menu e Transição de Estágio)', async () => {
  const ev = new EventEmitter();
  const sentMessages = [];

  const mockSocket = {
    ev,
    sendMessage: async (jid, payload) => {
      sentMessages.push({ jid, payload });
      return { key: { id: `m-${Date.now()}` } };
    },
    sendPresenceUpdate: async () => {},
  };

  const channel = new BaileysWhatsAppChannel({
    createSocket: async () => mockSocket,
  });
  const adapter = new BaileysProviderAdapter({ channel });

  const router = {
    process: async (msg) => {
      if (msg.body === '1') {
        return { responseText: '📅 Opção 1: Selecione o serviço desejado: [1] Corte [2] Barba [3] Combo' };
      }
      return { responseText: '👋 Bem-vindo! Digite 1 para agendar ou 2 para falar com atendente.' };
    },
  };

  const runtime = new BotRuntime({
    router,
    tenant: { companyId: '11111111-1111-4111-8111-111111111111', botInstanceId: 'staging-bot-1' },
  });

  adapter.on('message', async (msg) => {
    await runtime.handleIncomingMessage(msg, adapter);
  });

  await adapter.initialize();

  const userJid = '5511988776655@s.whatsapp.net';

  // Passo 1: Mensagem inicial
  ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{
      key: { id: 'step-1', remoteJid: userJid, fromMe: false },
      message: { conversation: 'Olá' },
      messageTimestamp: 1700000001,
    }],
  });

  await new Promise((r) => setTimeout(r, 40));
  assert.equal(sentMessages.length, 1);
  assert.ok(sentMessages[0].payload.text.includes('Bem-vindo! Digite 1'));

  // Passo 2: Seleção de opção
  ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{
      key: { id: 'step-2', remoteJid: userJid, fromMe: false },
      message: { conversation: '1' },
      messageTimestamp: 1700000002,
    }],
  });

  await new Promise((r) => setTimeout(r, 40));
  assert.equal(sentMessages.length, 2);
  assert.ok(sentMessages[1].payload.text.includes('Selecione o serviço desejado'));

  await adapter.stop();
});

test('P1.2-H — E2E-05: Teste de Mídia no Staging (Envio de Imagem com Legenda)', async () => {
  let sentMedia = null;

  const mockSocket = {
    ev: new EventEmitter(),
    sendMessage: async (jid, payload) => {
      sentMedia = { jid, payload };
      return { key: { id: 'media-1' } };
    },
  };

  const channel = new BaileysWhatsAppChannel({
    createSocket: async () => mockSocket,
  });
  const adapter = new BaileysProviderAdapter({ channel });
  await adapter.initialize();

  const imageBuffer = Buffer.from('fake-jpeg-binary-stream-for-staging-test');
  const mediaObject = {
    mimetype: 'image/jpeg',
    data: imageBuffer.toString('base64'),
    filename: 'catalogo_cortes.jpg',
  };

  await adapter.sendMessage('5511999990001@c.us', mediaObject, { caption: 'Catálogo de Cortes 2026' });

  assert.ok(sentMedia);
  assert.equal(sentMedia.jid, '5511999990001@s.whatsapp.net');
  assert.equal(sentMedia.payload.mimetype, 'image/jpeg');
  assert.equal(sentMedia.payload.caption, 'Catálogo de Cortes 2026');
  assert.ok(Buffer.isBuffer(sentMedia.payload.image));
  assert.equal(sentMedia.payload.image.toString('utf-8'), 'fake-jpeg-binary-stream-for-staging-test');

  await adapter.stop();
});

test('P1.2-H — E2E-06: Persistência em Staging, Shutdown e Restart sem Solicitação de Novo QR', async () => {
  const stagingAuthDir = path.join(os.tmpdir(), `nexus-staging-e2e-persist-${Date.now()}`);
  await fs.mkdir(stagingAuthDir, { recursive: true });

  try {
    const qrManager1 = new QRManager({ ttlSeconds: 60 });
    const connectionStateManager1 = new ConnectionStateManager(connectionStates.STARTING);

    // 1. Primeira inicialização (Gera credenciais iniciais)
    const client1 = createWhatsAppClient({
      provider: 'baileys',
      authDir: stagingAuthDir,
      qrManager: qrManager1,
      connectionStateManager: connectionStateManager1,
      socketOptions: {
        logger: createBaileysSocket.createSilentBaileysLogger(),
      },
    });

    await client1.initialize();

    // Simula autenticação completa e escrita das credenciais no disco
    const authStore1 = client1.channel.resolveAuthStore();
    const stagingCreds = {
      me: { id: '5511999991234:5@s.whatsapp.net', name: 'BarbaBot Staging' },
      registered: true,
      accountSyncCounter: 1,
    };
    await authStore1.writeJsonFileAtomic('creds.json', stagingCreds);

    // Desliga o processo do bot de forma controlada
    await client1.stop();

    // 2. Restart do componente em Staging (Segunda inicialização)
    const qrManager2 = new QRManager({ ttlSeconds: 60 });
    const connectionStateManager2 = new ConnectionStateManager(connectionStates.STARTING);

    let qrRequestedOnRestart = false;
    qrManager2.setCurrentQR = () => {
      qrRequestedOnRestart = true;
    };

    const client2 = createWhatsAppClient({
      provider: 'baileys',
      authDir: stagingAuthDir,
      qrManager: qrManager2,
      connectionStateManager: connectionStateManager2,
      socketOptions: {
        logger: createBaileysSocket.createSilentBaileysLogger(),
      },
    });

    await client2.initialize();

    // Valida que as credenciais foram restauradas e nenhum QR foi requisitado
    const authStore2 = client2.channel.resolveAuthStore();
    const restoredCreds = await authStore2.readJsonFile('creds.json');

    assert.equal(qrRequestedOnRestart, false, 'Nenhum QR Code deve ser solicitado após restart com sessão válida');
    assert.deepEqual(restoredCreds, stagingCreds, 'As credenciais devem ser exatamente restauradas do disco');
    assert.equal(restoredCreds.registered, true);

    await client2.stop();
  } finally {
    await fs.rm(stagingAuthDir, { recursive: true, force: true });
  }
});

test('P1.2-H — E2E-07: Reconexão Controlada diante de Falha Transitória de Rede', async () => {
  const ev = new EventEmitter();
  let disconnectCount = 0;
  let reconnectCount = 0;

  const connectionStateManager = new ConnectionStateManager(connectionStates.STARTING);

  const channel = new BaileysWhatsAppChannel({
    connectionStateManager,
    createSocket: async () => {
      reconnectCount += 1;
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
  assert.equal(reconnectCount, 1);

  // Simula evento de desconexão (503 Service Unavailable)
  disconnectCount += 1;
  ev.emit('connection.update', {
    connection: 'close',
    lastDisconnect: {
      error: { output: { statusCode: 503 }, message: 'Service Unavailable' },
    },
  });

  assert.equal(connectionStateManager.getState(), connectionStates.DISCONNECTED);

  // RecoveryManager executa o ciclo de recuperação
  await recoveryManager.executeRecovery('network_glitch');
  assert.equal(connectionStateManager.getState(), connectionStates.RECOVERING);

  // Conexão restabelecida
  channel._applyConnectionState(connectionStates.READY);
  assert.equal(connectionStateManager.getState(), connectionStates.READY);
  recoveryManager.resetRecoveryState();

  await adapter.stop();
});

test('P1.2-H — E2E-08: Concorrência Leve no Staging com Medição de Latência e Ausência de Respostas Cruzadas', async () => {
  const ev = new EventEmitter();
  const processedOrder = [];
  const responses = [];

  const mockSocket = {
    ev,
    sendMessage: async (jid, payload) => {
      responses.push({ jid, text: payload.text, timestamp: Date.now() });
      return { key: { id: `m-${Date.now()}` } };
    },
    sendPresenceUpdate: async () => {},
  };

  const channel = new BaileysWhatsAppChannel({
    createSocket: async () => mockSocket,
  });
  const adapter = new BaileysProviderAdapter({ channel });

  const router = {
    process: async (msg) => {
      // Simula pequena latência de processamento de negócio (ex: DB lookup)
      await new Promise((r) => setTimeout(r, 5));
      processedOrder.push(msg.messageId);
      return { responseText: `Eco: ${msg.body}` };
    },
  };

  const runtime = new BotRuntime({
    router,
    tenant: { companyId: '11111111-1111-4111-8111-111111111111', botInstanceId: 'staging-bot-1' },
  });

  adapter.on('message', async (msg) => {
    await runtime.handleIncomingMessage(msg, adapter);
  });

  await adapter.initialize();

  const messageCount = 10;
  const startTime = Date.now();

  for (let i = 0; i < messageCount; i++) {
    ev.emit('messages.upsert', {
      type: 'notify',
      messages: [{
        key: { id: `concurrent-msg-${i}`, remoteJid: `551199000${i}@s.whatsapp.net`, fromMe: false },
        message: { conversation: `Msg ${i}` },
        messageTimestamp: 1700000000 + i,
      }],
    });
  }

  // Aguarda conclusão de todas as mensagens
  await new Promise((r) => setTimeout(r, 120));
  const totalDuration = Date.now() - startTime;

  assert.equal(processedOrder.length, messageCount, 'Todas as 10 mensagens devem ter sido processadas');
  assert.equal(responses.length, messageCount, 'Todas as 10 mensagens devem ter recebido resposta');

  for (let i = 0; i < messageCount; i++) {
    const expectedJid = `551199000${i}@s.whatsapp.net`;
    const resp = responses.find((r) => r.jid === expectedJid);
    assert.ok(resp, `Resposta para ${expectedJid} deve existir`);
    assert.equal(resp.text, `Eco: Msg ${i}`, `Resposta deve corresponder exatamente à entrada`);
  }

  console.log(`\n[TELEMETRIA E2E CONCORRÊNCIA LEVE]`);
  console.log(`  - Mensagens processadas: ${messageCount}`);
  console.log(`  - Duração total: ${totalDuration}ms (Média: ${(totalDuration / messageCount).toFixed(2)}ms por mensagem)`);

  await adapter.stop();
});
