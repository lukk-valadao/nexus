'use strict';

const { BaileysProviderAdapter } = require('./adapter/baileysAdapter');

/**
 * Validates and normalizes the WHATSAPP_PROVIDER identifier.
 * Baileys is the sole official WhatsApp connectivity provider for the Nexus platform.
 *
 * @param {string} [provider]
 * @returns {'baileys'}
 */
function resolveProviderName(provider) {
  const normalized = String(provider || 'baileys').trim().toLowerCase();
  if (normalized !== 'baileys') {
    const error = new Error(`Unsupported WhatsApp provider: "${provider}". Only "baileys" is supported.`);
    error.code = 'INVALID_WHATSAPP_PROVIDER';
    throw error;
  }
  return normalized;
}

/**
 * Creates and configures a WhatsApp client adapter instance using the Baileys provider.
 *
 * Supported provider:
 * - 'baileys': BaileysProviderAdapter encapsulating BaileysWhatsAppChannel
 *
 * @param {object} options
 * @param {string} [options.provider] - 'baileys' (defaults to process.env.WHATSAPP_PROVIDER or 'baileys')
 * @param {object} [options.runtimeConfig] - Resolved runtime configuration (botInstanceId, sessionPath, etc.)
 * @param {object} [options.logger] - Logger instance
 * @param {object} [options.env] - Environment variables
 * @param {string} [options.runtimeDir] - Working runtime directory
 * @param {object} [options.qrManager] - QRManager instance
 * @param {object} [options.connectionStateManager] - ConnectionStateManager instance
 * @param {Function} [options.persistConnectionStatus] - Persistence callback
 * @param {Function} [options.baileysAdapterFactory] - Injectable factory for Baileys adapter (useful for testing)
 * @returns {BaileysProviderAdapter} WhatsApp client adapter instance
 */
function createWhatsAppClient({
  provider = process.env.WHATSAPP_PROVIDER || 'baileys',
  runtimeConfig = {},
  logger = console,
  env = process.env,
  runtimeDir = process.cwd(),
  qrManager,
  connectionStateManager,
  persistConnectionStatus,
  baileysAdapterFactory,
  ...customOptions
} = {}) {
  resolveProviderName(provider);

  if (typeof baileysAdapterFactory === 'function') {
    return baileysAdapterFactory({
      logger,
      env,
      runtimeDir,
      qrManager,
      connectionStateManager,
      persistConnectionStatus,
      ...customOptions,
    });
  }

  return new BaileysProviderAdapter({
    logger,
    env,
    runtimeDir,
    authDir: customOptions.authDir || runtimeConfig?.sessionPath || env.BOT_SESSION_PATH,
    createSocket: customOptions.createSocket,
    authStoreFactory: customOptions.authStoreFactory,
    socketOptions: customOptions.socketOptions,
    qrManager,
    connectionStateManager,
    persistConnectionStatus,
  });
}

module.exports = {
  createWhatsAppClient,
  resolveProviderName,
};
module.exports.default = createWhatsAppClient;
