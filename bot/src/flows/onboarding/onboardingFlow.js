const BaseFlow = require('../baseFlow');
const { Stages, Flows } = require('../../state/stateTypes');

class OnboardingFlow extends BaseFlow {
  async handle(session, message, context) {
    const text = message.body.trim();
    
    if (session.etapa === Stages.INICIO) {
      session.etapa = Stages.COLETAR_NOME;
      return {
        responseText: 'Olá! Seja bem-vindo à Barbearia. Como posso te chamar?',
        nextStage: Stages.COLETAR_NOME
      };
    }
    
    if (session.etapa === Stages.COLETAR_NOME) {
      // Cadastro mínimo: guarda o nome
      session.nome = text;
      session.etapa = Stages.MENU;
      session.fluxo_atual = null; // volta para o menu
      return {
        responseText: `Prazer, ${text}! Cadastro mínimo realizado com sucesso. Como posso te ajudar hoje?\n\n1. Agendar Horário\n2. Ver Serviços\n0. Sair`,
        nextStage: Stages.MENU,
        nextFlow: null
      };
    }
    
    return {
      responseText: 'Desculpe, não entendi. Como posso te ajudar?',
      nextStage: session.etapa
    };
  }
}

module.exports = OnboardingFlow;
