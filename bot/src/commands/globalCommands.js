/**
 * globalCommands.js
 * Adaptador legado para manter retrocompatibilidade com chamadas diretas
 * delegando para o novo CommandRegistry centralizado.
 */

const { findCommand } = require('./commandRegistry');

/**
 * Verifica se a mensagem contém um comando global cadastrado.
 * @param {string} text - Texto do usuário.
 * @returns {boolean} True se for comando global.
 */
function isGlobalCommand(text) {
  return findCommand(text) !== null;
}

/**
 * Executa o comando global correspondente.
 * @param {string} text - Texto do comando.
 * @param {Object} session - Sessão do usuário.
 * @returns {Object|null} FlowResult ou null.
 */
function executeGlobalCommand(text, session) {
  const cmd = findCommand(text);
  if (cmd) {
    const result = cmd.execute(session);
    return {
      responseText: result.reply,
      nextStage: result.nextStage,
      nextFlow: result.nextFlow,
      clearSession: result.clearSession
    };
  }
  return null;
}

module.exports = {
  isGlobalCommand,
  executeGlobalCommand
};
