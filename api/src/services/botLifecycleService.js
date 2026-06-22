const { BotDiscoveryService } = require('./botDiscoveryService');

class BotLifecycleService {
  constructor({ pool, docker }) {
    this.pool = pool;
    this.docker = docker;
  }

  async resolveContainer(companyId, botInstanceId) {
    if (!companyId || !botInstanceId) {
      // Legacy fallback
      const containers = await this.docker.listContainers({ all: true });
      const legacyBot = containers.find(c => c.Labels?.['com.docker.compose.service'] === 'bot');
      if (!legacyBot) {
        throw new Error('legacy_bot_container_not_found');
      }
      return this.docker.getContainer(legacyBot.Id);
    }

    const discovery = new BotDiscoveryService(this.pool);
    const instance = await discovery.resolveInstance(companyId, botInstanceId, { enabledOnly: false });
    if (!instance) {
      const error = new Error(`Bot instance not found for company ${companyId} and instance ${botInstanceId}`);
      error.code = 'BOT_INSTANCE_NOT_FOUND';
      error.statusCode = 404;
      throw error;
    }

    const containers = await this.docker.listContainers({ all: true });
    
    // Match by labels
    let match = containers.find(c =>
      c.Labels?.['nexus.company_id'] === companyId &&
      c.Labels?.['nexus.bot_instance_id'] === botInstanceId
    );

    // Match by com.docker.compose.service === internalHost
    if (!match && instance.internalHost) {
      match = containers.find(c =>
        c.Labels?.['com.docker.compose.service'] === instance.internalHost
      );
    }

    // Match by container Name
    if (!match && instance.internalHost) {
      match = containers.find(c =>
        c.Names?.some(name => name.includes(instance.internalHost))
      );
    }

    if (!match) {
      const error = new Error(`Container not found for bot instance ${botInstanceId} (${instance.internalHost || 'no host'})`);
      error.code = 'CONTAINER_NOT_FOUND';
      error.statusCode = 404;
      throw error;
    }

    return this.docker.getContainer(match.Id);
  }

  async getStatus(companyId, botInstanceId) {
    if (!companyId || !botInstanceId) {
      // Legacy fallback
      const container = await this.resolveContainer(companyId, botInstanceId);
      const data = await container.inspect();
      return {
        companyId: null,
        botInstanceId: 'bot-primary',
        containerName: data.Name,
        status: data.State.Status,
        health: 'unknown',
        readiness: 'unknown',
        lastHeartbeatAt: null,
        stale: false,
        enabled: true,
        running: data.State.Running,
        startedAt: data.State.StartedAt,
        exitCode: data.State.ExitCode
      };
    }

    const discovery = new BotDiscoveryService(this.pool);
    const instance = await discovery.resolveInstance(companyId, botInstanceId, { enabledOnly: false });
    if (!instance) {
      const error = new Error(`Bot instance not found for company ${companyId} and instance ${botInstanceId}`);
      error.code = 'BOT_INSTANCE_NOT_FOUND';
      error.statusCode = 404;
      throw error;
    }

    let container;
    let inspectData = null;
    try {
      container = await this.resolveContainer(companyId, botInstanceId);
      inspectData = await container.inspect();
    } catch (err) {
      if (err.statusCode !== 404) {
        throw err;
      }
    }

    return {
      companyId: instance.companyId,
      botInstanceId: instance.botInstanceId,
      containerName: inspectData ? inspectData.Name : null,
      status: inspectData ? inspectData.State.Status : 'not_found',
      health: instance.health || 'unknown',
      readiness: instance.readiness || 'not_ready',
      lastHeartbeatAt: instance.lastHeartbeatAt,
      stale: instance.stale,
      enabled: instance.enabled,
      running: inspectData ? inspectData.State.Running : false,
      startedAt: inspectData ? inspectData.State.StartedAt : null,
      exitCode: inspectData ? inspectData.State.ExitCode : null
    };
  }

  async controlAction(companyId, botInstanceId, action) {
    if (companyId && botInstanceId) {
      const discovery = new BotDiscoveryService(this.pool);
      const instance = await discovery.resolveInstance(companyId, botInstanceId, { enabledOnly: false });
      if (!instance) {
        const error = new Error(`Bot instance not found for company ${companyId} and instance ${botInstanceId}`);
        error.code = 'BOT_INSTANCE_NOT_FOUND';
        error.statusCode = 404;
        throw error;
      }

      if (!instance.enabled) {
        const error = new Error(`Bot instance ${botInstanceId} is disabled and cannot perform administrative control action`);
        error.code = 'BOT_INSTANCE_DISABLED';
        error.statusCode = 403;
        throw error;
      }
    }

    const container = await this.resolveContainer(companyId, botInstanceId);
    
    if (action === 'start') {
        await container.start();
    } else if (action === 'stop') {
        await container.stop();
    } else if (action === 'restart') {
        await container.restart();
    } else {
        throw new Error(`Unsupported action: ${action}`);
    }

    return { success: true };
  }
}

module.exports = {
  BotLifecycleService,
};
