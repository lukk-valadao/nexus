const path = require('path');
const { BotTenantContext } = require('../tenant/BotTenantContext');

const BOT_INSTANCE_ID_REGEX = /^[a-zA-Z0-9._:-]{3,120}$/;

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
    apiBaseUrl: resolveApiBaseUrl(env),
    internalApiKey: resolveInternalApiKey(env),
  };
}

module.exports = {
  BOT_INSTANCE_ID_REGEX,
  resolveApiBaseUrl,
  resolveBotSessionPath,
  resolveInternalApiKey,
  resolveRuntimeConfig,
  validateBotInstanceId,
};
