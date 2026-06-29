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
      const err = new Error('no_bot_instance_registered: BOT_NOT_CONFIGURED');
      err.code = 'BOT_NOT_CONFIGURED';
      err.statusCode = 400;
      throw err;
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
