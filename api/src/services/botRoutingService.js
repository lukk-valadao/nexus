const { BotDiscoveryService } = require('./botDiscoveryService');

class BotRoutingService {
  constructor({ pool, env = process.env, logger = console } = {}) {
    this.pool = pool;
    this.env = env;
    this.logger = logger;
    this.discoveryService = new BotDiscoveryService(pool);
  }

  async resolveRoute(companyId, payload = {}, options = {}) {
    const requestId = options.requestId || null;
    let targetUrl = null;
    let resolvedInstance = null;
    let routingSource = 'unavailable';

    if (companyId) {
      try {
        resolvedInstance = await this.discoveryService.resolveInstance(companyId, null, { enabledOnly: false });
        
        if (resolvedInstance) {
          if (!resolvedInstance.enabled) {
            this.logger.error?.('[ROUTING FAILURE] Target bot instance is disabled', {
              companyId,
              botInstanceId: resolvedInstance.botInstanceId,
              routingSource: 'tenant_registry',
              requestId,
            });
            throw new Error(`bot_instance_disabled:${resolvedInstance.botInstanceId}`);
          }
          if (resolvedInstance.stale) {
            this.logger.error?.('[ROUTING FAILURE] Target bot instance is stale', {
              companyId,
              botInstanceId: resolvedInstance.botInstanceId,
              routingSource: 'tenant_registry',
              requestId,
              lastHeartbeatAt: resolvedInstance.lastHeartbeatAt || null,
            });
            throw new Error(`bot_instance_stale:${resolvedInstance.botInstanceId}`);
          }
          if (!resolvedInstance.internalHost || !resolvedInstance.internalPort) {
            this.logger.error?.('[ROUTING FAILURE] Target bot instance registry has invalid network config', {
              companyId,
              botInstanceId: resolvedInstance.botInstanceId,
              routingSource: 'tenant_registry',
              requestId,
            });
            throw new Error(`bot_instance_invalid_network_config:${resolvedInstance.botInstanceId}`);
          }
          targetUrl = `${resolvedInstance.internalBaseUrl}/internal/professional-notifications`;
          routingSource = 'tenant_registry';
          
          this.logger.info?.('[ROUTING SUCCESS] Resolved bot instance route dynamically', {
            companyId,
            botInstanceId: resolvedInstance.botInstanceId,
            routingSource,
            requestId,
            targetUrl,
          });
        }
      } catch (err) {
        if (err.message.startsWith('bot_instance_')) {
          throw err;
        }
        this.logger.error?.('[ROUTING FAILURE] Discovery error during bot routing resolution', {
          companyId,
          routingSource: 'unavailable',
          requestId,
          error: err.message,
        });
      }
    }

    if (!targetUrl) {
      const legacyFallbackAllowed = this.env.ALLOW_LEGACY_BOT_FALLBACK === 'true';
      const envFallbackUrl = this.env.BOT_INTERNAL_URL || null;

      if (!legacyFallbackAllowed) {
        this.logger.warn?.('[ROUTING FAILURE] Legacy fallback blocked or company has no bot configured', {
          companyId,
          routingSource: 'unavailable',
          requestId,
        });
        
        const err = new Error('no_bot_instance_registered: BOT_NOT_CONFIGURED');
        err.code = 'BOT_NOT_CONFIGURED';
        err.statusCode = 400;
        throw err;
      }

      // Deprecation logging when fallback is used
      this.logger.warn?.('[DEPRECATION WARNING] Attempting to use legacy bot fallback path. Support for legacy bot will be retired in Phase 8.6.', {
        companyId,
        requestId,
      });

      if (envFallbackUrl) {
        targetUrl = envFallbackUrl;
        routingSource = 'legacy_env';
        this.logger.warn?.('[ROUTING FALLBACK] No bot instance registered for company. Using BOT_INTERNAL_URL legacy fallback', {
          companyId,
          routingSource,
          requestId,
          targetUrl,
        });
      } else {
        targetUrl = 'http://bot:3010/internal/professional-notifications';
        routingSource = 'legacy_default';
        this.logger.warn?.('[ROUTING FALLBACK] No bot instance registered for company. Using hardcoded legacy fallback', {
          companyId,
          routingSource,
          requestId,
          targetUrl,
        });
        this.logger.warn?.('[ROUTING FALLBACK] BOT_INTERNAL_URL is unset. Falling back to hardcoded legacy endpoint', {
          companyId,
          routingSource,
          requestId,
          targetUrl,
        });
      }
    }

    return {
      targetUrl,
      routingSource,
      resolvedInstance,
    };
  }
}

module.exports = {
  BotRoutingService,
};
