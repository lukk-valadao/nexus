const EventEmitter = require('events');

class NotificationBridge extends EventEmitter {
  constructor() {
    super();
    // Registra listeners padrão de teste
    this.on('COMMAND_MENU', (data) => this._logEvent('COMMAND_MENU', data));
    this.on('COMMAND_BACK', (data) => this._logEvent('COMMAND_BACK', data));
    this.on('COMMAND_CANCEL', (data) => this._logEvent('COMMAND_CANCEL', data));
    this.on('COMMAND_HELP', (data) => this._logEvent('COMMAND_HELP', data));
  }

  /**
   * Loga o evento emitido no terminal/logs (desenvolvimento/teste).
   */
  _logEvent(event, data) {
    console.log(`[EVENT] ${event} emitido para usuário ${data.userId}`, data);
  }

  /**
   * Emite e notifica o dashboard sobre um evento.
   * @param {string} eventName - Nome do evento.
   * @param {Object} data - Payload do evento.
   */
  notify(eventName, data) {
    this.emit(eventName, data);
  }
}

module.exports = NotificationBridge;
