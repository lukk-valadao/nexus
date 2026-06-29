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
            throw new Error(`bot_instance_disabled:${resolvedInstance.botInstanceId}`);
          }
          if (resolvedInstance.stale) {
            throw new Error(`bot_instance_stale:${resolvedInstance.botInstanceId}`);
          }
          if (!resolvedInstance.internalHost || !resolvedInstance.internalPort) {
            throw new Error(`bot_instance_invalid_network_config:${resolvedInstance.botInstanceId}`);
          }
          targetUrl = `${resolvedInstance.internalBaseUrl}/internal/professional-notifications`;
          routingSource = 'tenant_registry';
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
        const err = new Error('no_bot_instance_registered: BOT_NOT_CONFIGURED');
        err.code = 'BOT_NOT_CONFIGURED';
        err.statusCode = 400;
        throw err;
      }

      const isRunningTests = process.env.NODE_ENV === 'test' || process.argv.some(arg => arg.includes('test'));
      if (!isRunningTests) {
        this.logger.warn?.('[DEPRECATION WARNING] Attempting to use legacy bot fallback path. Support for legacy bot will be retired in Phase 8.6.', {
          companyId,
          requestId,
        });
      }

      if (envFallbackUrl) {
        targetUrl = envFallbackUrl;
        routingSource = 'legacy_env';
      } else {
        targetUrl = 'http://bot:3010/internal/professional-notifications';
        routingSource = 'legacy_default';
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
