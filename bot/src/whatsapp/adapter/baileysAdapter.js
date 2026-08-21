const EventEmitter = require('events');
const { BaileysWhatsAppChannel } = require('../BaileysWhatsAppChannel');
const connectionStates = require('../../runtime/connectionStates');

/**
 * Normalizes phone numbers / legacy WWebJS JIDs to standard WhatsApp JIDs.
 * e.g., '551199999999@c.us' -> '551199999999@s.whatsapp.net'
 *       '12345-67890@g.us'  -> '12345-67890@g.us'
 *       '551199999999'      -> '551199999999@s.whatsapp.net'
 *
 * @param {string} target
 * @returns {string|null}
 */
function normalizeJid(target) {
  if (!target || typeof target !== 'string') return null;
  const trimmed = target.trim();
  if (!trimmed) return null;

  if (trimmed.endsWith('@g.us') || trimmed.endsWith('@s.whatsapp.net')) {
    // Strip device suffix if present (e.g. 55119999:1@s.whatsapp.net)
    if (trimmed.endsWith('@s.whatsapp.net') && trimmed.includes(':')) {
      const user = trimmed.split('@')[0].split(':')[0];
      return `${user}@s.whatsapp.net`;
    }
    return trimmed;
  }

  if (trimmed.endsWith('@c.us')) {
    const user = trimmed.replace(/@c\.us$/, '').split(':')[0];
    return `${user}@s.whatsapp.net`;
  }

  const digits = trimmed.replace(/\D/g, '');
  if (digits) {
    return `${digits}@s.whatsapp.net`;
  }

  return trimmed;
}

/**
 * Checks whether an object conforms to the internal media contract or legacy MessageMedia.
 *
 * @param {any} obj
 * @returns {boolean}
 */
function isMediaPayload(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (obj.type === 'media' && typeof obj.mimetype === 'string' && (typeof obj.data === 'string' || Buffer.isBuffer(obj.data))) {
    return true;
  }
  const hasMimetype = typeof obj.mimetype === 'string' && obj.mimetype.length > 0;
  const hasData = (typeof obj.data === 'string' && obj.data.length > 0) || Buffer.isBuffer(obj.data);
  return hasMimetype && hasData;
}

// Backward compatibility alias
const isMessageMedia = isMediaPayload;

/**
 * Converts an internal media object or legacy MessageMedia into a Baileys message content payload.
 *
 * @param {object} media - Internal media descriptor or MessageMedia instance
 * @param {object} [options={}] - Message options (caption, fileName, sendAudioAsVoice, etc.)
 * @returns {object} Baileys AnyMessageContent payload
 */
function convertMediaToBaileysPayload(media, options = {}) {
  const buffer = Buffer.isBuffer(media.data)
    ? media.data
    : Buffer.from(media.data || '', 'base64');

  const mimetype = media.mimetype || 'application/octet-stream';
  const caption = options.caption || media.caption;
  const fileName = options.fileName || options.filename || media.filename || media.fileName;

  if (mimetype.startsWith('image/')) {
    const payload = { image: buffer, mimetype };
    if (caption) payload.caption = caption;
    return payload;
  }

  if (mimetype.startsWith('video/')) {
    const payload = { video: buffer, mimetype };
    if (caption) payload.caption = caption;
    if (options.gifPlayback) payload.gifPlayback = true;
    return payload;
  }

  if (mimetype.startsWith('audio/')) {
    const payload = { audio: buffer, mimetype };
    if (options.sendAudioAsVoice || options.ptt) {
      payload.ptt = true;
    }
    return payload;
  }

  // Generic document fallback for application/*, text/*, octet-stream, etc.
  const payload = { document: buffer, mimetype };
  if (fileName) payload.fileName = fileName;
  if (caption) payload.caption = caption;
  return payload;
}

// Backward compatibility alias
const convertMessageMediaToBaileysPayload = convertMediaToBaileysPayload;

/**
 * BaileysProviderAdapter
 *
 * Encapsulates BaileysWhatsAppChannel and exposes a runtime interface compatible
 * with the legacy client (whatsapp-web.js) expected by RecoveryManager, BotRuntime,
 * messageHandler, and bot/index.js.
 */
class BaileysProviderAdapter extends EventEmitter {
  constructor({
    channel = null,
    logger = console,
    env = process.env,
    runtimeDir = process.cwd(),
    authDir,
    createSocket,
    authStoreFactory,
    socketOptions = {},
    qrManager,
    connectionStateManager,
    persistConnectionStatus,
  } = {}) {
    super();

    this.logger = logger;
    this.env = env;
    this.runtimeDir = runtimeDir;

    this.channel = channel || new BaileysWhatsAppChannel({
      logger,
      env,
      runtimeDir,
      authDir,
      createSocket,
      authStoreFactory,
      socketOptions,
      qrManager,
      connectionStateManager,
      persistConnectionStatus,
    });

    this._hookChannel(this.channel);
  }

  /**
   * Bridges channel callbacks into EventEmitter events.
   *
   * @private
   * @param {BaileysWhatsAppChannel} channel
   */
  _hookChannel(channel) {
    const origOnMessage = channel.onMessage;
    channel.onMessage = async (msg, socket) => {
      if (typeof origOnMessage === 'function') {
        await origOnMessage(msg, socket);
      }
      this.emit('message', msg);
    };

    const origOnConnUpdate = channel.onConnectionUpdate;
    channel.onConnectionUpdate = (update) => {
      if (typeof origOnConnUpdate === 'function') {
        origOnConnUpdate(update);
      }
      this._handleConnectionUpdate(update);
    };
  }

  /**
   * Maps internal connection updates to standard legacy events.
   *
   * @private
   * @param {object} update
   */
  _handleConnectionUpdate(update = {}) {
    this.emit('connection_update', update);

    if (update.qr) {
      this.emit('qr', update.qr);
    }

    if (update.connectionState === connectionStates.READY) {
      this.emit('ready');
    } else if (update.connectionState === connectionStates.AUTH_FAILURE) {
      this.emit('auth_failure', update.reason || 'auth_failure');
    } else if (update.connectionState === connectionStates.DISCONNECTED) {
      this.emit('disconnected', update.reason || 'disconnected');
    }
  }

  /**
   * Channel status getter.
   */
  get status() {
    return this.channel?.status || 'idle';
  }

  /**
   * Lifecycle compatibility for RecoveryManager / bootstrap.
   * Delegates idempotently to start().
   */
  async initialize() {
    return this.start();
  }

  /**
   * Starts the underlying Baileys WhatsApp channel and returns the socket.
   */
  async start() {
    return this.channel.start();
  }

  /**
   * Stops the underlying Baileys WhatsApp channel and cleans up listeners.
   */
  async stop() {
    return this.channel.stop();
  }

  /**
   * Sends a message to a recipient, handling text, internal media objects, MessageMedia, and normalized Baileys payloads.
   *
   * @param {string} target - Recipient phone or JID
   * @param {string|object} payload - Text string, internal media object, MessageMedia instance, or Baileys content object
   * @param {object} [options={}] - Additional options (caption, fileName, etc.)
   * @returns {Promise<any>} Result from Baileys socket.sendMessage
   */
  async sendMessage(target, payload, options = {}) {
    const normalizedTarget = normalizeJid(target);
    if (!normalizedTarget) {
      const error = new Error('invalid_recipient_jid');
      error.code = 'invalid_recipient_jid';
      throw error;
    }

    let outgoingPayload;

    if (typeof payload === 'string') {
      outgoingPayload = { text: payload };
    } else if (isMediaPayload(payload)) {
      outgoingPayload = convertMediaToBaileysPayload(payload, options);
    } else if (payload && typeof payload === 'object') {
      // Baileys content payload passed directly
      outgoingPayload = { ...payload };
      if (options.caption && !outgoingPayload.caption) {
        outgoingPayload.caption = options.caption;
      }
    } else {
      const error = new Error('invalid_message_payload');
      error.code = 'invalid_message_payload';
      throw error;
    }

    return this.channel.sendMessage(normalizedTarget, outgoingPayload);
  }

  /**
   * Compatibility method for client.getChatById(chatId).
   * Returns a chat object with sendStateTyping() calling Baileys presence API.
   *
   * @param {string} id - Chat JID or phone number
   * @returns {Promise<object>} Chat compatibility interface
   */
  async getChatById(id) {
    const normalizedId = normalizeJid(id);
    const self = this;

    return {
      id: normalizedId,
      async sendStateTyping() {
        if (!self.channel?.socket || typeof self.channel.socket.sendPresenceUpdate !== 'function') {
          const error = new Error('baileys_socket_not_ready');
          error.code = 'baileys_socket_not_ready';
          throw error;
        }
        return self.channel.socket.sendPresenceUpdate('composing', normalizedId);
      },
      async sendStateRecording() {
        if (!self.channel?.socket || typeof self.channel.socket.sendPresenceUpdate !== 'function') {
          const error = new Error('baileys_socket_not_ready');
          error.code = 'baileys_socket_not_ready';
          throw error;
        }
        return self.channel.socket.sendPresenceUpdate('recording', normalizedId);
      },
      async clearState() {
        if (!self.channel?.socket || typeof self.channel.socket.sendPresenceUpdate !== 'function') {
          const error = new Error('baileys_socket_not_ready');
          error.code = 'baileys_socket_not_ready';
          throw error;
        }
        return self.channel.socket.sendPresenceUpdate('paused', normalizedId);
      },
    };
  }

  /**
   * Compatibility method for client.getNumberId(digits).
   * Queries WhatsApp servers using Baileys USync protocol (socket.onWhatsApp) to verify existence.
   *
   * @param {string} digits - Phone number digits
   * @returns {Promise<{ _serialized: string, user: string }|null>}
   */
  async getNumberId(digits) {
    if (!digits) return null;
    const cleanDigits = String(digits).replace(/\D/g, '');
    if (!cleanDigits) return null;

    if (!this.channel?.socket || typeof this.channel.socket.onWhatsApp !== 'function') {
      const error = new Error('baileys_socket_not_ready');
      error.code = 'baileys_socket_not_ready';
      throw error;
    }

    const results = await this.channel.socket.onWhatsApp(cleanDigits);
    if (Array.isArray(results) && results.length > 0) {
      const match = results.find((r) => r && (r.exists || r.exists === undefined) && r.jid);
      if (match) {
        return {
          _serialized: match.jid,
          user: cleanDigits,
        };
      }
    }

    return null;
  }

  /**
   * Compatibility method for QR refresh.
   * In Baileys, QR codes are delivered reactively by the WhatsApp server via connection.update
   * and managed in memory by QRManager (no browser pupPage DOM exists).
   *
   * @returns {Promise<{ requested: boolean, qr: string|null, provider: string }>}
   */
  async refreshQR() {
    const currentQr = this.channel?.qrManager?.getCurrentQR?.() || null;
    return {
      requested: false,
      qr: currentQr,
      provider: 'baileys',
    };
  }
}

module.exports = {
  BaileysProviderAdapter,
  normalizeJid,
  isMediaPayload,
  isMessageMedia,
  convertMediaToBaileysPayload,
  convertMessageMediaToBaileysPayload,
};
module.exports.default = BaileysProviderAdapter;
