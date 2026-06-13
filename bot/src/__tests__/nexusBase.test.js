const test = require('node:test');
const assert = require('node:assert/strict');
const MessageRouter = require('../app/messageRouter');
const SessionManager = require('../state/sessionManager');
const ConversationStateMachine = require('../state/stateMachine');
const { Flows, Stages } = require('../state/stateTypes');
const PromptGuardWrapper = require('../ai/promptGuard');

// Mock do banco de dados em memória para testes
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

test('SessionManager - Carregamento de sessão inicial', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);

  const session = await sessionManager.loadSession('user1');
  assert.equal(session.nome, null);
  assert.equal(session.etapa, Stages.INICIO);
  assert.equal(session.fluxo_atual, Flows.ONBOARDING);
  assert.ok(session.ultima_interacao <= Date.now());
});

test('SessionManager - saveSession atualizando ultima_interacao', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);

  const session = await sessionManager.loadSession('user2');
  const firstInter = session.ultima_interacao;

  // Aguarda 5ms para garantir mudança de timestamp
  await new Promise(resolve => setTimeout(resolve, 5));

  await sessionManager.saveSession('user2', session);
  const updatedSession = await sessionManager.loadSession('user2');

  assert.ok(updatedSession.ultima_interacao > firstInter, 'ultima_interacao não foi atualizada.');
});

test('SessionManager - destroySession reseta para estado limpo', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);

  const session = await sessionManager.loadSession('user3');
  session.nome = 'Leonardo';
  session.etapa = Stages.MENU;
  session.fluxo_atual = Flows.BOOKING;

  await sessionManager.saveSession('user3', session);
  await sessionManager.destroySession('user3');

  const destroyed = await sessionManager.loadSession('user3');
  assert.equal(destroyed.nome, null);
  assert.equal(destroyed.etapa, Stages.INICIO);
  assert.equal(destroyed.fluxo_atual, null);
});

test('SessionManager - timeout da área profissional após 3h de inatividade', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);

  const session = await sessionManager.loadSession('pro_user');
  session.fluxo_atual = Flows.PROFESSIONAL;
  session.etapa = Stages.SUBMENU_PRO;
  
  // Define a última interação para 4 horas atrás
  session.ultima_interacao = Date.now() - (4 * 60 * 60 * 1000);
  await dbMock.saveSession('pro_user', session);

  // Carrega e verifica se expirou (voltou para o menu de cliente comum)
  const loaded = await sessionManager.loadSession('pro_user');
  assert.equal(loaded.fluxo_atual, null);
  assert.equal(loaded.etapa, Stages.MENU);
});

test('SessionManager - expiração da área profissional às 23:59', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);

  const session = {
    nome: 'Barbeiro',
    etapa: Stages.SUBMENU_PRO,
    fluxo_atual: Flows.PROFESSIONAL,
    ultima_interacao: new Date().setHours(20, 0, 0, 0), // hoje às 20:00
    contexto: {}
  };

  // Mock de horário para 23:59
  const mockTime2359 = new Date();
  mockTime2359.setHours(23, 59, 0, 0);

  const isExpired = sessionManager.checkTimeout(session, mockTime2359.getTime());
  assert.equal(isExpired, true, 'Sessão deveria ter expirado às 23:59.');
});

test('StateMachine - dispatch básico da StateMachine para flow correto', async () => {
  const stateMachine = new ConversationStateMachine();
  
  const session = {
    nome: null,
    etapa: Stages.INICIO,
    fluxo_atual: null,
    contexto: {}
  };

  const message = { body: 'Olá' };
  
  const result = await stateMachine.dispatch(session, message, {});
  
  // Deve direcionar para o Onboarding e perguntar o nome
  assert.equal(session.fluxo_atual, Flows.ONBOARDING);
  assert.equal(session.etapa, Stages.COLETAR_NOME);
  assert.match(result.responseText, /Como posso te chamar\?/i);
});

test('MessageRouter - enfileiramento linear por usuário', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);
  const stateMachine = new ConversationStateMachine();
  const promptGuard = new PromptGuardWrapper();

  // Sobrescreve temporariamente o dispatch para adicionar lag e rastrear ordem de execução
  const executionOrder = [];
  stateMachine.dispatch = async (session, message) => {
    const text = message.body;
    executionOrder.push(`start-${text}`);
    await new Promise(resolve => setTimeout(resolve, 30));
    executionOrder.push(`end-${text}`);
    return { responseText: `echo: ${text}` };
  };

  const router = new MessageRouter(sessionManager, stateMachine, promptGuard);

  // Envia 3 mensagens simultaneamente para o mesmo usuário
  const p1 = router.process({ from: 'user_queue', body: 'MSG-A' }, {});
  const p2 = router.process({ from: 'user_queue', body: 'MSG-B' }, {});
  const p3 = router.process({ from: 'user_queue', body: 'MSG-C' }, {});

  await Promise.all([p1, p2, p3]);

  // Se a execução foi estritamente linear, cada mensagem deve começar e terminar antes do início da seguinte
  const expectedOrder = [
    'start-MSG-A', 'end-MSG-A',
    'start-MSG-B', 'end-MSG-B',
    'start-MSG-C', 'end-MSG-C'
  ];

  assert.deepEqual(executionOrder, expectedOrder, 'Mensagens não foram processadas em ordem linear.');
});
