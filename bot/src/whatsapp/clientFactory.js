const path = require('path');
const { BaileysProviderAdapter } = require('./adapter/baileysAdapter');

/**
 * Validates and normalizes the WHATSAPP_PROVIDER identifier.
 *
 * @param {string} [provider]
 * @returns {'wwebjs'|'baileys'}
 */
function resolveProviderName(provider) {
  const normalized = String(provider || 'wwebjs').trim().toLowerCase();
  if (normalized !== 'wwebjs' && normalized !== 'baileys') {
    const error = new Error(`Unsupported WhatsApp provider: "${provider}". Valid options are: "wwebjs", "baileys".`);
    error.code = 'INVALID_WHATSAPP_PROVIDER';
    throw error;
  }
  return normalized;
}

/**
 * Creates and configures a WhatsApp client instance based on the chosen provider.
 *
 * Supported providers:
 * - 'wwebjs': Legacy whatsapp-web.js client with LocalAuth and Puppeteer
 * - 'baileys': BaileysProviderAdapter encapsulating BaileysWhatsAppChannel
 *
 * @param {object} options
 * @param {string} [options.provider] - 'wwebjs' | 'baileys' (defaults to process.env.WHATSAPP_PROVIDER or 'wwebjs')
 * @param {object} [options.runtimeConfig] - Resolved runtime configuration (botInstanceId, sessionPath, etc.)
 * @param {object} [options.logger] - Logger instance
 * @param {object} [options.env] - Environment variables
 * @param {string} [options.runtimeDir] - Working runtime directory
 * @param {object} [options.qrManager] - QRManager instance
 * @param {object} [options.connectionStateManager] - ConnectionStateManager instance
 * @param {Function} [options.persistConnectionStatus] - Persistence callback
 * @param {Function} [options.wwebjsClientFactory] - Injectable factory for wwebjs (useful for testing)
 * @param {Function} [options.baileysAdapterFactory] - Injectable factory for Baileys adapter (useful for testing)
 * @returns {object} WhatsApp client or adapter instance
 */
function createWhatsAppClient({
  provider = process.env.WHATSAPP_PROVIDER || 'wwebjs',
  runtimeConfig = {},
  logger = console,
  env = process.env,
  runtimeDir = process.cwd(),
  qrManager,
  connectionStateManager,
  persistConnectionStatus,
  wwebjsClientFactory,
  baileysAdapterFactory,
  ...customOptions
} = {}) {
  const selectedProvider = resolveProviderName(provider);

  if (selectedProvider === 'baileys') {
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
      authDir: customOptions.authDir,
      createSocket: customOptions.createSocket,
      authStoreFactory: customOptions.authStoreFactory,
      socketOptions: customOptions.socketOptions,
      qrManager,
      connectionStateManager,
      persistConnectionStatus,
    });
  }

  // selectedProvider === 'wwebjs'
  if (typeof wwebjsClientFactory === 'function') {
    return wwebjsClientFactory({
      runtimeConfig,
      logger,
      env,
      runtimeDir,
      ...customOptions,
    });
  }

  const { Client, LocalAuth } = require('whatsapp-web.js');

  const botInstanceId = runtimeConfig.botInstanceId || env.BOT_INSTANCE_ID || 'default-instance';
  const sessionPath = runtimeConfig.sessionPath || path.join(runtimeDir, 'data', 'sessions');

  return new Client({
    authStrategy: new LocalAuth({
      clientId: botInstanceId,
      dataPath: sessionPath,
    }),
    puppeteer: {
      headless: true,
      protocolTimeout: 180000,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--no-zygote',
        '--disable-background-networking',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
      ],
      ...(customOptions.puppeteer || {}),
    },
    ...customOptions,
  });
}

module.exports = {
  createWhatsAppClient,
  resolveProviderName,
};
module.exports.default = createWhatsAppClient;
