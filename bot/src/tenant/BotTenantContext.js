const { normalizePhone } = require('../utils/phoneNormalizer');

const UUID_V4ISH_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(value) {
  return UUID_V4ISH_REGEX.test(String(value || '').trim());
}

function assertValidUuid(value, label) {
  if (!isValidUuid(value)) {
    const error = new Error(`${label} must be a valid UUID.`);
    error.code = 'INVALID_TENANT_IDENTIFIER';
    error.label = label;
    error.value = value;
    throw error;
  }
  return String(value).trim();
}

function maskPhone(phone) {
  const digits = normalizePhone(phone);
  if (!digits) return 'unknown';
  if (digits.length <= 4) return digits;
  return `${digits.slice(0, 2)}***${digits.slice(-4)}`;
}

class BotTenantContext {
  constructor({ loader, env = process.env } = {}) {
    this.loader = loader || null;
    this.env = env;
  }

  validateUuid(value, label = 'companyId') {
    return assertValidUuid(value, label);
  }

  resolveCompanyId(input = {}) {
    const explicitCompanyId = input.companyId ?? null;
    if (explicitCompanyId) {
      return this.validateUuid(explicitCompanyId, 'companyId');
    }

    if (this.env.COMPANY_ID) {
      return this.validateUuid(this.env.COMPANY_ID, 'COMPANY_ID');
    }

    if (input.allowCompatibilityFallback !== false) {
      const compatibilityCompanyId = this.env.BOT_DEFAULT_COMPANY_ID || this.env.DEFAULT_COMPANY_ID || null;
      if (compatibilityCompanyId) {
        return this.validateUuid(compatibilityCompanyId, 'BOT_DEFAULT_COMPANY_ID');
      }
    }

    const error = new Error('Bot tenant context requires a valid companyId.');
    error.code = 'TENANT_CONTEXT_REQUIRED';
    throw error;
  }

  resolveBotInstanceId(input = {}) {
    const botInstanceId = input.botInstanceId || this.env.BOT_INSTANCE_ID || null;
    if (botInstanceId) return String(botInstanceId).trim();
    const companyId = this.resolveCompanyId(input);
    return `bot-instance:${companyId}`;
  }

  buildSessionKey({ companyId, botInstanceId, phone }) {
    const resolvedCompanyId = this.resolveCompanyId({ companyId });
    const resolvedBotInstanceId = this.resolveBotInstanceId({ companyId, botInstanceId });
    const normalizedPhone = normalizePhone(phone) || String(phone || '').trim();
    if (!normalizedPhone) {
      const error = new Error('Session key requires a phone value.');
      error.code = 'PHONE_REQUIRED';
      throw error;
    }
    return `${resolvedCompanyId}:${resolvedBotInstanceId}:${normalizedPhone}`;
  }

  async create(input = {}) {
    const companyId = this.resolveCompanyId(input);
    const botInstanceId = this.resolveBotInstanceId({ ...input, companyId });
    const phone = input.phone || null;
    const sessionKey = phone ? this.buildSessionKey({ companyId, botInstanceId, phone }) : null;
    const configs = input.configs || (this.loader ? await this.loader.loadAll({ companyId }) : null);
    const timezone = configs?.company?.empresa?.timezone || configs?.company?.timezone || this.env.TZ || 'America/Sao_Paulo';
    const branding = {
      companyName: configs?.company?.empresa?.nome || configs?.company?.name || null,
      botName: configs?.company?.bot?.nome || configs?.company?.bot?.name || null,
    };

    return {
      companyId,
      botInstanceId,
      phone,
      phoneMasked: maskPhone(phone),
      sessionKey,
      timezone,
      branding,
      configs,
    };
  }
}

module.exports = {
  BotTenantContext,
  isValidUuid,
  maskPhone,
};
