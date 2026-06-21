const test = require('node:test');
const assert = require('node:assert/strict');

const { normalizeBotStatusRow } = require('../services/botStatusService');

test('normalizeBotStatusRow preserves companyId and botInstanceId for tenant-aware status', () => {
  const result = normalizeBotStatusRow({
    id: 5,
    company_id: '11111111-1111-4111-8111-111111111111',
    bot_instance_id: 'tenant-a',
    status: 'online',
    qr_required: false,
    health: 'healthy',
    last_seen: '2026-06-21T10:00:00.000Z',
    last_update: '2026-06-21T10:01:00.000Z',
    runtime: 'message-router',
    session_path: '/app/.sessions/tenant-a',
    internal_port: 3010,
    qr_code: null,
  });

  assert.equal(result.companyId, '11111111-1111-4111-8111-111111111111');
  assert.equal(result.botInstanceId, 'tenant-a');
  assert.equal(result.connected, true);
  assert.equal(result.runtime, 'message-router');
  assert.equal(result.sessionPath, '/app/.sessions/tenant-a');
  assert.equal(result.internalPort, 3010);
});

test('normalizeBotStatusRow falls back to legacy runtime label when runtime metadata is absent', () => {
  const result = normalizeBotStatusRow({
    id: 1,
    status: 'offline',
    qr_required: true,
    health: null,
    last_seen: null,
    last_update: null,
    runtime: null,
    session_path: null,
    internal_port: null,
    qr_code: 'base64',
  });

  assert.equal(result.runtime, 'legacy');
  assert.equal(result.connected, false);
  assert.equal(result.qrRequired, true);
  assert.equal(result.qrCode, 'base64');
});
