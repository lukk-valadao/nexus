function isStale(row, thresholdSeconds = 60) {
  const lastHeartbeat = row.last_heartbeat_at || row.last_seen;
  if (!lastHeartbeat) return true;
  const lastTime = new Date(lastHeartbeat).getTime();
  const diffMs = Date.now() - lastTime;
  return diffMs > thresholdSeconds * 1000;
}

function getInternalBaseUrl(row) {
  if (!row.internal_host || !row.internal_port) return null;
  return `http://${row.internal_host}:${row.internal_port}`;
}

function mapRow(row, thresholdSeconds = 60) {
  const connectionState = row.connection_state || (row.status === 'online' ? 'ready' : 'disconnected');
  const readiness = row.readiness || (
    connectionState === 'starting'
      ? 'starting'
      : connectionState === 'waiting_qr'
        ? 'waiting_qr'
        : connectionState === 'ready'
          ? 'ready'
          : connectionState === 'recovering' || connectionState === 'degraded'
            ? 'degraded'
            : 'unavailable'
  );

  return {
    companyId: row.company_id,
    botInstanceId: row.bot_instance_id,
    status: row.status,
    connectionState,
    health: row.health,
    readiness,
    internalHost: row.internal_host,
    internalPort: row.internal_port,
    internalBaseUrl: getInternalBaseUrl(row),
    lastHeartbeatAt: row.last_heartbeat_at,
    stateChangedAt: row.state_changed_at || row.last_update || row.last_seen || null,
    lastSeen: row.last_seen,
    enabled: row.enabled !== false,
    stale: isStale(row, thresholdSeconds),
  };
}

class BotDiscoveryService {
  constructor(pool) {
    this.pool = pool;
  }

  async listInstances(options = {}) {
    let query = `SELECT * FROM bot_status`;
    const params = [];
    const clauses = [];

    if (options.enabledOnly !== false) {
      clauses.push(`enabled = true`);
    }

    if (options.companyId) {
      params.push(options.companyId);
      clauses.push(`company_id = $${params.length}`);
    }

    if (options.botInstanceId) {
      params.push(options.botInstanceId);
      clauses.push(`bot_instance_id = $${params.length}`);
    }

    if (clauses.length > 0) {
      query += ` WHERE ` + clauses.join(' AND ');
    }

    query += ` ORDER BY last_heartbeat_at DESC`;

    const res = await this.pool.query(query, params);
    const threshold = options.thresholdSeconds !== undefined ? options.thresholdSeconds : 60;
    return res.rows.map(row => mapRow(row, threshold));
  }

  async resolveInstance(companyId, botInstanceId = null, options = {}) {
    let query = `SELECT * FROM bot_status WHERE company_id = $1`;
    const params = [companyId];

    if (options.enabledOnly !== false) {
      query += ` AND enabled = true`;
    }

    if (botInstanceId) {
      params.push(botInstanceId);
      query += ` AND bot_instance_id = $2`;
    }

    query += ` ORDER BY last_heartbeat_at DESC LIMIT 1`;

    const res = await this.pool.query(query, params);
    if (res.rows.length === 0) return null;

    const threshold = options.thresholdSeconds !== undefined ? options.thresholdSeconds : 60;
    return mapRow(res.rows[0], threshold);
  }
}

module.exports = {
  BotDiscoveryService,
  isStale,
  getInternalBaseUrl,
  mapRow,
};
