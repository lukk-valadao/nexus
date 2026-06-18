function normalizeCompanyId(value) {
  if (value === undefined || value === null) return null;
  const normalized = String(value).trim();
  return normalized || null;
}

function buildCacheKey(companyId, allowGlobalFallback) {
  return `${companyId || '__global__'}::${allowGlobalFallback ? 'with-fallback' : 'strict'}`;
}

function createTenantSettingsStore(options = {}) {
  const query = options.query;
  if (typeof query !== 'function') {
    throw new TypeError('createTenantSettingsStore requires a query(text, params) function');
  }

  const ttlMs = Math.max(1000, Number(options.ttlMs || 60_000));
  const logger = typeof options.logger === 'function' ? options.logger : () => {};
  const fallbackLogger = typeof options.fallbackLogger === 'function' ? options.fallbackLogger : () => {};
  const defaultAllowGlobalFallback = options.defaultAllowGlobalFallback !== false;
  const cache = new Map();

  async function resolveDefaultCompanyId() {
    const result = await query(
      `SELECT id
         FROM companies
        WHERE active = true
        ORDER BY created_at ASC NULLS LAST, id ASC
        LIMIT 2`
    );

    if ((result.rows || []).length === 1) {
      return normalizeCompanyId(result.rows[0].id);
    }

    return null;
  }

  function invalidate(companyId = null) {
    const normalized = normalizeCompanyId(companyId);

    if (normalized === null) {
      cache.clear();
      return;
    }

    for (const key of Array.from(cache.keys())) {
      if (key.startsWith(`${normalized}::`)) {
        cache.delete(key);
      }
    }
  }

  async function loadAll(input = {}) {
    const companyId = normalizeCompanyId(input.companyId);
    const allowGlobalFallback = input.allowGlobalFallback !== undefined
      ? Boolean(input.allowGlobalFallback)
      : defaultAllowGlobalFallback;
    const useCache = input.useCache !== false;
    const cacheKey = buildCacheKey(companyId, allowGlobalFallback);
    const now = Date.now();

    if (useCache) {
      const cached = cache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return cached.value;
      }
    }

    let text = `
      SELECT category, key, value, company_id
        FROM settings
    `;
    let params = [];

    if (companyId) {
      text += `
       WHERE company_id = $1
          OR ($2::boolean = true AND company_id IS NULL)
      `;
      params = [companyId, allowGlobalFallback];
      text += `
        ORDER BY category ASC,
                 key ASC,
                 CASE WHEN company_id = $1 THEN 0 ELSE 1 END,
                 updated_at DESC NULLS LAST,
                 id DESC
      `;
    } else {
      text += `
       WHERE company_id IS NULL
       ORDER BY category ASC, key ASC, updated_at DESC NULLS LAST, id DESC
      `;
    }

    const result = await query(text, params);
    const configs = {};
    const selectedKeys = new Set();
    const fallbackEntries = [];

    for (const row of result.rows || []) {
      const uniqueKey = `${row.category}::${row.key}`;
      if (selectedKeys.has(uniqueKey)) continue;

      if (!configs[row.category]) {
        configs[row.category] = {};
      }

      configs[row.category][row.key] = row.value;
      selectedKeys.add(uniqueKey);

      if (companyId && row.company_id === null) {
        fallbackEntries.push({
          category: row.category,
          key: row.key,
        });
      }
    }

    if (companyId && fallbackEntries.length > 0) {
      fallbackLogger({
        companyId,
        allowGlobalFallback,
        fallbackEntries,
      });
    }

    const value = {
      configs,
      metadata: {
        companyId,
        usedGlobalFallback: fallbackEntries.length > 0,
        fallbackEntries,
        loadedAt: new Date(now).toISOString(),
      },
    };

    if (useCache) {
      cache.set(cacheKey, {
        expiresAt: now + ttlMs,
        value,
      });
    }

    return value;
  }

  async function getSetting(input = {}) {
    const category = String(input.category || '').trim();
    const key = String(input.key || '').trim();

    if (!category || !key) {
      throw new TypeError('getSetting requires category and key');
    }

    const data = await loadAll(input);
    const value = data.configs?.[category]?.[key];
    const usedFallback = data.metadata.fallbackEntries.some((entry) => entry.category === category && entry.key === key);

    if ((value === undefined || value === null) && input.required) {
      const error = new Error(`Required setting not found: ${category}.${key}`);
      error.code = 'SETTING_REQUIRED';
      error.category = category;
      error.key = key;
      error.companyId = normalizeCompanyId(input.companyId);
      throw error;
    }

    return {
      value,
      companyId: data.metadata.companyId,
      usedFallback,
      found: value !== undefined,
    };
  }

  async function upsertSetting(input = {}) {
    const companyId = normalizeCompanyId(input.companyId);
    const category = String(input.category || '').trim();
    const key = String(input.key || '').trim();

    if (!companyId) {
      const error = new Error('Tenant context is required to save settings.');
      error.code = 'TENANT_CONTEXT_REQUIRED';
      throw error;
    }

    if (!category || !key) {
      throw new TypeError('upsertSetting requires category and key');
    }

    const value = input.value;
    const updateResult = await query(
      `UPDATE settings
          SET value = $4::jsonb,
              company_id = $3,
              updated_at = CURRENT_TIMESTAMP
        WHERE category = $1
          AND key = $2
          AND company_id = $3
      RETURNING category, key, value, company_id`,
      [category, key, companyId, JSON.stringify(value)]
    );

    if ((updateResult.rows || []).length === 0) {
      await query(
        `INSERT INTO settings (category, key, value, company_id)
         VALUES ($1, $2, $3::jsonb, $4)`,
        [category, key, JSON.stringify(value), companyId]
      );
    }

    invalidate(companyId);
    logger({
      event: 'settings_saved',
      companyId,
      category,
      key,
    });

    return {
      success: true,
      companyId,
      category,
      key,
      value,
    };
  }

  return {
    getSetting,
    invalidate,
    loadAll,
    resolveDefaultCompanyId,
    upsertSetting,
  };
}

module.exports = {
  createTenantSettingsStore,
  normalizeCompanyId,
};
