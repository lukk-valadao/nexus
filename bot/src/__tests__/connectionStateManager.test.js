const test = require('node:test');
const assert = require('node:assert/strict');

const connectionStates = require('../runtime/connectionStates');
const {
  ConnectionStateManager,
  deriveReadinessFromConnectionState,
  deriveHealthFromConnectionState,
  isReadyConnectionState,
} = require('../runtime/ConnectionStateManager');

test('ConnectionStateManager inicia em starting e registra transicoes', async () => {
  const manager = new ConnectionStateManager();
  const startedAt = manager.getSince();

  assert.equal(manager.getState(), connectionStates.STARTING);

  await new Promise((resolve) => setTimeout(resolve, 5));
  manager.setState(connectionStates.WAITING_QR);

  assert.equal(manager.getState(), connectionStates.WAITING_QR);
  assert.ok(manager.getSince() > startedAt);
});

test('readiness e health sao derivados do estado oficial', () => {
  assert.equal(deriveReadinessFromConnectionState(connectionStates.STARTING), 'starting');
  assert.equal(deriveReadinessFromConnectionState(connectionStates.WAITING_QR), 'waiting_qr');
  assert.equal(deriveReadinessFromConnectionState(connectionStates.READY), 'ready');
  assert.equal(deriveReadinessFromConnectionState(connectionStates.RECOVERING), 'degraded');
  assert.equal(deriveReadinessFromConnectionState(connectionStates.DEGRADED), 'degraded');
  assert.equal(deriveReadinessFromConnectionState(connectionStates.AUTH_FAILURE), 'unavailable');
  assert.equal(deriveReadinessFromConnectionState(connectionStates.DISCONNECTED), 'unavailable');

  assert.equal(deriveHealthFromConnectionState(connectionStates.READY), 'healthy');
  assert.equal(deriveHealthFromConnectionState(connectionStates.DISCONNECTED), 'unavailable');
  assert.equal(isReadyConnectionState(connectionStates.READY), true);
  assert.equal(isReadyConnectionState(connectionStates.WAITING_QR), false);
});
