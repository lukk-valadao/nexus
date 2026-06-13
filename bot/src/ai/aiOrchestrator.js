/**
 * aiOrchestrator.js
 * Orquestrador para chamadas de IA (LLM), histórico e tratamento de dúvidas abertas.
 */

class AIOrchestrator {
  constructor(configs) {
    this.configs = configs;
  }

  /**
   * Envia uma mensagem para o modelo de IA.
   * @param {string} text - Mensagem do usuário.
   * @param {Object} session - Sessão ativa.
   * @param {string} extraContext - Instruções extras de contexto para a IA.
   * @returns {Promise<string>} Resposta gerada pela IA.
   */
  async ask(text, session, extraContext = '') {
    // Stub de orquestração de IA
    return `[IA Stub] Recebido: "${text}". Sou um assistente virtual e estou aqui para tirar dúvidas. Para agendar, volte ao menu principal.`;
  }
}

module.exports = AIOrchestrator;
