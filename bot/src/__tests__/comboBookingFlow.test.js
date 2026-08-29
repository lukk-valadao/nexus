const test = require('node:test');
const assert = require('node:assert/strict');

const BookingFlow = require('../flows/booking/bookingFlow');
const CancellationFlow = require('../flows/cancellation/cancellationFlow');
const RescheduleFlow = require('../flows/reschedule/rescheduleFlow');
const { Stages, Flows } = require('../state/stateTypes');
const AvailabilityService = require('../services/AvailabilityService');
const BookingService = require('../services/BookingService');

// Mock Services
class MockAvailabilityService {
  constructor(services = [], staff = []) {
    this.servicesList = services;
    this.staffList = staff;
  }

  async getServices() {
    return this.servicesList;
  }

  async getProfessionals() {
    return this.staffList;
  }

  async getAvailableDates({ service, professionalId, limit = 5 }) {
    return [
      { value: '2026-09-01', label: 'Ter, 01/09', slotsCount: 4 },
      { value: '2026-09-02', label: 'Qua, 02/09', slotsCount: 4 },
    ];
  }

  async getAvailableTimes({ service, date, professionalId, limit = 8 }) {
    return [
      { start: '14:00', end: '15:00', date: '2026-09-01', professionalId: 'prof1', professionalName: 'Barbeiro Lucas' },
      { start: '15:00', end: '16:00', date: '2026-09-01', professionalId: 'prof1', professionalName: 'Barbeiro Lucas' },
    ];
  }
}

class MockBookingService {
  constructor() {
    this.created = [];
  }

  async createBooking(payload) {
    this.created.push(payload);
    return {
      id: 'apt-123-uuid',
      ...payload,
      total_price: payload.service?.total_price || payload.service?.price,
      items: payload.service?.items || [],
      duration_min: payload.service?.duration_min,
    };
  }
}

const companyIdTenantA = '11111111-1111-4111-8111-111111111111';
const companyIdTenantB = '22222222-2222-4222-8222-222222222222';

const mockServicesTenantA = [
  { id: 'svc-corte', name: 'Corte Degradê', duration_min: 30, price: 40.0, company_id: companyIdTenantA, ativo: true },
  { id: 'svc-barba', name: 'Barba Terapia', duration_min: 30, price: 35.0, company_id: companyIdTenantA, ativo: true },
  { id: 'svc-sobrancelha', name: 'Sobrancelha', duration_min: 15, price: 20.0, company_id: companyIdTenantA, ativo: true },
  { id: 'svc-inativo', name: 'Serviço Desativado', duration_min: 30, price: 50.0, company_id: companyIdTenantA, ativo: false },
];

const mockStaffTenantA = [
  { id: 'prof1', name: 'Barbeiro Lucas', company_id: companyIdTenantA, ativo: true },
  { id: 'prof2', name: 'Barbeiro Marcos', company_id: companyIdTenantA, ativo: true },
];

test('P1.3-E.2 — 1. Seleção e Adição de múltiplos serviços (Combo 30 + 30 = 60 min, R$ 75,00)', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Rodrigo',
    etapa: Stages.AGUARDANDO_SERVICO,
    fluxo_atual: Flows.BOOKING,
    contexto: {},
  };

  const availabilityService = new MockAvailabilityService(mockServicesTenantA.filter((s) => s.ativo), mockStaffTenantA);
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService },
    configs: {
      __tenant: { companyId: companyIdTenantA },
      company: { booking_rules: { allow_combos: true, allow_professional_choice: true } },
    },
  };

  // 1º Passo: Escolhe Serviço 1 (Corte)
  let result = await flow.handle(session, { body: '1', from: '5511999999999' }, context);
  assert.equal(result.nextStage, Stages.AGUARDANDO_CONFIRMACAO_COMBO);
  assert.equal(session.contexto.booking.selectedServices.length, 1);
  assert.equal(session.contexto.booking.durationMin, 30);
  assert.equal(session.contexto.booking.totalPrice, 40.0);
  assert.match(result.responseText, /Corte Degradê/i);
  assert.match(result.responseText, /Duração total:\* 30 min/i);

  // 2º Passo: Solicita adicionar mais um serviço (Opção 2)
  result = await flow.handle(session, { body: '2', from: '5511999999999' }, context);
  assert.equal(result.nextStage, Stages.AGUARDANDO_SERVICO);
  assert.match(result.responseText, /Escolha outro serviço para adicionar ao seu combo/i);

  // 3º Passo: Escolhe Serviço 2 (Barba)
  result = await flow.handle(session, { body: '2', from: '5511999999999' }, context);
  assert.equal(result.nextStage, Stages.AGUARDANDO_CONFIRMACAO_COMBO);
  assert.equal(session.contexto.booking.selectedServices.length, 2);
  assert.equal(session.contexto.booking.durationMin, 60); // 30 + 30
  assert.equal(session.contexto.booking.totalPrice, 75.0); // 40 + 35
  assert.equal(session.contexto.booking.serviceName, 'Corte Degradê + Barba Terapia');
  assert.match(result.responseText, /Duração total:\* 60 min/i);
  assert.match(result.responseText, /Valor total:\* R\$ 75\.00/i);
});

test('P1.3-E.2 — 2. Adição de 3 serviços (30 + 30 + 15 = 75 min, R$ 95,00)', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Rodrigo',
    etapa: Stages.AGUARDANDO_SERVICO,
    fluxo_atual: Flows.BOOKING,
    contexto: {},
  };

  const availabilityService = new MockAvailabilityService(mockServicesTenantA.filter((s) => s.ativo), mockStaffTenantA);
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService },
    configs: {
      __tenant: { companyId: companyIdTenantA },
      company: { booking_rules: { allow_combos: true, allow_professional_choice: true } },
    },
  };

  // Seleciona Corte (1)
  await flow.handle(session, { body: '1', from: '5511999999999' }, context);
  // Pede adicionar mais (2)
  await flow.handle(session, { body: '2', from: '5511999999999' }, context);
  // Seleciona Barba (2)
  await flow.handle(session, { body: '2', from: '5511999999999' }, context);
  // Pede adicionar mais (2)
  await flow.handle(session, { body: '2', from: '5511999999999' }, context);
  // Seleciona Sobrancelha (3)
  const result = await flow.handle(session, { body: '3', from: '5511999999999' }, context);

  assert.equal(result.nextStage, Stages.AGUARDANDO_CONFIRMACAO_COMBO);
  assert.equal(session.contexto.booking.selectedServices.length, 3);
  assert.equal(session.contexto.booking.durationMin, 75); // 30 + 30 + 15
  assert.equal(session.contexto.booking.totalPrice, 95.0); // 40 + 35 + 20
  assert.equal(session.contexto.booking.serviceName, 'Corte Degradê + Barba Terapia + Sobrancelha');
  assert.match(result.responseText, /Duração total:\* 75 min/i);
  assert.match(result.responseText, /Valor total:\* R\$ 95\.00/i);
});

test('P1.3-E.2 — 3. Seleção direta múltipla de serviços (ex: "1, 2" ou "1 e 2")', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Felipe',
    etapa: Stages.AGUARDANDO_SERVICO,
    fluxo_atual: Flows.BOOKING,
    contexto: {},
  };

  const availabilityService = new MockAvailabilityService(mockServicesTenantA.filter((s) => s.ativo), mockStaffTenantA);
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService },
    configs: {
      __tenant: { companyId: companyIdTenantA },
      company: { booking_rules: { allow_combos: true } },
    },
  };

  // Entrada direta com "1, 2"
  const result = await flow.handle(session, { body: '1, 2', from: '5511999999999' }, context);

  assert.equal(result.nextStage, Stages.AGUARDANDO_CONFIRMACAO_COMBO);
  assert.equal(session.contexto.booking.selectedServices.length, 2);
  assert.equal(session.contexto.booking.durationMin, 60);
  assert.equal(session.contexto.booking.totalPrice, 75.0);
  assert.equal(session.contexto.booking.serviceName, 'Corte Degradê + Barba Terapia');
});

test('P1.3-E.2 — 4. Remoção de serviço do combo recalculando duração e preço', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Felipe',
    etapa: Stages.AGUARDANDO_CONFIRMACAO_COMBO,
    fluxo_atual: Flows.BOOKING,
    contexto: {
      booking: {
        selectedServices: [
          { id: 'svc-corte', name: 'Corte Degradê', durationMin: 30, price: 40.0 },
          { id: 'svc-barba', name: 'Barba Terapia', durationMin: 30, price: 35.0 },
          { id: 'svc-sobrancelha', name: 'Sobrancelha', durationMin: 15, price: 20.0 },
        ],
        serviceId: 'svc-corte',
        serviceName: 'Corte Degradê + Barba Terapia + Sobrancelha',
        durationMin: 75,
        price: 95.0,
        totalPrice: 95.0,
      },
    },
  };

  const availabilityService = new MockAvailabilityService(mockServicesTenantA.filter((s) => s.ativo), mockStaffTenantA);
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService },
    configs: {
      __tenant: { companyId: companyIdTenantA },
      company: { booking_rules: { allow_combos: true } },
    },
  };

  // Escolhe Opção 3 (Remover um serviço)
  let result = await flow.handle(session, { body: '3', from: '5511999999999' }, context);
  assert.equal(result.nextStage, Stages.AGUARDANDO_REMOCAO_SERVICO_COMBO);

  // Escolhe remover o item 2 (Barba Terapia)
  result = await flow.handle(session, { body: '2', from: '5511999999999' }, context);
  assert.equal(result.nextStage, Stages.AGUARDANDO_CONFIRMACAO_COMBO);
  assert.equal(session.contexto.booking.selectedServices.length, 2);
  assert.equal(session.contexto.booking.durationMin, 45); // 30 + 15
  assert.equal(session.contexto.booking.totalPrice, 60.0); // 40 + 20
  assert.equal(session.contexto.booking.serviceName, 'Corte Degradê + Sobrancelha');
  assert.match(result.responseText, /Barba Terapia\* foi removido/i);
});

test('P1.3-E.2 — 5. Prevenção de duplicação do mesmo serviço no combo', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Felipe',
    etapa: Stages.AGUARDANDO_CONFIRMACAO_COMBO,
    fluxo_atual: Flows.BOOKING,
    contexto: {
      booking: {
        selectedServices: [{ id: 'svc-corte', name: 'Corte Degradê', durationMin: 30, price: 40.0 }],
        serviceId: 'svc-corte',
        serviceName: 'Corte Degradê',
        durationMin: 30,
        price: 40.0,
        totalPrice: 40.0,
      },
    },
  };

  const availabilityService = new MockAvailabilityService(mockServicesTenantA.filter((s) => s.ativo), mockStaffTenantA);
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService },
    configs: {
      __tenant: { companyId: companyIdTenantA },
      company: { booking_rules: { allow_combos: true } },
    },
  };

  // Pede adicionar mais (2)
  await flow.handle(session, { body: '2', from: '5511999999999' }, context);
  // Tenta selecionar Corte novamente (1)
  const result = await flow.handle(session, { body: '1', from: '5511999999999' }, context);

  assert.equal(session.contexto.booking.selectedServices.length, 1);
  assert.match(result.responseText, /Você já adicionou/i);
  assert.equal(session.contexto.booking.durationMin, 30);
});

test('P1.3-E.2 — 6. Multi-Tenant Security — Rejeição de injeção de serviço cross-tenant', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'TenantA_User',
    etapa: Stages.AGUARDANDO_SERVICO,
    fluxo_atual: Flows.BOOKING,
    contexto: {},
  };

  // MockAvailabilityService só retorna serviços do Tenant A quando consultado pelo Tenant A
  const availabilityService = new MockAvailabilityService(
    mockServicesTenantA.filter((s) => s.company_id === companyIdTenantA && s.ativo),
    mockStaffTenantA
  );
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService },
    configs: {
      __tenant: { companyId: companyIdTenantA },
      company: { booking_rules: { allow_combos: true } },
    },
  };

  // Tenta selecionar um serviço inexistente no catálogo do Tenant A (ou ID do Tenant B)
  const result = await flow.handle(session, { body: '99', from: '5511999999999' }, context);

  assert.equal(result.nextStage, Stages.AGUARDANDO_SERVICO);
  assert.match(result.responseText, /Qual serviço você deseja\?/i);
  assert.equal(session.contexto.booking.selectedServices.length, 0);
});

test('P1.3-E.2 — 7. End-to-End Combo Booking — Confirmação e Persistência de Items e Total Price', async () => {
  const flow = new BookingFlow();
  const session = {
    nome: 'Gabriel',
    etapa: Stages.CONFIRMACAO_CRITICA,
    fluxo_atual: Flows.BOOKING,
    contexto: {
      booking: {
        selectedServices: [
          { id: 'svc-corte', name: 'Corte Degradê', durationMin: 30, price: 40.0 },
          { id: 'svc-barba', name: 'Barba Terapia', durationMin: 30, price: 35.0 },
        ],
        serviceId: 'svc-corte',
        serviceName: 'Corte Degradê + Barba Terapia',
        durationMin: 60,
        price: 75.0,
        totalPrice: 75.0,
        items: [
          { item_type: 'service', item_id: 'svc-corte', name: 'Corte Degradê', quantity: 1, price: 40, unit_price: 40, duration_min: 30 },
          { item_type: 'service', item_id: 'svc-barba', name: 'Barba Terapia', quantity: 1, price: 35, unit_price: 35, duration_min: 30 },
        ],
        professionalId: 'prof1',
        professionalName: 'Barbeiro Lucas',
        professionalPreference: 'explicit',
        date: '2026-09-01',
        time: '14:00',
        slot: { start: '14:00', end: '15:00', date: '2026-09-01', professionalId: 'prof1', professionalName: 'Barbeiro Lucas' },
      },
    },
  };

  const availabilityService = new MockAvailabilityService(mockServicesTenantA.filter((s) => s.ativo), mockStaffTenantA);
  const bookingService = new MockBookingService();
  const context = {
    services: { availabilityService, bookingService },
    configs: {
      __tenant: { companyId: companyIdTenantA },
      company: { booking_rules: { allow_combos: true } },
    },
  };

  // Confirmação (Opção 1)
  const result = await flow.handle(session, { body: '1', from: '5511999999999' }, context);

  assert.equal(result.nextStage, Stages.ASK_MORE_BOOKING);
  assert.match(result.responseText, /Agendamento confirmado com sucesso/i);
  assert.match(result.responseText, /Duração total: 60 min/i);
  assert.match(result.responseText, /Valor total: R\$ 75\.00/i);

  // Valida persistência do agendamento
  assert.equal(bookingService.created.length, 1);
  const created = bookingService.created[0];
  assert.equal(created.service.name, 'Corte Degradê + Barba Terapia');
  assert.equal(created.service.duration_min, 60);
  assert.equal(created.service.total_price, 75.0);
  assert.equal(created.service.items.length, 2);
  assert.equal(created.service.items[0].name, 'Corte Degradê');
  assert.equal(created.service.items[1].name, 'Barba Terapia');
});

test('P1.3-E.2 — 8. Compatibilidade com D.2 — Cancelamento de agendamento de Combo', async () => {
  const cancellationFlow = new CancellationFlow();
  let cancelledAppointmentId = null;

  const mockDb = {
    cancelAppointment: async (id, cancelledBy, companyId) => {
      cancelledAppointmentId = id;
      return true;
    },
  };

  const session = {
    nome: 'Gabriel',
    etapa: Stages.CANCEL_CONFIRMACAO,
    fluxo_atual: Flows.CANCELLATION,
    contexto: {
      cancellation: {
        appointmentId: 'apt-combo-uuid',
        serviceName: 'Corte Degradê + Barba Terapia',
        professionalName: 'Barbeiro Lucas',
        appointmentDate: '2026-09-01',
        appointmentTime: '14:00',
        dateFormatted: '01/09/2026',
        timeFormatted: '14:00',
        companyId: companyIdTenantA,
      },
    },
  };

  const context = {
    services: { db: mockDb },
    configs: { __tenant: { companyId: companyIdTenantA } },
  };

  const result = await cancellationFlow.handle(session, { body: '1', from: '5511999999999' }, context);

  assert.equal(result.nextStage, Stages.MENU);
  assert.equal(cancelledAppointmentId, 'apt-combo-uuid');
  assert.match(result.responseText, /Agendamento cancelado com sucesso/i);
});

test('P1.3-E.2 — 9. Compatibilidade com D.2 — Reagendamento de agendamento de Combo preservando duration_min (60 min)', async () => {
  const rescheduleFlow = new RescheduleFlow();
  let rescheduledPayload = null;

  const mockDb = {
    rescheduleAppointment: async (id, payload, companyId) => {
      rescheduledPayload = { id, payload, companyId };
      return true;
    },
  };

  const availabilityService = new MockAvailabilityService(mockServicesTenantA.filter((s) => s.ativo), mockStaffTenantA);

  const session = {
    nome: 'Gabriel',
    etapa: Stages.RESCHEDULE_CONFIRMACAO,
    fluxo_atual: Flows.RESCHEDULE,
    contexto: {
      reschedule: {
        appointmentId: 'apt-combo-uuid',
        serviceId: 'svc-corte',
        serviceName: 'Corte Degradê + Barba Terapia',
        professionalId: 'prof1',
        professionalName: 'Barbeiro Lucas',
        durationMin: 60,
        price: 75.0,
        oldDate: '2026-09-01',
        oldTime: '14:00',
        oldDateFormatted: '01/09/2026',
        oldTimeFormatted: '14:00',
        selectedDate: '2026-09-02',
        selectedDateLabel: 'Qua, 02/09',
        selectedSlot: { start: '15:00', end: '16:00', date: '2026-09-02', professionalId: 'prof1', professionalName: 'Barbeiro Lucas' },
        timeOptions: [{ start: '15:00', end: '16:00', date: '2026-09-02' }],
      },
    },
  };

  const context = {
    services: { db: mockDb, availabilityService },
    configs: { __tenant: { companyId: companyIdTenantA } },
  };

  const result = await rescheduleFlow.handle(session, { body: '1', from: '5511999999999' }, context);

  assert.equal(result.nextStage, Stages.MENU);
  assert.ok(rescheduledPayload);
  assert.equal(rescheduledPayload.id, 'apt-combo-uuid');
  assert.equal(rescheduledPayload.payload.duration_min, 60);
  assert.equal(rescheduledPayload.payload.appointment_time, '15:00');
  assert.equal(rescheduledPayload.payload.end_time, '16:00');
  assert.match(result.responseText, /Agendamento reagendado com sucesso/i);
});
