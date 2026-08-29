const test = require('node:test');
const assert = require('node:assert/strict');
const CancellationFlow = require('../flows/cancellation/cancellationFlow');
const AppointmentManagementFlow = require('../flows/appointmentManagement/appointmentManagementFlow');
const CustomerRecognitionFlow = require('../flows/customerRecognition/customerRecognitionFlow');
const { Stages, Flows } = require('../state/stateTypes');

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER_A = '5511999887766';
const USER_B = '5511988776655';

test('CancellationFlow - confirms cancellation and invokes db.cancelAppointment with tenant isolation', async () => {
  const flow = new CancellationFlow();
  let cancelledAptId = null;
  let cancelledByCaller = null;
  let cancelledCompanyId = null;

  const mockDb = {
    cancelAppointment: async (aptId, by, compId) => {
      cancelledAptId = aptId;
      cancelledByCaller = by;
      cancelledCompanyId = compId;
      return { id: aptId, status: 'cancelled' };
    },
    getUserActiveAppointments: async () => [],
  };

  const session = {
    nome: 'Carlos',
    etapa: Stages.CANCEL_CONFIRMACAO,
    fluxo_atual: Flows.CANCELLATION,
    contexto: {
      cancellation: {
        appointmentId: 'apt-101',
        serviceName: 'Corte Degradê',
        professionalName: 'Lucas',
        appointmentDate: '2026-08-30',
        appointmentTime: '14:00:00',
        companyId: TENANT_A,
      },
    },
  };

  const message = { body: '1', from: USER_A };
  const context = {
    configs: { __tenant: { companyId: TENANT_A } },
    services: { db: mockDb },
  };

  const result = await flow.handle(session, message, context);

  assert.equal(result.nextStage, Stages.MENU);
  assert.equal(result.nextFlow, null);
  assert.match(result.responseText, /cancelado com sucesso/i);
  assert.match(result.responseText, /Corte Degradê/);
  assert.equal(cancelledAptId, 'apt-101');
  assert.equal(cancelledByCaller, 'cliente_whatsapp');
  assert.equal(cancelledCompanyId, TENANT_A);
  assert.equal(session.contexto.cancellation, undefined);
  assert.equal(session.fluxo_atual, null);
  assert.equal(session.etapa, Stages.MENU);
});

test('CancellationFlow - declining cancellation (option 2) keeps appointment intact and returns to MENU', async () => {
  const flow = new CancellationFlow();
  let cancelCalled = false;

  const mockDb = {
    cancelAppointment: async () => {
      cancelCalled = true;
    },
  };

  const session = {
    nome: 'Carlos',
    etapa: Stages.CANCEL_CONFIRMACAO,
    fluxo_atual: Flows.CANCELLATION,
    contexto: {
      cancellation: {
        appointmentId: 'apt-101',
        serviceName: 'Corte Degradê',
        professionalName: 'Lucas',
        appointmentDate: '2026-08-30',
        appointmentTime: '14:00:00',
        companyId: TENANT_A,
      },
    },
  };

  const message = { body: '2', from: USER_A };
  const context = {
    configs: { __tenant: { companyId: TENANT_A } },
    services: { db: mockDb },
  };

  const result = await flow.handle(session, message, context);

  assert.equal(cancelCalled, false, 'cancelAppointment should NOT be called when declined');
  assert.equal(result.nextStage, Stages.MENU);
  assert.equal(result.nextFlow, null);
  assert.match(result.responseText, /continua confirmado/i);
  assert.equal(session.contexto.cancellation, undefined);
});

test('CancellationFlow - invalid input repeats confirmation prompt (retry)', async () => {
  const flow = new CancellationFlow();

  const session = {
    nome: 'Carlos',
    etapa: Stages.CANCEL_CONFIRMACAO,
    fluxo_atual: Flows.CANCELLATION,
    contexto: {
      cancellation: {
        appointmentId: 'apt-101',
        serviceName: 'Barba',
        professionalName: 'Marcos',
        appointmentDate: '2026-08-30',
        appointmentTime: '15:00:00',
        companyId: TENANT_A,
      },
    },
  };

  const message = { body: 'opa tudo bem', from: USER_A };
  const context = {
    configs: { __tenant: { companyId: TENANT_A } },
    services: { db: {} },
  };

  const result = await flow.handle(session, message, context);

  assert.equal(result.nextStage, Stages.CANCEL_CONFIRMACAO);
  assert.match(result.responseText, /Confirmação de Cancelamento/i);
  assert.match(result.responseText, /1 - Sim/);
  assert.match(result.responseText, /2 - Não/);
});

test('CancellationFlow - handles missing appointment gracefully', async () => {
  const flow = new CancellationFlow();

  const mockDb = {
    getUserActiveAppointments: async () => [],
  };

  const session = {
    nome: 'Carlos',
    etapa: Stages.CANCEL_CONFIRMACAO,
    fluxo_atual: Flows.CANCELLATION,
    contexto: {},
  };

  const message = { body: '1', from: USER_A };
  const context = {
    configs: { __tenant: { companyId: TENANT_A } },
    services: { db: mockDb },
  };

  const result = await flow.handle(session, message, context);

  assert.equal(result.nextStage, Stages.MENU);
  assert.match(result.responseText, /Não encontrei nenhum agendamento ativo/i);
});

test('AppointmentManagementFlow - routes option 1 to RESCHEDULE and option 2 to CANCELLATION', async () => {
  const flow = new AppointmentManagementFlow();

  const mockAvailability = {
    getAvailableDates: async () => [
      { value: '2026-08-31', label: 'Seg, 31/08' },
      { value: '2026-09-01', label: 'Ter, 01/09' },
    ],
  };

  // Test Option 1 (Reagendar)
  const sessionReschedule = {
    nome: 'Carlos',
    etapa: Stages.GERENCIAR_AGENDAMENTO_ESCOLHA,
    fluxo_atual: Flows.APPOINTMENT_MANAGEMENT,
    contexto: {
      managing_appointment: {
        id: 'apt-202',
        service_id: 1,
        service_name: 'Corte + Barba',
        professional_id: 'prof-1',
        professional_name: 'Lucas',
        appointment_date: '2026-08-30',
        appointment_time: '10:00:00',
        duration_min: 45,
        company_id: TENANT_A,
      },
    },
  };

  const res1 = await flow.handle(
    sessionReschedule,
    { body: '1', from: USER_A },
    {
      configs: { __tenant: { companyId: TENANT_A } },
      services: { availabilityService: mockAvailability },
    }
  );

  assert.equal(res1.nextFlow, Flows.RESCHEDULE);
  assert.equal(res1.nextStage, Stages.RESCHEDULE_DATA);
  assert.match(res1.responseText, /Reagendamento de Horário/i);
  assert.match(res1.responseText, /Seg, 31\/08/);

  // Test Option 2 (Cancelar)
  const sessionCancel = {
    nome: 'Carlos',
    etapa: Stages.GERENCIAR_AGENDAMENTO_ESCOLHA,
    fluxo_atual: Flows.APPOINTMENT_MANAGEMENT,
    contexto: {
      managing_appointment: {
        id: 'apt-202',
        service_id: 1,
        service_name: 'Corte + Barba',
        professional_id: 'prof-1',
        professional_name: 'Lucas',
        appointment_date: '2026-08-30',
        appointment_time: '10:00:00',
        duration_min: 45,
        company_id: TENANT_A,
      },
    },
  };

  const res2 = await flow.handle(
    sessionCancel,
    { body: '2', from: USER_A },
    {
      configs: { __tenant: { companyId: TENANT_A } },
      services: {},
    }
  );

  assert.equal(res2.nextFlow, Flows.CANCELLATION);
  assert.equal(res2.nextStage, Stages.CANCEL_CONFIRMACAO);
  assert.match(res2.responseText, /Confirmação de Cancelamento/i);
});

test('CustomerRecognitionFlow - option 1 smoothly transitions to APPOINTMENT_MANAGEMENT without PIN blocker', async () => {
  const flow = new CustomerRecognitionFlow();

  const mockDb = {
    getUserActiveAppointments: async () => [
      {
        id: 'apt-303',
        service_id: 2,
        service_name: 'Barboterapia',
        professional_name: 'Mateus',
        appointment_date: '2026-08-29',
        appointment_time: '16:00:00',
        company_id: TENANT_A,
      },
    ],
  };

  const session = {
    nome: 'Bruno',
    etapa: Stages.AGUARDANDO_SUGESTAO_RECORRENTE,
    fluxo_atual: Flows.CUSTOMER_RECOGNITION,
    contexto: {
      recognition_state: 'has_future_booking',
      temp_future_appointment_text: 'Você já tem horário.',
    },
  };

  const result = await flow.handle(
    session,
    { body: '1', from: USER_A },
    {
      configs: { __tenant: { companyId: TENANT_A } },
      services: { db: mockDb },
    }
  );

  assert.equal(result.nextFlow, Flows.APPOINTMENT_MANAGEMENT);
  assert.equal(result.nextStage, Stages.GERENCIAR_AGENDAMENTO_ESCOLHA);
  assert.match(result.responseText, /Gerenciamento de Agendamento/i);
  assert.match(result.responseText, /Barboterapia/);
  assert.match(result.responseText, /Mateus/);
  assert.equal(result.responseText.includes('PIN'), false, 'Should not require legacy PIN');
});
