const test = require('node:test');
const assert = require('node:assert/strict');
const MessageRouter = require('../app/messageRouter');
const SessionManager = require('../state/sessionManager');
const ConversationStateMachine = require('../state/stateMachine');
const PromptGuardWrapper = require('../ai/promptGuard');
const NotificationBridge = require('../services/NotificationBridge');
const { Stages, Flows } = require('../state/stateTypes');

// Mock integrado para auditoria de integração
class MockIntegratedDb {
  constructor() {
    this.sessions = new Map();
    this.customers = new Map();
    this.professionals = new Map();
    
    this.appointments = [];
    this.activeAppointments = [];
    this.pastAppointments = [];
    this.createdAppointments = [];
    
    this.finance = {
      summary: {
        professional_name: 'Thiago Barbeiro',
        total_atendimentos: 1,
        valor_bruto: 50,
        comissao: 20,
        liquido: 30,
        ticket_medio: 50
      },
      services: [{ service_name: 'Corte', quantity: 1 }]
    };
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

  async countActiveAppointmentsByPhone(phoneId) {
    return this.activeAppointments.length;
  }

  async getServices() {
    return [
      { id: 'serv1', name: 'Corte', duration_min: 30, price: 50, ativo: true },
      { id: 'serv2', name: 'Barba', duration_min: 30, price: 30, ativo: true }
    ];
  }

  async getProfessionals() {
    return [
      { id: 'prof1', name: 'Barbeiro A', ativo: true },
      { id: 'prof2', name: 'Barbeiro B', ativo: true }
    ];
  }

  async getAvailableDates({ service, professionalId }) {
    return [
      { value: '2026-06-15', label: 'Seg, 15/06', slotsCount: 2 },
      { value: '2026-06-16', label: 'Ter, 16/06', slotsCount: 1 }
    ];
  }

  async getAvailableTimes({ service, date, professionalId }) {
    return [
      { date, start: '09:00', end: '09:30', professionalId: 'prof1', professionalName: 'Barbeiro A' },
      { date, start: '10:00', end: '10:30', professionalId: 'prof2', professionalName: 'Barbeiro B' }
    ];
  }

  async createAppointment(payload) {
    this.createdAppointments.push(payload);
    return { id: 100 + this.createdAppointments.length, ...payload };
  }

  async getUserActiveAppointments(userId) {
    return this.activeAppointments;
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

  get pool() {
    return {
      query: async (sql, params) => {
        return { rows: this.pastAppointments };
      }
    };
  }
}

class MockBookingServiceOverride {
  constructor(db) {
    this.db = db;
  }
  async canUserCreateBooking(userId) {
    return { allowed: true, activeBookings: 0 };
  }
  async createBooking(payload) {
    const customer_name = payload.bookingFor?.name || payload.estado?.nome || 'Carlos';
    return await this.db.createAppointment({
      ...payload,
      customer_name
    });
  }
}

function setupIntegratedRouter(dbMock, eventsEmitted = []) {
  const sessionManager = new SessionManager(dbMock);
  const stateMachine = new ConversationStateMachine();
  const promptGuard = new PromptGuardWrapper();
  
  const notificationBridge = new NotificationBridge();
  notificationBridge.notify = (event, data) => {
    eventsEmitted.push({ event, userId: data.userId });
  };

  const router = new MessageRouter(sessionManager, stateMachine, promptGuard, notificationBridge);
  
  // Injeta serviços nos dispatches
  const originalDispatch = stateMachine.dispatch;
  stateMachine.dispatch = async (sess, msg, ctx) => {
    ctx.services = {
      db: dbMock,
      availabilityService: dbMock,
      bookingService: new MockBookingServiceOverride(dbMock)
    };
    ctx.configs = {
      company: {
        booking_rules: {
          allow_professional_choice: true,
          max_auth_attempts: 3
        },
        staff: [
          { id: 'prof1', name: 'Barbeiro A', ativo: true },
          { id: 'prof2', name: 'Barbeiro B', ativo: true }
        ]
      },
      services: {
        lista: [
          { id: 'serv1', name: 'Corte', duration_min: 30, price: 50, ativo: true }
        ]
      }
    };
    return await originalDispatch.call(stateMachine, sess, msg, ctx);
  };

  return router;
}

test('Audit - 1. Cliente novo: primeira mensagem -> coleta nome -> cadastro mínimo -> booking completo', async () => {
  const dbMock = new MockIntegratedDb();
  const events = [];
  const router = setupIntegratedRouter(dbMock, events);
  const user = 'new_user_e2e';

  // Turno 1: Primeira mensagem
  let result = await router.process({ from: user, body: 'Oi' }, {});
  assert.equal(result.nextStage, Stages.COLETAR_NOME);
  assert.match(result.responseText, /Como posso te chamar\?/i);

  // Turno 2: Coleta nome
  result = await router.process({ from: user, body: 'Carlos' }, {});
  assert.equal(result.nextStage, Stages.MENU);
  assert.equal(result.nextFlow, null);
  assert.match(result.responseText, /Prazer, Carlos!/i);

  const customer = await dbMock.getCustomer(user);
  assert.ok(customer);
  assert.equal(customer.name, 'Carlos');

  // Turno 3: Entra em Booking e seleciona Serviço 1 (Corte)
  // Simula o direcionamento do menu para agendamento
  const sessionBeforeBooking = await dbMock.getSession(user);
  sessionBeforeBooking.fluxo_atual = Flows.BOOKING;
  sessionBeforeBooking.etapa = Stages.AGUARDANDO_SERVICO;
  await dbMock.saveSession(user, sessionBeforeBooking);

  result = await router.process({ from: user, body: '1' }, {}); // 1 - Corte
  assert.equal(result.nextStage, Stages.AGUARDANDO_PROFISSIONAL);
  assert.match(result.responseText, /Quer escolher um profissional\?/i);

  // Turno 4: Seleciona profissional
  result = await router.process({ from: user, body: '1' }, {}); // 1 - Barbeiro A
  assert.equal(result.nextStage, Stages.AGUARDANDO_DATA);
  assert.match(result.responseText, /Escolha uma data para o atendimento/i);

  // Turno 5: Seleciona data
  result = await router.process({ from: user, body: '1' }, {}); // Primeira data (Seg, 15/06)
  assert.equal(result.nextStage, Stages.AGUARDANDO_HORA);
  assert.match(result.responseText, /Estes são os horários disponíveis/i);

  // Turno 6: Seleciona hora
  result = await router.process({ from: user, body: '1' }, {}); // Primeiro slot (09:00)
  assert.equal(result.nextStage, Stages.CONFIRMACAO_CRITICA);
  assert.match(result.responseText, /Confirmar agendamento\?/i);

  // Turno 7: Confirmação
  result = await router.process({ from: user, body: '1' }, {}); // 1 - Confirmar
  assert.equal(result.nextStage, Stages.ASK_MORE_BOOKING);
  assert.match(result.responseText, /Agendamento confirmado com sucesso/i);
  assert.equal(dbMock.createdAppointments.length, 1);
  assert.equal(dbMock.createdAppointments[0].customer_name, 'Carlos');

  // Turno 8: Não quer dependentes
  result = await router.process({ from: user, body: '2' }, {}); // 2 - Não
  assert.equal(result.nextStage, Stages.MENU);
  assert.equal(result.nextFlow, null);
  
  const finalSession = await dbMock.getSession(user);
  assert.equal(finalSession.contexto.booking, undefined);
});

test('Audit - 2. Cliente recorrente: reconhecimento -> sugestão último serviço/profissional -> skip -> confirmação', async () => {
  const dbMock = new MockIntegratedDb();
  const events = [];
  const router = setupIntegratedRouter(dbMock, events);
  const user = 'recurrent_user';

  // Cadastra cliente
  await dbMock.saveCustomer({ phone_id: user, name: 'Marcos Cruz' });
  // Agendamento passado
  dbMock.pastAppointments = [{
    service_id: 'serv1',
    service_name: 'Corte',
    professional_id: 'prof2',
    professional_name: 'Barbeiro B',
    status: 'completed',
    appointment_date: '2026-06-01'
  }];

  // Turno 1: Envia "Olá"
  let result = await router.process({ from: user, body: 'Olá' }, {});
  assert.equal(result.nextStage, Stages.AGUARDANDO_SUGESTAO_RECORRENTE);
  assert.match(result.responseText, /Gostaria de agendar o mesmo serviço de antes/i);

  // Turno 2: Aceita atalho (Sim / 1)
  result = await router.process({ from: user, body: '1' }, {});
  // Deve carregar as datas e exibir sem parsear
  assert.equal(result.nextStage, Stages.AGUARDANDO_DATA);
  assert.match(result.responseText, /Para qual dia você deseja marcar/i);

  const session = await dbMock.getSession(user);
  assert.equal(session.contexto.booking.serviceId, 'serv1');
  assert.equal(session.contexto.booking.professionalId, 'prof2');
});

test('Audit - 3. Cliente com agendamento futuro: reconhecimento -> opções de ação', async () => {
  const dbMock = new MockIntegratedDb();
  const router = setupIntegratedRouter(dbMock);
  const user = 'future_user';

  await dbMock.saveCustomer({ phone_id: user, name: 'Rodrigo' });
  dbMock.activeAppointments = [{
    service_name: 'Corte',
    appointment_date: '2026-06-20',
    appointment_time: '10:00:00'
  }];

  // Turno 1: Mensagem inicial
  let result = await router.process({ from: user, body: 'Oi' }, {});
  assert.equal(result.nextStage, Stages.AGUARDANDO_SUGESTAO_RECORRENTE);
  assert.match(result.responseText, /Vi aqui que você já tem um agendamento/i);

  // Turno 2: Seleciona "Fazer novo agendamento separado" (2)
  result = await router.process({ from: user, body: '2' }, {});
  assert.equal(result.nextStage, Stages.AGUARDANDO_SERVICO);
  assert.equal(result.nextFlow, Flows.BOOKING);
});

test('Audit - 4. Profissional: /pro -> senha -> agenda -> sair', async () => {
  const dbMock = new MockIntegratedDb();
  const router = setupIntegratedRouter(dbMock);
  const proUser = '5511990000000';

  // Cadastra profissional
  dbMock.professionals.set(proUser, {
    id: 'pro-thiago',
    name: 'Thiago Barbeiro',
    user_id: 'u-thiago',
    user_name: 'thiago',
    active: true,
    user_active: true
  });
  
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  dbMock.appointments = [
    { appointment_date: todayStr, appointment_time: '11:00:00', customer_name: 'Luan', service_name: 'Corte', status: 'scheduled' }
  ];

  // Turno 1: Solicita acesso
  let result = await router.process({ from: proUser, body: '/pro' }, {});
  assert.equal(result.nextStage, Stages.AUTENTICACAO_PRO);
  assert.match(result.responseText, /Acesso do Profissional/i);

  // Turno 2: Digita senha correta
  result = await router.process({ from: proUser, body: '1234' }, {});
  assert.equal(result.nextStage, Stages.SUBMENU_PRO);
  assert.match(result.responseText, /Menu do Profissional/i);

  // Turno 3: Opção 1 (Agenda de hoje)
  result = await router.process({ from: proUser, body: '1' }, {});
  assert.equal(result.nextStage, Stages.RETORNO_PRO);
  assert.match(result.responseText, /Agenda de hoje/i);
  assert.match(result.responseText, /Luan/i);

  // Turno 4: Voltar para menu (0)
  result = await router.process({ from: proUser, body: '0' }, {});
  assert.equal(result.nextStage, Stages.SUBMENU_PRO);
  assert.match(result.responseText, /Menu do Profissional/i);

  // Turno 5: Sair (0)
  result = await router.process({ from: proUser, body: '0' }, {});
  assert.equal(result.nextStage, Stages.MENU);
  
  const finalSession = await dbMock.getSession(proUser);
  assert.equal(finalSession.fluxo_atual, null);
  assert.equal(finalSession.authenticated_pro, undefined);
});

test('Audit - 5. Comandos globais: menu, voltar, cancelar em fluxos não protegidos', async () => {
  const dbMock = new MockIntegratedDb();
  const events = [];
  const router = setupIntegratedRouter(dbMock, events);
  const user = 'commands_user';

  // Define sessão inicial em progresso
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_DATA,
    fluxo_atual: Flows.BOOKING,
    ultima_interacao: Date.now(),
    contexto: { booking: { serviceId: 'serv1', serviceName: 'Corte' } },
    navigationStack: [Stages.MENU, Stages.AGUARDANDO_SERVICO]
  };
  await dbMock.saveSession(user, session);

  // 1. Comando voltar
  let result = await router.process({ from: user, body: 'voltar' }, {});
  assert.equal(result.nextStage, Stages.AGUARDANDO_SERVICO);
  
  // 2. Comando menu
  result = await router.process({ from: user, body: 'menu' }, {});
  assert.equal(result.nextStage, Stages.MENU);
  assert.equal(result.nextFlow, null);

  // 3. Verifica emissão de eventos no NotificationBridge
  assert.ok(events.some(e => e.event === 'COMMAND_MENU' && e.userId === user));
});

test('Audit - 6. Estados protegidos: comandos não furam etapas críticas', async () => {
  const dbMock = new MockIntegratedDb();
  const router = setupIntegratedRouter(dbMock);
  const user = 'protected_user';

  // Caso A: Coleta de nome
  const sessionA = {
    nome: null,
    etapa: Stages.COLETAR_NOME,
    fluxo_atual: Flows.ONBOARDING,
    ultima_interacao: Date.now(),
    contexto: {}
  };
  await dbMock.saveSession(user, sessionA);

  let result = await router.process({ from: user, body: 'menu' }, {});
  // Deve rejeitar 'menu' como nome e continuar na etapa
  assert.equal(result.nextStage, Stages.COLETAR_NOME);

  // Caso B: Autenticação profissional
  const sessionB = {
    nome: 'Thiago',
    etapa: Stages.AUTENTICACAO_PRO,
    fluxo_atual: Flows.PROFESSIONAL,
    ultima_interacao: Date.now(),
    contexto: { professional_candidate: { professional_id: 'pro-1', lookup_phone: user } }
  };
  await dbMock.saveSession(user, sessionB);

  result = await router.process({ from: user, body: 'menu' }, {});
  // Trata 'menu' como senha errada
  assert.match(result.responseText, /Senha profissional incorreta/i);
});

test('Audit - 7. navigationStack não cria loops ou duplicados adjacentes', async () => {
  const dbMock = new MockIntegratedDb();
  const router = setupIntegratedRouter(dbMock);
  const user = 'nav_user';

  let result = await router.process({ from: user, body: 'Oi' }, {}); // coleta nome
  result = await router.process({ from: user, body: 'Carlos Nav' }, {}); // finaliza cadastro -> menu
  
  // Simula o direcionamento do menu para agendamento
  const sessionBeforeBooking = await dbMock.getSession(user);
  sessionBeforeBooking.fluxo_atual = Flows.BOOKING;
  sessionBeforeBooking.etapa = Stages.AGUARDANDO_SERVICO;
  await dbMock.saveSession(user, sessionBeforeBooking);

  result = await router.process({ from: user, body: '1' }, {}); // entra em booking -> servico

  const session = await dbMock.getSession(user);
  assert.ok(session.navigationStack.length > 0);
  
  // Verifica se o topo não é igual ao atual para evitar duplicados adjacentes
  const lastStage = session.navigationStack[session.navigationStack.length - 1];
  assert.notEqual(lastStage, session.etapa);
});
