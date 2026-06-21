function normalizeBotStatusRow(row) {
  if (!row) return null;

  return {
    id: row.id,
    companyId: row.company_id || null,
    botInstanceId: row.bot_instance_id || null,
    status: row.status,
    connected: row.status === 'online',
    qrRequired: row.qr_required === true,
    health: row.health || 'unknown',
    lastSeen: row.last_seen || null,
    lastUpdate: row.last_update || null,
    runtime: row.runtime || 'legacy',
    sessionPath: row.session_path || null,
    internalPort: row.internal_port || null,
    qrCode: row.qr_code || null,
  };
}

module.exports = {
  normalizeBotStatusRow,
};
