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

  async execute(session, message, context, services) {
    const text = message.body.trim();
    const booking = session.contexto.booking;
    const availabilityService = services.availabilityService;

    // Obtém lista de serviços ativos
    let serviceList = [];
    try {
      serviceList = await availabilityService.getServices();
    } catch (e) {
      console.error('[ServiceSelectionStep] Falha ao carregar serviços:', e.message);
    }

    if (!Array.isArray(serviceList) || serviceList.length === 0) {
      // Fallback para configs se banco vazio
      const configServices = context.configs?.services?.lista || [];
      serviceList = configServices.filter(s => s?.ativo !== false);
    }

    // Se o usuário ainda não tem um serviço selecionado e enviou mensagem
    const normalizedInput = this._normalizar(text);

    // Tenta encontrar o serviço escolhido
    let selectedService = null;
    const num = parseInt(text, 10);
    if (!isNaN(num) && num > 0 && num <= serviceList.length) {
      selectedService = serviceList[num - 1];
    } else if (text.length >= 2 && !this._nomesInvalidos.has(normalizedInput)) {
      selectedService = serviceList.find(s => {
        const nameNorm = this._normalizar(s.name || s.nome);
        return nameNorm.includes(normalizedInput) || normalizedInput.includes(nameNorm);
      });
    }

    if (!selectedService) {
      // Caso de escolha inválida ou inicial
      const prompt = 'Qual serviço você deseja?\n\n' + 
        serviceList.map((s, index) => `${index + 1} - ${s.name || s.nome}`).join('\n');
      
      return {
        status: 'retry',
        messageToSend: prompt
      };
    }

    // Grava no contexto de agendamento
    booking.serviceId = selectedService.id;
    booking.serviceName = selectedService.name || selectedService.nome;
    booking.durationMin = selectedService.duration_min || selectedService.duracao_min || 30;
    booking.price = selectedService.price || selectedService.valor || 0;

    // Determina se permite escolha de profissional
    const bookingRules = context.configs?.company?.booking_rules || {};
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
        staff = staff.filter(p => p?.ativo !== false);
      }
    }

    if (allowProfessionalChoice && staff.length > 0) {
      // Avança para escolha de profissional
      const prompt = 'Quer escolher um profissional?\n\n' +
        staff.map((p, index) => `${index + 1} - ${p.name || p.nome}`).join('\n') +
        `\n${staff.length + 1} - Tanto faz`;

      return {
        status: 'success',
        nextStep: Stages.AGUARDANDO_PROFISSIONAL,
        messageToSend: prompt
      };
    } else {
      // Pula profissional direto para data (Tanto Faz implícito)
      booking.professionalId = null;
      booking.professionalName = 'Tanto faz';
      booking.professionalPreference = 'any';

      // Obtém opções de data para enviar ao usuário
      let dateOptions = [];
      try {
        dateOptions = await availabilityService.getAvailableDates({
          service: selectedService,
          professionalId: null,
          limit: 5
        });
      } catch (e) {
        console.error('[ServiceSelectionStep] Falha ao obter datas:', e.message);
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
}

module.exports = ServiceSelectionStep;
