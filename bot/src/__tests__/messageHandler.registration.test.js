const test = require('node:test');
const assert = require('node:assert/strict');

const MessageHandler = require('../handlers/messageHandler');
const db = require('../services/DatabaseService');
const TENANT_COMPANY_ID = '33333333-3333-4333-8333-333333333333';

test('finalizeBookingWithRegistration clears the PIN state after a technical failure', async () => {
  const handler = new MessageHandler(
    { loadAll: async () => ({}) },
    {
      __tenant: { companyId: TENANT_COMPANY_ID },
      company: {},
      services: {},
      messages: {},
      gallery: {},
    }
  );

  handler._getServicesList = () => ([
    { id: 'svc-1', name: 'Corte', duration_min: 30, price: 60 }
  ]);
  handler._formatDateLabel = () => '01/06/2026';
  handler.atualizarMetrica = () => {};

  const sentMessages = [];
  handler._send = async (_client, _chatId, message) => {
    sentMessages.push(message);
    return message;
  };

  const originalSaveCustomer = db.saveCustomer;
  const originalCreateBooking = handler.bookingService.createBooking;

  db.saveCustomer = async () => ({ id: 'customer-1' });
  handler.bookingService.createBooking = async () => {
    const error = new Error('Tenant context is required to create appointments.');
    error.code = 'APPOINTMENT_CREATE_TENANT_REQUIRED';
    throw error;
  };

  const estado = {
    nome: 'Carlos',
    passo_atual: 3,
    fluxo_atual: 'registro_pos_agendamento',
    etapa: 'COLETAR_PIN',
    contexto: {
      booking: {
        serviceId: 'svc-1',
        bookingFor: null,
        slot: {
          professionalName: 'Davi',
          date: '2026-06-01',
          start: '10:00',
          end: '10:30',
        },
      },
      registro_whatsapp: '11999990000',
      pending_booking_for: { name: 'Carlos' },
    },
  };

  try {
    await handler._finalizeBookingWithRegistration({}, { from: '5511999990000@c.us' }, estado, '1234');
  } finally {
    db.saveCustomer = originalSaveCustomer;
    handler.bookingService.createBooking = originalCreateBooking;
  }

  assert.equal(sentMessages.length, 1);
  assert.match(sentMessages[0], /problema técnico/i);
  assert.equal(estado.passo_atual, 0);
  assert.equal(estado.fluxo_atual, null);
  assert.equal(estado.etapa, 'menu');
  assert.equal(estado.contexto.booking, undefined);
  assert.equal(estado.contexto.pending_booking_for, undefined);
  assert.equal(estado.contexto.registro_whatsapp, undefined);
});

test('sair during registration PIN flow clears booking context and does not reopen the old flow', async () => {
  const handler = new MessageHandler(
    { loadAll: async () => ({}) },
    {
      __tenant: { companyId: TENANT_COMPANY_ID },
      company: {},
      services: {},
      messages: {},
      gallery: {},
    }
  );

  handler._delay = async () => {};
  handler._responderConversacional = () => null;
  handler._tryAI = async () => null;
  handler._notifyDashboard = async () => {};

  const sentMessages = [];
  handler._send = async (_client, _chatId, message) => {
    sentMessages.push(message);
    return message;
  };

  const estado = {
    nome: 'Carlos',
    passo_atual: 3,
    fluxo_atual: 'registro_pos_agendamento',
    etapa: 'COLETAR_PIN',
    contexto: {
      booking: {
        serviceId: 'svc-1',
        bookingFor: null,
        slot: {
          professionalName: 'Davi',
          date: '2026-06-01',
          start: '10:00',
          end: '10:30',
        },
      },
      registro_whatsapp: '11999990000',
      pending_booking_for: { name: 'Carlos' },
    },
  };

  handler.carregarEstado = async () => estado;

  await handler._processInternal({ from: '5511999990000@c.us', body: 'sair' }, {});

  assert.equal(estado.passo_atual, 0);
  assert.equal(estado.fluxo_atual, null);
  assert.equal(estado.etapa, 'menu');
  assert.equal(estado.contexto.booking, undefined);
  assert.equal(estado.contexto.pending_booking_for, undefined);
  assert.equal(estado.contexto.registro_whatsapp, undefined);
  assert.match(sentMessages[0], /Atendimento encerrado/i);

  sentMessages.length = 0;
  await handler._processInternal({ from: '5511999990000@c.us', body: 'ok' }, {});

  assert.ok(sentMessages.length > 0);
  assert.equal(sentMessages.some((message) => /PIN|senha|confirme/i.test(message)), false);
});
