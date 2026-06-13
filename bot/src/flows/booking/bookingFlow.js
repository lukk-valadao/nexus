const BaseFlow = require('../baseFlow');
const { Stages } = require('../../state/stateTypes');

class BookingFlow extends BaseFlow {
  async handle(session, message, context) {
    // Stub do fluxo de agendamento
    return {
      responseText: 'Você entrou no fluxo de agendamento. Este é um stub.',
      nextStage: Stages.AGUARDANDO_SERVICO
    };
  }
}

module.exports = BookingFlow;
