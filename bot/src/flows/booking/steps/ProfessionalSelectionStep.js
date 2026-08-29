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
    const normalizedInput = this._normalizar(text);
    const booking = session.contexto.booking || {};
    const availabilityService = services.availabilityService;

    // Obtém lista de equipe
    let staff = [];
    if (Array.isArray(booking.eligibleStaff) && booking.eligibleStaff.length > 0) {
      staff = booking.eligibleStaff;
    } else {
      try {
        staff = await availabilityService.getProfessionals();
      } catch (e) {
        console.error('[ProfessionalSelectionStep] Falha ao obter equipe:', e.message);
      }
      if (!Array.isArray(staff) || staff.length === 0) {
        staff = context.configs?.company?.staff || [];
        staff = staff.filter((p) => p?.ativo !== false);
      }

      // Filtra por serviços do combo se existirem
      if (Array.isArray(booking.selectedServices) && booking.selectedServices.length > 0) {
        staff = staff.filter((p) =>
          booking.selectedServices.every(
            (s) => !Array.isArray(s.professionals) || s.professionals.length === 0 || s.professionals.includes(p.id)
          )
        );
      }
    }

    if (text === '0' || ['voltar', 'resumo'].includes(normalizedInput)) {
      const summaryLines = (booking.selectedServices || []).map(
        (s) => `• ${s.name} (${s.durationMin} min - R$ ${Number(s.price).toFixed(2)})`
      ).join('\n');

      const prompt = `📋 *Resumo do Atendimento:*\n${summaryLines}\n\n` +
        `⏱ *Duração total:* ${booking.durationMin} min\n` +
        `💰 *Valor total:* R$ ${Number(booking.totalPrice).toFixed(2)}\n\n` +
        `1 - Continuar para escolher profissional e data\n` +
        `2 - Adicionar mais um serviço\n` +
        ((booking.selectedServices || []).length > 1 ? `3 - Remover um serviço\n` : '') +
        `0 - Cancelar agendamento`;

      return {
        status: 'success',
        nextStep: Stages.AGUARDANDO_CONFIRMACAO_COMBO,
        messageToSend: prompt,
      };
    }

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
      chosenProfessional = staff.find((p) => {
        const nameNorm = this._normalizar(p.name || p.nome);
        return nameNorm.includes(normalizedInput) || normalizedInput.includes(nameNorm);
      });
    }

    if (!chosenProfessional && !isTantoFaz) {
      // Repete o prompt se a entrada não for válida
      const prompt = 'Quer escolher um profissional?\n\n' +
        staff.map((p, index) => `${index + 1} - ${p.name || p.nome}`).join('\n') +
        `\n${staff.length + 1} - Tanto faz` +
        `\n\n0 - Voltar ao resumo do combo`;

      return {
        status: 'retry',
        messageToSend: prompt,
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

    // Carrega opções de datas disponíveis com a duração consolidada do combo
    const service = { id: booking.serviceId, duration_min: booking.durationMin };
    let dateOptions = [];
    try {
      dateOptions = await availabilityService.getAvailableDates({
        service,
        professionalId: booking.professionalId,
        limit: 5,
      });
    } catch (e) {
      console.error('[ProfessionalSelectionStep] Falha ao obter datas:', e.message);
    }

    booking.dateOptions = dateOptions;

    if (dateOptions.length === 0) {
      const emptyMsg = context.configs?.flows?.booking?.empty_slots_message || 'No momento não encontrei horários livres para essa opção. Quer tentar outra data ou outro profissional?';
      return {
        status: 'fallback',
        messageToSend: emptyMsg,
      };
    }

    const datePrompt = 'Escolha uma data para o atendimento:\n\n' +
      dateOptions.map((item, index) => `${index + 1} - ${item.label}`).join('\n');

    return {
      status: 'success',
      nextStep: Stages.AGUARDANDO_DATA,
      messageToSend: datePrompt,
    };
  }
}

module.exports = ProfessionalSelectionStep;
