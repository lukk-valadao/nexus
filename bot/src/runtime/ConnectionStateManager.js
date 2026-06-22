const CONNECTION_STATES = require('./connectionStates');

const READINESS_BY_STATE = {
  [CONNECTION_STATES.STARTING]: 'starting',
  [CONNECTION_STATES.WAITING_QR]: 'waiting_qr',
  [CONNECTION_STATES.READY]: 'ready',
  [CONNECTION_STATES.RECOVERING]: 'degraded',
  [CONNECTION_STATES.DEGRADED]: 'degraded',
  [CONNECTION_STATES.AUTH_FAILURE]: 'unavailable',
  [CONNECTION_STATES.DISCONNECTED]: 'unavailable',
};

const HEALTH_BY_STATE = {
  [CONNECTION_STATES.STARTING]: 'starting',
  [CONNECTION_STATES.WAITING_QR]: 'waiting_qr',
  [CONNECTION_STATES.READY]: 'healthy',
  [CONNECTION_STATES.RECOVERING]: 'degraded',
  [CONNECTION_STATES.DEGRADED]: 'degraded',
  [CONNECTION_STATES.AUTH_FAILURE]: 'unavailable',
  [CONNECTION_STATES.DISCONNECTED]: 'unavailable',
};

const VALID_STATES = new Set(Object.values(CONNECTION_STATES));

class ConnectionStateManager {
  constructor(initialState = CONNECTION_STATES.STARTING) {
    this.assertState(initialState);
    this.state = initialState;
    this.changedAt = new Date();
  }

  assertState(state) {
    if (!VALID_STATES.has(state)) {
      throw new Error(`Invalid connection state: ${state}`);
    }
  }

  setState(state) {
    this.assertState(state);

    if (this.state === state) {
      return this.state;
    }

    this.state = state;
    this.changedAt = new Date();
    return this.state;
  }

  getState() {
    return this.state;
  }

  getSince() {
    return this.changedAt;
  }
}

function deriveReadinessFromConnectionState(state) {
  return READINESS_BY_STATE[state] || 'unavailable';
}

function deriveHealthFromConnectionState(state) {
  return HEALTH_BY_STATE[state] || 'unavailable';
}

function isReadyConnectionState(state) {
  return state === CONNECTION_STATES.READY;
}

module.exports = {
  ConnectionStateManager,
  deriveReadinessFromConnectionState,
  deriveHealthFromConnectionState,
  isReadyConnectionState,
};
