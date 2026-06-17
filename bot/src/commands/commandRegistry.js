/**
 * commandRegistry.js
 * Registrador de comandos globais e seus respectivos comportamentos.
 */

const { Stages } = require('../state/stateTypes');

const CommandRegistry = {
  menu: {
    triggers: ['menu', 'principal', 'inicio'],
    eventName: 'COMMAND_MENU',
    execute: (session) => {
      // Limpa fluxo atual
      session.fluxo_atual = null;
      session.etapa = Stages.MENU;
      
      return {
        handled: true,
        nextFlow: null,
        nextStage: Stages.MENU,
        reply: 'Menu Principal:\n\n1. Agendar Horário\n2. Ver Serviços\n0. Sair',
        clearSession: true,
        events: ['COMMAND_MENU']
      };
    }
  },

  voltar: {
    triggers: ['voltar', 'anterior'],
    eventName: 'COMMAND_BACK',
    execute: (session) => {
      // Tenta recuperar do navigationStack
      if (!session.navigationStack || session.navigationStack.length === 0) {
        return {
          handled: true,
          nextFlow: session.fluxo_atual,
          nextStage: session.etapa,
          reply: 'Não há etapa anterior para voltar.',
          clearSession: false,
          events: ['COMMAND_BACK']
        };
      }

      const prevStage = session.navigationStack.pop();
      session.etapa = prevStage;

      // Se voltar para o menu ou inicio, limpa o fluxo atual
      if (prevStage === Stages.MENU || prevStage === Stages.INICIO) {
        session.fluxo_atual = null;
      }

      return {
        handled: true,
        nextFlow: session.fluxo_atual,
        nextStage: prevStage,
        reply: `Voltando para a etapa: ${prevStage}`,
        clearSession: false,
        events: ['COMMAND_BACK']
      };
    }
  },

  cancelar: {
    triggers: ['cancelar', 'cancel', 'sair', 'parar'],
    eventName: 'COMMAND_CANCEL',
    execute: (session) => {
      // Limpa fluxo atual e dados transitórios
      session.fluxo_atual = null;
      session.etapa = Stages.MENU;
      
      // Limpa dados de contexto temporário (booking, etc.)
      session.contexto = {};

      return {
        handled: true,
        nextFlow: null,
        nextStage: Stages.MENU,
        reply: 'Atendimento encerrado. Quando quiser começar de novo, digite menu.',
        clearSession: true,
        events: ['COMMAND_CANCEL']
      };
    }
  },

  ajuda: {
    triggers: ['ajuda', 'help', 'socorro'],
    eventName: 'COMMAND_HELP',
    execute: (session) => {
      // Retorna ajuda contextual sem alterar estado ou fluxo da sessão
      let helpText = 'Como posso te ajudar? Digite "menu" para ir às opções ou "cancelar" para parar o fluxo atual.';
      
      if (session.fluxo_atual === 'booking') {
        helpText = 'Você está no fluxo de agendamento. Digite a informação solicitada ou "cancelar" para sair.';
      } else if (session.fluxo_atual === 'onboarding') {
        helpText = 'Estamos realizando o seu cadastro. Por favor, nos informe o seu nome para prosseguir.';
      }

      return {
        handled: true,
        nextFlow: session.fluxo_atual,
        nextStage: session.etapa,
        reply: helpText,
        clearSession: false,
        events: ['COMMAND_HELP']
      };
    }
  }
};

/**
 * Encontra a definição do comando correspondente ao texto do usuário.
 */
function findCommand(text) {
  const clean = text.toLowerCase().trim();
  for (const [key, cmd] of Object.entries(CommandRegistry)) {
    if (cmd.triggers.includes(clean)) {
      return { key, ...cmd };
    }
  }
  return null;
}

module.exports = {
  CommandRegistry,
  findCommand
};
