const test = require('node:test');
const assert = require('node:assert/strict');
const MessageRouter = require('../app/messageRouter');
const SessionManager = require('../state/sessionManager');
const ConversationStateMachine = require('../state/stateMachine');
const PromptGuardWrapper = require('../ai/promptGuard');
const NotificationBridge = require('../services/NotificationBridge');
const { Stages, Flows } = require('../state/stateTypes');

// Mock database em memória para testes
class MockDbService {
  constructor() {
    this.sessions = new Map();
  }
  async getSession(userId) {
    return this.sessions.get(userId) || null;
  }
  async saveSession(userId, session) {
    this.sessions.set(userId, session ? JSON.parse(JSON.stringify(session)) : null);
  }
  async getCustomer(userId) {
    return null;
  }
}

test('GlobalCommands - menu fora de fluxo protegido reseta estado', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);
  const stateMachine = new ConversationStateMachine();
  const promptGuard = new PromptGuardWrapper();
  
  // Instancia NotificationBridge e captura eventos
  const eventsEmitted = [];
  const notificationBridge = new NotificationBridge();
  notificationBridge.notify = (event, data) => {
    eventsEmitted.push({ event, userId: data.userId });
  };

  const router = new MessageRouter(sessionManager, stateMachine, promptGuard, notificationBridge);

  // Define sessão ativa em agendamento
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_DATA,
    fluxo_atual: Flows.BOOKING,
    ultima_interacao: Date.now(),
    contexto: { booking: { serviceId: 1 } },
    navigationStack: [Stages.MENU, Stages.AGUARDANDO_SERVICO]
  };
  await dbMock.saveSession('user_menu_ok', session);

  const result = await router.process({ from: 'user_menu_ok', body: 'menu' }, {});

  // Deve limpar o fluxo e voltar ao menu
  assert.equal(result.handled, true);
  assert.equal(result.nextStage, Stages.MENU);
  assert.equal(result.nextFlow, null);
  assert.match(result.responseText, /Menu Principal/i);

  // Valida que o evento foi emitido
  assert.ok(eventsEmitted.some(e => e.event === 'COMMAND_MENU' && e.userId === 'user_menu_ok'));

  // Valida que a sessão foi atualizada no banco
  const updated = await dbMock.getSession('user_menu_ok');
  assert.equal(updated.fluxo_atual, null);
  assert.equal(updated.etapa, Stages.MENU);
});

test('GlobalCommands - menu dentro de onboarding.coleta_nome é ignorado (protegido)', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);
  const stateMachine = new ConversationStateMachine();
  const promptGuard = new PromptGuardWrapper();
  const notificationBridge = new NotificationBridge();

  const router = new MessageRouter(sessionManager, stateMachine, promptGuard, notificationBridge);
  
  // Injeta mocks de dbService para gravação no onboarding
  router.sessionManager.dbService = dbMock;
  const originalDispatch = stateMachine.dispatch;
  stateMachine.dispatch = async (sess, msg, ctx) => {
    ctx.services = { db: dbMock };
    return await originalDispatch.call(stateMachine, sess, msg, ctx);
  };

  // Define sessão em etapa protegida de coleta de nome
  const session = {
    nome: null,
    etapa: Stages.COLETAR_NOME,
    fluxo_atual: Flows.ONBOARDING,
    ultima_interacao: Date.now(),
    contexto: {}
  };
  await dbMock.saveSession('user_protected', session);

  // Envia comando "menu"
  const result = await router.process({ from: 'user_protected', body: 'menu' }, {});

  // NÃO deve ter sido tratado pelo CommandHandler; passa para OnboardingFlow e falha validação de nome
  assert.match(result.responseText, /preciso apenas saber o seu nome/i);

  const updated = await dbMock.getSession('user_protected');
  assert.equal(updated.etapa, Stages.COLETAR_NOME, 'Não deveria ter saído da coleta de nome.');
  assert.equal(updated.fluxo_atual, Flows.ONBOARDING);
});

test('GlobalCommands - sair dentro de onboarding.coleta_nome encerra a conversa', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);
  const stateMachine = new ConversationStateMachine();
  const promptGuard = new PromptGuardWrapper();
  const notificationBridge = new NotificationBridge();

  const router = new MessageRouter(sessionManager, stateMachine, promptGuard, notificationBridge);

  const session = {
    nome: null,
    etapa: Stages.COLETAR_NOME,
    fluxo_atual: Flows.ONBOARDING,
    ultima_interacao: Date.now(),
    contexto: {}
  };
  await dbMock.saveSession('user_exit', session);

  const result = await router.process({ from: 'user_exit', body: 'sair' }, {});

  assert.equal(result.handled, true);
  assert.equal(result.nextStage, Stages.MENU);
  assert.equal(result.nextFlow, null);
  assert.match(result.responseText, /Atendimento encerrado/i);

  const updated = await dbMock.getSession('user_exit');
  assert.equal(updated.etapa, Stages.MENU);
  assert.equal(updated.fluxo_atual, null);
});

test('GlobalCommands - voltar funcionando com navigationStack', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);
  const stateMachine = new ConversationStateMachine();
  const promptGuard = new PromptGuardWrapper();
  
  const eventsEmitted = [];
  const notificationBridge = new NotificationBridge();
  notificationBridge.notify = (event, data) => {
    eventsEmitted.push(event);
  };

  const router = new MessageRouter(sessionManager, stateMachine, promptGuard, notificationBridge);

  // Define sessão com histórico de navegação
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_HORA,
    fluxo_atual: Flows.BOOKING,
    ultima_interacao: Date.now(),
    contexto: {},
    navigationStack: [Stages.MENU, Stages.AGUARDANDO_SERVICO, Stages.AGUARDANDO_DATA]
  };
  await dbMock.saveSession('user_back_ok', session);

  const result = await router.process({ from: 'user_back_ok', body: 'voltar' }, {});

  // Deve regressar para a etapa anterior (AGUARDANDO_DATA)
  assert.equal(result.handled, true);
  assert.equal(result.nextStage, Stages.AGUARDANDO_DATA);
  assert.equal(result.nextFlow, Flows.BOOKING);
  assert.ok(eventsEmitted.includes('COMMAND_BACK'));

  const updated = await dbMock.getSession('user_back_ok');
  assert.equal(updated.etapa, Stages.AGUARDANDO_DATA);
  // O navigationStack deve ter removido a última etapa
  assert.deepEqual(updated.navigationStack, [Stages.MENU, Stages.AGUARDANDO_SERVICO]);
});

test('GlobalCommands - cancelar reseta fluxo e limpa dados transitórios', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);
  const stateMachine = new ConversationStateMachine();
  const promptGuard = new PromptGuardWrapper();
  
  const eventsEmitted = [];
  const notificationBridge = new NotificationBridge();
  notificationBridge.notify = (event, data) => {
    eventsEmitted.push(event);
  };

  const router = new MessageRouter(sessionManager, stateMachine, promptGuard, notificationBridge);

  // Define sessão com dados contextuais temporários de booking
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_DATA,
    fluxo_atual: Flows.BOOKING,
    ultima_interacao: Date.now(),
    contexto: { booking: { serviceId: 1, date: '2026-06-15' } },
    navigationStack: [Stages.MENU, Stages.AGUARDANDO_SERVICO]
  };
  await dbMock.saveSession('user_cancel', session);

  const result = await router.process({ from: 'user_cancel', body: 'cancelar' }, {});

  // Deve limpar fluxo, voltar ao menu e limpar contexto
  assert.equal(result.handled, true);
  assert.equal(result.nextStage, Stages.MENU);
  assert.equal(result.nextFlow, null);
  assert.ok(eventsEmitted.includes('COMMAND_CANCEL'));

  const updated = await dbMock.getSession('user_cancel');
  assert.equal(updated.fluxo_atual, null);
  assert.equal(updated.etapa, Stages.MENU);
  assert.deepEqual(updated.contexto, {}, 'Contexto temporário deveria ter sido zerado.');
});

test('GlobalCommands - ajuda responde de forma contextual sem alterar sessão', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);
  const stateMachine = new ConversationStateMachine();
  const promptGuard = new PromptGuardWrapper();
  
  const eventsEmitted = [];
  const notificationBridge = new NotificationBridge();
  notificationBridge.notify = (event, data) => {
    eventsEmitted.push(event);
  };

  const router = new MessageRouter(sessionManager, stateMachine, promptGuard, notificationBridge);

  // Define sessão ativa em agendamento
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_DATA,
    fluxo_atual: Flows.BOOKING,
    ultima_interacao: Date.now(),
    contexto: { booking: { serviceId: 2 } },
    navigationStack: [Stages.MENU, Stages.AGUARDANDO_SERVICO]
  };
  await dbMock.saveSession('user_help', session);

  const result = await router.process({ from: 'user_help', body: 'ajuda' }, {});

  // Deve responder ajuda contextual do booking e não alterar etapa ou fluxo
  assert.equal(result.handled, true);
  assert.equal(result.nextStage, Stages.AGUARDANDO_DATA);
  assert.equal(result.nextFlow, Flows.BOOKING);
  assert.match(result.responseText, /fluxo de agendamento/i);
  assert.ok(eventsEmitted.includes('COMMAND_HELP'));

  const updated = await dbMock.getSession('user_help');
  assert.equal(updated.etapa, Stages.AGUARDANDO_DATA);
  assert.equal(updated.fluxo_atual, Flows.BOOKING);
});

test('StateMachine - transições normais populam o navigationStack', async () => {
  const stateMachine = new ConversationStateMachine();
  
  // Inicia sessão limpa no onboarding
  const session = {
    nome: null,
    etapa: Stages.INICIO,
    fluxo_atual: Flows.ONBOARDING,
    contexto: {},
    navigationStack: []
  };

  // Simula dispatch do início para coleta de nome
  await stateMachine.dispatch(session, { body: 'Olá' }, {});

  assert.equal(session.etapa, Stages.COLETAR_NOME);
  // O estágio anterior ('inicio') deve ter entrado na pilha
  assert.deepEqual(session.navigationStack, [Stages.INICIO]);
});

test('CommandHandler - comando desconhecido é ignorado', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);
  const stateMachine = new ConversationStateMachine();
  const promptGuard = new PromptGuardWrapper();

  // Sobrescreve dispatch para rastrear execução
  let machineCalled = false;
  stateMachine.dispatch = async () => {
    machineCalled = true;
    return { responseText: 'echoed' };
  };

  const router = new MessageRouter(sessionManager, stateMachine, promptGuard);

  const session = {
    nome: 'Carlos',
    etapa: Stages.MENU,
    fluxo_atual: null,
    contexto: {}
  };
  await dbMock.saveSession('user_unknown', session);

  // Envia entrada genérica
  const result = await router.process({ from: 'user_unknown', body: 'quero cortar cabelo' }, {});

  // Deve passar reto pelo CommandHandler e ir para a máquina de estados
  assert.equal(machineCalled, true);
  assert.equal(result.responseText, 'echoed');
});
