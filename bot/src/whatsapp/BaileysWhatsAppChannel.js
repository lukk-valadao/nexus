const path = require('path');
const createBaileysSocket = require('./createBaileysSocket');
const { BaileysAuthStore } = require('./baileysAuthStore');
const connectionStates = require('../runtime/connectionStates');
const QRManager = require('../runtime/QRManager');
const { ConnectionStateManager } = require('../runtime/ConnectionStateManager');

function extractMessageText(rawMessage = {}) {
  const content = rawMessage.message || {};
  return (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    content.documentMessage?.caption ||
    ''
  );
}

function normalizeTimestamp(value) {
  const ts = Number(value);
  if (!Number.isFinite(ts) || ts <= 0) return Date.now();
  return ts < 1e12 ? ts * 1000 : ts;
}

function getDisconnectStatusCode(update = {}) {
  const error = update.lastDisconnect?.error || {};
  const output = error.output || {};
  const data = error.data || {};
  return Number(output.statusCode ?? data.statusCode ?? 0) || 0;
}

function mapDisconnectToConnectionState(update = {}) {
  const statusCode = getDisconnectStatusCode(update);
  const reasonText = String(update.lastDisconnect?.error?.message || update.reason || '').toLowerCase();

  if ([401, 403, 411, 500].includes(statusCode) || reasonText.includes('logged out')) {
    return { state: connectionStates.AUTH_FAILURE, reason: 'auth_failure' };
  }

  if ([440].includes(statusCode)) {
    return { state: connectionStates.DISCONNECTED, reason: 'replaced' };
  }

  if (update.connection === 'close') {
    return { state: connectionStates.DISCONNECTED, reason: 'close' };
  }

  return { state: connectionStates.RECOVERING, reason: 'reconnecting' };
}

class BaileysWhatsAppChannel {
  constructor({
    logger = console,
    env = process.env,
    runtimeDir = process.cwd(),
    authDir,
    createSocket = createBaileysSocket,
    authStoreFactory,
    socketOptions = {},
    qrManager = new QRManager(),
    connectionStateManager = new ConnectionStateManager(),
    persistConnectionStatus = null,
    onMessage = null,
    onConnectionUpdate = null,
  } = {}) {
    this.logger = logger;
    this.env = env;
    this.runtimeDir = runtimeDir;
    this.authDir = authDir || this.resolveAuthDir();
    this.createSocket = createSocket;
    this.authStoreFactory = authStoreFactory;
    this.socketOptions = socketOptions;
    this.qrManager = qrManager;
    this.connectionStateManager = connectionStateManager;
    this.persistConnectionStatus = persistConnectionStatus;
    this.onMessage = onMessage;
    this.onConnectionUpdate = onConnectionUpdate;
    this.socket = null;
    this.socketListeners = [];
    this.status = 'idle';
  }

  resolveAuthDir() {
    if (this.env.BOT_SESSION_PATH) {
      return path.resolve(this.env.BOT_SESSION_PATH);
    }
    const companyId = String(this.env.COMPANY_ID || this.env.COMPANY || 'default-company');
    const botInstanceId = String(this.env.BOT_INSTANCE_ID || this.env.BOT_ID || 'default-instance');
    return path.join(this.runtimeDir, 'data', 'baileys', `${companyId}_${botInstanceId}`);
  }

  resolveAuthStore() {
    if (this.authStore) return this.authStore;

    const authStore = typeof this.authStoreFactory === 'function'
      ? this.authStoreFactory({
          authDir: this.authDir,
          env: this.env,
          logger: this.logger,
          runtimeDir: this.runtimeDir,
        })
      : new BaileysAuthStore({
          authDir: this.authDir,
          env: this.env,
          logger: this.logger,
          runtimeDir: this.runtimeDir,
        });

    this.authStore = authStore;
    return authStore;
  }

  async prepareInfrastructure() {
    if (this.authStore) {
      await this.authStore.prepareDirectory();
      return this.authStore;
    }
    const authStore = this.resolveAuthStore();
    await authStore.prepareDirectory();
    return authStore;
  }

  _applyConnectionState(nextState, meta = {}) {
    if (this.connectionStateManager) {
      this.connectionStateManager.setState(nextState);
    }

    if (typeof this.persistConnectionStatus === 'function') {
      this.persistConnectionStatus({
        connectionState: nextState,
        ...meta,
      });
    }

    if (typeof this.onConnectionUpdate === 'function') {
      this.onConnectionUpdate({
        connectionState: nextState,
        ...meta,
      });
    }
  }

  normalizeMessage(rawMessage = {}, upsertType = 'notify') {
    if (!rawMessage || !rawMessage.key) return null;

    const messageId = rawMessage.key?.id || null;
    const remoteJid = rawMessage.key?.remoteJid || null;
    const participant = rawMessage.key?.participant || null;
    const fromMe = Boolean(rawMessage.key?.fromMe);
    const text = extractMessageText(rawMessage);

    if (!messageId || !remoteJid) {
      return null;
    }

    return {
      messageId,
      from: remoteJid,
      sender: participant || remoteJid,
      chat: remoteJid,
      body: text,
      text,
      fromMe,
      isGroup: typeof remoteJid === 'string' && remoteJid.endsWith('@g.us'),
      timestamp: normalizeTimestamp(rawMessage.messageTimestamp || Date.now()),
      type: upsertType,
      raw: rawMessage,
      metadata: {
        participant,
        remoteJid,
        upsertType,
      },
    };
  }

  registerSocketListeners(socket) {
    if (!socket?.ev || typeof socket.ev.on !== 'function') {
      throw new Error('invalid_baileys_socket');
    }

    if (this._currentListeningSocket && this._currentListeningSocket !== socket) {
      this.detachSocketListeners(this._currentListeningSocket);
    } else if (this.socketListeners.length > 0 && this._currentListeningSocket === socket) {
      return;
    }

    const onMessageListener = async (payload = {}) => {
      const messages = Array.isArray(payload.messages) ? payload.messages : [];
      for (const rawMessage of messages) {
        const normalized = this.normalizeMessage(rawMessage, payload.type || 'notify');
        if (!normalized) continue;
        if (typeof this.onMessage === 'function') {
          await this.onMessage(normalized, this.socket);
        }
      }
    };

    const onConnectionListener = async (update = {}) => {
      if (update.qr) {
        this.qrManager.setCurrentQR(update.qr);
        this.status = 'waiting_qr';
        this._applyConnectionState(connectionStates.WAITING_QR, {
          reason: 'qr_received',
          qr: update.qr,
        });
        return;
      }

      if (update.connection === 'open') {
        this.qrManager.clearQR();
        this.status = 'connected';
        this._applyConnectionState(connectionStates.READY, {
          reason: 'open',
        });
        return;
      }

      if (update.connection === 'connecting') {
        this.status = 'connecting';
        this._applyConnectionState(connectionStates.STARTING, {
          reason: 'connecting',
        });
        return;
      }

      if (update.connection === 'close') {
        const next = mapDisconnectToConnectionState(update);
        if (this.socket === socket) {
          this.socket = null;
        }
        this.qrManager.clearQR();
        this.status = next.state;
        this._applyConnectionState(next.state, {
          reason: next.reason,
          statusCode: getDisconnectStatusCode(update),
        });
        return;
      }

      if (update.connection) {
        this.status = update.connection;
      }
    };

    socket.ev.on('messages.upsert', onMessageListener);
    socket.ev.on('connection.update', onConnectionListener);

    this._currentListeningSocket = socket;
    this.socketListeners = [
      { eventName: 'messages.upsert', listener: onMessageListener },
      { eventName: 'connection.update', listener: onConnectionListener },
    ];
  }

  detachSocketListeners(socket = this._currentListeningSocket) {
    const targetSocket = socket || this._currentListeningSocket;
    if (!targetSocket?.ev || this.socketListeners.length === 0) {
      this.socketListeners = [];
      this._currentListeningSocket = null;
      return;
    }

    for (const { eventName, listener } of this.socketListeners) {
      if (typeof targetSocket.ev.off === 'function') {
        targetSocket.ev.off(eventName, listener);
      } else if (typeof targetSocket.ev.removeListener === 'function') {
        targetSocket.ev.removeListener(eventName, listener);
      }
    }

    this.socketListeners = [];
    if (this._currentListeningSocket === targetSocket) {
      this._currentListeningSocket = null;
    }
  }

  async start() {
    if (this.socket) return this.socket;

    this.status = 'starting';
    await this.prepareInfrastructure();

    const created = await this.createSocket({
      logger: this.logger,
      env: this.env,
      runtimeDir: this.runtimeDir,
      authDir: this.authDir,
      ...this.socketOptions,
      authStore: this.resolveAuthStore(),
    });

    this.socket = created?.socket || created;
    if (this.socket) {
      this.registerSocketListeners(this.socket);
    }

    return this.socket;
  }

  async stop() {
    if (!this.socket) return null;
    const targetSocket = this.socket;
    this.detachSocketListeners(targetSocket);
    try {
      if (typeof targetSocket.end === 'function') {
        targetSocket.end(undefined);
      } else if (typeof targetSocket.ws?.close === 'function') {
        targetSocket.ws.close();
      }
    } catch (_) {}
    this.qrManager.clearQR();
    this.status = 'stopped';
    this.socket = null;
    return null;
  }

  async sendMessage(target, payload) {
    if (!this.socket || typeof this.socket.sendMessage !== 'function') {
      const error = new Error('baileys_socket_not_ready');
      error.code = 'baileys_socket_not_ready';
      throw error;
    }

    const nextPayload = typeof payload === 'string' ? { text: payload } : { ...(payload || {}) };
    return this.socket.sendMessage(target, nextPayload);
  }
}

module.exports = { BaileysWhatsAppChannel };
module.exports.default = BaileysWhatsAppChannel;
