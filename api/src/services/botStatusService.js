function deriveConnectionState(row) {
  if (row.connection_state) return row.connection_state;

  switch (row.status) {
    case 'starting':
      return 'starting';
    case 'waiting_qr':
      return 'waiting_qr';
    case 'online':
      return 'ready';
    case 'offline':
    default:
      return 'disconnected';
  }
}

function deriveReadiness(connectionState, row) {
  if (row.readiness) return row.readiness;

  switch (connectionState) {
    case 'starting':
      return 'starting';
    case 'waiting_qr':
      return 'waiting_qr';
    case 'ready':
      return 'ready';
    case 'recovering':
    case 'degraded':
      return 'degraded';
    case 'auth_failure':
    case 'disconnected':
    default:
      return 'unavailable';
  }
}

function normalizeBotStatusRow(row) {
  if (!row) return null;

  const connectionState = deriveConnectionState(row);
  const readiness = deriveReadiness(connectionState, row);
  const since = row.state_changed_at || row.last_update || row.last_seen || null;

  return {
    id: row.id,
    companyId: row.company_id || null,
    botInstanceId: row.bot_instance_id || null,
    status: row.status,
    connected: connectionState === 'ready',
    connectionState,
    qrRequired: row.qr_required === true,
    health: row.health || 'unknown',
    readiness,
    since,
    lastSeen: row.last_seen || null,
    lastHeartbeatAt: row.last_heartbeat_at || null,
    lastUpdate: row.last_update || null,
    runtime: row.runtime || 'legacy',
    sessionPath: row.session_path || null,
    internalPort: row.internal_port || null,
    internalHost: row.internal_host || null,
    qrCode: row.qr_code || null,
    recoveryAttempts: row.recovery_attempts || 0,
    lastRecoveryAt: row.last_recovery_at || null,
    sessionCorrupted: row.session_corrupted === true,
  };
}

module.exports = {
  normalizeBotStatusRow,
};
