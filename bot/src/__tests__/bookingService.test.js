const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../services/DatabaseService');
const BookingService = require('../services/BookingService');
const TENANT_COMPANY_ID = '33333333-3333-4333-8333-333333333333';

test('createBooking keeps primary customer name by default', async () => {
  const service = new BookingService({ __tenant: { companyId: TENANT_COMPANY_ID } });
  const originalCreateAppointment = db.createAppointment;
  const captured = [];
  db.createAppointment = async (payload) => {
    captured.push(payload);
    return { id: 'appt-1' };
  };

  try {
    await service.createBooking({
      userId: '5511999990000@c.us',
      estado: { nome: 'Oslo', contexto: { telefone: '11999990000', email: 'oslo@test.com' } },
      service: { id: 'svc-1', name: 'Corte', duration_min: 30, price: 60 },
      slot: { professionalId: 'davi', professionalName: 'Davi', date: '2026-06-01', start: '10:00', end: '10:30' }
    });
  } finally {
    db.createAppointment = originalCreateAppointment;
  }

  assert.equal(captured.length, 1);
  assert.equal(captured[0].customer_name, 'Oslo');
  assert.equal(captured[0].notes.booked_by_phone_id, undefined);
  assert.equal(captured[0].notes.booked_by_name, undefined);
  assert.equal(captured[0].notes.fluxo, 'agendamento');
});

test('createBooking supports third-party/dependent booking metadata', async () => {
  const service = new BookingService({ __tenant: { companyId: TENANT_COMPANY_ID } });
  const originalCreateAppointment = db.createAppointment;
  const captured = [];
  db.createAppointment = async (payload) => {
    captured.push(payload);
    return { id: 'appt-2' };
  };

  try {
    await service.createBooking({
      userId: '5511999990000@c.us',
      estado: { nome: 'Oslo', contexto: { telefone: '11999990000' } },
      service: { id: 'svc-1', name: 'Corte', duration_min: 30, price: 60 },
      slot: { professionalId: 'davi', professionalName: 'Davi', date: '2026-06-01', start: '10:00', end: '10:30' },
      bookingFor: { name: 'Miguel', relation_hint: 'filho' }
    });
  } finally {
    db.createAppointment = originalCreateAppointment;
  }

  assert.equal(captured.length, 1);
  assert.equal(captured[0].phone_id, '5511999990000@c.us');
  assert.equal(captured[0].customer_name, 'Miguel');
  assert.equal(captured[0].notes.booked_by_phone_id, '5511999990000@c.us');
  assert.equal(captured[0].notes.booked_by_name, 'Oslo');
  assert.equal(captured[0].notes.relation_hint, 'filho');
});

test('createBooking forwards tenant company_id to appointment creation', async () => {
  const service = new BookingService({
    __tenant: { companyId: TENANT_COMPANY_ID }
  });
  const originalCreateAppointment = db.createAppointment;
  const captured = [];

  db.createAppointment = async (payload) => {
    captured.push(payload);
    return { id: 'appt-tenant-1' };
  };

  try {
    await service.createBooking({
      userId: '5511999990000@c.us',
      estado: { nome: 'Oslo', contexto: { telefone: '11999990000' } },
      service: { id: 'svc-1', name: 'Corte', duration_min: 30, price: 60 },
      slot: { professionalId: 'davi', professionalName: 'Davi', date: '2026-06-01', start: '10:00', end: '10:30' }
    });
  } finally {
    db.createAppointment = originalCreateAppointment;
  }

  assert.equal(captured.length, 1);
  assert.equal(captured[0].company_id, TENANT_COMPANY_ID);
});
