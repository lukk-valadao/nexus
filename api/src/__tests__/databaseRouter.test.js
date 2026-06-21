const test = require('node:test');
const assert = require('node:assert/strict');
const databaseRouter = require('../db/databaseRouter');

test('databaseRouter fallbacks and connection configurations', async (t) => {
  const originalEnv = { ...process.env };

  t.afterEach(async () => {
    process.env = { ...originalEnv };
    await databaseRouter.closePools();
  });

  await t.test('readPool uses DATABASE_READ_URL when available', async () => {
    process.env.DATABASE_READ_URL = 'postgresql://read_user:read_pass@read_host:5432/read_db';
    process.env.DATABASE_WRITE_URL = 'postgresql://write_user:write_pass@write_host:5432/write_db';
    process.env.DATABASE_URL = 'postgresql://default_user:default_pass@default_host:5432/default_db';

    databaseRouter.initializePools();

    const readPool = databaseRouter.getReadPool();
    const writePool = databaseRouter.getWritePool();

    assert.equal(readPool.options.connectionString, process.env.DATABASE_READ_URL);
    assert.equal(writePool.options.connectionString, process.env.DATABASE_WRITE_URL);
  });

  await t.test('readPool falls back to DATABASE_URL when DATABASE_READ_URL is missing', async () => {
    delete process.env.DATABASE_READ_URL;
    process.env.DATABASE_URL = 'postgresql://default_user:default_pass@default_host:5432/default_db';

    databaseRouter.initializePools();

    const readPool = databaseRouter.getReadPool();
    assert.equal(readPool.options.connectionString, process.env.DATABASE_URL);
  });

  await t.test('writePool falls back to DATABASE_URL when DATABASE_WRITE_URL is missing', async () => {
    delete process.env.DATABASE_WRITE_URL;
    process.env.DATABASE_URL = 'postgresql://default_user:default_pass@default_host:5432/default_db';

    databaseRouter.initializePools();

    const writePool = databaseRouter.getWritePool();
    assert.equal(writePool.options.connectionString, process.env.DATABASE_URL);
  });

  await t.test('pools fall back to default properties when all URLs are missing', async () => {
    delete process.env.DATABASE_READ_URL;
    delete process.env.DATABASE_WRITE_URL;
    delete process.env.DATABASE_URL;

    process.env.DB_USER = 'test_user';
    process.env.DB_HOST = 'test_host';
    process.env.DB_NAME = 'test_name';
    process.env.DB_PASSWORD = 'test_password';
    process.env.DB_PORT = '5433';

    databaseRouter.initializePools();

    const readPool = databaseRouter.getReadPool();
    const writePool = databaseRouter.getWritePool();

    assert.equal(readPool.options.user, 'test_user');
    assert.equal(readPool.options.host, 'test_host');
    assert.equal(readPool.options.database, 'test_name');
    assert.equal(readPool.options.password, 'test_password');
    assert.equal(readPool.options.port, 5433);

    assert.equal(writePool.options.user, 'test_user');
    assert.equal(writePool.options.host, 'test_host');
    assert.equal(writePool.options.database, 'test_name');
    assert.equal(writePool.options.password, 'test_password');
    assert.equal(writePool.options.port, 5433);
  });
});

test('queryRead and queryWrite execution against active test DB', async (t) => {
  const originalEnv = { ...process.env };

  t.afterEach(async () => {
    process.env = { ...originalEnv };
    await databaseRouter.closePools();
  });

  await t.test('successfully executes simple queries on read and write pools', async () => {
    databaseRouter.initializePools();

    const readRes = await databaseRouter.queryRead('SELECT 1 as val');
    assert.equal(readRes.rows[0].val, 1);

    const writeRes = await databaseRouter.queryWrite('SELECT 2 as val');
    assert.equal(writeRes.rows[0].val, 2);
  });

  await t.test('logs database read queries in development/debug mode', async () => {
    process.env.NODE_ENV = 'development';
    databaseRouter.initializePools();

    const logs = [];
    const originalLog = console.log;
    console.log = (...args) => {
      logs.push(args.join(' '));
    };

    try {
      await databaseRouter.queryRead('SELECT 3 as val');
    } finally {
      console.log = originalLog;
    }

    assert.ok(logs.some((log) => log.includes('[DB_READ_QUERY]') && log.includes('SELECT 3')));
  });

  await t.test('logs database write queries in development/debug mode', async () => {
    process.env.NODE_ENV = 'development';
    databaseRouter.initializePools();

    const logs = [];
    const originalLog = console.log;
    console.log = (...args) => {
      logs.push(args.join(' '));
    };

    try {
      await databaseRouter.queryWrite('SELECT 4 as val');
    } finally {
      console.log = originalLog;
    }

    assert.ok(logs.some((log) => log.includes('[DB_WRITE_QUERY]') && log.includes('SELECT 4')));
  });
});
