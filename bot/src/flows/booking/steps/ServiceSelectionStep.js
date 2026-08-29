const { Stages } = require('../../../state/stateTypes');

class ServiceSelectionStep {
  constructor() {
    this._nomesInvalidos = new Set(['menu', 'voltar', 'cancelar', 'sair']);
  }

  _normalizar(text) {
    if (!text) return '';
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  _parseMultipleSelections(text, serviceList) {
    // Normaliza separadores como ",", " e ", "&", ";", " + ", espaços
    const parts = text
      .replace(/\s+e\s+/gi, ',')
      .replace(/\s+and\s+/gi, ',')
      .replace(/[;&+]/g, ',')
      .split(/[\s,]+/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (parts.length <= 1) return null;

    const matchedServices = [];
    for (const part of parts) {
      const num = parseInt(part, 10);
      let matched = null;
      if (!isNaN(num) && num > 0 && num <= serviceList.length) {
        matched = serviceList[num - 1];
      } else if (part.length >= 2 && !this._nomesInvalidos.has(this._normalizar(part))) {
        const normPart = this._normalizar(part);
        matched = serviceList.find((s) => {
          const nameNorm = this._normalizar(s.name || s.nome);
          return nameNorm.includes(normPart) || normPart.includes(nameNorm);
        });
      }

      if (matched && !matchedServices.some((s) => s.id === matched.id)) {
        matchedServices.push(matched);
      }
    }

    return matchedServices.length > 0 ? matchedServices : null;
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
    const normalizedInput = this._normalizar(text);
    const booking = session.contexto.booking || {};
    const availabilityService = services.availabilityService;
    const bookingRules = context.configs?.company?.booking_rules || {};
    const allowCombos = bookingRules.allow_combos === true || bookingRules.enable_combos === true;

    if (!Array.isArray(booking.selectedServices)) {
      booking.selectedServices = [];
    }

    // Trata opção de retorno ou cancelamento
    if (text === '0' || ['voltar', 'cancelar', 'sair', 'menu'].includes(normalizedInput)) {
      if (booking.selectedServices.length > 0) {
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
      } else {
        delete session.contexto.booking;
        delete session.contexto.pending_booking_for;
        return {
          status: 'completed',
          nextStep: Stages.MENU,
          messageToSend: 'Tudo bem! Cancelamos essa solicitação. Digite *menu* quando quiser iniciar um novo agendamento.',
        };
      }
    }

    // Obtém lista de serviços ativos do tenant
    let serviceList = [];
    try {
      serviceList = await availabilityService.getServices();
    } catch (e) {
      console.error('[ServiceSelectionStep] Falha ao carregar serviços:', e.message);
    }

    if (!Array.isArray(serviceList) || serviceList.length === 0) {
      const configServices = context.configs?.services?.lista || [];
      serviceList = configServices.filter((s) => s?.ativo !== false);
    }

    // 1. Tenta identificar se o usuário enviou múltiplos serviços de uma vez (ex: "1, 2" ou "1 e 2")
    const multiSelected = this._parseMultipleSelections(text, serviceList);
    if (multiSelected && multiSelected.length > 0) {
      for (const service of multiSelected) {
        const alreadyExists = booking.selectedServices.some((s) => s.id === service.id);
        if (!alreadyExists) {
          booking.selectedServices.push({
            id: service.id,
            name: service.name || service.nome,
            durationMin: service.duration_min || service.duracao_min || 30,
            price: Number(service.price || service.valor || 0),
            professionals: Array.isArray(service.professionals) ? service.professionals : [],
          });
        }
      }

      this._syncBookingDerivedFields(booking);

      const summaryLines = booking.selectedServices.map(
        (s) => `• ${s.name} (${s.durationMin} min - R$ ${Number(s.price).toFixed(2)})`
      ).join('\n');

      const prompt = `✅ *Serviços adicionados ao seu atendimento!*\n\n` +
        `📋 *Resumo do Atendimento:*\n${summaryLines}\n\n` +
        `⏱ *Duração total:* ${booking.durationMin} min\n` +
        `💰 *Valor total:* R$ ${Number(booking.totalPrice).toFixed(2)}\n\n` +
        `O que deseja fazer?\n` +
        `1 - Continuar para escolher profissional e data\n` +
        `2 - Adicionar mais um serviço (fazer combo)\n` +
        (booking.selectedServices.length > 1 ? `3 - Remover um serviço\n` : '') +
        `0 - Cancelar agendamento`;

      return {
        status: 'success',
        nextStep: Stages.AGUARDANDO_CONFIRMACAO_COMBO,
        messageToSend: prompt,
      };
    }

    // 2. Tenta encontrar serviço único escolhido
    let selectedService = null;
    const num = parseInt(text, 10);
    if (!isNaN(num) && num > 0 && num <= serviceList.length) {
      selectedService = serviceList[num - 1];
    } else if (text.length >= 2 && !this._nomesInvalidos.has(normalizedInput)) {
      selectedService = serviceList.find((s) => {
        const nameNorm = this._normalizar(s.name || s.nome);
        return nameNorm.includes(normalizedInput) || normalizedInput.includes(nameNorm);
      });
    }

    if (!selectedService) {
      const prompt = 'Qual serviço você deseja?\n\n' +
        serviceList.map((s, index) => {
          const duration = s.duration_min || s.duracao_min || 30;
          const price = Number(s.price || s.valor || 0).toFixed(2);
          return `${index + 1} - ${s.name || s.nome} (${duration} min - R$ ${price})`;
        }).join('\n') +
        (booking.selectedServices.length > 0 ? `\n\n0 - Voltar ao resumo` : '');

      return {
        status: 'retry',
        messageToSend: prompt,
      };
    }

    // Adiciona serviço à lista
    const alreadyExists = booking.selectedServices.some((s) => s.id === selectedService.id);
    if (!alreadyExists) {
      booking.selectedServices.push({
        id: selectedService.id,
        name: selectedService.name || selectedService.nome,
        durationMin: selectedService.duration_min || selectedService.duracao_min || 30,
        price: Number(selectedService.price || selectedService.valor || 0),
        professionals: Array.isArray(selectedService.professionals) ? selectedService.professionals : [],
      });
    }

    this._syncBookingDerivedFields(booking);

    // Se o modo combo estiver ativo ou se já houver mais de 1 serviço selecionado, apresenta confirmação do combo
    if (allowCombos || booking.selectedServices.length > 1) {
      const summaryLines = booking.selectedServices.map(
        (s) => `• ${s.name} (${s.durationMin} min - R$ ${Number(s.price).toFixed(2)})`
      ).join('\n');

      const addedMsg = alreadyExists
        ? `⚠️ Você já adicionou *${selectedService.name || selectedService.nome}* ao atendimento.`
        : `✅ *${selectedService.name || selectedService.nome}* adicionado com sucesso!`;

      const prompt = `${addedMsg}\n\n` +
        `📋 *Resumo do Atendimento:*\n${summaryLines}\n\n` +
        `⏱ *Duração total:* ${booking.durationMin} min\n` +
        `💰 *Valor total:* R$ ${Number(booking.totalPrice).toFixed(2)}\n\n` +
        `O que deseja fazer?\n` +
        `1 - Continuar para escolher profissional e data\n` +
        `2 - Adicionar mais um serviço (fazer combo)\n` +
        (booking.selectedServices.length > 1 ? `3 - Remover um serviço\n` : '') +
        `0 - Cancelar agendamento`;

      return {
        status: 'success',
        nextStep: Stages.AGUARDANDO_CONFIRMACAO_COMBO,
        messageToSend: prompt,
      };
    }

    // Modo padrão de serviço único direto: avança para escolha de profissional ou data
    const allowProfessionalChoice = bookingRules.allow_professional_choice !== false;

    let staff = [];
    if (allowProfessionalChoice) {
      try {
        staff = await availabilityService.getProfessionals();
      } catch (e) {
        console.error('[ServiceSelectionStep] Falha ao obter equipe:', e.message);
      }
      if (!Array.isArray(staff) || staff.length === 0) {
        staff = context.configs?.company?.staff || [];
        staff = staff.filter((p) => p?.ativo !== false);
      }
    }

    if (allowProfessionalChoice && staff.length > 0) {
      const prompt = 'Quer escolher um profissional?\n\n' +
        staff.map((p, index) => `${index + 1} - ${p.name || p.nome}`).join('\n') +
        `\n${staff.length + 1} - Tanto faz`;

      return {
        status: 'success',
        nextStep: Stages.AGUARDANDO_PROFISSIONAL,
        messageToSend: prompt,
      };
    } else {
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
        console.error('[ServiceSelectionStep] Falha ao obter datas:', e.message);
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
}

module.exports = ServiceSelectionStep;
