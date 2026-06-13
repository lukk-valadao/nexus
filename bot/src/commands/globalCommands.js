/**
 * globalCommands.js
 * Tratamento de comandos globais que podem interromper fluxos ativos
 * (exceto quando o estado atual estiver na lista de ProtectedStages).
 */

const { Stages } = require('../state/stateTypes');

const GlobalCommands = {
  menu: (session) => {
    session.fluxo_atual = null;
    session.etapa = Stages.MENU;
    return {
      responseText: 'Menu Principal:\n\n1. Agendar Horário\n2. Ver Serviços\n0. Sair',
      nextStage: Stages.MENU,
      nextFlow: null
    };
  },
  cancelar: (session) => {
    session.fluxo_atual = null;
    session.etapa = Stages.MENU;
    return {
      responseText: 'Operação cancelada. Voltando ao menu principal.',
      nextStage: Stages.MENU,
      nextFlow: null
    };
  },
  voltar: (session) => {
    session.fluxo_atual = null;
    session.etapa = Stages.MENU;
    return {
      responseText: 'Voltando ao menu principal.',
      nextStage: Stages.MENU,
      nextFlow: null
    };
  }
};

/**
 * Verifica se a mensagem contém um comando global executável.
 * @param {string} text - Texto normalizado da mensagem.
 * @returns {boolean} True se for um comando global.
 */
function isGlobalCommand(text) {
  const cleanText = text.toLowerCase().trim();
  return ['menu', 'cancelar', 'voltar', 'sair'].includes(cleanText);
}

/**
 * Executa o comando global correspondente.
 * @param {string} text - Texto do comando.
 * @param {Object} session - Sessão do usuário.
 * @returns {Object|null} Resposta do comando ou null se não aplicável.
 */
function executeGlobalCommand(text, session) {
  const cleanText = text.toLowerCase().trim();
  if (cleanText === 'menu') return GlobalCommands.menu(session);
  if (cleanText === 'cancelar' || cleanText === 'sair') return GlobalCommands.cancelar(session);
  if (cleanText === 'voltar') return GlobalCommands.voltar(session);
  return null;
}

module.exports = {
  isGlobalCommand,
  executeGlobalCommand
};
