const qrcodeTerminal = require("qrcode-terminal");
const qrcodeImage = require("qrcode");
const { createWhatsAppClient } = require("./src/whatsapp/clientFactory");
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
const connectionStates = require('./src/runtime/connectionStates');
const {
  ConnectionStateManager,
  deriveReadinessFromConnectionState,
  deriveHealthFromConnectionState,
  isReadyConnectionState,
} = require('./src/runtime/ConnectionStateManager');
const RecoveryManager = require('./src/runtime/RecoveryManager');
const QRManager = require('./src/runtime/QRManager');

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

// === ESTADOS E GESTORES DE CONEXÃO ===
const connectionStateManager = new ConnectionStateManager(connectionStates.STARTING);
const qrManager = new QRManager({ ttlSeconds: 60 });

// === INICIALIZAR BOT (VIA FACTORY CONTROLADA) ===
const client = createWhatsAppClient({
  provider: runtimeConfig.whatsappProvider,
  runtimeConfig,
  qrManager,
  connectionStateManager,
  persistConnectionStatus: (overrides) => persistConnectionStatus(overrides),
});

// === RUNTIME CANÔNICO DE MENSAGENS ===
let botRuntime;
let botReady = false;
let qrImageBase64Cache = null;
let heartbeatIntervalId = null;
let lastHeartbeatAt = null;
const internalPort = runtimeConfig.internalPort;

const recoveryManager = new RecoveryManager({
  client,
  connectionStateManager,
  persistConnectionStatus: (overrides) => persistConnectionStatus(overrides),
  maxAttempts: 3,
});

function buildQrPayload() {
  return {
    available: true,
    qrCode: qrManager.getCurrentQR(),
    expiresAt: qrManager.getExpiresAt()?.toISOString() || null,
    remainingSeconds: qrManager.getRemainingSeconds(),
  };
}

async function requestQrRefresh({ timeoutMs = 10000, pollMs = 250 } = {}) {
  if (connectionStateManager.getState() !== connectionStates.WAITING_QR) {
    const error = new Error('qr_refresh_not_allowed_for_current_state');
    error.statusCode = 409;
    throw error;
  }

  const currentQr = qrManager.getCurrentQR();
  if (currentQr) {
    return {
      requested: false,
      ...buildQrPayload(),
    };
  }

  // Se o client fornece refreshQR agnóstico de provider (ex: BaileysProviderAdapter)
  if (typeof client.refreshQR === 'function') {
    const refreshResult = await client.refreshQR({ timeoutMs });
    return {
      requested: Boolean(refreshResult?.requested),
      provider: refreshResult?.provider || 'baileys',
      ...buildQrPayload(),
    };
  }

  if (!client?.pupPage) {
    const error = new Error('client_page_not_ready');
    error.statusCode = 503;
    throw error;
  }

  const refreshTriggered = await client.pupPage.evaluate(() => {
    try {
      const cmd = window.Store?.Cmd || window.AuthStore?.Cmd || window.require?.('WAWebCmd')?.Cmd;
      if (!cmd?.refreshQR) {
        return false;
      }
      cmd.refreshQR();
      return true;
    } catch (error) {
      return false;
    }
  });

  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const qrCode = qrManager.getCurrentQR();
    if (qrCode) {
      return {
        requested: refreshTriggered,
        ...buildQrPayload(),
      };
    }

    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }

  return {
    requested: refreshTriggered,
    available: false,
    pending: true,
    reason: refreshTriggered
      ? 'qr_refresh_requested_waiting_event'
      : 'qr_refresh_command_unavailable_waiting_automatic_event',
  };
}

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

function getConnectionStateSnapshot(overrides = {}) {
  const connectionState = connectionStateManager.getState();
  const since = connectionStateManager.getSince();
  const readiness = deriveReadinessFromConnectionState(connectionState);

  return {
    status: 'online',
    connected: isReadyConnectionState(connectionState),
    connectionState,
    since,
    readiness,
    qrRequired: connectionState === connectionStates.WAITING_QR,
    health: deriveHealthFromConnectionState(connectionState),
    lastHeartbeatAt,
    ...overrides,
  };
}

async function persistConnectionStatus(overrides = {}) {
  const snapshot = getConnectionStateSnapshot(overrides);
  const heartbeatAt = overrides.lastHeartbeatAt || new Date();

  const recAttempts = overrides.recoveryAttempts !== undefined ? overrides.recoveryAttempts : (recoveryManager ? recoveryManager.getAttempts() : 0);
  const recLast = overrides.lastRecoveryAt !== undefined ? overrides.lastRecoveryAt : (recoveryManager ? recoveryManager.getLastRecoveryAt() : null);
  const recCorrupted = overrides.sessionCorrupted !== undefined ? overrides.sessionCorrupted : (recoveryManager ? recoveryManager.isSessionCorrupted() : false);

  await db.updateBotStatus(snapshot.status, null, {
    ...buildRuntimeStatusPayload(),
    qrRequired: snapshot.qrRequired,
    health: snapshot.health,
    connectionState: snapshot.connectionState,
    stateChangedAt: snapshot.since,
    lastHeartbeatAt: heartbeatAt,
    recoveryAttempts: recAttempts,
    lastRecoveryAt: recLast,
    sessionCorrupted: recCorrupted,
  });

  lastHeartbeatAt = heartbeatAt;
}

async function transitionConnectionState(state, overrides = {}) {
  connectionStateManager.setState(state);
  botReady = isReadyConnectionState(connectionStateManager.getState());

  if (overrides.persist === false) {
    return;
  }

  await persistConnectionStatus(overrides);
}

function startHeartbeatLoop() {
  if (heartbeatIntervalId) return;

  heartbeatIntervalId = setInterval(async () => {
    try {
      await persistConnectionStatus();
      console.log(`[HEARTBEAT] Ping updated for ${runtimeConfig.botInstanceId} (${connectionStateManager.getState()})`);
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
    if (recoveryManager) {
      recoveryManager.resetRecoveryState();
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
  if (req.method === 'GET' && req.url === '/internal/bot/state') {
    const snapshot = getConnectionStateSnapshot();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      companyId: runtimeConfig.companyId,
      botInstanceId: runtimeConfig.botInstanceId,
      connectionState: snapshot.connectionState,
      since: snapshot.since.toISOString(),
      readiness: snapshot.readiness,
    }));
    return;
  }

  if (req.method === 'GET' && req.url === '/internal/bot/qr') {
    const apiKey = req.headers['x-internal-api-key'] || req.headers['x-api-key'];
    const expectedApiKey = runtimeConfig.internalApiKey;
    if (!apiKey || apiKey !== expectedApiKey) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    const qrCode = qrManager.getCurrentQR();
    if (qrCode) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(buildQrPayload()));
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        available: false,
      }));
    }
    return;
  }

  if (req.method === 'POST' && req.url === '/internal/bot/qr/refresh') {
    const apiKey = req.headers['x-internal-api-key'] || req.headers['x-api-key'];
    const expectedApiKey = runtimeConfig.internalApiKey;
    if (!apiKey || apiKey !== expectedApiKey) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    requestQrRefresh()
      .then((payload) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      })
      .catch((error) => {
        res.writeHead(error.statusCode || 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: error.message || 'failed_to_refresh_qr',
        }));
      });
    return;
  }

  if (req.method === 'GET' && req.url === '/health') {
    const snapshot = getConnectionStateSnapshot();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      status: snapshot.status,
      connected: snapshot.connected,
      connectionState: snapshot.connectionState,
      qrRequired: snapshot.qrRequired,
      lastHeartbeatAt: snapshot.lastHeartbeatAt ? snapshot.lastHeartbeatAt.toISOString() : null,
      readiness: snapshot.readiness,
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
  console.log("📲 Escaneie o QR Code:");
  qrcodeTerminal.generate(qr, { small: true });
  
  // Gera imagem Base64 e salva em memória no qrManager
  try {
    const qrImageBase64 = await qrcodeImage.toDataURL(qr, {
      width: 800,
      margin: 2,
      color: {
        dark: '#000000',
        light: '#FFFFFF'
      }
    });
    qrManager.setCurrentQR(qrImageBase64);
    await transitionConnectionState(connectionStates.WAITING_QR);
  } catch (err) {
    console.error('Erro ao gerar imagem QR:', err);
  }
});

client.on("ready", async () => {
  qrManager.clearQR();
  recoveryManager.resetRecoveryState();
  await transitionConnectionState(connectionStates.READY);
  console.log(`✅ ${CONFIGS.company?.empresa?.nome || 'Bot'} - Online!`);
});

client.on("auth_failure", async (message) => {
    qrManager.clearQR();
    console.error("❌ Falha de autenticação do WhatsApp!", message || 'auth_failure');
    await recoveryManager.handleFailure('auth_failure');
});

client.on("disconnected", async (reason) => {
    qrManager.clearQR();
    console.log("❌ Bot desconectado!");
    if (reason) {
      console.log('[BOT] Motivo da desconexão:', reason);
    }
    await recoveryManager.handleFailure('disconnected');
});

// === INICIALIZAÇÃO ===
(async () => {
  console.log('🚀 Iniciando bot...');
  await fs.ensureDir(runtimeConfig.sessionPath);
  await transitionConnectionState(connectionStates.STARTING, { qrCode: null });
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

  // === LIMPEZA DE LOCKS DO CHROMIUM (SOMENTE WWEBJS) ===
  if (runtimeConfig.whatsappProvider === 'wwebjs') {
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
  }

  console.log('🔌 Conectando ao WhatsApp (isso pode demorar)...');
  client.initialize().catch(async (err) => {
    console.error('❌ Erro na inicialização do cliente:', err);
    await recoveryManager.handleFailure('initialize_error');
  });
  console.log('⌛ Aguardando eventos do WhatsApp...');
})();
