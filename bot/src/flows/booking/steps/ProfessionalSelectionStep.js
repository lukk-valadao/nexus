const { Stages } = require('../../../state/stateTypes');
const TantoFazStrategy = require('../strategies/TantoFazStrategy');

class ProfessionalSelectionStep {
  constructor() {
    this.tantoFazStrategy = new TantoFazStrategy();
  }

  _normalizar(text) {
    if (!text) return '';
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  async execute(session, message, context, services) {
    const text = message.body.trim();
    const booking = session.contexto.booking;
    const availabilityService = services.availabilityService;

    // Obtém lista de equipe
    let staff = [];
    try {
      staff = await availabilityService.getProfessionals();
    } catch (e) {
      console.error('[ProfessionalSelectionStep] Falha ao obter equipe:', e.message);
    }
    if (!Array.isArray(staff) || staff.length === 0) {
      staff = context.configs?.company?.staff || [];
      staff = staff.filter(p => p?.ativo !== false);
    }

    const normalizedInput = this._normalizar(text);

    let chosenProfessional = null;
    let isTantoFaz = false;

    const num = parseInt(text, 10);
    // Opção Tanto Faz por número: última opção da lista (índice staff.length + 1)
    if (!isNaN(num)) {
      if (num === staff.length + 1) {
        isTantoFaz = true;
      } else if (num > 0 && num <= staff.length) {
        chosenProfessional = staff[num - 1];
      }
    } else if (normalizedInput.includes('tanto faz') || normalizedInput.includes('tanto_faz') || normalizedInput === 'qualquer' || normalizedInput === 'todos') {
      isTantoFaz = true;
    } else if (text.length >= 2) {
      chosenProfessional = staff.find(p => {
        const nameNorm = this._normalizar(p.name || p.nome);
        return nameNorm.includes(normalizedInput) || normalizedInput.includes(nameNorm);
      });
    }

    if (!chosenProfessional && !isTantoFaz) {
      // Repete o prompt se a entrada não for válida
      const prompt = 'Quer escolher um profissional?\n\n' +
        staff.map((p, index) => `${index + 1} - ${p.name || p.nome}`).join('\n') +
        `\n${staff.length + 1} - Tanto faz`;

      return {
        status: 'retry',
        messageToSend: prompt
      };
    }

    // Configura o profissional no contexto de agendamento
    if (isTantoFaz) {
      const updated = this.tantoFazStrategy.preparePayload(booking);
      Object.assign(booking, updated);
    } else {
      booking.professionalId = chosenProfessional.id;
      booking.professionalName = chosenProfessional.name || chosenProfessional.nome;
      booking.professionalPreference = 'explicit';
    }

    // Carrega opções de datas disponíveis
    const service = { id: booking.serviceId, duration_min: booking.durationMin };
    let dateOptions = [];
    try {
      dateOptions = await availabilityService.getAvailableDates({
        service,
        professionalId: booking.professionalId,
        limit: 5
      });
    } catch (e) {
      console.error('[ProfessionalSelectionStep] Falha ao obter datas:', e.message);
    }

    booking.dateOptions = dateOptions;

    if (dateOptions.length === 0) {
      const emptyMsg = context.configs?.flows?.booking?.empty_slots_message || 'No momento não encontrei horários livres para essa opção. Quer tentar outra data ou outro profissional?';
      return {
        status: 'fallback',
        messageToSend: emptyMsg
      };
    }

    const datePrompt = 'Escolha uma data para o atendimento:\n\n' +
      dateOptions.map((item, index) => `${index + 1} - ${item.label}`).join('\n');

    return {
      status: 'success',
      nextStep: Stages.AGUARDANDO_DATA,
      messageToSend: datePrompt
    };
  }
}

module.exports = ProfessionalSelectionStep;
