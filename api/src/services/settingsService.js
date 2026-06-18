const { createTenantSettingsStore, normalizeCompanyId } = require('./tenantSettingsStore');

const SETTINGS_CACHE_TTL_MS = Math.max(1000, Number(process.env.SETTINGS_CACHE_TTL_MS || 60_000));

function buildSettingsService(pool, options = {}) {
  return createTenantSettingsStore({
    query: (text, params) => pool.query(text, params),
    ttlMs: options.ttlMs || SETTINGS_CACHE_TTL_MS,
    logger: options.logger,
    fallbackLogger: options.fallbackLogger,
    defaultAllowGlobalFallback: options.defaultAllowGlobalFallback !== false,
  });
}

function logSettingsFallback(context = {}, payload = {}) {
  const companyId = normalizeCompanyId(payload.companyId);
  const fallbackEntries = Array.isArray(payload.fallbackEntries) ? payload.fallbackEntries : [];
  if (!companyId || fallbackEntries.length === 0) return;

  const logger = typeof context.logger === 'function' ? context.logger : console.warn;
  logger('[SETTINGS FALLBACK] Using global fallback settings', {
    companyId,
    route: context.route || null,
    source: context.source || null,
    fallbackKeys: fallbackEntries.map((entry) => `${entry.category}.${entry.key}`),
  });
}

module.exports = {
  SETTINGS_CACHE_TTL_MS,
  buildSettingsService,
  logSettingsFallback,
  normalizeCompanyId,
};
