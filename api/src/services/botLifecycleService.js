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

  async getInventory() {
    const discovery = new BotDiscoveryService(this.pool);
    const dbInstances = await discovery.listInstances({ enabledOnly: false });
    
    const containers = await this.docker.listContainers({ all: true });

    const instances = [];
    let running = 0;
    let stopped = 0;
    let stale = 0;
    let disabled = 0;
    let ready = 0;
    let not_ready = 0;

    for (const dbInstance of dbInstances) {
      let containerMatch = containers.find(c =>
        c.Labels?.['nexus.company_id'] === dbInstance.companyId &&
        c.Labels?.['nexus.bot_instance_id'] === dbInstance.botInstanceId
      );

      if (!containerMatch && dbInstance.internalHost) {
        containerMatch = containers.find(c =>
          c.Labels?.['com.docker.compose.service'] === dbInstance.internalHost
        );
      }

      if (!containerMatch && dbInstance.internalHost) {
        containerMatch = containers.find(c =>
          c.Names?.some(name => name.includes(dbInstance.internalHost))
        );
      }

      const isInstanceStale = dbInstance.stale;
      const isInstanceEnabled = dbInstance.enabled;
      
      if (!isInstanceEnabled) {
        disabled++;
      }
      
      if (isInstanceStale) {
        stale++;
      }

      const status = containerMatch ? (containerMatch.State || containerMatch.Status) : 'not_found';
      if (status === 'running') {
        running++;
      } else {
        stopped++;
      }

      if (dbInstance.readiness === 'ready') {
        ready++;
      } else {
        not_ready++;
      }

      instances.push({
        companyId: dbInstance.companyId,
        botInstanceId: dbInstance.botInstanceId,
        internalHost: dbInstance.internalHost,
        internalPort: dbInstance.internalPort,
        status,
        health: dbInstance.health || 'unknown',
        readiness: dbInstance.readiness || 'not_ready',
        enabled: isInstanceEnabled,
        stale: isInstanceStale,
        lastHeartbeatAt: dbInstance.lastHeartbeatAt,
        sessionPath: dbInstance.sessionPath,
        runtime: dbInstance.runtime,
        containerName: containerMatch ? (containerMatch.Names ? containerMatch.Names[0] : null) : null,
        containerState: containerMatch ? containerMatch.State : null
      });
    }

    return {
      summary: {
        total: dbInstances.length,
        running,
        stopped,
        stale,
        disabled,
        ready,
        not_ready
      },
      instances
    };
  }

  async getLogs(companyId, botInstanceId, tail = 100) {
    const container = await this.resolveContainer(companyId, botInstanceId);
    const logsBuffer = await container.logs({
      stdout: true,
      stderr: true,
      tail: tail,
      follow: false
    });
    
    let offset = 0;
    let stdout = '';
    let stderr = '';
    
    while (offset < logsBuffer.length) {
      if (offset + 8 > logsBuffer.length) break;
      const type = logsBuffer.readUInt8(offset);
      const size = logsBuffer.readUInt32BE(offset + 4);
      offset += 8;
      
      if (offset + size > logsBuffer.length) break;
      const content = logsBuffer.toString('utf8', offset, offset + size);
      offset += size;
      
      if (type === 2) {
        stderr += content;
      } else {
        stdout += content;
      }
    }
    
    if (stdout === '' && stderr === '' && logsBuffer.length > 0) {
      return logsBuffer.toString('utf8');
    }
    
    return stdout + stderr;
  }
}

module.exports = {
  BotLifecycleService,
};
