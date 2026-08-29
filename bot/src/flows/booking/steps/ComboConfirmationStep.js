const { Stages } = require('../../../state/stateTypes');

class ComboConfirmationStep {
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
    const normalized = this._normalizar(text);
    const booking = session.contexto.booking || {};
    const availabilityService = services.availabilityService;

    if (!Array.isArray(booking.selectedServices) || booking.selectedServices.length === 0) {
      return {
        status: 'retry',
        nextStep: Stages.AGUARDANDO_SERVICO,
        messageToSend: 'Por favor, escolha um serviço para iniciar seu agendamento.',
      };
    }

    const isContinue = text === '1' || ['continuar', 'avancar', 'avancar', 'proximo', 'proximo', 'confirmar', 'ok', 'seguir', 'data', 'horario'].includes(normalized);
    const isAddMore = text === '2' || ['adicionar', 'mais', 'outro', 'combo', 'adicionar servico', 'adicionar outro'].includes(normalized);
    const isRemove = (text === '3' || ['remover', 'excluir', 'tirar', 'apagar'].includes(normalized)) && booking.selectedServices.length > 1;
    const isCancel = text === '0' || ['cancelar', 'sair', 'voltar', 'menu', 'parar'].includes(normalized);

    // 1. Cancelar
    if (isCancel) {
      delete session.contexto.booking;
      delete session.contexto.pending_booking_for;
      return {
        status: 'completed',
        nextStep: Stages.MENU,
        messageToSend: 'Tudo bem! Cancelamos essa solicitação. Digite *menu* quando quiser começar de novo.',
      };
    }

    // 2. Adicionar outro serviço ao combo
    if (isAddMore) {
      let serviceList = [];
      try {
        serviceList = await availabilityService.getServices();
      } catch (e) {
        console.error('[ComboConfirmationStep] Falha ao carregar serviços:', e.message);
      }

      if (!Array.isArray(serviceList) || serviceList.length === 0) {
        const configServices = context.configs?.services?.lista || [];
        serviceList = configServices.filter((s) => s?.ativo !== false);
      }

      const prompt = 'Escolha outro serviço para adicionar ao seu combo:\n\n' +
        serviceList.map((s, index) => {
          const duration = s.duration_min || s.duracao_min || 30;
          const price = Number(s.price || s.valor || 0).toFixed(2);
          const isSelected = booking.selectedServices.some((sel) => sel.id === s.id);
          const checkMark = isSelected ? ' (já adicionado)' : '';
          return `${index + 1} - ${s.name || s.nome} (${duration} min - R$ ${price})${checkMark}`;
        }).join('\n') +
        `\n\n0 - Voltar ao resumo`;

      return {
        status: 'success',
        nextStep: Stages.AGUARDANDO_SERVICO,
        messageToSend: prompt,
      };
    }

    // 3. Remover um serviço do combo
    if (isRemove) {
      const prompt = 'Qual serviço você deseja remover do combo?\n\n' +
        booking.selectedServices.map((s, index) => `${index + 1} - ${s.name}`).join('\n') +
        `\n\n0 - Voltar ao resumo`;

      return {
        status: 'success',
        nextStep: Stages.AGUARDANDO_REMOCAO_SERVICO_COMBO,
        messageToSend: prompt,
      };
    }

    // 4. Continuar para escolha de profissional ou data
    if (isContinue) {
      const bookingRules = context.configs?.company?.booking_rules || {};
      const allowProfessionalChoice = bookingRules.allow_professional_choice !== false;

      let staff = [];
      if (allowProfessionalChoice) {
        try {
          staff = await availabilityService.getProfessionals();
        } catch (e) {
          console.error('[ComboConfirmationStep] Falha ao obter equipe:', e.message);
        }
        if (!Array.isArray(staff) || staff.length === 0) {
          staff = context.configs?.company?.staff || [];
          staff = staff.filter((p) => p?.ativo !== false);
        }
      }

      // Filtra profissionais elegíveis para TODOS os serviços do combo
      const eligibleStaff = staff.filter((p) =>
        booking.selectedServices.every(
          (s) => !Array.isArray(s.professionals) || s.professionals.length === 0 || s.professionals.includes(p.id)
        )
      );

      if (allowProfessionalChoice && eligibleStaff.length > 0) {
        booking.eligibleStaff = eligibleStaff;
        const prompt = 'Quer escolher um profissional?\n\n' +
          eligibleStaff.map((p, index) => `${index + 1} - ${p.name || p.nome}`).join('\n') +
          `\n${eligibleStaff.length + 1} - Tanto faz`;

        return {
          status: 'success',
          nextStep: Stages.AGUARDANDO_PROFISSIONAL,
          messageToSend: prompt,
        };
      } else {
        // Pula direto para seleção de data (Tanto faz implícito)
        booking.professionalId = null;
        booking.professionalName = 'Tanto faz';
        booking.professionalPreference = 'any';

        let dateOptions = [];
        try {
          dateOptions = await availabilityService.getAvailableDates({
            service: { id: booking.serviceId, duration_min: booking.durationMin },
            professionalId: null,
            limit: 5,
          });
        } catch (e) {
          console.error('[ComboConfirmationStep] Falha ao obter datas:', e.message);
        }

        booking.dateOptions = dateOptions;

        if (dateOptions.length === 0) {
          const emptyMsg = context.configs?.flows?.booking?.empty_slots_message ||
            'No momento não encontrei horários livres para essa opção. Quer tentar outra data ou outro profissional?';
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

    // Entrada inválida: reapresenta resumo
    const summaryLines = booking.selectedServices.map(
      (s) => `• ${s.name} (${s.durationMin} min - R$ ${Number(s.price).toFixed(2)})`
    ).join('\n');

    const prompt = `📋 *Resumo do Atendimento:*\n${summaryLines}\n\n` +
      `⏱ *Duração total:* ${booking.durationMin} min\n` +
      `💰 *Valor total:* R$ ${Number(booking.totalPrice).toFixed(2)}\n\n` +
      `Por favor, escolha uma opção válida:\n` +
      `1 - Continuar para escolher profissional e data\n` +
      `2 - Adicionar mais um serviço\n` +
      (booking.selectedServices.length > 1 ? `3 - Remover um serviço\n` : '') +
      `0 - Cancelar agendamento`;

    return {
      status: 'retry',
      messageToSend: prompt,
    };
  }
}

module.exports = ComboConfirmationStep;
