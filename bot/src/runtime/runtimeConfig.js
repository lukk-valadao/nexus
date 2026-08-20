const path = require('path');
const fs = require('fs');
const os = require('os');
const { BotTenantContext } = require('../tenant/BotTenantContext');

const BOT_INSTANCE_ID_REGEX = /^[a-zA-Z0-9._:-]{3,120}$/;
const BOT_INTERNAL_PORT_MIN = 1;
const BOT_INTERNAL_PORT_MAX = 65535;

function validateBotInstanceId(botInstanceId) {
  const value = String(botInstanceId || '').trim();
  if (!BOT_INSTANCE_ID_REGEX.test(value)) {
    const error = new Error('BOT_INSTANCE_ID must match /^[a-zA-Z0-9._:-]{3,120}$/');
    error.code = 'INVALID_BOT_INSTANCE_ID';
    throw error;
  }
  return value;
}

function resolveApiBaseUrl(env = process.env) {
  const explicit = String(env.API_BASE_URL || '').trim();
  if (explicit) return explicit.replace(/\/+$/, '');

  const isDocker = env.DB_HOST === 'db';
  return isDocker ? 'http://api:3001' : 'http://localhost:3001';
}

function resolveInternalApiKey(env = process.env) {
  const key = String(env.INTERNAL_API_KEY || env.ADMIN_API_KEY || '').trim();
  if (!key) {
    const error = new Error('INTERNAL_API_KEY or ADMIN_API_KEY is required.');
    error.code = 'INTERNAL_API_KEY_REQUIRED';
    throw error;
  }
  return key;
}

function resolveBotSessionPath({ env = process.env, cwd = process.cwd(), botInstanceId }) {
  const explicit = String(env.BOT_SESSION_PATH || '').trim();
  if (explicit) return path.resolve(explicit);
  return path.resolve(cwd, '.sessions', botInstanceId);
}

function resolveBotInternalPort(env = process.env) {
  const rawValue = String(env.BOT_INTERNAL_PORT || '3010').trim();
  const port = Number.parseInt(rawValue, 10);
  if (!Number.isInteger(port) || port < BOT_INTERNAL_PORT_MIN || port > BOT_INTERNAL_PORT_MAX) {
    const error = new Error(`BOT_INTERNAL_PORT must be an integer between ${BOT_INTERNAL_PORT_MIN} and ${BOT_INTERNAL_PORT_MAX}.`);
    error.code = 'INVALID_BOT_INTERNAL_PORT';
    throw error;
  }
  return port;
}

function resolveBotInternalHost(env = process.env) {
  const explicit = String(env.BOT_INTERNAL_HOST || '').trim();
  if (explicit) return explicit;

  const isDocker = fs.existsSync('/.dockerenv') || env.DB_HOST === 'db';
  if (isDocker) {
    try {
      return os.hostname();
    } catch (err) {
      return 'localhost';
    }
  }
  return 'localhost';
}

function resolveWhatsAppProvider(env = process.env) {
  const provider = String(env.WHATSAPP_PROVIDER || 'wwebjs').trim().toLowerCase();
  if (provider !== 'wwebjs' && provider !== 'baileys') {
    const error = new Error(`Unsupported WhatsApp provider: "${provider}". Valid options are: "wwebjs", "baileys".`);
    error.code = 'INVALID_WHATSAPP_PROVIDER';
    throw error;
  }
  return provider;
}

function resolveRuntimeConfig({ env = process.env, cwd = process.cwd() } = {}) {
  const tenantContext = new BotTenantContext({ env });

  if (!env.COMPANY_ID) {
    const error = new Error('COMPANY_ID is required for bot runtime.');
    error.code = 'COMPANY_ID_REQUIRED';
    throw error;
  }

  if (!env.BOT_INSTANCE_ID) {
    const error = new Error('BOT_INSTANCE_ID is required for bot runtime.');
    error.code = 'BOT_INSTANCE_ID_REQUIRED';
    throw error;
  }

  const companyId = tenantContext.resolveCompanyId({
    companyId: env.COMPANY_ID,
    allowCompatibilityFallback: false,
  });
  const botInstanceId = validateBotInstanceId(env.BOT_INSTANCE_ID);
  const sessionPath = resolveBotSessionPath({ env, cwd, botInstanceId });

  return {
    companyId,
    botInstanceId,
    sessionPath,
    internalPort: resolveBotInternalPort(env),
    internalHost: resolveBotInternalHost(env),
    runtimeName: 'message-router',
    apiBaseUrl: resolveApiBaseUrl(env),
    internalApiKey: resolveInternalApiKey(env),
    whatsappProvider: resolveWhatsAppProvider(env),
  };
}

module.exports = {
  BOT_INSTANCE_ID_REGEX,
  BOT_INTERNAL_PORT_MAX,
  BOT_INTERNAL_PORT_MIN,
  resolveApiBaseUrl,
  resolveBotInternalPort,
  resolveBotInternalHost,
  resolveBotSessionPath,
  resolveInternalApiKey,
  resolveRuntimeConfig,
  resolveWhatsAppProvider,
  validateBotInstanceId,
};


