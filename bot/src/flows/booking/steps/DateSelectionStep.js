const { Stages } = require('../../../state/stateTypes');
const TantoFazStrategy = require('../strategies/TantoFazStrategy');

class DateSelectionStep {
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

    const normalizedInput = this._normalizar(text);
    const dateOptions = booking.dateOptions || [];

    let selectedDate = null;

    // Processa escolha da data
    const num = parseInt(text, 10);
    if (!isNaN(num) && num > 0 && num <= dateOptions.length) {
      selectedDate = dateOptions[num - 1];
    } else if (normalizedInput === 'hoje' || normalizedInput === 'hj') {
      selectedDate = dateOptions[0]; // assume primeira opção
    }

    if (!selectedDate) {
      // Repete o prompt se a entrada for inválida
      const prompt = 'Escolha uma data para o atendimento:\n\n' +
        dateOptions.map((item, index) => `${index + 1} - ${item.label}`).join('\n');

      return {
        status: 'retry',
        messageToSend: prompt
      };
    }

    booking.date = selectedDate.value;

    // Carrega horários disponíveis
    const service = { id: booking.serviceId, duration_min: booking.durationMin };
    let timeOptions = [];
    try {
      timeOptions = await availabilityService.getAvailableTimes({
        service,
        date: booking.date,
        professionalId: booking.professionalId,
        limit: 8
      });
    } catch (e) {
      console.error('[DateSelectionStep] Falha ao obter horários:', e.message);
    }

    // Aplica estratégia de Tanto Faz se selecionada
    if (booking.professionalPreference === 'any') {
      timeOptions = this.tantoFazStrategy.deduplicateSlots(timeOptions);
    }

    booking.timeOptions = timeOptions;

    if (timeOptions.length === 0) {
      const emptyMsg = context.configs?.flows?.booking?.empty_slots_message || 'No momento não encontrei horários livres para essa opção. Quer tentar outra data ou outro profissional?';
      return {
        status: 'fallback',
        messageToSend: emptyMsg
      };
    }

    const prompt = 'Estes são os horários disponíveis:\n\n' +
      timeOptions.map((slot, index) => {
        const suffix = booking.professionalId !== null && slot.professionalName ? ` (${slot.professionalName})` : '';
        return `${index + 1} - ${slot.start}${suffix}`;
      }).join('\n');

    return {
      status: 'success',
      nextStep: Stages.AGUARDANDO_HORA,
      messageToSend: prompt
    };
  }
}

module.exports = DateSelectionStep;
