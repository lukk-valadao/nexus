const { Stages } = require('../../../state/stateTypes');

class DependentSelectionStep {
  _normalizar(text) {
    if (!text) return '';
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  _extractDependentInfo(rawText) {
    const text = String(rawText || '').trim();
    const normalized = this._normalizar(text);
    let relation_hint = 'dependente';

    if (normalized.includes('filh')) relation_hint = 'filho';
    else if (normalized.includes('irma')) relation_hint = 'irmao';
    else if (normalized.includes('espos')) relation_hint = 'esposa';
    else if (normalized.includes('marid')) relation_hint = 'marido';
    else if (normalized.includes('mae')) relation_hint = 'mae';
    else if (normalized.includes('pai')) relation_hint = 'pai';
    else if (normalized.includes('amig')) relation_hint = 'amigo';
    else if (normalized.includes('parente')) relation_hint = 'parente';

    let name = text
      .replace(/^(para|pro|pra)\s+/i, '')
      .replace(/^(meu|minha)\s+/i, '')
      .replace(/^(filho|filha|irmao|irmã|irma|amigo|amiga|esposa|marido|mae|mãe|pai|parente)\s*/i, '')
      .trim();
    if (!name) name = text;

    const first = name.split(' ')[0].replace(/[^a-zA-ZÀ-ÿ\s]/g, '').trim();
    return {
      name: first ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : '',
      relation_hint
    };
  }

  async execute(session, message, context, services) {
    const text = message.body.trim();
    const availabilityService = services.availabilityService;

    const info = this._extractDependentInfo(text);

    if (!info.name || info.name.length < 2) {
      return {
        status: 'retry',
        messageToSend: 'Me diga o nome da pessoa que será atendida.'
      };
    }

    // Configura o dependente
    session.contexto.pending_booking_for = {
      name: info.name,
      relation_hint: info.relation_hint
    };

    // Reinicia o contexto de agendamento limpando dados anteriores, mas preservando o dependente
    session.contexto.booking = {
      serviceId: null,
      serviceName: null,
      durationMin: null,
      price: null,
      professionalId: undefined,
      professionalName: null,
      professionalPreference: 'explicit',
      date: null,
      time: null,
      slot: null,
      bookingFor: session.contexto.pending_booking_for,
      dateOptions: [],
      timeOptions: []
    };

    // Carrega a lista de serviços para apresentar no início do fluxo do dependente
    let serviceList = [];
    try {
      serviceList = await availabilityService.getServices();
    } catch (e) {
      console.error('[DependentSelectionStep] Falha ao obter serviços:', e.message);
    }
    if (!Array.isArray(serviceList) || serviceList.length === 0) {
      const configServices = context.configs?.services?.lista || [];
      serviceList = configServices.filter(s => s?.ativo !== false);
    }

    const prompt = `Perfeito! Entendi que o agendamento é para ${info.name}.\n\n` +
      `Qual serviço você deseja para ele(a)?\n\n` +
      serviceList.map((s, index) => `${index + 1} - ${s.name || s.nome}`).join('\n');

    return {
      status: 'success',
      nextStep: Stages.AGUARDANDO_SERVICO,
      messageToSend: prompt
    };
  }
}

module.exports = DependentSelectionStep;
