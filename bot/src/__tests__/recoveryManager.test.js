const test = require('node:test');
const assert = require('node:assert/strict');

const connectionStates = require('../runtime/connectionStates');
const { ConnectionStateManager } = require('../runtime/ConnectionStateManager');
const RecoveryManager = require('../runtime/RecoveryManager');

// Mock Client
class MockClient {
  constructor() {
    this.initCalls = 0;
    this.shouldFail = false;
  }

  async initialize() {
    this.initCalls += 1;
    if (this.shouldFail) {
      throw new Error('Initialization failure');
    }
  }
}

test('RecoveryManager - Initial State', () => {
  const connectionStateManager = new ConnectionStateManager();
  const client = new MockClient();
  const persistConnectionStatus = async () => {};

  const recoveryManager = new RecoveryManager({
    client,
    connectionStateManager,
    persistConnectionStatus,
  });

  assert.equal(recoveryManager.getAttempts(), 0);
  assert.equal(recoveryManager.getLastRecoveryAt(), null);
  assert.equal(recoveryManager.isSessionCorrupted(), false);
});

test('RecoveryManager - Backoff Delays', () => {
  const connectionStateManager = new ConnectionStateManager();
  const client = new MockClient();
  const persistConnectionStatus = async () => {};

  const recoveryManager = new RecoveryManager({
    client,
    connectionStateManager,
    persistConnectionStatus,
  });

  assert.equal(recoveryManager.getBackoffDelay(0), 5000);
  assert.equal(recoveryManager.getBackoffDelay(1), 15000);
  assert.equal(recoveryManager.getBackoffDelay(2), 30000);
  assert.equal(recoveryManager.getBackoffDelay(3), 60000);
  assert.equal(recoveryManager.getBackoffDelay(4), 120000);
  assert.equal(recoveryManager.getBackoffDelay(5), 300000);
  assert.equal(recoveryManager.getBackoffDelay(6), 300000); // capped at last element (300s)
});

test('RecoveryManager - handleFailure transitions state and schedules recovery', async () => {
  const connectionStateManager = new ConnectionStateManager();
  const client = new MockClient();
  let persistCalled = false;
  let persistData = null;

  const persistConnectionStatus = async (data) => {
    persistCalled = true;
    persistData = data;
  };

  const recoveryManager = new RecoveryManager({
    client,
    connectionStateManager,
    persistConnectionStatus,
    maxAttempts: 3,
  });

  // Call handleFailure for auth_failure
  await recoveryManager.handleFailure('auth_failure');

  assert.equal(connectionStateManager.getState(), connectionStates.AUTH_FAILURE);
  assert.equal(recoveryManager.isSessionCorrupted(), true);
  assert.ok(persistCalled);
  assert.equal(persistData.connectionState, connectionStates.AUTH_FAILURE);
  assert.equal(persistData.sessionCorrupted, true);

  // Clear timeout to prevent running in background
  recoveryManager.resetRecoveryState();
});

test('RecoveryManager - resetRecoveryState resets everything', () => {
  const connectionStateManager = new ConnectionStateManager();
  const client = new MockClient();
  const persistConnectionStatus = async () => {};

  const recoveryManager = new RecoveryManager({
    client,
    connectionStateManager,
    persistConnectionStatus,
  });

  recoveryManager.recoveryAttempts = 5;
  recoveryManager.lastRecoveryAt = new Date();
  recoveryManager.sessionCorrupted = true;

  recoveryManager.resetRecoveryState();

  assert.equal(recoveryManager.getAttempts(), 0);
  assert.equal(recoveryManager.getLastRecoveryAt(), null);
  assert.equal(recoveryManager.isSessionCorrupted(), false);
});

test('RecoveryManager - Forced Reauth State (WAITING_QR) after max attempts', async () => {
  const connectionStateManager = new ConnectionStateManager();
  const client = new MockClient();
  let latestStatePersisted = null;

  const persistConnectionStatus = async (data) => {
    latestStatePersisted = data.connectionState;
  };

  const recoveryManager = new RecoveryManager({
    client,
    connectionStateManager,
    persistConnectionStatus,
    maxAttempts: 2, // Low attempts for quick test
  });

  // Attempt 1
  recoveryManager.recoveryAttempts = 1;
  await recoveryManager.handleFailure('disconnected');
  assert.equal(connectionStateManager.getState(), connectionStates.DISCONNECTED);

  // Attempt 2 (reaches maxAttempts)
  recoveryManager.recoveryAttempts = 2;
  await recoveryManager.handleFailure('disconnected');

  // Should transition to WAITING_QR and not schedule recovery again
  assert.equal(connectionStateManager.getState(), connectionStates.WAITING_QR);
  assert.equal(latestStatePersisted, connectionStates.WAITING_QR);
  assert.equal(recoveryManager.recoveryTimeoutId, null);
});
