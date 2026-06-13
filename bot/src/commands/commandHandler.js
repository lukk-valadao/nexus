/**
 * commandHandler.js
 * Interceptor/Middleware de comandos globais.
 */

const { findCommand } = require('./commandRegistry');
const { ProtectedStages } = require('../state/stateTypes');

class CommandHandler {
  /**
   * @param {NotificationBridge} notificationBridge - Ponte de eventos para observabilidade.
   */
  constructor(notificationBridge) {
    this.notificationBridge = notificationBridge;
  }

  /**
   * Middleware para o MessagePipeline.
   * Intercepta comandos se a etapa conversacional não for protegida.
   */
  async handle(ctx, next) {
    const text = ctx.message.body;
    const session = ctx.session;

    // Se a etapa da sessão for protegida, passa direto para o fluxo ativo
    const isProtected = ProtectedStages.has(session.etapa);
    if (isProtected) {
      return await next();
    }

    const command = findCommand(text);
    if (command) {
      const result = command.execute(session);

      // Notifica/Emite eventos na ponte de notificação
      if (this.notificationBridge && result.events) {
        for (const eventName of result.events) {
          this.notificationBridge.notify(eventName, {
            userId: ctx.message.from,
            session
          });
        }
      }

      // Preenche a resposta do contexto da pipeline
      ctx.response = {
        responseText: result.reply,
        nextStage: result.nextStage,
        nextFlow: result.nextFlow,
        clearSession: result.clearSession,
        handled: true
      };

      return ctx.response;
    }

    return await next();
  }
}

module.exports = CommandHandler;
