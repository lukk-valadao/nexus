const Redis = require('ioredis');

const DEFAULT_REDIS_PORT = 6379;

function buildRedisConnectionOptions(env = process.env) {
  if (env.REDIS_URL) {
    return {
      connectionName: env.REDIS_CONNECTION_NAME || 'nexus-jobs',
      url: env.REDIS_URL,
    };
  }

  return {
    host: env.REDIS_HOST || 'redis',
    port: Number(env.REDIS_PORT || DEFAULT_REDIS_PORT),
    username: env.REDIS_USERNAME || undefined,
    password: env.REDIS_PASSWORD || undefined,
    db: env.REDIS_DB ? Number(env.REDIS_DB) : undefined,
    connectionName: env.REDIS_CONNECTION_NAME || 'nexus-jobs',
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
  };
}

function createRedisClient(env = process.env) {
  const options = buildRedisConnectionOptions(env);

  if (options.url) {
    return new Redis(options.url, {
      connectionName: options.connectionName,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      lazyConnect: true,
    });
  }

  return new Redis({
    ...options,
    url: undefined,
  });
}

module.exports = {
  buildRedisConnectionOptions,
  createRedisClient,
};
