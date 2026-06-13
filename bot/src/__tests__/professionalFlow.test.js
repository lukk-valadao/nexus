const test = require('node:test');
const assert = require('node:assert/strict');
const MessageRouter = require('../app/messageRouter');
const SessionManager = require('../state/sessionManager');
const ConversationStateMachine = require('../state/stateMachine');
const PromptGuardWrapper = require('../ai/promptGuard');
const { Stages, Flows } = require('../state/stateTypes');

// Mock database for professional tests
class MockDbForPro {
  constructor() {
    this.sessions = new Map();
    this.professionals = new Map();
    this.authenticated = null;
    
    // Default mocks
    this.appointments = [];
    this.finance = {
      summary: {
        professional_name: 'Barbeiro Teste',
        total_atendimentos: 2,
        valor_bruto: 100,
        comissao: 40,
        liquido: 60,
        ticket_medio: 50
      },
      services: [
        { service_name: 'Corte', quantity: 2 }
      ]
    };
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

  async getProfessionalByWhatsApp(phone) {
    return this.professionals.get(phone) || null;
  }

  async authenticateProfessionalSession(phone, password) {
    const pro = this.professionals.get(phone);
    if (pro && password === '1234') {
      return {
        professional_id: pro.id,
        professional_name: pro.name,
        user_id: pro.user_id,
        user_name: pro.user_name
      };
    }
    return null;
  }

  async getProfessionalAppointmentsForDate(id, date) {
    return this.appointments;
  }

  async getProfessionalAppointmentsByDateRange(id, start, end) {
    return this.appointments;
  }

  async getProfessionalUpcomingAppointments(id, limit) {
    return this.appointments;
  }

  async getProfessionalFinanceSummary(id, start, end) {
    return this.finance;
  }
}

function setupRouter(dbMock) {
  const sessionManager = new SessionManager(dbMock);
  const stateMachine = new ConversationStateMachine();
  const promptGuard = new PromptGuardWrapper();
  
  const router = new MessageRouter(sessionManager, stateMachine, promptGuard);
  
  // Inject mock DB
  router.sessionManager.dbService = dbMock;
  const originalDispatch = stateMachine.dispatch;
  stateMachine.dispatch = async (sess, msg, ctx) => {
    ctx.services = { db: dbMock };
    ctx.configs = {
      company: {
        booking_rules: {
          max_auth_attempts: 3
        }
      }
    };
    return await originalDispatch.call(stateMachine, sess, msg, ctx);
  };

  return router;
}

test('ProfessionalFlow - /pro inicia autenticação profissional se cadastrado', async () => {
  const dbMock = new MockDbForPro();
  dbMock.professionals.set('5511999999999', {
    id: 'pro-1',
    name: 'Thiago Barbeiro',
    user_id: 'user-thiago',
    user_name: 'thiago_pro',
    active: true,
    user_active: true
  });

  const router = setupRouter(dbMock);

  const result = await router.process({ from: '5511999999999', body: '/pro' }, {});

  assert.match(result.responseText, /Acesso do Profissional/i);
  assert.match(result.responseText, /Olá, \*Thiago Barbeiro\*/i);
  
  const session = await dbMock.getSession('5511999999999');
  assert.equal(session.fluxo_atual, Flows.PROFESSIONAL);
  assert.equal(session.etapa, Stages.AUTENTICACAO_PRO);
});

test('ProfessionalFlow - número sem profissional ativo recebe bloqueio', async () => {
  const dbMock = new MockDbForPro(); // nenhum cadastrado
  const router = setupRouter(dbMock);

  const result = await router.process({ from: '5511999999999', body: '/pro' }, {});

  assert.match(result.responseText, /Este número não está vinculado a nenhum profissional ativo/i);
  
  const session = await dbMock.getSession('5511999999999');
  // Permanece no fluxo padrão/onboarding inicial
  assert.equal(session.fluxo_atual, Flows.ONBOARDING);
});

test('ProfessionalFlow - senha incorreta mantém autenticação e incrementa tentativas', async () => {
  const dbMock = new MockDbForPro();
  dbMock.professionals.set('5511999999999', {
    id: 'pro-1',
    name: 'Thiago',
    active: true,
    user_active: true
  });

  const router = setupRouter(dbMock);

  // Inicia
  await router.process({ from: '5511999999999', body: '/pro' }, {});
  
  // Envia senha errada
  const result = await router.process({ from: '5511999999999', body: 'errada' }, {});

  assert.match(result.responseText, /Senha profissional incorreta/i);
  assert.match(result.responseText, /Tentativa 1\/3/i);

  const session = await dbMock.getSession('5511999999999');
  assert.equal(session.etapa, Stages.AUTENTICACAO_PRO);
  assert.equal(session.contexto.auth_attempts, 1);
});

test('ProfessionalFlow - limite de tentativas cancela autenticação', async () => {
  const dbMock = new MockDbForPro();
  dbMock.professionals.set('5511999999999', {
    id: 'pro-1',
    name: 'Thiago',
    active: true,
    user_active: true
  });

  const router = setupRouter(dbMock);

  await router.process({ from: '5511999999999', body: '/pro' }, {});
  await router.process({ from: '5511999999999', body: 'errada' }, {});
  await router.process({ from: '5511999999999', body: 'errada' }, {});
  
  // Terceira tentativa errada (atinge o limite de 3)
  const result = await router.process({ from: '5511999999999', body: 'errada' }, {});

  assert.match(result.responseText, /Limite de tentativas de autenticação excedido/i);

  const session = await dbMock.getSession('5511999999999');
  assert.equal(session.fluxo_atual, null);
  assert.equal(session.etapa, Stages.MENU);
});

test('ProfessionalFlow - senha correta abre menu profissional e preenche session', async () => {
  const dbMock = new MockDbForPro();
  dbMock.professionals.set('5511999999999', {
    id: 'pro-1',
    name: 'Thiago',
    active: true,
    user_active: true
  });

  const router = setupRouter(dbMock);

  await router.process({ from: '5511999999999', body: '/pro' }, {});
  const result = await router.process({ from: '5511999999999', body: '1234' }, {});

  assert.match(result.responseText, /Menu do Profissional/i);
  assert.match(result.responseText, /Agenda de hoje/i);

  const session = await dbMock.getSession('5511999999999');
  assert.equal(session.fluxo_atual, Flows.PROFESSIONAL);
  assert.equal(session.etapa, Stages.SUBMENU_PRO);
  assert.ok(session.authenticated_pro);
  assert.equal(session.authenticated_pro.id, 'pro-1');
  assert.equal(session.authenticated_pro.nome, 'Thiago');
});

test('ProfessionalFlow - opção 1 mostra agenda de hoje', async () => {
  const dbMock = new MockDbForPro();
  dbMock.professionals.set('5511999999999', {
    id: 'pro-1',
    name: 'Thiago',
    active: true,
    user_active: true
  });
  dbMock.appointments = [
    { appointment_date: '2026-06-13', appointment_time: '14:00:00', customer_name: 'Felipe', service_name: 'Corte', status: 'scheduled' }
  ];

  const router = setupRouter(dbMock);

  await router.process({ from: '5511999999999', body: '/pro' }, {});
  await router.process({ from: '5511999999999', body: '1234' }, {});
  const result = await router.process({ from: '5511999999999', body: '1' }, {});

  assert.match(result.responseText, /Agenda de hoje/i);
  assert.match(result.responseText, /Cliente: Felipe/i);
  assert.match(result.responseText, /Serviço: Corte/i);

  const session = await dbMock.getSession('5511999999999');
  assert.equal(session.etapa, Stages.RETORNO_PRO);
});

test('ProfessionalFlow - opção 2 mostra agenda da semana', async () => {
  const dbMock = new MockDbForPro();
  dbMock.professionals.set('5511999999999', {
    id: 'pro-1',
    name: 'Thiago',
    active: true,
    user_active: true
  });
  dbMock.appointments = [
    { appointment_date: '2026-06-15', appointment_time: '15:00:00', customer_name: 'Bruno', service_name: 'Barba', status: 'confirmed' }
  ];

  const router = setupRouter(dbMock);

  await router.process({ from: '5511999999999', body: '/pro' }, {});
  await router.process({ from: '5511999999999', body: '1234' }, {});
  const result = await router.process({ from: '5511999999999', body: '2' }, {});

  assert.match(result.responseText, /Agenda da semana/i);
  assert.match(result.responseText, /Cliente: Bruno/i);

  const session = await dbMock.getSession('5511999999999');
  assert.equal(session.etapa, Stages.RETORNO_PRO);
});

test('ProfessionalFlow - opção 4 mostra faturamento de hoje', async () => {
  const dbMock = new MockDbForPro();
  dbMock.professionals.set('5511999999999', {
    id: 'pro-1',
    name: 'Thiago',
    active: true,
    user_active: true
  });

  const router = setupRouter(dbMock);

  await router.process({ from: '5511999999999', body: '/pro' }, {});
  await router.process({ from: '5511999999999', body: '1234' }, {});
  const result = await router.process({ from: '5511999999999', body: '4' }, {});

  assert.match(result.responseText, /Faturamento de Hoje/i);
  assert.match(result.responseText, /Atendimentos concluídos: 2/i);
  assert.match(result.responseText, /Valor Bruto: R\$\s*100,00/i);

  const session = await dbMock.getSession('5511999999999');
  assert.equal(session.etapa, Stages.RETORNO_PRO);
});

test('ProfessionalFlow - opção 0 encerra sessão profissional', async () => {
  const dbMock = new MockDbForPro();
  dbMock.professionals.set('5511999999999', {
    id: 'pro-1',
    name: 'Thiago',
    active: true,
    user_active: true
  });

  const router = setupRouter(dbMock);

  await router.process({ from: '5511999999999', body: '/pro' }, {});
  await router.process({ from: '5511999999999', body: '1234' }, {});
  const result = await router.process({ from: '5511999999999', body: '0' }, {});

  assert.match(result.responseText, /Saindo do menu profissional/i);

  const session = await dbMock.getSession('5511999999999');
  assert.equal(session.fluxo_atual, null);
  assert.equal(session.etapa, Stages.MENU);
  assert.equal(session.authenticated_pro, undefined);
});

test('SessionManager - timeout de 3h e expiração 23:59 removem sessão profissional', async () => {
  const dbMock = new MockDbForPro();
  const sessionManager = new SessionManager(dbMock);
  
  // Caso 1: 3h de inatividade
  const session1 = {
    nome: 'Thiago',
    etapa: Stages.SUBMENU_PRO,
    fluxo_atual: Flows.PROFESSIONAL,
    ultima_interacao: Date.now() - 3.1 * 60 * 60 * 1000, // 3.1 horas atrás
    contexto: {
      professional_session: { professional_id: 'pro-1' }
    }
  };
  
  const expired1 = sessionManager.checkTimeout(session1);
  assert.equal(expired1, true, 'Sessão deveria ter expirado por inatividade de 3h');

  // Caso 2: Expiração às 23:59
  const session2 = {
    nome: 'Thiago',
    etapa: Stages.SUBMENU_PRO,
    fluxo_atual: Flows.PROFESSIONAL,
    ultima_interacao: Date.now(),
    contexto: {
      professional_session: { professional_id: 'pro-1' }
    }
  };

  // Cria data para 23:59 de hoje
  const hoje2359 = new Date();
  hoje2359.setHours(23, 59, 0, 0);
  
  const expired2 = sessionManager.checkTimeout(session2, hoje2359.getTime());
  assert.equal(expired2, true, 'Sessão deveria ter expirado às 23:59');
});

test('MessageRouter - comando menu durante autenticação não deve furar estado protegido', async () => {
  const dbMock = new MockDbForPro();
  dbMock.professionals.set('5511999999999', {
    id: 'pro-1',
    name: 'Thiago',
    active: true,
    user_active: true
  });

  const router = setupRouter(dbMock);

  // Inicia e entra na etapa protegida de autenticação
  await router.process({ from: '5511999999999', body: '/pro' }, {});

  // Envia "menu" (geralmente comando global de saída)
  const result = await router.process({ from: '5511999999999', body: 'menu' }, {});

  // O "menu" deve ter sido tratado como senha errada e não deve ter saído do fluxo de autenticação
  assert.match(result.responseText, /Senha profissional incorreta/i);
  
  const session = await dbMock.getSession('5511999999999');
  assert.equal(session.etapa, Stages.AUTENTICACAO_PRO);
});
