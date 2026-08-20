const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const EventEmitter = require('events');

const { BaileysAuthStore } = require('../whatsapp/baileysAuthStore');
const { BaileysWhatsAppChannel } = require('../whatsapp/BaileysWhatsAppChannel');
const { BaileysProviderAdapter } = require('../whatsapp/adapter/baileysAdapter');
const { createWhatsAppClient } = require('../whatsapp/clientFactory');
const createBaileysSocket = require('../whatsapp/createBaileysSocket');
const QRManager = require('../runtime/QRManager');
const { ConnectionStateManager } = require('../runtime/ConnectionStateManager');
const connectionStates = require('../runtime/connectionStates');
const RecoveryManager = require('../runtime/RecoveryManager');
const BotRuntime = require('../runtime/BotRuntime');

test('P1.2-G — Item 1: Teste Multi-Tenant de Estresse e Concorrência de AuthStore com withFileLock e Atomic Write', async () => {
  const baseTestDir = path.join(os.tmpdir(), `nexus-multitenant-stress-${Date.now()}`);
  await fs.mkdir(baseTestDir, { recursive: true });

  const tenantCount = 5;
  const operationsPerTenant = 30;

  try {
    const tenants = Array.from({ length: tenantCount }, (_, i) => {
      const companyId = `company-${i + 1}-1111-4111-8111-111111111111`;
      const botInstanceId = `bot-instance-${i + 1}`;
      const authDir = path.join(baseTestDir, `${companyId}_${botInstanceId}`);
      const store = new BaileysAuthStore({
        authDir,
        env: { COMPANY_ID: companyId, BOT_INSTANCE_ID: botInstanceId },
      });
      return { companyId, botInstanceId, authDir, store };
    });

    // Dispara operações concorrentes massivas entre todos os tenants em paralelo
    await Promise.all(tenants.map(async (tenant, tenantIdx) => {
      for (let op = 0; op < operationsPerTenant; op++) {
        // 1. Escrita concorrente de credenciais
        const credsPayload = {
          tenantId: tenant.botInstanceId,
          iteration: op,
          noiseKey: `key-${tenantIdx}-${op}-${'x'.repeat(64)}`,
          registered: true,
          updatedAt: Date.now(),
        };
        await tenant.store.writeJsonFileAtomic('creds.json', credsPayload);

        // 2. Escrita concorrente de chaves criptográficas
        const keyPayload = {
          keyId: `app-state-sync-key-${op}`,
          data: `data-block-${tenantIdx}-${op}-${'k'.repeat(128)}`,
        };
        await tenant.store.writeJsonFileAtomic(path.join('keys', `key-${op}.json`), keyPayload);

        // 3. Leitura e validação imediata da consistência atômica
        const readCreds = await tenant.store.readJsonFile('creds.json');
        assert.ok(readCreds, 'creds.json deve ser lido sem corrupção');
        assert.equal(readCreds.tenantId, tenant.botInstanceId);

        const readKey = await tenant.store.readJsonFile(path.join('keys', `key-${op}.json`));
        assert.ok(readKey, 'chave lida deve ser válida');
        assert.equal(readKey.keyId, `app-state-sync-key-${op}`);
      }
    }));

    // Validações pós-estresse
    for (const tenant of tenants) {
      const files = await fs.readdir(tenant.authDir);
      assert.ok(files.includes('creds.json'), 'creds.json deve existir em cada tenant');

      const keyFiles = files.filter(f => f.startsWith('keys__'));
      assert.equal(keyFiles.length, operationsPerTenant, `Cada tenant deve possuir ${operationsPerTenant} chaves íntegras`);

      // Verifica ausência de arquivos temporários órfãos (.tmp)
      const orphanTmpFiles = files.filter(f => f.includes('.tmp'));
      assert.equal(orphanTmpFiles.length, 0, 'Nenhum arquivo .tmp órfão deve permanecer no diretório');
    }
  } finally {
    await fs.rm(baseTestDir, { recursive: true, force: true });
  }
});

test('P1.2-G — Item 2: Teste de Tráfego Simultâneo Multi-Tenant no Pipeline Canônico de Mensagens', async () => {
  const tenantA = {
    companyId: '11111111-1111-4111-8111-111111111111',
    botInstanceId: 'tenant-alpha',
    received: [],
    replies: [],
  };

  const tenantB = {
    companyId: '22222222-2222-4222-8222-222222222222',
    botInstanceId: 'tenant-beta',
    received: [],
    replies: [],
  };

  function setupTenantPipeline(tenantState) {
    const ev = new EventEmitter();
    const mockSocket = {
      ev,
      sendMessage: async (jid, payload) => {
        tenantState.replies.push({ jid, payload });
        return { key: { id: `reply-${Date.now()}` } };
      },
      sendPresenceUpdate: async () => {},
    };

    const channel = new BaileysWhatsAppChannel({
      createSocket: async () => mockSocket,
      env: { COMPANY_ID: tenantState.companyId, BOT_INSTANCE_ID: tenantState.botInstanceId },
    });
    const adapter = new BaileysProviderAdapter({ channel });

    const router = {
      process: async (msg) => {
        tenantState.received.push(msg);
        return { responseText: `Resposta para ${tenantState.botInstanceId}: ${msg.body}` };
      },
    };

    const runtime = new BotRuntime({
      router,
      tenant: { companyId: tenantState.companyId, botInstanceId: tenantState.botInstanceId },
    });

    adapter.on('message', async (msg) => {
      await runtime.handleIncomingMessage(msg, adapter);
    });

    return { ev, adapter, channel };
  }

  const pipelineA = setupTenantPipeline(tenantA);
  const pipelineB = setupTenantPipeline(tenantB);

  await pipelineA.adapter.initialize();
  await pipelineB.adapter.initialize();

  // Dispara rajada concorrente de 20 mensagens intercaladas entre Tenant A e Tenant B
  const burstCount = 20;
  for (let i = 0; i < burstCount; i++) {
    pipelineA.ev.emit('messages.upsert', {
      type: 'notify',
      messages: [{
        key: { id: `msg-a-${i}`, remoteJid: `551191111${i}@s.whatsapp.net`, fromMe: false },
        message: { conversation: `Mensagem A ${i}` },
        messageTimestamp: 1700000000 + i,
      }],
    });

    pipelineB.ev.emit('messages.upsert', {
      type: 'notify',
      messages: [{
        key: { id: `msg-b-${i}`, remoteJid: `552192222${i}@s.whatsapp.net`, fromMe: false },
        message: { conversation: `Mensagem B ${i}` },
        messageTimestamp: 1700000000 + i,
      }],
    });
  }

  // Aguarda processamento assíncrono do loop de eventos
  await new Promise((resolve) => setTimeout(resolve, 80));

  // Validação estrita de não-contaminação entre tenants
  assert.equal(tenantA.received.length, burstCount, 'Tenant A deve ter recebido exatamente todas as suas mensagens');
  assert.equal(tenantB.received.length, burstCount, 'Tenant B deve ter recebido exatamente todas as suas mensagens');

  assert.equal(tenantA.replies.length, burstCount, 'Tenant A deve ter enviado exatamente todas as suas respostas');
  assert.equal(tenantB.replies.length, burstCount, 'Tenant B deve ter enviado exatamente todas as suas respostas');

  // Verifica que nenhum dado do Tenant B vazou para o Tenant A
  tenantA.replies.forEach((r, idx) => {
    assert.ok(r.payload.text.includes('tenant-alpha'), 'Resposta do Tenant A deve ser exclusiva do Tenant A');
    assert.ok(r.payload.text.includes(`Mensagem A ${idx}`));
  });

  // Verifica que nenhum dado do Tenant A vazou para o Tenant B
  tenantB.replies.forEach((r, idx) => {
    assert.ok(r.payload.text.includes('tenant-beta'), 'Resposta do Tenant B deve ser exclusiva do Tenant B');
    assert.ok(r.payload.text.includes(`Mensagem B ${idx}`));
  });

  await pipelineA.adapter.stop();
  await pipelineB.adapter.stop();
});

test('P1.2-G — Item 3: Teste de Mídia Pesada — Vídeo >50 MB com Medição de Memória e Conversão de Payload', async () => {
  // Criação de buffer de vídeo de 52.4 MB (55.000.000 bytes)
  const videoSizeBytes = 55_000_000;
  const startMemory = process.memoryUsage();
  const startTime = Date.now();

  const largeVideoBuffer = Buffer.alloc(videoSizeBytes, 0x5a); // 0x5a pattern (Z)
  const base64Data = largeVideoBuffer.toString('base64');

  const mockVideoMedia = {
    mimetype: 'video/mp4',
    data: base64Data,
    filename: 'treinamento_alta_resolucao.mp4',
    filesize: videoSizeBytes,
  };

  let socketReceivedPayload = null;
  let socketReceivedJid = null;

  const mockSocket = {
    ev: new EventEmitter(),
    sendMessage: async (jid, payload) => {
      socketReceivedJid = jid;
      socketReceivedPayload = payload;
      return { key: { id: 'sent-large-video-1' }, status: 1 };
    },
  };

  const channel = new BaileysWhatsAppChannel({
    createSocket: async () => mockSocket,
  });
  const adapter = new BaileysProviderAdapter({ channel });
  await adapter.initialize();

  // Envio através do adapter Baileys
  const sendResult = await adapter.sendMessage('5511999998888@c.us', mockVideoMedia, {
    caption: 'Vídeo institucional Nexus HD (52.4MB)',
  });

  const durationMs = Date.now() - startTime;
  const endMemory = process.memoryUsage();

  // Validações
  assert.ok(sendResult, 'Envio deve ser concluído com sucesso');
  assert.equal(socketReceivedJid, '5511999998888@s.whatsapp.net');
  assert.ok(socketReceivedPayload, 'Payload Baileys deve ter sido construído');
  assert.equal(socketReceivedPayload.mimetype, 'video/mp4');
  assert.equal(socketReceivedPayload.caption, 'Vídeo institucional Nexus HD (52.4MB)');
  assert.ok(Buffer.isBuffer(socketReceivedPayload.video), 'Payload deve conter buffer de vídeo');
  assert.equal(socketReceivedPayload.video.length, videoSizeBytes, 'Tamanho do buffer de vídeo deve ser exatamente preservado');

  // Logs informativos de telemetria
  console.log(`\n[TELEMETRIA VÍDEO >50MB]`);
  console.log(`  - Tamanho: ${(videoSizeBytes / (1024 * 1024)).toFixed(2)} MB`);
  console.log(`  - Tempo de Processamento / Conversão: ${durationMs}ms`);
  console.log(`  - RSS Inicial: ${(startMemory.rss / (1024 * 1024)).toFixed(2)} MB -> Final: ${(endMemory.rss / (1024 * 1024)).toFixed(2)} MB`);
  console.log(`  - Heap Usado Inicial: ${(startMemory.heapUsed / (1024 * 1024)).toFixed(2)} MB -> Final: ${(endMemory.heapUsed / (1024 * 1024)).toFixed(2)} MB`);

  await adapter.stop();
});

test('P1.2-G — Item 4: Soak Test de Múltiplos Ciclos de Reconexão Contínua e Estabilidade de Listeners e Memória', async () => {
  const cycles = 25;
  const memorySnapshots = [];

  let socketInstancesCreated = 0;
  let socketCloseHandler = null;

  const connectionStateManager = new ConnectionStateManager(connectionStates.STARTING);

  const channel = new BaileysWhatsAppChannel({
    connectionStateManager,
    createSocket: async () => {
      socketInstancesCreated += 1;
      const ev = new EventEmitter();
      socketCloseHandler = (statusCode) => {
        ev.emit('connection.update', {
          connection: 'close',
          lastDisconnect: {
            error: { output: { statusCode } },
          },
        });
      };
      return {
        ev,
        sendMessage: async () => ({ key: { id: 'm' } }),
      };
    },
  });

  const adapter = new BaileysProviderAdapter({ channel });
  const recoveryManager = new RecoveryManager({
    client: adapter,
    connectionStateManager,
    persistConnectionStatus: async () => {},
    maxAttempts: 5,
  });

  await adapter.initialize();
  assert.equal(socketInstancesCreated, 1);

  // Executa 25 ciclos consecutivos de desconexão e recuperação
  for (let c = 1; c <= cycles; c++) {
    // 1. Simula queda transitória de conexão (ex: 503 service unavailable)
    socketCloseHandler(503);
    assert.equal(connectionStateManager.getState(), connectionStates.DISCONNECTED);

    // 2. Executa ciclo de recovery
    await recoveryManager.executeRecovery(`cycle_${c}_reconnect`);
    assert.equal(connectionStateManager.getState(), connectionStates.RECOVERING);

    // 3. Simula restabelecimento de conexão (connection: 'open')
    channel._applyConnectionState(connectionStates.READY);
    assert.equal(connectionStateManager.getState(), connectionStates.READY);
    recoveryManager.resetRecoveryState();

    if (c % 5 === 0 || c === 1 || c === cycles) {
      const mem = process.memoryUsage();
      memorySnapshots.push({
        cycle: c,
        rssMB: (mem.rss / (1024 * 1024)).toFixed(2),
        heapUsedMB: (mem.heapUsed / (1024 * 1024)).toFixed(2),
        listenerCount: adapter.listenerCount('message') + adapter.listenerCount('ready'),
      });
    }
  }

  console.log(`\n[TELEMETRIA SOAK CYCLES]`);
  memorySnapshots.forEach(snap => {
    console.log(`  - Ciclo ${snap.cycle.toString().padStart(2, ' ')}: RSS = ${snap.rssMB} MB, HeapUsed = ${snap.heapUsedMB} MB, Listeners Ativos = ${snap.listenerCount}`);
  });

  // Valida que o número de listeners não explodiu/vazou (estabilidade estrita)
  const initialListeners = memorySnapshots[0].listenerCount;
  const finalListeners = memorySnapshots[memorySnapshots.length - 1].listenerCount;
  assert.equal(finalListeners, initialListeners, 'O número de listeners deve permanecer estritamente estável ao longo de múltiplos ciclos');

  await adapter.stop();
});

test('P1.2-G — Item 5: Tratamento Gracioso de Erro de Envio de Mídia com Desconexão Súbita de Socket', async () => {
  const mockSocket = {
    ev: new EventEmitter(),
    sendMessage: async () => {
      const err = new Error('Connection closed before upload finished');
      err.output = { statusCode: 503 };
      throw err;
    },
  };

  const channel = new BaileysWhatsAppChannel({
    createSocket: async () => mockSocket,
  });
  const adapter = new BaileysProviderAdapter({ channel });
  await adapter.initialize();

  const testMedia = {
    mimetype: 'image/png',
    data: Buffer.from('img-data').toString('base64'),
    filename: 'test.png',
  };

  // Envio deve rejeitar com erro sem desestruturar o runtime
  await assert.rejects(
    async () => adapter.sendMessage('5511999991111@c.us', testMedia),
    (err) => err.message.includes('Connection closed')
  );

  await adapter.stop();
});
