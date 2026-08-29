const connectionStates = require('./connectionStates');

class RecoveryManager {
  constructor({
    client,
    connectionStateManager,
    persistConnectionStatus,
    maxAttempts = 3,
    logger = console,
  } = {}) {
    if (!client) {
      throw new Error('RecoveryManager requires client instance.');
    }
    if (!connectionStateManager) {
      throw new Error('RecoveryManager requires ConnectionStateManager instance.');
    }
    if (!persistConnectionStatus) {
      throw new Error('RecoveryManager requires persistConnectionStatus function.');
    }

    this.client = client;
    this.connectionStateManager = connectionStateManager;
    this.persistConnectionStatus = persistConnectionStatus;
    this.maxAttempts = maxAttempts;
    this.logger = logger;

    this.recoveryAttempts = 0;
    this.lastRecoveryAt = null;
    this.sessionCorrupted = false;
    this.recoveryTimeoutId = null;

    // Sequential backoff delays in milliseconds
    this.backoffSequence = [5000, 15000, 30000, 60000, 120000, 300000];
  }

  getAttempts() {
    return this.recoveryAttempts;
  }

  getLastRecoveryAt() {
    return this.lastRecoveryAt;
  }

  isSessionCorrupted() {
    return this.sessionCorrupted;
  }

  setSessionCorrupted(value) {
    this.sessionCorrupted = Boolean(value);
  }

  resetRecoveryState() {
    this.logger.info?.('[RECOVERY] Resetting recovery state (successful connection established).');
    this.recoveryAttempts = 0;
    this.lastRecoveryAt = null;
    this.sessionCorrupted = false;
    if (this.recoveryTimeoutId) {
      clearTimeout(this.recoveryTimeoutId);
      this.recoveryTimeoutId = null;
    }
  }

  getBackoffDelay(attempt) {
    const idx = Math.min(attempt, this.backoffSequence.length - 1);
    return this.backoffSequence[idx];
  }

  scheduleRecovery(reason) {
    if (this.recoveryTimeoutId) {
      clearTimeout(this.recoveryTimeoutId);
    }

    const attempt = this.recoveryAttempts;
    const delayMs = this.getBackoffDelay(attempt);

    this.logger.info?.(`[RECOVERY] Scheduling recovery in ${delayMs}ms. Attempt #${attempt + 1}. Reason: ${reason}`);

    this.recoveryTimeoutId = setTimeout(async () => {
      this.recoveryTimeoutId = null;
      await this.executeRecovery(reason);
    }, delayMs);
  }

  async executeRecovery(reason) {
    try {
      this.recoveryAttempts += 1;
      this.lastRecoveryAt = new Date();

      if (reason === 'auth_failure') {
        this.sessionCorrupted = true;
      }

      this.connectionStateManager.setState(connectionStates.RECOVERING);

      await this.persistConnectionStatus({
        connectionState: connectionStates.RECOVERING,
        recoveryAttempts: this.recoveryAttempts,
        lastRecoveryAt: this.lastRecoveryAt,
        sessionCorrupted: this.sessionCorrupted,
      });

      this.logger.info?.(`[RECOVERY] Attempting client initialization. Attempt #${this.recoveryAttempts}`);

      await this.client.initialize().catch(async (err) => {
        this.logger.error?.(`[RECOVERY] Client initialization failed during recovery attempt #${this.recoveryAttempts}:`, err.message);
        await this.handleFailure('initialize_error');
      });
    } catch (error) {
      this.logger.error?.(`[RECOVERY] Failed to execute recovery cycle:`, error.message);
      this.scheduleRecovery('state_transition_error');
    }
  }

  async handleFailure(reason) {
    if (reason === 'auth_failure') {
      this.sessionCorrupted = true;
    }

    if (this.recoveryAttempts >= this.maxAttempts) {
      this.logger.warn?.(`[RECOVERY] Reached max recovery attempts (${this.maxAttempts}) with failures. Forcing transition to WAITING_QR to request new pairing.`);
      
      if (this.recoveryTimeoutId) {
        clearTimeout(this.recoveryTimeoutId);
        this.recoveryTimeoutId = null;
      }

      this.connectionStateManager.setState(connectionStates.WAITING_QR);
      await this.persistConnectionStatus({
        connectionState: connectionStates.WAITING_QR,
        recoveryAttempts: this.recoveryAttempts,
        lastRecoveryAt: this.lastRecoveryAt,
        sessionCorrupted: this.sessionCorrupted,
      });
      return;
    }

    const nextState = reason === 'auth_failure' ? connectionStates.AUTH_FAILURE : connectionStates.DISCONNECTED;
    this.connectionStateManager.setState(nextState);
    await this.persistConnectionStatus({
      connectionState: nextState,
      recoveryAttempts: this.recoveryAttempts,
      lastRecoveryAt: this.lastRecoveryAt,
      sessionCorrupted: this.sessionCorrupted,
    });

    this.scheduleRecovery(reason);
  }
}

module.exports = RecoveryManager;
