const BaseFlow = require('../baseFlow');
const { Stages, Flows } = require('../../state/stateTypes');
const BookingService = require('../../services/BookingService');
const AvailabilityService = require('../../services/AvailabilityService');

const ServiceSelectionStep = require('./steps/ServiceSelectionStep');
const ComboConfirmationStep = require('./steps/ComboConfirmationStep');
const ComboRemovalStep = require('./steps/ComboRemovalStep');
const ProfessionalSelectionStep = require('./steps/ProfessionalSelectionStep');
const DateSelectionStep = require('./steps/DateSelectionStep');
const TimeSelectionStep = require('./steps/TimeSelectionStep');
const ConfirmationStep = require('./steps/ConfirmationStep');
const DependentSelectionStep = require('./steps/DependentSelectionStep');

class BookingFlow extends BaseFlow {
  constructor() {
    super();
    this.steps = {
      service: new ServiceSelectionStep(),
      comboConfirm: new ComboConfirmationStep(),
      comboRemove: new ComboRemovalStep(),
      professional: new ProfessionalSelectionStep(),
      date: new DateSelectionStep(),
      time: new TimeSelectionStep(),
      confirmation: new ConfirmationStep(),
      dependent: new DependentSelectionStep(),
    };
  }

  async handle(session, message, context) {
    // Resolve os serviços do contexto ou instancia fallbacks seguros
    const db = context.services?.db;
    const bookingService = context.services?.bookingService || new BookingService(context.configs);
    const availabilityService = context.services?.availabilityService || new AvailabilityService(context.configs);

    // Garante sincronização de configurações nos serviços
    if (typeof bookingService.updateConfigs === 'function') {
      bookingService.updateConfigs(context.configs || {});
    }
    if (typeof availabilityService.updateConfigs === 'function') {
      availabilityService.updateConfigs(context.configs || {});
    }

    const services = { db, bookingService, availabilityService };

    // Garante inicialização do contexto do agendamento
    if (!session.contexto.booking) {
      session.contexto.booking = {
        selectedServices: [],
        serviceId: null,
        serviceName: null,
        durationMin: null,
        price: null,
        totalPrice: null,
        items: [],
        professionalId: undefined, // undefined indica que ainda passará pelo passo de escolha
        professionalName: null,
        professionalPreference: 'explicit',
        date: null,
        time: null,
        slot: null,
        bookingFor: session.contexto.pending_booking_for || null,
        dateOptions: [],
        timeOptions: [],
      };
    }

    const booking = session.contexto.booking;

    // Caso especial de transição direta do CustomerRecognitionFlow (Pre-preenchimento)
    // Se o cliente vem do atalho, a etapa é AGUARDANDO_DATA mas dateOptions está vazio.
    // Carregamos as opções e enviamos o prompt de datas de imediato antes de deixar o step rodar.
    if (session.etapa === Stages.AGUARDANDO_DATA && (!booking.dateOptions || booking.dateOptions.length === 0)) {
      const service = { id: booking.serviceId, duration_min: booking.durationMin };
      let dateOptions = [];
      try {
        dateOptions = await availabilityService.getAvailableDates({
          service,
          professionalId: booking.professionalId,
          limit: 5,
        });
      } catch (e) {
        console.error('[BookingFlow] Falha ao obter datas para atalho recorrente:', e.message);
      }

      booking.dateOptions = dateOptions;

      if (dateOptions.length === 0) {
        delete session.contexto.booking;
        session.etapa = Stages.MENU;
        session.fluxo_atual = null;
        const emptyMsg = context.configs?.flows?.booking?.empty_slots_message ||
          'No momento não encontrei horários livres para essa opção. Quer tentar outra data ou outro profissional?';
        return {
          responseText: emptyMsg,
          nextStage: Stages.MENU,
          nextFlow: null,
        };
      }

      const prompt = `Excelente! Vamos agendar ${booking.serviceName} com ${booking.professionalName || 'Tanto faz'}.\n\nEscolha uma data para o atendimento:\n\n` +
        dateOptions.map((item, index) => `${index + 1} - ${item.label}`).join('\n');

      return {
        responseText: prompt,
        nextStage: Stages.AGUARDANDO_DATA,
        nextFlow: Flows.BOOKING,
      };
    }

    // Encaminha a mensagem para o Step correspondente
    let step = null;
    switch (session.etapa) {
      case Stages.AGUARDANDO_SERVICO:
        step = this.steps.service;
        break;
      case Stages.AGUARDANDO_CONFIRMACAO_COMBO:
        step = this.steps.comboConfirm;
        break;
      case Stages.AGUARDANDO_REMOCAO_SERVICO_COMBO:
        step = this.steps.comboRemove;
        break;
      case Stages.AGUARDANDO_PROFISSIONAL:
        step = this.steps.professional;
        break;
      case Stages.AGUARDANDO_DATA:
        step = this.steps.date;
        break;
      case Stages.AGUARDANDO_HORA:
        step = this.steps.time;
        break;
      case Stages.CONFIRMACAO_CRITICA:
      case Stages.ASK_MORE_BOOKING:
        step = this.steps.confirmation;
        break;
      case Stages.AGUARDANDO_NOME_DEPENDENTE:
        step = this.steps.dependent;
        break;
      default:
        // Fallback seguro caso de inconsistência de estado
        session.etapa = Stages.AGUARDANDO_SERVICO;
        step = this.steps.service;
    }

    const result = await step.execute(session, message, context, services);

    // Processa os resultados de transição
    if (result.status === 'success' || result.status === 'retry') {
      if (result.nextStep) {
        session.etapa = result.nextStep;
      }
      return {
        responseText: result.messageToSend,
        nextStage: session.etapa,
        nextFlow: Flows.BOOKING,
      };
    } else if (result.status === 'completed') {
      session.etapa = result.nextStep || Stages.MENU;
      session.fluxo_atual = null;
      return {
        responseText: result.messageToSend,
        nextStage: session.etapa,
        nextFlow: null,
      };
    } else {
      // Fallback/Erro
      session.etapa = result.nextStep || Stages.MENU;
      session.fluxo_atual = null;
      return {
        responseText: result.messageToSend || 'Ocorreu um erro ao processar seu agendamento. Retornando ao menu.',
        nextStage: session.etapa,
        nextFlow: null,
      };
    }
  }
}

module.exports = BookingFlow;
