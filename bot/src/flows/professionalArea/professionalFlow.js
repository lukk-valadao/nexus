const BaseFlow = require('../baseFlow');
const { Stages } = require('../../state/stateTypes');

class ProfessionalFlow extends BaseFlow {
  async handle(session, message, context) {
    const text = message.body.trim();
    
    // Comando 0 para saída manual
    if (text === '0') {
      session.fluxo_atual = null;
      session.etapa = Stages.MENU;
      return {
        responseText: 'Você saiu da Área Profissional. Voltando ao menu de cliente.',
        nextStage: Stages.MENU,
        nextFlow: null
      };
    }
    
    if (session.etapa === Stages.AUTENTICACAO_PRO) {
      if (text === '1234') { // Senha mockada para teste
        session.etapa = Stages.SUBMENU_PRO;
        return {
          responseText: 'Autenticado com sucesso! Bem-vindo à Área Profissional.\n\n1. Ver minha agenda\n0. Sair',
          nextStage: Stages.SUBMENU_PRO
        };
      } else {
        return {
          responseText: 'Senha incorreta. Tente novamente ou digite 0 para voltar ao menu.',
          nextStage: Stages.AUTENTICACAO_PRO
        };
      }
    }
    
    return {
      responseText: 'Área do profissional: 1. Ver minha agenda\n0. Sair',
      nextStage: session.etapa
    };
  }
}

module.exports = ProfessionalFlow;
