/**
 * messagePipeline.js
 * Orquestra o processamento de mensagens através de uma cadeia de middlewares (Chain of Responsibility).
 */

class MessagePipeline {
  constructor() {
    this.middlewares = [];
  }

  /**
   * Adiciona um middleware à pipeline.
   * O middleware deve ser uma função com assinatura: async (context, next) => { ... }
   * @param {Function} middleware 
   * @returns {MessagePipeline} Instância atual para encadeamento.
   */
  use(middleware) {
    if (typeof middleware !== 'function') {
      throw new Error('Middleware deve ser uma função.');
    }
    this.middlewares.push(middleware);
    return this;
  }

  /**
   * Executa a pipeline passando o contexto por cada middleware.
   * @param {Object} context - Contexto contendo { message, client, sessionManager, stateMachine, promptGuard, ... }
   * @returns {Promise<any>} Resultado do processamento final da pipeline.
   */
  async execute(context) {
    let index = 0;

    const next = async () => {
      if (index < this.middlewares.length) {
        const middleware = this.middlewares[index++];
        return await middleware(context, next);
      }
    };

    return await next();
  }
}

module.exports = MessagePipeline;
