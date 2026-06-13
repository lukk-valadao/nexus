const test = require('node:test');
const assert = require('node:assert/strict');
const OnboardingFlow = require('../flows/onboarding/onboardingFlow');
const MessageRouter = require('../app/messageRouter');
const SessionManager = require('../state/sessionManager');
const ConversationStateMachine = require('../state/stateMachine');
const PromptGuardWrapper = require('../ai/promptGuard');
const { Stages, Flows } = require('../state/stateTypes');

// Mock database em memória
class MockDbService {
  constructor() {
    this.sessions = new Map();
    this.customers = new Map();
  }

  async getSession(userId) {
    return this.sessions.get(userId) || null;
  }

  async saveSession(userId, session) {
    this.sessions.set(userId, session ? JSON.parse(JSON.stringify(session)) : null);
  }

  async saveCustomer(customer) {
    this.customers.set(customer.phone_id, customer);
    return customer;
  }

  async getCustomer(phoneId) {
    return this.customers.get(phoneId) || null;
  }
}

test('OnboardingFlow - Novo usuário recebe pedido de nome', async () => {
  const onboarding = new OnboardingFlow();
  const session = {
    nome: null,
    etapa: Stages.INICIO,
    fluxo_atual: Flows.ONBOARDING,
    contexto: {}
  };

  const message = { body: 'Olá', from: '5511999999999' };
  const result = await onboarding.handle(session, message, {});

  // Deve progredir para a coleta do nome e pedir o nome
  assert.equal(result.nextStage, Stages.COLETAR_NOME);
  assert.equal(result.nextFlow, Flows.ONBOARDING);
  assert.match(result.responseText, /Como posso te chamar\?/i);
});

test('OnboardingFlow - Nome válido cria cadastro mínimo e não exige PIN', async () => {
  const onboarding = new OnboardingFlow();
  const dbMock = new MockDbService();
  const session = {
    nome: null,
    etapa: Stages.COLETAR_NOME,
    fluxo_atual: Flows.ONBOARDING,
    contexto: {}
  };

  const message = { body: 'Carlos', from: '5511999999999' };
  const context = { services: { db: dbMock } };

  const result = await onboarding.handle(session, message, context);

  // Verificações do FlowResult (Fase 1.5)
  assert.equal(result.nextStage, Stages.MENU);
  assert.equal(result.nextFlow, null); // Sai do onboarding e vai para o menu geral
  assert.match(result.responseText, /Prazer, Carlos!/i);

  // Verificação de cadastro de cliente (Cadastro Mínimo)
  const savedCustomer = await dbMock.getCustomer('5511999999999');
  assert.ok(savedCustomer, 'Cliente deveria ter sido cadastrado.');
  assert.equal(savedCustomer.name, 'Carlos');
  assert.equal(savedCustomer.whatsapp, '5511999999999');
  
  // Confirmação de que o PIN não foi criado/exigido
  assert.equal(savedCustomer.password_hash, undefined, 'Cadastro mínimo não deve conter PIN.');
});

test('OnboardingFlow - Nome inválido recebe nova solicitação', async () => {
  const onboarding = new OnboardingFlow();
  const session = {
    nome: null,
    etapa: Stages.COLETAR_NOME,
    fluxo_atual: Flows.ONBOARDING,
    contexto: {}
  };

  // Termo inválido do dicionário (eu)
  const message1 = { body: 'eu', from: '5511999999999' };
  const result1 = await onboarding.handle(session, message1, {});
  assert.equal(result1.nextStage, Stages.COLETAR_NOME);
  assert.match(result1.responseText, /preciso apenas saber o seu nome/i);

  // Mensagem vazia
  const message2 = { body: '   ', from: '5511999999999' };
  const result2 = await onboarding.handle(session, message2, {});
  assert.equal(result2.nextStage, Stages.COLETAR_NOME);
  assert.match(result2.responseText, /preciso apenas saber o seu nome/i);
});

test('OnboardingFlow - Frase "quero agendar" ou nomes suspeitos exigem confirmação', async () => {
  const onboarding = new OnboardingFlow();
  const session = {
    nome: null,
    etapa: Stages.COLETAR_NOME,
    fluxo_atual: Flows.ONBOARDING,
    contexto: {}
  };

  // Nome suspeito: frase longa com intenção de agendamento
  const message = { body: 'Oi, meu nome é João e quero agendar', from: '5511999999999' };
  const result = await onboarding.handle(session, message, {});

  // Deve pedir confirmação em vez de cadastrar direto
  assert.equal(result.nextStage, Stages.CONFIRMACAO_NOME);
  assert.match(result.responseText, /Seu nome é realmente 'João'\?/i);
  assert.equal(session.contexto.temp_name, 'João');
});

test('OnboardingFlow - Confirmação do nome suspeito (SIM e NÃO)', async () => {
  const onboarding = new OnboardingFlow();
  const dbMock = new MockDbService();
  const context = { services: { db: dbMock } };

  // Caso 1: Usuário confirma que o nome é João (SIM/1)
  const session1 = {
    nome: null,
    etapa: Stages.CONFIRMACAO_NOME,
    fluxo_atual: Flows.ONBOARDING,
    contexto: { temp_name: 'João' }
  };
  const message1 = { body: '1', from: '5511999999999' };
  const result1 = await onboarding.handle(session1, message1, context);

  assert.equal(session1.nome, 'João');
  assert.equal(result1.nextStage, Stages.MENU);
  assert.match(result1.responseText, /Prazer, João!/i);

  // Caso 2: Usuário rejeita o nome (NÃO/2)
  const session2 = {
    nome: null,
    etapa: Stages.CONFIRMACAO_NOME,
    fluxo_atual: Flows.ONBOARDING,
    contexto: { temp_name: 'Marcos' }
  };
  const message2 = { body: '2', from: '5511999999999' };
  const result2 = await onboarding.handle(session2, message2, context);

  assert.equal(session2.nome, null);
  assert.equal(result2.nextStage, Stages.COLETAR_NOME);
  assert.match(result2.responseText, /Como posso te chamar\?/i);
});

test('MessageRouter - Comando "menu" em coleta_nome é protegido (não vira comando global)', async () => {
  const dbMock = new MockDbService();
  const sessionManager = new SessionManager(dbMock);
  const stateMachine = new ConversationStateMachine();
  const promptGuard = new PromptGuardWrapper();

  // Define a sessão na etapa protegida de coleta de nome
  const session = {
    nome: null,
    etapa: Stages.COLETAR_NOME,
    fluxo_atual: Flows.ONBOARDING,
    contexto: {}
  };
  await dbMock.saveSession('user_menu_test', session);

  const router = new MessageRouter(sessionManager, stateMachine, promptGuard);
  
  // Injeta dbMock no contexto de serviços para gravação se desse certo
  router.sessionManager.dbService = dbMock;
  // Injeta o mock dbService na stateMachine também para os flows rodarem
  const originalDispatch = stateMachine.dispatch;
  stateMachine.dispatch = async (sess, msg, ctx) => {
    ctx.services = { db: dbMock };
    return await originalDispatch.call(stateMachine, sess, msg, ctx);
  };

  // Envia a palavra "menu" que geralmente é um comando global de saída
  const result = await router.process({ from: 'user_menu_test', body: 'menu' }, {});

  // Deve ter sido tratado como um nome inválido (fluxo protegido) e não ter saído para o menu
  assert.match(result.responseText, /preciso apenas saber o seu nome/i);
  
  const updatedSession = await sessionManager.loadSession('user_menu_test');
  assert.equal(updatedSession.etapa, Stages.COLETAR_NOME, 'Não deve sair do estágio de coleta de nome.');
});
