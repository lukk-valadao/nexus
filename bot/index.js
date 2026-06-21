const qrcodeTerminal = require("qrcode-terminal");
const qrcodeImage = require("qrcode");
const { Client, LocalAuth } = require("whatsapp-web.js");
const ConfigLoader = require('./src/core/loader');
const MessageRouter = require('./src/app/messageRouter');
const SessionManager = require('./src/state/sessionManager');
const ConversationStateMachine = require('./src/state/stateMachine');
const PromptGuardWrapper = require('./src/ai/promptGuard');
const db = require('./src/services/DatabaseService');
const { verifyLicense } = require('./src/security/license');
const fs = require("fs-extra");
const path = require("path");
const http = require("http");
const { BotTenantContext, maskPhone } = require('./src/tenant/BotTenantContext');
const BotRuntime = require('./src/runtime/BotRuntime');
const { resolveRuntimeConfig } = require('./src/runtime/runtimeConfig');

// IRON SHELL: Verifica a validade e amarração do Hardware ANTES de seguir
// verifyLicense();

// === CARREGAR CONFIGURAÇÕES ===
const loader = new ConfigLoader();
const tenantContext = new BotTenantContext({ loader });
const runtimeConfig = resolveRuntimeConfig({ cwd: __dirname });
let CONFIGS = {};
let ACTIVE_TENANT = null;

const carregarConfigs = async () => {
  ACTIVE_TENANT = await tenantContext.create();
  console.log('🔄 Carregando configurações...', {
    companyId: ACTIVE_TENANT.companyId,
    botInstanceId: ACTIVE_TENANT.botInstanceId,
    sessionPath: runtimeConfig.sessionPath,
  });
  CONFIGS = ACTIVE_TENANT.configs || await loader.loadAll({ companyId: ACTIVE_TENANT.companyId });
  console.log('✅ Configurações carregadas!', {
    companyId: ACTIVE_TENANT.companyId,
    botInstanceId: ACTIVE_TENANT.botInstanceId,
  });
  return CONFIGS;
};

// === INICIALIZAR BOT ===
const client = new Client({
  authStrategy: new LocalAuth({
    clientId: runtimeConfig.botInstanceId,
    dataPath: runtimeConfig.sessionPath,
  }),
  puppeteer: {
    headless: true,
    protocolTimeout: 180000,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--no-zygote",
      "--disable-background-networking",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding"
    ]
  },
});

// === RUNTIME CANÔNICO DE MENSAGENS ===
let botRuntime;
let botReady = false;
let currentBotStatus = 'starting';
let qrImageBase64Cache = null;
let heartbeatIntervalId = null;
const internalPort = runtimeConfig.internalPort;

function buildRuntimeStatusPayload(overrides = {}) {
  return {
    companyId: runtimeConfig.companyId,
    botInstanceId: runtimeConfig.botInstanceId,
    runtime: runtimeConfig.runtimeName,
    sessionPath: runtimeConfig.sessionPath,
    internalPort,
    internalHost: runtimeConfig.internalHost,
    ...overrides,
  };
}

function startHeartbeatLoop() {
  if (heartbeatIntervalId) return;

  heartbeatIntervalId = setInterval(async () => {
    try {
      const isOnline = botReady;
      const status = currentBotStatus;
      const qrRequired = (status === 'waiting_qr');
      const health = isOnline ? 'healthy' : (status === 'starting' ? 'starting' : (status === 'waiting_qr' ? 'waiting_qr' : 'disconnected'));
      const readiness = isOnline ? 'ready' : 'not_ready';

      await db.updateBotStatus(status, qrImageBase64Cache, {
        ...buildRuntimeStatusPayload(),
        qrRequired,
        health,
        readiness,
      });
      console.log(`[HEARTBEAT] Ping updated for ${runtimeConfig.botInstanceId} (${status})`);
    } catch (err) {
      console.error('[HEARTBEAT] Failed to update heartbeat status:', err.message);
    }
  }, 30000);

  const stopHeartbeat = () => {
    if (heartbeatIntervalId) {
      clearInterval(heartbeatIntervalId);
      heartbeatIntervalId = null;
      console.log('[HEARTBEAT] Stopped heartbeat loop.');
    }
  };
  process.on('SIGINT', stopHeartbeat);
  process.on('SIGTERM', stopHeartbeat);
}

function normalizePhoneDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

function normalizeWhatsAppDigits(value) {
  const digits = normalizePhoneDigits(value);
  if (!digits) return '';
  if (digits.startsWith('55')) return digits;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits;
}

async function sendProfessionalNotification(payload = {}) {
  const digits = normalizeWhatsAppDigits(payload.recipient);
  if (!digits) {
    throw new Error('invalid_recipient');
  }

  if (!payload.message || typeof payload.message !== 'string') {
    throw new Error('invalid_message');
  }

  if (!botReady) {
    throw new Error('bot_not_ready');
  }

  console.log('[BOT NOTIFY] Resolving WhatsApp recipient:', {
    companyId: ACTIVE_TENANT?.companyId || null,
    botInstanceId: ACTIVE_TENANT?.botInstanceId || null,
    appointment_id: payload.appointment_id,
    professional_id: payload.professional_id,
    recipientMasked: maskPhone(payload.recipient),
    digitsMasked: maskPhone(digits),
  });

  const numberId = await client.getNumberId(digits);
  if (!numberId?._serialized) {
    const error = new Error('whatsapp_number_not_found');
    error.statusCode = 400;
    error.responseBody = {
      ok: false,
      error: 'whatsapp_number_not_found',
      message: 'Número não encontrado no WhatsApp',
      recipient: digits,
    };
    throw error;
  }

  const chatId = numberId._serialized;
  console.log('[BOT NOTIFY] Sending professional notification:', {
    companyId: ACTIVE_TENANT?.companyId || null,
    botInstanceId: ACTIVE_TENANT?.botInstanceId || null,
    appointment_id: payload.appointment_id,
    professional_id: payload.professional_id,
    recipientMasked: maskPhone(payload.recipient),
    digitsMasked: maskPhone(digits),
    chatIdMasked: maskPhone(chatId),
  });

  await client.sendMessage(chatId, payload.message);
  return { recipient: chatId, digits, delivered: true };
}

const internalServer = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      status: botReady ? 'online' : 'starting',
      connected: botReady,
      qrRequired: botReady === false,
      companyId: runtimeConfig.companyId,
      botInstanceId: runtimeConfig.botInstanceId,
      runtime: runtimeConfig.runtimeName,
      sessionPath: runtimeConfig.sessionPath,
      internalPort,
    }));
    return;
  }

  const allowedInternalPaths = new Set([
    '/internal/professional-notifications',
    '/internal/settings/cache/invalidate',
  ]);

  if (req.method !== 'POST' || !allowedInternalPaths.has(req.url)) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
    return;
  }

  const apiKey = req.headers['x-internal-api-key'] || req.headers['x-api-key'];
  const expectedApiKey = runtimeConfig.internalApiKey;
  if (!apiKey || apiKey !== expectedApiKey) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Unauthorized' }));
    return;
  }

  let rawBody = '';
  req.on('data', (chunk) => {
    rawBody += chunk;
    if (rawBody.length > 1024 * 1024) {
      req.destroy();
    }
  });

  req.on('end', async () => {
    let payload = {};
    try {
      payload = rawBody ? JSON.parse(rawBody) : {};

      if (req.url === '/internal/settings/cache/invalidate') {
        const companyId = payload?.companyId || null;
        db.invalidateSettingsCache(companyId);
        loader.clearCache(companyId);

        const activeCompanyId = CONFIGS?.__tenant?.companyId || null;
        if (!companyId || activeCompanyId === companyId) {
          CONFIGS = await loader.loadAll({ companyId: activeCompanyId || ACTIVE_TENANT?.companyId });
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, invalidated: true, companyId }));
        return;
      }

      const result = await sendProfessionalNotification(payload);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, success: true, ...result }));
    } catch (error) {
      const digits = normalizeWhatsAppDigits(payload?.recipient);
      console.error('[BOT NOTIFY] Failed to send professional notification:', {
        companyId: ACTIVE_TENANT?.companyId || null,
        botInstanceId: ACTIVE_TENANT?.botInstanceId || null,
        appointment_id: payload?.appointment_id,
        professional_id: payload?.professional_id,
        recipientMasked: maskPhone(payload?.recipient),
        digitsMasked: maskPhone(digits),
        error: error.message,
        stack: error.stack,
      });

      const statusCode = error.statusCode || 500;
      const responseBody = error.responseBody || { ok: false, error: error.message };
      res.writeHead(statusCode, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(responseBody));
    }
  });
});

client.on("message", async (msg) => {
  if (!botRuntime) return;
  await botRuntime.handleIncomingMessage(msg, client);
});

// === EVENTOS ===
client.on("qr", async (qr) => {
  botReady = false;
  currentBotStatus = 'waiting_qr';
  console.log("📲 Escaneie o QR Code:");
  qrcodeTerminal.generate(qr, { small: true });
  
  // Gera imagem Base64 e salva no banco
  try {
    const qrImageBase64 = await qrcodeImage.toDataURL(qr, {
      width: 800,
      margin: 2,
      color: {
        dark: '#000000',
        light: '#FFFFFF'
      }
    });
    qrImageBase64Cache = qrImageBase64;
    await db.updateBotStatus('waiting_qr', qrImageBase64, {
      ...buildRuntimeStatusPayload(),
      qrRequired: true,
      health: 'waiting_qr',
      readiness: 'not_ready',
    });
  } catch (err) {
    console.error('Erro ao gerar imagem QR:', err);
  }
});

client.on("ready", async () => {
  botReady = true;
  currentBotStatus = 'online';
  qrImageBase64Cache = null;
  console.log(`✅ ${CONFIGS.company?.empresa?.nome || 'Bot'} - Online!`);
  await db.updateBotStatus('online', null, {
    ...buildRuntimeStatusPayload(),
    qrRequired: false,
    health: 'healthy',
    readiness: 'ready',
  });
});

client.on("disconnected", async () => {
    botReady = false;
    currentBotStatus = 'offline';
    qrImageBase64Cache = null;
    console.log("❌ Bot desconectado!");
    await db.updateBotStatus('offline', null, {
      ...buildRuntimeStatusPayload(),
      qrRequired: false,
      health: 'disconnected',
      readiness: 'not_ready',
    });
    setTimeout(() => {
      console.log("🔁 Tentando reconectar bot após desconexão...");
      client.initialize().catch(err => {
        console.error('❌ Falha na tentativa de reconexão:', err);
      });
    }, 5000);
});

// === INICIALIZAÇÃO ===
(async () => {
  console.log('🚀 Iniciando bot...');
  await fs.ensureDir(runtimeConfig.sessionPath);
  await db.updateBotStatus('starting', null, {
    ...buildRuntimeStatusPayload(),
    qrRequired: false,
    health: 'starting',
    readiness: 'not_ready',
  });
  await carregarConfigs();
  console.log('📦 Inicializando runtime canônico do bot...', {
    companyId: runtimeConfig.companyId,
    botInstanceId: runtimeConfig.botInstanceId,
  });
  const sessionManager = new SessionManager(db, tenantContext);
  const stateMachine = new ConversationStateMachine();
  const promptGuard = new PromptGuardWrapper();
  const router = new MessageRouter(sessionManager, stateMachine, promptGuard, undefined, {
    loader,
    tenantContext,
    dbService: db,
  });
  botRuntime = new BotRuntime({
    router,
    tenant: ACTIVE_TENANT,
  });
  internalServer.listen(internalPort, () => {
    console.log(`📨 Canal interno de notificações ativo na porta ${internalPort}`);
    startHeartbeatLoop();
  });

  // === LIMPEZA DE LOCKS DO CHROMIUM ===
  console.log('🧹 Limpando travas de sessões anteriores...');
  const sessionPath = path.join(runtimeConfig.sessionPath, `session-${runtimeConfig.botInstanceId}`);
  if (fs.existsSync(sessionPath)) {
    const files = fs.readdirSync(sessionPath);
    files.forEach(file => {
      if (file.includes("Singleton")) {
        try {
          fs.removeSync(path.join(sessionPath, file));
          console.log(`   [CLEANUP] Removido: ${file}`);
        } catch (err) {
          console.warn(`   [CLEANUP] Falha ao remover ${file}:`, err.message);
        }
      }
    });
  }

  console.log('🔌 Conectando ao WhatsApp (isso pode demorar)...');
  client.initialize().catch(err => {
    console.error('❌ Erro na inicialização do cliente:', err);
    setTimeout(() => {
      console.log("🔁 Tentando inicializar novamente após erro...");
      client.initialize().catch(retryErr => {
        console.error('❌ Erro na reinicialização do cliente:', retryErr);
      });
    }, 8000);
  });
  console.log('⌛ Aguardando eventos do WhatsApp...');
})();
