/**
 * baseFlow.js
 * Classe abstrata base para todos os handlers de fluxos conversacionais.
 */

class BaseFlow {
  /**
   * Processa a mensagem do usuário dentro do contexto do fluxo específico.
   * @param {Object} session - Objeto de sessão carregado do banco.
   * @param {Object} message - Objeto de mensagem normalizado.
   * @param {Object} context - Objeto contendo serviços injetados ou utilitários.
   * @returns {Promise<Object>} Resultado contendo { responseText, nextStage, nextFlow, clearSession }
   */
  async handle(session, message, context) {
    throw new Error('Método handle() deve ser implementado pelo fluxo herdado.');
  }
}

module.exports = BaseFlow;
