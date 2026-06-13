const test = require('node:test');
const assert = require('node:assert/strict');
const CustomerRecognitionFlow = require('../flows/customerRecognition/customerRecognitionFlow');
const SessionManager = require('../state/sessionManager');
const ConversationStateMachine = require('../state/stateMachine');
const { Flows, Stages } = require('../state/stateTypes');

// Mock do banco de dados para testes
class MockDbServiceForRecognition {
  constructor() {
    this.session = null;
    this.customer = null;
    this.activeAppointments = [];
    this.pastAppointments = [];
  }

  async getSession(userId) {
    return this.session;
  }

  async saveSession(userId, session) {
    this.session = session;
  }

  async getCustomer(userId) {
    return this.customer;
  }

  async getUserActiveAppointments(userId) {
    return this.activeAppointments;
  }

  // Simula o pool do pg para queries dinâmicas de histórico
  get pool() {
    return {
      query: async (sql, params) => {
        return { rows: this.pastAppointments };
      }
    };
  }
}

test('CustomerRecognition - Cliente novo não entra no fluxo recorrente', async () => {
  const dbMock = new MockDbServiceForRecognition();
  // Cliente é nulo no banco (novo usuário)
  dbMock.customer = null;

  const sessionManager = new SessionManager(dbMock);
  const session = await sessionManager.loadSession('new_user_phone');

  // Deve carregar o estado inicial de Onboarding
  assert.equal(session.nome, null);
  assert.equal(session.etapa, Stages.INICIO);
  assert.equal(session.fluxo_atual, Flows.ONBOARDING);
});

test('CustomerRecognition - Cliente recorrente com histórico e intervalo curto de inatividade', async () => {
  const dbMock = new MockDbServiceForRecognition();
  dbMock.customer = { phone_id: 'recorrente_curto', name: 'Carlos Santos' };
  dbMock.activeAppointments = []; // sem agendamento futuro
  
  // Último agendamento foi há 10 dias (recente)
  const dezDiasAtras = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  dbMock.pastAppointments = [{
    service_id: 3,
    service_name: 'Corte Degradê',
    professional_id: 1,
    professional_name: 'Lucas Barbeiro',
    status: 'completed',
    appointment_date: dezDiasAtras
  }];

  const flow = new CustomerRecognitionFlow();
  
  // Estado inicial carregado pelo SessionManager para usuário com cadastro
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_SUGESTAO_RECORRENTE,
    fluxo_atual: Flows.CUSTOMER_RECOGNITION,
    contexto: {}
  };

  const context = { services: { db: dbMock } };
  const message = { body: 'Oi', from: 'recorrente_curto' };
  
  const result = await flow.handle(session, message, context);

  // Deve propor atalho contextual e saudar amigavelmente
  assert.equal(session.contexto.recognition_state, 'has_history_suggestion');
  assert.match(result.responseText, /Bom te ver de novo/i);
  assert.match(result.responseText, /Corte Degradê com o barbeiro Lucas Barbeiro/i);

  // Simula resposta SIM (1) para o atalho
  const simMessage = { body: '1', from: 'recorrente_curto' };
  const simResult = await flow.handle(session, simMessage, context);

  // Deve carregar o atalho na sessão e pular para escolher a data
  assert.equal(session.fluxo_atual, Flows.BOOKING);
  assert.equal(session.etapa, Stages.AGUARDANDO_DATA);
  assert.equal(session.contexto.booking.serviceId, 3);
  assert.match(simResult.responseText, /Para qual dia você deseja marcar/i);
});

test('CustomerRecognition - Cliente recorrente inativo há mais de 60 dias recebe boas-vindas especial', async () => {
  const dbMock = new MockDbServiceForRecognition();
  dbMock.customer = { phone_id: 'recorrente_longo', name: 'Carlos Santos' };
  dbMock.activeAppointments = [];
  
  // Último agendamento foi há 70 dias (longo período)
  const setentaDiasAtras = new Date(Date.now() - 70 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  dbMock.pastAppointments = [{
    service_id: 3,
    service_name: 'Corte Degradê',
    professional_id: 1,
    professional_name: 'Lucas Barbeiro',
    status: 'completed',
    appointment_date: setentaDiasAtras
  }];

  const flow = new CustomerRecognitionFlow();
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_SUGESTAO_RECORRENTE,
    fluxo_atual: Flows.CUSTOMER_RECOGNITION,
    contexto: {}
  };

  const context = { services: { db: dbMock } };
  const message = { body: 'Eae', from: 'recorrente_longo' };
  
  const result = await flow.handle(session, message, context);

  // Deve saudar comentando o sumiço do cliente
  assert.match(result.responseText, /Há quanto tempo sumido/i);
  assert.match(result.responseText, /Corte Degradê com o barbeiro Lucas Barbeiro/i);
});

test('CustomerRecognition - Cliente recorrente sem histórico útil vai para o menu geral', async () => {
  const dbMock = new MockDbServiceForRecognition();
  dbMock.customer = { phone_id: 'recorrente_sem_historico', name: 'Marcos Silva' };
  dbMock.activeAppointments = [];
  dbMock.pastAppointments = []; // sem histórico no banco

  const flow = new CustomerRecognitionFlow();
  const session = {
    nome: 'Marcos',
    etapa: Stages.AGUARDANDO_SUGESTAO_RECORRENTE,
    fluxo_atual: Flows.CUSTOMER_RECOGNITION,
    contexto: {}
  };

  const context = { services: { db: dbMock } };
  const message = { body: 'Oi', from: 'recorrente_sem_historico' };
  
  const result = await flow.handle(session, message, context);

  // Deve direcionar para o menu principal
  assert.equal(session.fluxo_atual, null);
  assert.equal(session.etapa, Stages.MENU);
  assert.match(result.responseText, /Seja bem-vindo de volta/i);
});

test('CustomerRecognition - Cliente com agendamento futuro ativo', async () => {
  const dbMock = new MockDbServiceForRecognition();
  dbMock.customer = { phone_id: 'tem_futuro', name: 'Rodrigo Lima' };
  
  // Possui agendamento ativo futuro
  dbMock.activeAppointments = [{
    service_name: 'Barba Imperial',
    appointment_date: '2026-08-20',
    appointment_time: '15:00:00'
  }];

  const flow = new CustomerRecognitionFlow();
  const session = {
    nome: 'Rodrigo',
    etapa: Stages.AGUARDANDO_SUGESTAO_RECORRENTE,
    fluxo_atual: Flows.CUSTOMER_RECOGNITION,
    contexto: {}
  };

  const context = { services: { db: dbMock } };
  const message = { body: 'Oi', from: 'tem_futuro' };
  
  const result = await flow.handle(session, message, context);

  // Deve detectar o agendamento futuro e oferecer gerenciamento
  assert.match(result.responseText, /já tem um agendamento para \*Barba Imperial\*/i);
  assert.match(result.responseText, /1 - Desejo reagendar\/cancelar/i);

  // Simula resposta de criar novo agendamento separado (opção 2)
  const optMessage = { body: '2', from: 'tem_futuro' };
  const optResult = await flow.handle(session, optMessage, context);

  // Deve direcionar para o fluxo de agendamento padrão
  assert.equal(session.fluxo_atual, Flows.BOOKING);
  assert.equal(session.etapa, Stages.AGUARDANDO_SERVICO);
  assert.match(optResult.responseText, /Qual serviço você gostaria/i);
});
