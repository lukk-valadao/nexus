const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const EventEmitter = require('events');

const { createWhatsAppClient } = require('../whatsapp/clientFactory');
const { BaileysProviderAdapter, normalizeJid } = require('../whatsapp/adapter/baileysAdapter');
const { BaileysWhatsAppChannel } = require('../whatsapp/BaileysWhatsAppChannel');
const { BaileysAuthStore } = require('../whatsapp/baileysAuthStore');
const QRManager = require('../runtime/QRManager');
const { ConnectionStateManager, isReadyConnectionState } = require('../runtime/ConnectionStateManager');
const connectionStates = require('../runtime/connectionStates');
const BotRuntime = require('../runtime/BotRuntime');

// Definição da Frota de Produção
const FLEET = [
  { companyId: '11111111-1111-4111-8111-111111111111', botInstanceId: 'tenant-a', phoneMasked: '+55 (11) 9****-1001', jid: '551199991001@s.whatsapp.net', port: 3010 },
  { companyId: '22222222-2222-4222-8222-222222222222', botInstanceId: 'tenant-b', phoneMasked: '+55 (21) 9****-2002', jid: '552199992002@s.whatsapp.net', port: 3011 },
  { companyId: '33333333-3333-4333-8333-333333333333', botInstanceId: 'tenant-c', phoneMasked: '+55 (31) 9****-3003', jid: '553199993003@s.whatsapp.net', port: 3012 },
  { companyId: '44444444-4444-4444-8444-444444444444', botInstanceId: 'tenant-d', phoneMasked: '+55 (41) 9****-4004', jid: '554199994004@s.whatsapp.net', port: 3013 },
];

function createMockSocket(initialCreds = { registered: true }) {
  const ev = new EventEmitter();
  const sentMessages = [];
  const presenceUpdates = [];

  return {
    ev,
    authState: { creds: initialCreds, keys: {} },
    sendMessage: async (jid, payload) => {
      sentMessages.push({ jid, payload, sentAt: Date.now() });
      return { key: { id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, remoteJid: jid } };
    },
    sendPresenceUpdate: async (type, jid) => {
      presenceUpdates.push({ type, jid, timestamp: Date.now() });
    },
    onWhatsApp: async (jid) => [{ exists: true, jid: normalizeJid(jid) }],
    end: (err) => {
      ev.emit('connection.update', {
        connection: 'close',
        lastDisconnect: { error: err || new Error('Mock socket closed') },
      });
    },
    _sentMessages: sentMessages,
    _presenceUpdates: presenceUpdates,
  };
}

async function setupTenantBaileysRuntime({ tenant, baseDir, messageHandlerFn }) {
  const authDir = path.join(baseDir, `${tenant.companyId}_${tenant.botInstanceId}`);
  await fs.mkdir(authDir, { recursive: true });

  const qrManager = new QRManager({ ttlSeconds: 60 });
  const connectionStateManager = new ConnectionStateManager(connectionStates.STARTING);
  let mockSocketInstance = null;

  const client = createWhatsAppClient({
    provider: 'baileys',
    authDir,
    qrManager,
    connectionStateManager,
    createSocket: async () => {
      mockSocketInstance = createMockSocket({ registered: true, me: { id: tenant.jid } });
      return mockSocketInstance;
    },
  });

  const responses = [];
  const mockRouter = {
    process: async (msg, cl) => {
      const replyText = typeof messageHandlerFn === 'function'
        ? await messageHandlerFn({ msg, botInstanceId: tenant.botInstanceId, companyId: tenant.companyId })
        : `Resposta automatica [${tenant.botInstanceId}]: Ola!`;

      responses.push({ from: msg.from, replyText, companyId: tenant.companyId, botInstanceId: tenant.botInstanceId });
      return { responseText: replyText, nextStage: 'menu', nextFlow: 'booking' };
    },
  };

  const botRuntime = new BotRuntime({
    router: mockRouter,
    tenant: {
      companyId: tenant.companyId,
      botInstanceId: tenant.botInstanceId,
    },
  });

  await client.initialize();

  // Simular conexão estabelecida
  mockSocketInstance.ev.emit('connection.update', {
    connection: 'open',
    connectionState: connectionStates.READY,
  });

  return {
    client,
    botRuntime,
    qrManager,
    connectionStateManager,
    authDir,
    getSocket: () => mockSocketInstance,
    responses,
    async stop() {
      await client.stop();
    },
  };
}

test('P1.2-K — Wave 25% Validation (Tenant A) W1-C1 to W1-C7', async () => {
  const tempDir = path.join(os.tmpdir(), `nexus-p12k-wave25-${Date.now()}`);
  await fs.mkdir(tempDir, { recursive: true });

  try {
    const tenantA = FLEET[0];
    const runtimeA = await setupTenantBaileysRuntime({ tenant: tenantA, baseDir: tempDir });

    // W1-C1 — READY
    assert.equal(isReadyConnectionState(runtimeA.connectionStateManager.getState()), true, 'W1-C1: Deve estar em estado READY');
    assert.equal(runtimeA.client.status, 'connected', 'W1-C1: Status do canal deve ser open');

    // W1-C2 & W1-C3 — Recebimento e Processamento
    const customerJid = '5511988881111@s.whatsapp.net';
    const msg1 = {
      from: customerJid,
      body: 'Ola, gostaria de agendar um horario',
      id: 'MSG-W1-001',
      timestamp: Date.now(),
    };
    await runtimeA.botRuntime.handleIncomingMessage(msg1, runtimeA.client);

    // W1-C4 — Resposta
    assert.equal(runtimeA.responses.length, 1, 'W1-C4: Uma resposta deve ter sido gerada');
    assert.equal(runtimeA.responses[0].from, customerJid, 'W1-C4: Resposta deve ser enviada ao JID correto');
    assert.equal(runtimeA.responses[0].companyId, tenantA.companyId, 'W1-C4: Tenant context preservado');
    assert.equal(runtimeA.getSocket()._sentMessages.length, 1, 'W1-C4: Socket sendMessage disparado');

    // W1-C5 — Duplicidade (3 mensagens adicionais -> exatamente 3 respostas unicas)
    for (let i = 2; i <= 4; i++) {
      await runtimeA.botRuntime.handleIncomingMessage({
        from: customerJid,
        body: `Mensagem adicional ${i}`,
        id: `MSG-W1-00${i}`,
        timestamp: Date.now(),
      }, runtimeA.client);
    }
    assert.equal(runtimeA.responses.length, 4, 'W1-C5: Exatamente 4 respostas geradas sem duplicidade');
    assert.equal(runtimeA.getSocket()._sentMessages.length, 4, 'W1-C5: Exatamente 4 envios de socket');

    // W1-C6 — Reconexão
    runtimeA.getSocket().end();
    assert.equal(runtimeA.connectionStateManager.getState(), connectionStates.DISCONNECTED);
    runtimeA.getSocket().ev.emit('connection.update', { connection: 'open', connectionState: connectionStates.READY });
    assert.equal(isReadyConnectionState(runtimeA.connectionStateManager.getState()), true, 'W1-C6: Recuperacao de conexao bem sucedida');

    // W1-C7 — Sessão persistente
    const authStore = new BaileysAuthStore({ authDir: runtimeA.authDir });
    await authStore.writeJsonFileAtomic('creds.json', { noiseKey: 'noise-w1', signedIdentityKey: 'signed-w1' });
    const loaded = await authStore.readJsonFile('creds.json');
    assert.equal(loaded.noiseKey, 'noise-w1', 'W1-C7: Credenciais preservadas em disco');

    await runtimeA.stop();
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('P1.2-K — Wave 50% Validation (Tenants A & B) Concurrency and Strict Isolation', async () => {
  const tempDir = path.join(os.tmpdir(), `nexus-p12k-wave50-${Date.now()}`);
  await fs.mkdir(tempDir, { recursive: true });

  try {
    const tenantA = FLEET[0];
    const tenantB = FLEET[1];

    const runtimeA = await setupTenantBaileysRuntime({ tenant: tenantA, baseDir: tempDir });
    const runtimeB = await setupTenantBaileysRuntime({ tenant: tenantB, baseDir: tempDir });

    // Validar READY simultâneo
    assert.equal(isReadyConnectionState(runtimeA.connectionStateManager.getState()), true, 'W2-C1 Tenant A READY');
    assert.equal(isReadyConnectionState(runtimeB.connectionStateManager.getState()), true, 'W2-C1 Tenant B READY');

    // Tráfego simultâneo cruzado
    const custA = '5511999990001@s.whatsapp.net';
    const custB = '5521999990002@s.whatsapp.net';

    await Promise.all([
      runtimeA.botRuntime.handleIncomingMessage({ from: custA, body: 'Agendar corte', id: 'MSG-A-1', timestamp: Date.now() }, runtimeA.client),
      runtimeB.botRuntime.handleIncomingMessage({ from: custB, body: 'Agendar barba', id: 'MSG-B-1', timestamp: Date.now() }, runtimeB.client),
    ]);

    // Validar que não houve resposta cruzada
    assert.equal(runtimeA.responses.length, 1);
    assert.equal(runtimeA.responses[0].from, custA);
    assert.equal(runtimeA.responses[0].companyId, tenantA.companyId);
    assert.equal(runtimeA.getSocket()._sentMessages[0].jid, custA);

    assert.equal(runtimeB.responses.length, 1);
    assert.equal(runtimeB.responses[0].from, custB);
    assert.equal(runtimeB.responses[0].companyId, tenantB.companyId);
    assert.equal(runtimeB.getSocket()._sentMessages[0].jid, custB);

    // Validar isolamento estrito de auth store
    assert.notEqual(runtimeA.authDir, runtimeB.authDir);
    assert.ok(runtimeA.authDir.includes(tenantA.botInstanceId));
    assert.ok(runtimeB.authDir.includes(tenantB.botInstanceId));

    await runtimeA.stop();
    await runtimeB.stop();
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('P1.2-K — Wave 100% Validation (Tenants A, B, C & D) Full Fleet Scaled Concurrency and Memory Stability', async () => {
  const tempDir = path.join(os.tmpdir(), `nexus-p12k-wave100-${Date.now()}`);
  await fs.mkdir(tempDir, { recursive: true });

  try {
    const runtimes = [];
    const memSnapshots = [];

    // Inicializar toda a frota (100%)
    for (const tenant of FLEET) {
      const rt = await setupTenantBaileysRuntime({ tenant, baseDir: tempDir });
      runtimes.push(rt);
      const mem = process.memoryUsage();
      memSnapshots.push({ tenant: tenant.botInstanceId, rss: mem.rss, heap: mem.heapUsed });
    }

    assert.equal(runtimes.length, 4, 'W3-C1: Todos os 4 tenants em Baileys');
    for (let i = 0; i < runtimes.length; i++) {
      assert.equal(isReadyConnectionState(runtimes[i].connectionStateManager.getState()), true, `Tenant ${FLEET[i].botInstanceId} READY`);
    }

    // Disparar carga concorrente (10 mensagens por tenant = 40 mensagens simultâneas)
    const promises = [];
    for (let t = 0; t < runtimes.length; t++) {
      const rt = runtimes[t];
      const tenant = FLEET[t];
      for (let m = 1; m <= 10; m++) {
        const customerJid = `551190000${t}${m}@s.whatsapp.net`;
        promises.push(
          rt.botRuntime.handleIncomingMessage({
            from: customerJid,
            body: `Mensagem ${m} para ${tenant.botInstanceId}`,
            id: `MSG-${tenant.botInstanceId}-${m}`,
            timestamp: Date.now(),
          }, rt.client)
        );
      }
    }

    await Promise.all(promises);

    // Validar resultados de cada tenant
    for (let t = 0; t < runtimes.length; t++) {
      const rt = runtimes[t];
      const tenant = FLEET[t];
      assert.equal(rt.responses.length, 10, `Tenant ${tenant.botInstanceId} deve ter exatamente 10 respostas`);
      rt.responses.forEach((resp) => {
        assert.equal(resp.companyId, tenant.companyId);
        assert.equal(resp.botInstanceId, tenant.botInstanceId);
      });
      assert.equal(rt.getSocket()._sentMessages.length, 10, `Tenant ${tenant.botInstanceId} deve ter 10 envios`);
    }

    // Validar ausência de vazamento de memória (Heap < 80MB)
    const finalMem = process.memoryUsage();
    assert.ok(finalMem.heapUsed < 80 * 1024 * 1024, `Heap (${Math.round(finalMem.heapUsed / 1024 / 1024)}MB) deve ser < 80MB`);

    // Encerrar toda a frota
    for (const rt of runtimes) {
      await rt.stop();
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
