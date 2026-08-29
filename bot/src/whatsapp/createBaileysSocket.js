const EventEmitter = require('events');
const { BaileysAuthStore } = require('./baileysAuthStore');

let baileysModulePromise = null;
const defaultBaileysModuleLoader = () => import('@whiskeysockets/baileys');

function createSilentBaileysLogger() {
  const logger = { level: 'silent' };
  const noop = () => {};
  logger.trace = noop; logger.debug = noop; logger.info = noop;
  logger.warn = noop; logger.error = noop; logger.fatal = noop;
  logger.child = () => logger;
  return logger;
}

async function loadBaileysModule(moduleLoader = defaultBaileysModuleLoader) {
  if (moduleLoader !== defaultBaileysModuleLoader) {
    return moduleLoader();
  }

  if (!baileysModulePromise) {
    baileysModulePromise = defaultBaileysModuleLoader().catch((err) => {
      baileysModulePromise = null;
      throw err;
    });
  }

  return baileysModulePromise;
}

function createCredentialsUpdateHandler({ saveCreds, logger = console }) {
  return async () => {
    try {
      await saveCreds();
      logger.log?.('Baileys credentials updated');
    } catch (err) {
      logger.error?.('Failed to persist baileys creds', err?.message || err);
    }
  };
}

async function createBaileysSocket({
  logger = console,
  env = process.env,
  runtimeDir = process.cwd(),
  authDir,
  moduleLoader,
  makeSocket,
  authStore,
  authStoreFactory,
  socketConfig = {},
  onCredentialsUpdate,
} = {}) {
  const baileysModule = await loadBaileysModule(moduleLoader).catch((err) => { throw err; });

  const socketFactory = makeSocket || baileysModule?.makeWASocket || baileysModule?.default || null;
  if (typeof socketFactory !== 'function') {
    throw new Error('invalid_baileys_socket_factory');
  }

  const store = authStore || (typeof authStoreFactory === 'function'
    ? authStoreFactory({ authDir, env, logger, runtimeDir })
    : new BaileysAuthStore({ authDir, env, logger, runtimeDir }));

  const { state, saveCreds } = await store.createAuthState({ baileysModule });

  let version = socketConfig.version;
  if (!version && typeof baileysModule?.fetchLatestBaileysVersion === 'function') {
    try {
      const versionResult = await baileysModule.fetchLatestBaileysVersion(socketConfig.fetchVersionOptions || {});
      if (Array.isArray(versionResult?.version)) {
        version = versionResult.version;
      }
    } catch (err) {
      logger.warn?.('Failed to fetch latest Baileys version, falling back to default:', err?.message || err);
    }
  }

  const socket = socketFactory({
    ...(version ? { version } : {}),
    auth: state,
    ...socketConfig,
    ...(version ? { version } : {}),
  });

  if (!socket || !socket.ev || typeof socket.ev.on !== 'function') {
    throw new Error('invalid_baileys_socket');
  }

  const handleCredentialsUpdate = onCredentialsUpdate || createCredentialsUpdateHandler({ saveCreds, logger });
  socket.ev.on('creds.update', handleCredentialsUpdate);

  return {
    socket,
    detach: async () => {
      if (socket?.ev?.off) socket.ev.off('creds.update', handleCredentialsUpdate);
      else if (socket?.ev?.removeListener) socket.ev.removeListener('creds.update', handleCredentialsUpdate);
    },
  };
}

module.exports = createBaileysSocket;
module.exports.createSilentBaileysLogger = createSilentBaileysLogger;
module.exports.loadBaileysModule = loadBaileysModule;
module.exports.createCredentialsUpdateHandler = createCredentialsUpdateHandler;
