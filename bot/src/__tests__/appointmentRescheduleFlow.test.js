const test = require('node:test');
const assert = require('node:assert/strict');
const RescheduleFlow = require('../flows/reschedule/rescheduleFlow');
const { Stages, Flows } = require('../state/stateTypes');

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER_A = '5511999887766';

test('RescheduleFlow - complete happy path: selects date, selects time, confirms and saves', async () => {
  const flow = new RescheduleFlow();
  let rescheduleArgs = null;

  const mockDb = {
    rescheduleAppointment: async (aptId, data, compId) => {
      rescheduleArgs = { aptId, data, compId };
      return { id: aptId, ...data, status: 'scheduled' };
    },
  };

  const mockAvailability = {
    getAvailableDates: async () => [
      { value: '2026-09-01', label: 'Ter, 01/09' },
      { value: '2026-09-02', label: 'Qua, 02/09' },
    ],
    getAvailableTimes: async ({ date }) => {
      if (date === '2026-09-01') {
        return [
          { start: '10:00', end: '10:30', professionalId: 'prof-1', professionalName: 'Lucas' },
          { start: '11:00', end: '11:30', professionalId: 'prof-1', professionalName: 'Lucas' },
        ];
      }
      return [];
    },
  };

  const context = {
    configs: { __tenant: { companyId: TENANT_A } },
    services: { db: mockDb, availabilityService: mockAvailability },
  };

  const session = {
    nome: 'Rodrigo',
    etapa: Stages.RESCHEDULE_DATA,
    fluxo_atual: Flows.RESCHEDULE,
    contexto: {
      managing_appointment: {
        id: 'apt-505',
        service_id: 1,
        service_name: 'Corte Degradê',
        professional_id: 'prof-1',
        professional_name: 'Lucas',
        appointment_date: '2026-08-30',
        appointment_time: '14:00:00',
        duration_min: 30,
        company_id: TENANT_A,
      },
    },
  };

  // Step 1: Initial entry presents dates
  const promptDates = await flow.handle(session, { body: '', from: USER_A }, context);
  assert.equal(promptDates.nextStage, Stages.RESCHEDULE_DATA);
  assert.match(promptDates.responseText, /Ter, 01\/09/);
  assert.match(promptDates.responseText, /Qua, 02\/09/);

  // Step 2: User selects date 1 (2026-09-01)
  const promptTimes = await flow.handle(session, { body: '1', from: USER_A }, context);
  assert.equal(promptTimes.nextStage, Stages.RESCHEDULE_HORA);
  assert.match(promptTimes.responseText, /10:00/);
  assert.match(promptTimes.responseText, /11:00/);

  // Step 3: User selects time 1 (10:00)
  const promptConfirm = await flow.handle(session, { body: '1', from: USER_A }, context);
  assert.equal(promptConfirm.nextStage, Stages.RESCHEDULE_CONFIRMACAO);
  assert.match(promptConfirm.responseText, /Confirmar reagendamento/i);
  assert.match(promptConfirm.responseText, /10:00/);
  assert.match(promptConfirm.responseText, /Lucas/);

  // Step 4: User confirms (1)
  const finalResult = await flow.handle(session, { body: '1', from: USER_A }, context);
  assert.equal(finalResult.nextStage, Stages.MENU);
  assert.equal(finalResult.nextFlow, null);
  assert.match(finalResult.responseText, /reagendado com sucesso/i);
  assert.match(finalResult.responseText, /Ter, 01\/09 às 10:00/);

  // Verify DB call arguments
  assert.ok(rescheduleArgs);
  assert.equal(rescheduleArgs.aptId, 'apt-505');
  assert.equal(rescheduleArgs.data.appointment_date, '2026-09-01');
  assert.equal(rescheduleArgs.data.appointment_time, '10:00');
  assert.equal(rescheduleArgs.data.end_time, '10:30');
  assert.equal(rescheduleArgs.data.professional_id, 'prof-1');
  assert.equal(rescheduleArgs.compId, TENANT_A);

  // Verify session cleaned
  assert.equal(session.contexto.reschedule, undefined);
  assert.equal(session.contexto.managing_appointment, undefined);
  assert.equal(session.fluxo_atual, null);
  assert.equal(session.etapa, Stages.MENU);
});

test('RescheduleFlow - user declines confirmation (2) keeps original appointment', async () => {
  const flow = new RescheduleFlow();
  let rescheduleCalled = false;

  const mockDb = {
    rescheduleAppointment: async () => {
      rescheduleCalled = true;
    },
  };

  const session = {
    nome: 'Rodrigo',
    etapa: Stages.RESCHEDULE_CONFIRMACAO,
    fluxo_atual: Flows.RESCHEDULE,
    contexto: {
      reschedule: {
        appointmentId: 'apt-505',
        serviceId: 1,
        serviceName: 'Corte Degradê',
        professionalId: 'prof-1',
        professionalName: 'Lucas',
        durationMin: 30,
        oldDate: '2026-08-30',
        oldTime: '14:00:00',
        oldDateFormatted: '30/08/2026',
        oldTimeFormatted: '14:00',
        selectedDate: '2026-09-01',
        selectedDateLabel: 'Ter, 01/09',
        selectedTime: '10:00',
        selectedSlot: { start: '10:00', end: '10:30', professionalId: 'prof-1' },
      },
    },
  };

  const context = {
    configs: { __tenant: { companyId: TENANT_A } },
    services: { db: mockDb },
  };

  const result = await flow.handle(session, { body: '2', from: USER_A }, context);

  assert.equal(rescheduleCalled, false);
  assert.equal(result.nextStage, Stages.MENU);
  assert.equal(result.nextFlow, null);
  assert.match(result.responseText, /reagendamento foi cancelado/i);
  assert.match(result.responseText, /30\/08\/2026/);
  assert.match(result.responseText, /14:00/);
  assert.equal(session.contexto.reschedule, undefined);
});

test('RescheduleFlow - back navigation: 0 at RESCHEDULE_HORA returns to RESCHEDULE_DATA', async () => {
  const flow = new RescheduleFlow();

  const session = {
    nome: 'Rodrigo',
    etapa: Stages.RESCHEDULE_HORA,
    fluxo_atual: Flows.RESCHEDULE,
    contexto: {
      reschedule: {
        appointmentId: 'apt-505',
        serviceName: 'Corte Degradê',
        professionalName: 'Lucas',
        oldDateFormatted: '30/08/2026',
        oldTimeFormatted: '14:00',
        dateOptions: [
          { value: '2026-09-01', label: 'Ter, 01/09' },
          { value: '2026-09-02', label: 'Qua, 02/09' },
        ],
        timeOptions: [{ start: '10:00', end: '10:30' }],
      },
    },
  };

  const result = await flow.handle(session, { body: '0', from: USER_A }, { configs: {}, services: {} });

  assert.equal(result.nextStage, Stages.RESCHEDULE_DATA);
  assert.match(result.responseText, /Escolha uma nova data/i);
  assert.match(result.responseText, /Ter, 01\/09/);
});

test('RescheduleFlow - race condition handling: slot taken before confirmation reprompts times', async () => {
  const flow = new RescheduleFlow();
  let rescheduleCalled = false;

  const mockDb = {
    rescheduleAppointment: async () => {
      rescheduleCalled = true;
    },
  };

  const mockAvailability = {
    getAvailableTimes: async () => [
      // 10:00 is no longer available! Only 11:00 is available now.
      { start: '11:00', end: '11:30', professionalId: 'prof-1', professionalName: 'Lucas' },
    ],
  };

  const session = {
    nome: 'Rodrigo',
    etapa: Stages.RESCHEDULE_CONFIRMACAO,
    fluxo_atual: Flows.RESCHEDULE,
    contexto: {
      reschedule: {
        appointmentId: 'apt-505',
        serviceId: 1,
        serviceName: 'Corte Degradê',
        professionalId: 'prof-1',
        professionalName: 'Lucas',
        durationMin: 30,
        oldDate: '2026-08-30',
        oldTime: '14:00:00',
        oldDateFormatted: '30/08/2026',
        oldTimeFormatted: '14:00',
        selectedDate: '2026-09-01',
        selectedDateLabel: 'Ter, 01/09',
        selectedTime: '10:00',
        selectedSlot: { start: '10:00', end: '10:30', professionalId: 'prof-1' },
      },
    },
  };

  const context = {
    configs: { __tenant: { companyId: TENANT_A } },
    services: { db: mockDb, availabilityService: mockAvailability },
  };

  const result = await flow.handle(session, { body: '1', from: USER_A }, context);

  assert.equal(rescheduleCalled, false, 'rescheduleAppointment must not be called when slot became unavailable');
  assert.equal(result.nextStage, Stages.RESCHEDULE_HORA);
  assert.match(result.responseText, /acabou de ser preenchido/i);
  assert.match(result.responseText, /11:00/);
});

test('RescheduleFlow - preserves tenant isolation on reschedule call', async () => {
  const flow = new RescheduleFlow();
  const passedCompanyIds = [];

  const mockDb = {
    rescheduleAppointment: async (aptId, data, compId) => {
      passedCompanyIds.push(compId);
      return { id: aptId, status: 'scheduled' };
    },
  };

  const mockAvailability = {
    getAvailableTimes: async () => [
      { start: '15:00', end: '15:30', professionalId: 'prof-1' },
    ],
  };

  const sessionTenantA = {
    nome: 'UserA',
    etapa: Stages.RESCHEDULE_CONFIRMACAO,
    fluxo_atual: Flows.RESCHEDULE,
    contexto: {
      reschedule: {
        appointmentId: 'apt-A',
        serviceId: 1,
        serviceName: 'Corte',
        professionalId: 'prof-1',
        durationMin: 30,
        selectedDate: '2026-09-05',
        selectedSlot: { start: '15:00', end: '15:30', professionalId: 'prof-1' },
      },
    },
  };

  await flow.handle(
    sessionTenantA,
    { body: '1', from: USER_A },
    {
      configs: { __tenant: { companyId: TENANT_A } },
      services: { db: mockDb, availabilityService: mockAvailability },
    }
  );

  const sessionTenantB = {
    nome: 'UserB',
    etapa: Stages.RESCHEDULE_CONFIRMACAO,
    fluxo_atual: Flows.RESCHEDULE,
    contexto: {
      reschedule: {
        appointmentId: 'apt-B',
        serviceId: 1,
        serviceName: 'Corte',
        professionalId: 'prof-2',
        durationMin: 30,
        selectedDate: '2026-09-05',
        selectedSlot: { start: '15:00', end: '15:30', professionalId: 'prof-2' },
      },
    },
  };

  await flow.handle(
    sessionTenantB,
    { body: '1', from: USER_A },
    {
      configs: { __tenant: { companyId: TENANT_B } },
      services: { db: mockDb, availabilityService: mockAvailability },
    }
  );

  assert.equal(passedCompanyIds[0], TENANT_A);
  assert.equal(passedCompanyIds[1], TENANT_B);
});
