const { Pool } = require('pg');

let readPool = null;
let writePool = null;

function initializePools() {
  const mainDbUrl = process.env.DATABASE_URL;
  const readDbUrl = process.env.DATABASE_READ_URL;
  const writeDbUrl = process.env.DATABASE_WRITE_URL;

  const defaultPassword = process.env.DB_PASSWORD;

  // Build the fallback configuration only if needed
  const buildDefaultConfig = () => {
    if (!defaultPassword) {
      throw new Error('Missing database connection configuration. Please define DATABASE_URL or DB_PASSWORD.');
    }
    return {
      user: process.env.DB_USER || 'whatabotz',
      host: process.env.DB_HOST || 'localhost',
      database: process.env.DB_NAME || 'whatabotz_data',
      password: defaultPassword,
      port: parseInt(process.env.DB_PORT || '5432', 10),
    };
  };

  // Write Pool configuration
  if (writeDbUrl) {
    writePool = new Pool({ connectionString: writeDbUrl });
  } else if (mainDbUrl) {
    writePool = new Pool({ connectionString: mainDbUrl });
  } else {
    writePool = new Pool(buildDefaultConfig());
  }

  // Read Pool configuration
  if (readDbUrl) {
    readPool = new Pool({ connectionString: readDbUrl });
  } else if (mainDbUrl) {
    readPool = new Pool({ connectionString: mainDbUrl });
  } else {
    // If DATABASE_READ_URL/DATABASE_URL are not defined, check if we can reuse writePool
    // or instantiate fallback configuration separately.
    readPool = new Pool(buildDefaultConfig());
  }
}

function getReadPool() {
  if (!readPool) {
    initializePools();
  }
  return readPool;
}

function getWritePool() {
  if (!writePool) {
    initializePools();
  }
  return writePool;
}

function isDebugEnabled(options) {
  return process.env.DB_DEBUG === 'true' || process.env.NODE_ENV === 'development' || options.debug === true;
}

async function queryRead(sql, params = [], options = {}) {
  const pool = getReadPool();
  const start = Date.now();
  const debug = isDebugEnabled(options);
  try {
    const res = await pool.query(sql, params);
    if (debug) {
      const duration = Date.now() - start;
      const sanitizedSql = sql.trim().replace(/\s+/g, ' ').substring(0, 100);
      console.log(`[DB_READ_QUERY] duration=${duration}ms sql="${sanitizedSql}..."`);
    }
    return res;
  } catch (err) {
    if (debug) {
      console.error(`[DB_READ_QUERY_ERROR] sql="${sql.substring(0, 100)}" error="${err.message}"`);
    }
    throw err;
  }
}

async function queryWrite(sql, params = [], options = {}) {
  const pool = getWritePool();
  const start = Date.now();
  const debug = isDebugEnabled(options);
  try {
    const res = await pool.query(sql, params);
    if (debug) {
      const duration = Date.now() - start;
      const sanitizedSql = sql.trim().replace(/\s+/g, ' ').substring(0, 100);
      console.log(`[DB_WRITE_QUERY] duration=${duration}ms sql="${sanitizedSql}..."`);
    }
    return res;
  } catch (err) {
    if (debug) {
      console.error(`[DB_WRITE_QUERY_ERROR] sql="${sql.substring(0, 100)}" error="${err.message}"`);
    }
    throw err;
  }
}

async function closePools() {
  if (readPool) {
    await readPool.end();
    readPool = null;
  }
  if (writePool) {
    await writePool.end();
    writePool = null;
  }
}

module.exports = {
  getReadPool,
  getWritePool,
  queryRead,
  queryWrite,
  closePools,
  initializePools
};
