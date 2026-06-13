const { Stages } = require('../../../state/stateTypes');

class TimeSelectionStep {
  _formatDateLabel(dateStr) {
    if (!dateStr) return '-';
    try {
      const parts = dateStr.split('-');
      if (parts.length === 3) {
        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);
        const dateObj = new Date(year, month, day);
        return dateObj.toLocaleDateString('pt-BR', {
          weekday: 'short',
          day: '2-digit',
          month: '2-digit'
        });
      }
    } catch (e) {
      // ignore
    }
    return dateStr;
  }

  async execute(session, message, context, services) {
    const text = message.body.trim();
    const booking = session.contexto.booking;

    const timeOptions = booking.timeOptions || [];
    const num = parseInt(text, 10);

    let selectedSlot = null;
    if (!isNaN(num) && num > 0 && num <= timeOptions.length) {
      selectedSlot = timeOptions[num - 1];
    }

    if (!selectedSlot) {
      // Repete o prompt se a entrada for inválida
      const prompt = 'Estes são os horários disponíveis:\n\n' +
        timeOptions.map((slot, index) => {
          const suffix = booking.professionalId !== null && slot.professionalName ? ` (${slot.professionalName})` : '';
          return `${index + 1} - ${slot.start}${suffix}`;
        }).join('\n');

      return {
        status: 'retry',
        messageToSend: prompt
      };
    }

    booking.time = selectedSlot.start;
    booking.slot = selectedSlot;

    // Preserva a preferência Tanto Faz ou preenche o profissional escolhido do slot
    if (booking.professionalPreference === 'any') {
      booking.professionalId = null;
      booking.professionalName = 'Tanto faz';
    } else {
      booking.professionalId = selectedSlot.professionalId;
      booking.professionalName = selectedSlot.professionalName;
    }

    // Prepara o prompt de confirmação crítica
    const template = context.configs?.flows?.booking?.confirmation_template || 
      'Confirmar agendamento?\n\nServiço: {servico}\nProfissional: {profissional}\nData: {data}\nHora: {hora}\n\n1 - Confirmar\n2 - Cancelar';

    const formattedDate = this._formatDateLabel(booking.slot.date);
    const rendered = template
      .replace('{servico}', booking.serviceName || '-')
      .replace('{profissional}', booking.professionalName || 'Tanto faz')
      .replace('{data}', formattedDate)
      .replace('{hora}', booking.time);

    return {
      status: 'success',
      nextStep: Stages.CONFIRMACAO_CRITICA,
      messageToSend: rendered
    };
  }
}

module.exports = TimeSelectionStep;
