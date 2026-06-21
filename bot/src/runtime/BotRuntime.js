const { maskPhone } = require('../tenant/BotTenantContext');

class BotRuntime {
  constructor({ router, tenant, legacyHandler = null, logger = console } = {}) {
    if (!router) {
      throw new Error('BotRuntime requires a MessageRouter instance.');
    }
    if (!tenant?.companyId || !tenant?.botInstanceId) {
      throw new Error('BotRuntime requires explicit tenant.companyId and tenant.botInstanceId.');
    }

    this.router = router;
    this.tenant = tenant;
    this.legacyHandler = legacyHandler;
    this.logger = logger;
  }

  async handleIncomingMessage(msg, client) {
    if (!msg || msg.fromMe || !msg.body || msg.from?.endsWith('@g.us')) {
      return null;
    }

    const result = await this.router.process(msg, client);

    if (!result && this.legacyHandler) {
      return await this.legacyHandler.process(msg, client);
    }

    if (result?.responseText) {
      await client.sendMessage(msg.from, result.responseText);
    }

    this.logger.info?.('[BOT RUNTIME] Message processed', {
      companyId: this.tenant.companyId,
      botInstanceId: this.tenant.botInstanceId,
      phoneMasked: maskPhone(msg.from),
      nextStage: result?.nextStage || null,
      nextFlow: result?.nextFlow || null,
      handled: Boolean(result),
    });

    return result;
  }
}

module.exports = BotRuntime;
