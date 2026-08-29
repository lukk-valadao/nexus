const { Stages } = require('../../../state/stateTypes');

class ConfirmationStep {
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
    const booking = session.contexto.booking || {};
    const bookingService = services.bookingService;
    const availabilityService = services.availabilityService;

    const normalized = this._normalizar(text);

    // 1. Caso estejamos no estado ASK_MORE_BOOKING (Quer marcar mais alguém?)
    if (session.etapa === Stages.ASK_MORE_BOOKING) {
      const isSim = text === '1' || ['sim', 's', 'yes', 'y'].includes(normalized);
      const isNao = text === '2' || ['nao', 'não', 'n', 'no'].includes(normalized);

      if (isSim) {
        // Vai para a coleta do nome do dependente
        return {
          status: 'success',
          nextStep: Stages.AGUARDANDO_NOME_DEPENDENTE,
          messageToSend: 'Qual o nome da pessoa que será atendida?'
        };
      } else if (isNao) {
        // Encerra fluxo e limpa tudo
        delete session.contexto.booking;
        delete session.contexto.pending_booking_for;
        
        return {
          status: 'completed',
          nextStep: Stages.MENU,
          messageToSend: 'Perfeito! Seu horário está confirmado. Digite menu se precisar de mais alguma coisa.'
        };
      } else {
        return {
          status: 'retry',
          messageToSend: 'Quer marcar mais alguém?\n\n1 - Sim\n2 - Não'
        };
      }
    }

    // 2. Caso padrão: CONFIRMACAO_CRITICA (Confirmar/Cancelar agendamento)
    const isConfirm = text === '1' || ['sim', 'confirmar', 'confirmo', 'show', 'bora', 'ok', 's'].includes(normalized);
    const isCancel = text === '2' || ['cancelar', 'nao', 'não', 'n'].includes(normalized);

    if (isCancel) {
      delete session.contexto.booking;
      delete session.contexto.pending_booking_for;
      
      return {
        status: 'completed',
        nextStep: Stages.MENU,
        messageToSend: 'Tudo certo! Cancelamos essa solicitação. Se quiser, digite "menu" para começar de novo.'
      };
    }

    if (!isConfirm) {
      return {
        status: 'retry',
        messageToSend: 'Responda com *1* para confirmar ou *2* para cancelar.'
      };
    }

    // Dupla checagem de disponibilidade antes de salvar
    let availableTimes = [];
    try {
      const service = { id: booking.serviceId, duration_min: booking.durationMin };
      availableTimes = await availabilityService.getAvailableTimes({
        service,
        date: booking.date,
        professionalId: booking.professionalId
      });
    } catch (e) {
      console.error('[ConfirmationStep] Falha ao verificar disponibilidade na confirmação:', e.message);
    }

    // Procura o slot correspondente nos horários disponíveis mais recentes
    const slotStillAvailable = availableTimes.some(slot => 
      slot.start === booking.slot?.start && 
      (booking.professionalPreference === 'any' || slot.professionalId === booking.slot?.professionalId)
    );

    if (!slotStillAvailable) {
      // Slot indisponível
      booking.time = null;
      booking.slot = null;

      // Obtém novas opções de horários
      let freshTimes = [];
      try {
        const service = { id: booking.serviceId, duration_min: booking.durationMin };
        freshTimes = await availabilityService.getAvailableTimes({
          service,
          date: booking.date,
          professionalId: booking.professionalId,
          limit: 8
        });
      } catch (e) {
        // ignore
      }

      booking.timeOptions = freshTimes;

      const prompt = 'Esse horário acabou de ficar indisponível. Vou te mostrar as opções atualizadas:\n\n' +
        freshTimes.map((slot, index) => {
          const suffix = booking.professionalId !== null && slot.professionalName ? ` (${slot.professionalName})` : '';
          return `${index + 1} - ${slot.start}${suffix}`;
        }).join('\n');

      return {
        status: 'retry',
        nextStep: Stages.AGUARDANDO_HORA,
        messageToSend: prompt
      };
    }

    // Salva o agendamento real via BookingService
    try {
      const service = { 
        id: booking.serviceId, 
        name: booking.serviceName, 
        duration_min: booking.durationMin, 
        price: booking.price,
        total_price: booking.totalPrice || booking.price,
        items: booking.items || []
      };

      // Se "Tanto Faz", o slot real determina qual profissional foi sorteado pela API
      const chosenSlot = booking.slot;

      await bookingService.createBooking({
        userId: message.from,
        estado: session, // Envia session no lugar do estado legado
        service,
        slot: chosenSlot,
        bookingFor: booking.bookingFor || null
      });

      // Transiciona para o estágio ASK_MORE_BOOKING
      session.etapa = Stages.ASK_MORE_BOOKING;

      const formattedDate = booking.slot.date.split('-').reverse().join('/');
      const isMultiService = Array.isArray(booking.selectedServices) && booking.selectedServices.length > 1;

      let serviceDetails = `Serviço: ${booking.serviceName}\n`;
      if (isMultiService) {
        const servicesList = booking.selectedServices.map(
          (s) => `• ${s.name} (${s.durationMin} min - R$ ${Number(s.price).toFixed(2)})`
        ).join('\n');
        serviceDetails = `Serviços:\n${servicesList}\n\n⏱ Duração total: ${booking.durationMin} min\n💰 Valor total: R$ ${Number(booking.totalPrice || booking.price).toFixed(2)}\n`;
      }

      const confirmedText = `✅ Agendamento confirmado com sucesso!\n\n` +
        serviceDetails +
        `Profissional: ${chosenSlot.professionalName}\n` +
        `Data: ${formattedDate}\n` +
        `Hora: ${booking.time}\n\n` +
        `💡 Você poderá consultar seus agendamentos no menu inicial.\n\n` +
        `Quer marcar mais alguém?\n\n` +
        `1 - Sim\n` +
        `2 - Não`;

      return {
        status: 'success',
        nextStep: Stages.ASK_MORE_BOOKING,
        messageToSend: confirmedText
      };

    } catch (err) {
      console.error('[ConfirmationStep] Erro ao criar agendamento final:', err.message);
      return {
        status: 'fallback',
        nextStep: Stages.MENU,
        messageToSend: '⚠️ Tive um problema técnico ao confirmar seu agendamento. Por favor, tente novamente em alguns instantes ou fale com um atendente.'
      };
    }
  }
}

module.exports = ConfirmationStep;
