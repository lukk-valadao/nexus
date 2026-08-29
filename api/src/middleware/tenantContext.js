const jwt = require('jsonwebtoken');

const DEFAULT_ADMIN_API_KEY_SCOPES = [
  'internal.notify',
  'internal.professionals.authenticate',
  'internal.professionals.finance.read',
  'appointments.write',
];

function parseScopeList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || '').trim()).filter(Boolean);
  }

  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeCompanyId(value) {
  if (value === undefined || value === null) return null;
  const normalized = String(value).trim();
  return normalized || null;
}

function buildTenantContext({ companyId = null, source = 'unknown', isInternal = false, scopes = [] } = {}) {
  return {
    companyId: normalizeCompanyId(companyId),
    source,
    isInternal: Boolean(isInternal),
    scopes: Array.isArray(scopes) ? scopes.slice() : [],
  };
}

function buildInternalApiKeyRegistry(env = process.env) {
  const registry = [];

  if (env.INTERNAL_API_KEYS_JSON) {
    try {
      const parsed = JSON.parse(env.INTERNAL_API_KEYS_JSON);
      const entries = Array.isArray(parsed) ? parsed : Object.values(parsed || {});

      for (const entry of entries) {
        if (!entry?.key) continue;
        registry.push({
          name: entry.name || entry.id || `internal_key_${registry.length + 1}`,
          key: String(entry.key),
          scopes: parseScopeList(entry.scopes),
        });
      }
    } catch (error) {
      throw new Error(`Failed to parse INTERNAL_API_KEYS_JSON: ${error.message}`);
    }
  }

  if (env.INTERNAL_API_KEY && !registry.some((entry) => entry.key === String(env.INTERNAL_API_KEY))) {
    registry.push({
      name: 'internal_api_key',
      key: String(env.INTERNAL_API_KEY),
      scopes: parseScopeList(env.INTERNAL_API_KEY_SCOPES || DEFAULT_ADMIN_API_KEY_SCOPES),
    });
  }

  if (env.ADMIN_API_KEY && !registry.some((entry) => entry.key === String(env.ADMIN_API_KEY))) {
    registry.push({
      name: 'admin_api_key',
      key: String(env.ADMIN_API_KEY),
      scopes: parseScopeList(env.ADMIN_API_KEY_SCOPES || DEFAULT_ADMIN_API_KEY_SCOPES),
    });
  }

  return registry;
}

function extractApiKey(req) {
  const headerValue = req.headers?.['x-internal-api-key'] || req.headers?.['x-api-key'];
  if (headerValue) return String(headerValue).trim();

  const queryValue = req.query?.api_key;
  if (queryValue) return String(queryValue).trim();

  return null;
}

function extractExternalCompanyId(req) {
  return normalizeCompanyId(
    req.params?.company_id ??
    req.query?.company_id ??
    req.body?.company_id
  );
}

function extractInternalTenantId(req) {
  return normalizeCompanyId(
    req.headers?.['x-tenant-id'] ?? req.headers?.['x-company-id']
  );
}

function resolveInternalRequest(req, env = process.env) {
  const apiKey = extractApiKey(req);
  if (!apiKey) return null;

  const match = buildInternalApiKeyRegistry(env).find((entry) => entry.key === apiKey);
  if (!match) return null;

  return {
    ...match,
    tenantId: extractInternalTenantId(req),
  };
}

function createTenantAuthMiddleware(options = {}) {
  const secret = options.jwtSecret || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is required to create tenant auth middleware');
  }

  const publicPaths = new Set(options.publicPaths || []);
  const env = options.env || process.env;
  const onSecurityEvent = typeof options.onSecurityEvent === 'function' ? options.onSecurityEvent : null;

  return (req, res, next) => {
    req.auth = null;
    req.tenant = buildTenantContext({ source: 'unauthenticated', isInternal: false, scopes: [] });
    req.requestId = req.headers?.['x-request-id'] || req.requestId || null;

    if (publicPaths.has(req.path)) {
      return next();
    }

    const internalRequest = resolveInternalRequest(req, env);
    if (internalRequest) {
      req.auth = {
        isInternal: true,
        source: `api_key:${internalRequest.name}`,
        scopes: internalRequest.scopes,
        keyName: internalRequest.name,
      };
      req.tenant = buildTenantContext({
        companyId: internalRequest.tenantId,
        source: internalRequest.tenantId ? 'internal-header' : 'internal-api-key',
        isInternal: true,
        scopes: internalRequest.scopes,
      });

      const externalCompanyId = extractExternalCompanyId(req);
      req.tenant.externalCompanyId = externalCompanyId;

      if (req.tenant.companyId && externalCompanyId && req.tenant.companyId !== externalCompanyId) {
        onSecurityEvent?.(req, {
          type: 'TENANT_MISMATCH',
          severity: 'high',
          metadata: {
            code: 'INTERNAL_EXTERNAL_TENANT_MISMATCH',
            jwtCompanyId: null,
            tenantCompanyId: req.tenant.companyId,
            externalCompanyId,
            authSource: req.auth.source,
          },
        });
        return res.status(403).json({ error: 'Tenant mismatch detected.' });
      }

      return next();
    }

    const authHeader = req.headers?.authorization;
    const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    const token = bearerToken || req.query?.token || null;

    if (!token) {
      onSecurityEvent?.(req, {
        type: 'ACCESS_DENIED',
        severity: 'medium',
        metadata: {
          code: 'NO_TOKEN_OR_API_KEY',
          reason: 'Missing API key or bearer token',
        },
      });
      return res.status(401).json({ error: 'Acesso não autorizado. Chave de API ou Token ausentes.' });
    }

    try {
      const decoded = jwt.verify(token, secret);
      req.user = decoded;
      req.auth = {
        isInternal: false,
        source: 'jwt',
        scopes: [],
        keyName: null,
      };
      req.tenant = buildTenantContext({
        companyId: decoded.company_id || decoded.companyId || null,
        source: 'jwt',
        isInternal: false,
        scopes: [],
      });

      const externalCompanyId = extractExternalCompanyId(req);
      req.tenant.externalCompanyId = externalCompanyId;

      if (req.tenant.companyId && externalCompanyId && req.tenant.companyId !== externalCompanyId) {
        onSecurityEvent?.(req, {
          type: 'TENANT_MISMATCH',
          severity: 'high',
          metadata: {
            code: 'JWT_EXTERNAL_TENANT_MISMATCH',
            jwtCompanyId: req.tenant.companyId,
            tenantCompanyId: req.tenant.companyId,
            externalCompanyId,
            userId: decoded.id || null,
            authSource: req.auth.source,
          },
        });
        return res.status(403).json({ error: 'Tenant mismatch detected.' });
      }

      return next();
    } catch (error) {
      const isExpired = error.name === 'TokenExpiredError';
      onSecurityEvent?.(req, {
        type: isExpired ? 'JWT_EXPIRED' : 'JWT_FAILED',
        severity: isExpired ? 'medium' : 'high',
        metadata: {
          code: isExpired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
          reason: error.name,
          expiredAt: error.expiredAt,
        },
      });
      return res.status(403).json({ error: 'Sessão inválida ou expirada. Faça login novamente.' });
    }
  };
}

function requireInternalScope(req, res, requiredScopes) {
  const scopes = Array.isArray(requiredScopes) ? requiredScopes : [requiredScopes];
  const requestScopes = req.auth?.scopes || [];

  if (!req.auth?.isInternal) {
    res.status(403).json({ error: 'Internal scope required.' });
    return false;
  }

  const allowed = scopes.some((scope) => requestScopes.includes(scope));
  if (!allowed) {
    res.status(403).json({ error: 'Internal scope not allowed.' });
    return false;
  }

  return true;
}

function requireTenantContext(req, res, options = {}) {
  const companyId = normalizeCompanyId(req.tenant?.companyId);
  if (companyId) return companyId;

  const code = options.code || 'TENANT_CONTEXT_REQUIRED';
  const statusCode = options.statusCode || 409;
  res.status(statusCode).json({ error: options.message || 'Tenant context is required for this route.', code });
  return null;
}

function buildTenantClause(tenantId, options = {}) {
  const startIndex = options.startIndex || 1;
  const qualifiedColumn = options.qualifiedColumn || 'company_id';
  const includeLegacyGlobal = options.includeLegacyGlobal === true;

  if (includeLegacyGlobal) {
    return {
      clause: `(${qualifiedColumn} = $${startIndex} OR ${qualifiedColumn} IS NULL)`,
      params: [tenantId],
    };
  }

  return {
    clause: `${qualifiedColumn} = $${startIndex}`,
    params: [tenantId],
  };
}

function buildDashboardTokenPayload(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    company_id: user.company_id || null,
  };
}

module.exports = {
  DEFAULT_ADMIN_API_KEY_SCOPES,
  parseScopeList,
  normalizeCompanyId,
  buildTenantContext,
  buildInternalApiKeyRegistry,
  extractExternalCompanyId,
  extractInternalTenantId,
  createTenantAuthMiddleware,
  requireInternalScope,
  requireTenantContext,
  buildTenantClause,
  buildDashboardTokenPayload,
};
