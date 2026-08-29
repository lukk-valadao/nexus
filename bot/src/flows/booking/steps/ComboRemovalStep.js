const { Stages } = require('../../../state/stateTypes');

class ComboRemovalStep {
  _normalizar(text) {
    if (!text) return '';
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  _syncBookingDerivedFields(booking) {
    if (!Array.isArray(booking.selectedServices) || booking.selectedServices.length === 0) {
      booking.selectedServices = [];
      booking.serviceId = null;
      booking.serviceName = null;
      booking.durationMin = 0;
      booking.price = 0;
      booking.totalPrice = 0;
      booking.items = [];
      return;
    }

    booking.serviceId = booking.selectedServices[0].id;
    booking.serviceName = booking.selectedServices.map((s) => s.name).join(' + ');
    booking.durationMin = booking.selectedServices.reduce(
      (sum, s) => sum + Number(s.durationMin || s.duracao_min || 0),
      0
    );
    booking.price = booking.selectedServices.reduce(
      (sum, s) => sum + Number(s.price || s.valor || 0),
      0
    );
    booking.totalPrice = booking.price;
    booking.items = booking.selectedServices.map((s) => ({
      item_type: 'service',
      item_id: s.id,
      name: s.name,
      description: s.name,
      quantity: 1,
      price: Number(s.price || s.valor || 0),
      unit_price: Number(s.price || s.valor || 0),
      duration_min: Number(s.durationMin || s.duracao_min || 30),
    }));
  }

  async execute(session, message, context, services) {
    const text = message.body.trim();
    const normalized = this._normalizar(text);
    const booking = session.contexto.booking || {};

    if (!Array.isArray(booking.selectedServices) || booking.selectedServices.length === 0) {
      return {
        status: 'retry',
        nextStep: Stages.AGUARDANDO_SERVICO,
        messageToSend: 'Por favor, escolha um serviço para iniciar seu agendamento.',
      };
    }

    if (text === '0' || ['voltar', 'cancelar', 'resumo'].includes(normalized)) {
      const summaryLines = booking.selectedServices.map(
        (s) => `• ${s.name} (${s.durationMin} min - R$ ${Number(s.price).toFixed(2)})`
      ).join('\n');

      const prompt = `📋 *Resumo do Atendimento:*\n${summaryLines}\n\n` +
        `⏱ *Duração total:* ${booking.durationMin} min\n` +
        `💰 *Valor total:* R$ ${Number(booking.totalPrice).toFixed(2)}\n\n` +
        `1 - Continuar para escolher profissional e data\n` +
        `2 - Adicionar mais um serviço\n` +
        (booking.selectedServices.length > 1 ? `3 - Remover um serviço\n` : '') +
        `0 - Cancelar agendamento`;

      return {
        status: 'success',
        nextStep: Stages.AGUARDANDO_CONFIRMACAO_COMBO,
        messageToSend: prompt,
      };
    }

    const num = parseInt(text, 10);
    let removedService = null;

    if (!isNaN(num) && num > 0 && num <= booking.selectedServices.length) {
      removedService = booking.selectedServices.splice(num - 1, 1)[0];
    } else if (text.length >= 2) {
      const index = booking.selectedServices.findIndex((s) => {
        const nameNorm = this._normalizar(s.name);
        return nameNorm.includes(normalized) || normalized.includes(nameNorm);
      });
      if (index !== -1) {
        removedService = booking.selectedServices.splice(index, 1)[0];
      }
    }

    if (!removedService) {
      const prompt = 'Por favor, escolha o número do serviço que deseja remover:\n\n' +
        booking.selectedServices.map((s, index) => `${index + 1} - ${s.name}`).join('\n') +
        `\n\n0 - Voltar ao resumo`;

      return {
        status: 'retry',
        messageToSend: prompt,
      };
    }

    this._syncBookingDerivedFields(booking);

    if (booking.selectedServices.length === 0) {
      return {
        status: 'retry',
        nextStep: Stages.AGUARDANDO_SERVICO,
        messageToSend: `Você removeu todos os serviços. Qual serviço deseja agendar?`,
      };
    }

    const summaryLines = booking.selectedServices.map(
      (s) => `• ${s.name} (${s.durationMin} min - R$ ${Number(s.price).toFixed(2)})`
    ).join('\n');

    const prompt = `✅ *${removedService.name}* foi removido do seu atendimento!\n\n` +
      `📋 *Resumo Atualizado:*\n${summaryLines}\n\n` +
      `⏱ *Duração total:* ${booking.durationMin} min\n` +
      `💰 *Valor total:* R$ ${Number(booking.totalPrice).toFixed(2)}\n\n` +
      `1 - Continuar para escolher profissional e data\n` +
      `2 - Adicionar mais um serviço\n` +
      (booking.selectedServices.length > 1 ? `3 - Remover outro serviço\n` : '') +
      `0 - Cancelar agendamento`;

    return {
      status: 'success',
      nextStep: Stages.AGUARDANDO_CONFIRMACAO_COMBO,
      messageToSend: prompt,
    };
  }
}

module.exports = ComboRemovalStep;
