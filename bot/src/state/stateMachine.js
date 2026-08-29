/**
 * stateMachine.js
 * Orquestrador da máquina de estados. Encaminha a mensagem para o fluxo correto.
 */

const { Flows, Stages } = require('./stateTypes');
const OnboardingFlow = require('../flows/onboarding/onboardingFlow');
const BookingFlow = require('../flows/booking/bookingFlow');
const ProfessionalFlow = require('../flows/professionalArea/professionalFlow');
const CustomerRecognitionFlow = require('../flows/customerRecognition/customerRecognitionFlow');
const AppointmentManagementFlow = require('../flows/appointmentManagement/appointmentManagementFlow');
const CancellationFlow = require('../flows/cancellation/cancellationFlow');
const RescheduleFlow = require('../flows/reschedule/rescheduleFlow');

class ConversationStateMachine {
  constructor() {
    this.flows = {
      [Flows.ONBOARDING]: new OnboardingFlow(),
      [Flows.BOOKING]: new BookingFlow(),
      [Flows.PROFESSIONAL]: new ProfessionalFlow(),
      [Flows.CUSTOMER_RECOGNITION]: new CustomerRecognitionFlow(),
      [Flows.APPOINTMENT_MANAGEMENT]: new AppointmentManagementFlow(),
      [Flows.CANCELLATION]: new CancellationFlow(),
      [Flows.RESCHEDULE]: new RescheduleFlow(),
    };
  }

  /**
   * Determina qual fluxo deve processar a mensagem baseado no estado atual da sessão.
   * @param {Object} session - Sessão ativa do usuário.
   * @returns {Object|null} Handler do fluxo correspondente.
   */
  getFlowHandler(session) {
    if (session.fluxo_atual && this.flows[session.fluxo_atual]) {
      return this.flows[session.fluxo_atual];
    }

    // Se não houver fluxo ativo, deduz pela etapa
    if (session.etapa === Stages.INICIO || session.etapa === Stages.COLETAR_NOME) {
      session.fluxo_atual = Flows.ONBOARDING;
      return this.flows[Flows.ONBOARDING];
    }

    if (session.etapa === Stages.AGUARDANDO_SUGESTAO_RECORRENTE) {
      session.fluxo_atual = Flows.CUSTOMER_RECOGNITION;
      return this.flows[Flows.CUSTOMER_RECOGNITION];
    }

    if (session.etapa === Stages.GERENCIAR_AGENDAMENTO_ESCOLHA) {
      session.fluxo_atual = Flows.APPOINTMENT_MANAGEMENT;
      return this.flows[Flows.APPOINTMENT_MANAGEMENT];
    }

    if (session.etapa === Stages.CANCEL_CONFIRMACAO) {
      session.fluxo_atual = Flows.CANCELLATION;
      return this.flows[Flows.CANCELLATION];
    }

    if ([
      Stages.RESCHEDULE_DATA,
      Stages.RESCHEDULE_HORA,
      Stages.RESCHEDULE_CONFIRMACAO
    ].includes(session.etapa)) {
      session.fluxo_atual = Flows.RESCHEDULE;
      return this.flows[Flows.RESCHEDULE];
    }

    if (session.etapa === Stages.AUTENTICACAO_PRO || session.etapa === Stages.SUBMENU_PRO || session.etapa === Stages.RETORNO_PRO) {
      session.fluxo_atual = Flows.PROFESSIONAL;
      return this.flows[Flows.PROFESSIONAL];
    }

    if ([
      Stages.AGUARDANDO_SERVICO,
      Stages.AGUARDANDO_CONFIRMACAO_COMBO,
      Stages.AGUARDANDO_REMOCAO_SERVICO_COMBO,
      Stages.AGUARDANDO_PROFISSIONAL,
      Stages.AGUARDANDO_DATA,
      Stages.AGUARDANDO_HORA,
      Stages.CONFIRMACAO_CRITICA,
      Stages.ASK_MORE_BOOKING,
      Stages.AGUARDANDO_NOME_DEPENDENTE
    ].includes(session.etapa)) {
      session.fluxo_atual = Flows.BOOKING;
      return this.flows[Flows.BOOKING];
    }

    return null;
  }

  /**
   * Despacha a mensagem para o fluxo correto e atualiza o estado da sessão.
   * @param {Object} session - Sessão ativa.
   * @param {Object} message - Mensagem recebida.
   * @param {Object} context - Contexto/Serviços injetados.
   * @returns {Promise<Object>} Resposta contendo { responseText, nextStage, nextFlow }
   */
  async dispatch(session, message, context) {
    const handler = this.getFlowHandler(session);
    
    if (!handler) {
      // Retorno padrão de fallback do menu principal
      return {
        responseText: 'Olá! Digite "menu" para ver as opções disponíveis.',
        nextStage: Stages.MENU,
        nextFlow: null
      };
    }

    const prevStage = session.etapa;
    const result = await handler.handle(session, message, context);

    // Aplica transições de estado retornadas pelo fluxo e registra histórico de navegação
    if (result.nextStage) {
      if (result.nextStage !== prevStage) {
        if (!session.navigationStack) {
          session.navigationStack = [];
        }
        // Evita duplicados adjacentes no histórico
        const lastInStack = session.navigationStack[session.navigationStack.length - 1];
        if (lastInStack !== prevStage) {
          session.navigationStack.push(prevStage);
        }
      }
      session.etapa = result.nextStage;
    }
    if (result.nextFlow !== undefined) {
      session.fluxo_atual = result.nextFlow;
    }

    return result;
  }
}

module.exports = ConversationStateMachine;
