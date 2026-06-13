const test = require('node:test');
const assert = require('node:assert/strict');
const BookingFlow = require('../flows/booking/bookingFlow');
const TantoFazStrategy = require('../flows/booking/strategies/TantoFazStrategy');
const { Stages, Flows } = require('../state/stateTypes');

// Mock do banco e serviços
class MockDb {
  constructor() {
    this.appointments = [];
  }
}

class MockAvailabilityService {
  constructor() {
    this.services = [
      { id: 'serv1', name: 'Corte', duration_min: 30, price: 50, ativo: true },
      { id: 'serv2', name: 'Barba', duration_min: 30, price: 30, ativo: true }
    ];
    this.professionals = [
      { id: 'prof1', name: 'Barbeiro A', ativo: true },
      { id: 'prof2', name: 'Barbeiro B', ativo: true }
    ];
    this.dates = [
      { value: '2026-06-15', label: 'Seg, 15/06', slotsCount: 2 },
      { value: '2026-06-16', label: 'Ter, 16/06', slotsCount: 1 }
    ];
    this.times = [
      { start: '09:00', end: '09:30', professionalId: 'prof1', professionalName: 'Barbeiro A' },
      { start: '10:00', end: '10:30', professionalId: 'prof2', professionalName: 'Barbeiro B' }
    ];
  }

  async getServices() {
    return this.services;
  }

  async getProfessionals() {
    return this.professionals;
  }

  async getAvailableDates({ service, professionalId }) {
    return this.dates;
  }

  async getAvailableTimes({ service, date, professionalId }) {
    if (professionalId === 'prof1') {
      return [this.times[0]];
    }
    if (professionalId === 'prof2') {
      return [this.times[1]];
    }
    return this.times;
  }
}

class MockBookingService {
  constructor() {
    this.created = [];
  }

  async createBooking(payload) {
    this.created.push(payload);
    return { id: 123, ...payload };
  }
}

test('BookingFlow - Serviço válido avança para profissional', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_SERVICO,
    fluxo_atual: Flows.BOOKING,
    contexto: {}
  };

  const message = { body: '1', from: '5511999999999' };
  const availabilityService = new MockAvailabilityService();
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService },
    configs: { company: { booking_rules: { allow_professional_choice: true } } }
  };

  const result = await flow.handle(session, message, context);

  assert.equal(result.nextStage, Stages.AGUARDANDO_PROFISSIONAL);
  assert.equal(session.contexto.booking.serviceId, 'serv1');
  assert.match(result.responseText, /Quer escolher um profissional/i);
});

test('BookingFlow - Serviço inválido pede nova escolha', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_SERVICO,
    fluxo_atual: Flows.BOOKING,
    contexto: {}
  };

  const message = { body: 'invalido', from: '5511999999999' };
  const availabilityService = new MockAvailabilityService();
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService },
    configs: { company: { booking_rules: { allow_professional_choice: true } } }
  };

  const result = await flow.handle(session, message, context);

  assert.equal(result.nextStage, Stages.AGUARDANDO_SERVICO);
  assert.match(result.responseText, /Qual serviço você deseja\?/i);
});

test('BookingFlow - Profissional válido avança para data', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_PROFISSIONAL,
    fluxo_atual: Flows.BOOKING,
    contexto: {
      booking: {
        serviceId: 'serv1',
        serviceName: 'Corte',
        durationMin: 30,
        professionalId: undefined
      }
    }
  };

  const message = { body: '1', from: '5511999999999' };
  const availabilityService = new MockAvailabilityService();
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService },
    configs: { company: { booking_rules: { allow_professional_choice: true } } }
  };

  const result = await flow.handle(session, message, context);

  assert.equal(result.nextStage, Stages.AGUARDANDO_DATA);
  assert.equal(session.contexto.booking.professionalId, 'prof1');
  assert.match(result.responseText, /Escolha uma data para o atendimento/i);
});

test('BookingFlow - Opção tanto faz aciona TantoFazStrategy e avança para data', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_PROFISSIONAL,
    fluxo_atual: Flows.BOOKING,
    contexto: {
      booking: {
        serviceId: 'serv1',
        serviceName: 'Corte',
        durationMin: 30,
        professionalId: undefined
      }
    }
  };

  // 3 é a opção Tanto faz (staff.length + 1)
  const message = { body: '3', from: '5511999999999' };
  const availabilityService = new MockAvailabilityService();
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService },
    configs: { company: { booking_rules: { allow_professional_choice: true } } }
  };

  const result = await flow.handle(session, message, context);

  assert.equal(result.nextStage, Stages.AGUARDANDO_DATA);
  assert.equal(session.contexto.booking.professionalId, null);
  assert.equal(session.contexto.booking.professionalPreference, 'any');
  assert.equal(session.contexto.booking.professionalName, 'Tanto faz');
  assert.match(result.responseText, /Escolha uma data para o atendimento/i);
});

test('BookingFlow - Data válida lista horários', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_DATA,
    fluxo_atual: Flows.BOOKING,
    contexto: {
      booking: {
        serviceId: 'serv1',
        serviceName: 'Corte',
        durationMin: 30,
        professionalId: 'prof1',
        professionalName: 'Barbeiro A',
        dateOptions: [
          { value: '2026-06-15', label: 'Seg, 15/06' }
        ]
      }
    }
  };

  const message = { body: '1', from: '5511999999999' };
  const availabilityService = new MockAvailabilityService();
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService }
  };

  const result = await flow.handle(session, message, context);

  assert.equal(result.nextStage, Stages.AGUARDANDO_HORA);
  assert.equal(session.contexto.booking.date, '2026-06-15');
  assert.match(result.responseText, /Estes são os horários disponíveis/i);
});

test('BookingFlow - Horário válido avança para confirmação', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_HORA,
    fluxo_atual: Flows.BOOKING,
    contexto: {
      booking: {
        serviceId: 'serv1',
        serviceName: 'Corte',
        durationMin: 30,
        professionalId: 'prof1',
        professionalName: 'Barbeiro A',
        date: '2026-06-15',
        timeOptions: [
          { start: '09:00', end: '09:30', professionalId: 'prof1', professionalName: 'Barbeiro A' }
        ]
      }
    }
  };

  const message = { body: '1', from: '5511999999999' };
  const availabilityService = new MockAvailabilityService();
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService }
  };

  const result = await flow.handle(session, message, context);

  assert.equal(result.nextStage, Stages.CONFIRMACAO_CRITICA);
  assert.equal(session.contexto.booking.time, '09:00');
  assert.match(result.responseText, /Confirmar agendamento\?/i);
  assert.match(result.responseText, /Serviço: Corte/i);
  assert.match(result.responseText, /Profissional: Barbeiro A/i);
});

test('BookingFlow - Confirmação cria agendamento', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Carlos',
    etapa: Stages.CONFIRMACAO_CRITICA,
    fluxo_atual: Flows.BOOKING,
    contexto: {
      booking: {
        serviceId: 'serv1',
        serviceName: 'Corte',
        durationMin: 30,
        price: 50,
        professionalId: 'prof1',
        professionalName: 'Barbeiro A',
        date: '2026-06-15',
        time: '09:00',
        slot: { start: '09:00', end: '09:30', date: '2026-06-15', professionalId: 'prof1', professionalName: 'Barbeiro A' }
      }
    }
  };

  const message = { body: '1', from: '5511999999999' };
  const availabilityService = new MockAvailabilityService();
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService }
  };

  const result = await flow.handle(session, message, context);

  assert.equal(result.nextStage, Stages.ASK_MORE_BOOKING);
  assert.equal(bookingService.created.length, 1);
  assert.equal(bookingService.created[0].userId, '5511999999999');
  assert.equal(bookingService.created[0].service.id, 'serv1');
  assert.match(result.responseText, /Agendamento confirmado com sucesso/i);
  assert.match(result.responseText, /Quer marcar mais alguém\?/i);
});

test('BookingFlow - Cancelamento da confirmação limpa contexto', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Carlos',
    etapa: Stages.CONFIRMACAO_CRITICA,
    fluxo_atual: Flows.BOOKING,
    contexto: {
      booking: {
        serviceId: 'serv1'
      }
    }
  };

  const message = { body: '2', from: '5511999999999' };
  const availabilityService = new MockAvailabilityService();
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService }
  };

  const result = await flow.handle(session, message, context);

  assert.equal(result.nextStage, Stages.MENU);
  assert.equal(session.contexto.booking, undefined);
  assert.match(result.responseText, /Cancelamos essa solicitação/i);
});

test('BookingFlow - Dados pré-preenchidos do CustomerRecognitionFlow pula etapas já resolvidas', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_DATA,
    fluxo_atual: Flows.BOOKING,
    contexto: {
      booking: {
        serviceId: 'serv1',
        serviceName: 'Corte',
        professionalId: 'prof1',
        professionalName: 'Barbeiro A',
        date: null,
        time: null,
        dateOptions: [] // Vazio, indicando que acabou de chegar do atalho
      }
    }
  };

  // Primeira mensagem no fluxo pós-atalho
  const message = { body: 'Olá', from: '5511999999999' };
  const availabilityService = new MockAvailabilityService();
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService }
  };

  const result = await flow.handle(session, message, context);

  // Deve carregar as opções de datas e exibi-las, sem tentar parsear o "Olá" como seleção de data
  assert.equal(result.nextStage, Stages.AGUARDANDO_DATA);
  assert.ok(session.contexto.booking.dateOptions.length > 0, 'Deveria ter carregado datas.');
  assert.match(result.responseText, /Escolha uma data para o atendimento/i);
});

test('BookingFlow - Dependente preserva nome e parentesco no contexto', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Carlos',
    etapa: Stages.AGUARDANDO_NOME_DEPENDENTE,
    fluxo_atual: Flows.BOOKING,
    contexto: {}
  };

  const message = { body: 'para meu filho João', from: '5511999999999' };
  const availabilityService = new MockAvailabilityService();
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService }
  };

  const result = await flow.handle(session, message, context);

  assert.equal(result.nextStage, Stages.AGUARDANDO_SERVICO);
  assert.ok(session.contexto.pending_booking_for);
  assert.equal(session.contexto.pending_booking_for.name, 'João');
  assert.equal(session.contexto.pending_booking_for.relation_hint, 'filho');
  assert.equal(session.contexto.booking.bookingFor.name, 'João');
  assert.match(result.responseText, /Qual serviço você deseja para ele/i);
});

test('TantoFazStrategy - Deduplica slots por horário e ordena corretamente', () => {
  const strategy = new TantoFazStrategy();
  const slots = [
    { start: '10:00', end: '10:30', professionalId: 'prof2', professionalName: 'Barbeiro B' },
    { start: '09:00', end: '09:30', professionalId: 'prof1', professionalName: 'Barbeiro A' },
    { start: '09:00', end: '09:30', professionalId: 'prof2', professionalName: 'Barbeiro B' }
  ];

  const deduped = strategy.deduplicateSlots(slots);

  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].start, '09:00');
  assert.equal(deduped[1].start, '10:00');
});
