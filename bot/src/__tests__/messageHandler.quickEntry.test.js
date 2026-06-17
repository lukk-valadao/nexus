const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../services/DatabaseService');
const MessageHandler = require('../handlers/messageHandler');

function buildHandler() {
  const loader = { loadAll: async () => ({}) };
  const configs = {
    company: { empresa: { nome: 'WataBot' } },
    menu: { principal: [{ id: 1, titulo: 'Agendar' }, { id: 2, titulo: 'Serviços' }] },
    messages: { greetings: { boas_vindas: 'Olá!' } }
  };
  const handler = new MessageHandler(loader, configs);
  handler._delay = async () => {};
  handler._responderConversacional = () => null;
  handler._tryAI = async () => null;
  handler._notifyDashboard = async () => {};
  return handler;
}

test('carregarEstado puts registered customer in quick_confirm_service when no session', async () => {
  const handler = buildHandler();
  const originalGetSession = db.getSession;
  const originalGetCustomer = db.getCustomer;
  db.getSession = async () => null;
  db.getCustomer = async () => ({ name: 'Oslo' });

  try {
    const estado = await handler.carregarEstado('5511999990000@c.us');
    assert.equal(estado.etapa, 'quick_confirm_service');
    assert.equal(estado.nome, 'Oslo');
  } finally {
    db.getSession = originalGetSession;
    db.getCustomer = originalGetCustomer;
  }
});

test('quick entry sends prompt for registered customer', async () => {
  const handler = buildHandler();
  const sent = [];
  handler.carregarEstado = async () => ({ nome: 'Oslo', etapa: 'quick_confirm_service', contexto: {} });
  handler._send = async (_client, _to, text) => { sent.push(text); };

  await handler._processInternal({ from: 'u1', body: 'oi' }, {});
  assert.match(sent[0], /Oi, Oslo! Vai ser corte hoje\?/);
});

test('quick option 1 starts booking flow', async () => {
  const handler = buildHandler();
  const estado = { nome: 'Oslo', etapa: 'quick_confirm_service', contexto: {} };
  let started = false;
  handler.carregarEstado = async () => estado;
  handler._startBookingFlow = async () => { started = true; };
  handler._send = async () => {};

  await handler._processInternal({ from: 'u1', body: '1' }, {});
  assert.equal(started, true);
  assert.equal(estado.etapa, 'menu');
});

test('quick option 2 shows services list', async () => {
  const handler = buildHandler();
  const estado = { nome: 'Oslo', etapa: 'quick_confirm_service', contexto: {} };
  let servicesShown = false;
  handler.carregarEstado = async () => estado;
  handler.handleServicos = async () => { servicesShown = true; };
  handler._send = async () => {};

  await handler._processInternal({ from: 'u1', body: '2' }, {});
  assert.equal(servicesShown, true);
  assert.equal(estado.etapa, 'detalhes_servicos');
});

test('quick option 3 shows traditional menu', async () => {
  const handler = buildHandler();
  const estado = { nome: 'Oslo', etapa: 'quick_confirm_service', contexto: {} };
  let menuShown = false;
  handler.carregarEstado = async () => estado;
  handler._enviarMenu = async () => { menuShown = true; };
  handler._send = async () => {};

  await handler._processInternal({ from: 'u1', body: '3' }, {});
  assert.equal(menuShown, true);
  assert.equal(estado.etapa, 'menu');
});

test('global menu command works during quick state', async () => {
  const handler = buildHandler();
  const estado = { nome: 'Oslo', etapa: 'quick_confirm_service', contexto: {} };
  let menuShown = false;
  handler.carregarEstado = async () => estado;
  handler._enviarMenu = async () => { menuShown = true; };
  handler._send = async () => {};

  await handler._processInternal({ from: 'u1', body: 'menu' }, {});
  assert.equal(menuShown, true);
});

test('global sair command clears state during quick state', async () => {
  const handler = buildHandler();
  const estado = { nome: 'Oslo', etapa: 'quick_confirm_service', fluxo_atual: 'agendamento', contexto: {} };
  const sent = [];
  handler.carregarEstado = async () => estado;
  handler._send = async (_client, _to, text) => { sent.push(text); };

  await handler._processInternal({ from: 'u1', body: 'sair' }, {});
  assert.equal(estado.fluxo_atual, null);
  assert.equal(estado.etapa, 'menu');
  assert.match(sent[0], /Atendimento encerrado/i);
});

test('new customer remains in traditional flow (not quick entry)', async () => {
  const handler = buildHandler();
  const estado = { nome: null, etapa: 'inicio', contexto: {} };
  const sent = [];
  handler.carregarEstado = async () => estado;
  handler._send = async (_client, _to, text) => { sent.push(text); };

  await handler._processInternal({ from: 'u2', body: 'oi' }, {});
  assert.equal(estado.etapa, 'coletar_nome');
  assert.ok(sent[0] && !sent[0].includes('Vai ser corte hoje?'));
});

test('registered customer gets quick entry again from menu greeting', async () => {
  const handler = buildHandler();
  const originalGetCustomer = db.getCustomer;
  const estado = { nome: 'Oslo', etapa: 'menu', fluxo_atual: null, contexto: {} };
  const sent = [];
  db.getCustomer = async () => ({ phone_id: 'u1', name: 'Oslo' });
  handler.carregarEstado = async () => estado;
  handler._send = async (_client, _to, text) => { sent.push(text); };
  handler._enviarMenu = async () => { sent.push('MENU'); };

  try {
    await handler._processInternal({ from: 'u1', body: 'bom dia' }, {});
  } finally {
    db.getCustomer = originalGetCustomer;
  }

  assert.equal(estado.etapa, 'quick_confirm_service');
  assert.match(sent[0], /Vai ser corte hoje\?/);
  assert.equal(sent.includes('MENU'), false);
});

test('tanto faz hides professional name in time options and specific keeps it', async () => {
  const handler = buildHandler();
  const sent = [];
  handler._send = async (_client, _to, text) => { sent.push(text); };
  handler.availabilityService.getAvailableTimes = async () => [
    { start: '09:00', professionalName: 'Davi' },
    { start: '09:30', professionalName: 'Luciano' }
  ];

  await handler._sendBookingTimeOptions({}, 'u1', { contexto: { booking: {} } }, { id: 'svc-1' }, '2026-06-01', null);
  assert.match(sent[0], /1 - 09:00/);
  assert.equal(sent[0].includes('(Davi)'), false);
  assert.equal(sent[0].includes('(Luciano)'), false);

  sent.length = 0;
  await handler._sendBookingTimeOptions({}, 'u1', { contexto: { booking: {} } }, { id: 'svc-1' }, '2026-06-01', 'luciano');
  assert.equal(sent[0].includes('(Davi)') || sent[0].includes('(Luciano)'), true);
});

test('gratitude in contextual state gets friendly response without opening menu', async () => {
  const handler = buildHandler();
  const estado = { nome: 'Oslo', etapa: 'menu', fluxo_atual: null, contexto: {} };
  const sent = [];
  handler.carregarEstado = async () => estado;
  handler._send = async (_client, _to, text) => { sent.push(text); };
  handler._enviarMenu = async () => { sent.push('MENU'); };

  await handler._processInternal({ from: 'u1', body: 'valeu' }, {});
  assert.equal(estado.etapa, 'menu');
  assert.equal(sent.includes('MENU'), false);
  assert.match(sent[0], /Por nada|Tamo junto|Disponha/i);
});

test('quick option 1 with valid history asks professional preference', async () => {
  const handler = buildHandler();
  const estado = { nome: 'Oslo', etapa: 'quick_confirm_service', contexto: {} };
  const originalGetLast = db.getLastCompletedAppointmentByPhone;
  const sent = [];
  db.getLastCompletedAppointmentByPhone = async () => ({
    last_service: { id: 'svc-1', name: 'Corte' },
    last_professional: { id: 'davi', name: 'Davi', active: true },
    appointment_date: '2026-06-01'
  });
  handler.carregarEstado = async () => estado;
  handler._send = async (_client, _to, text) => { sent.push(text); };

  try {
    await handler._processInternal({ from: 'u1', body: '1' }, {});
  } finally {
    db.getLastCompletedAppointmentByPhone = originalGetLast;
  }

  assert.equal(estado.etapa, 'quick_professional_preference');
  assert.match(sent[0], /último atendimento foi com Davi/i);
});

test('quick option 1 without history starts traditional booking flow', async () => {
  const handler = buildHandler();
  const estado = { nome: 'Oslo', etapa: 'quick_confirm_service', contexto: {} };
  const originalGetLast = db.getLastCompletedAppointmentByPhone;
  let started = false;
  db.getLastCompletedAppointmentByPhone = async () => null;
  handler.carregarEstado = async () => estado;
  handler._startBookingFlow = async () => { started = true; };
  handler._send = async () => {};

  try {
    await handler._processInternal({ from: 'u1', body: '1' }, {});
  } finally {
    db.getLastCompletedAppointmentByPhone = originalGetLast;
  }

  assert.equal(started, true);
  assert.equal(estado.etapa, 'menu');
});

test('quick option 1 with inactive professional starts traditional booking flow', async () => {
  const handler = buildHandler();
  const estado = { nome: 'Oslo', etapa: 'quick_confirm_service', contexto: {} };
  const originalGetLast = db.getLastCompletedAppointmentByPhone;
  let started = false;
  db.getLastCompletedAppointmentByPhone = async () => ({
    last_service: { id: 'svc-1', name: 'Corte' },
    last_professional: { id: 'davi', name: 'Davi', active: false },
    appointment_date: '2026-06-01'
  });
  handler.carregarEstado = async () => estado;
  handler._startBookingFlow = async () => { started = true; };
  handler._send = async () => {};

  try {
    await handler._processInternal({ from: 'u1', body: '1' }, {});
  } finally {
    db.getLastCompletedAppointmentByPhone = originalGetLast;
  }

  assert.equal(started, true);
});

test('quick option 1 with removed professional starts traditional booking flow', async () => {
  const handler = buildHandler();
  const estado = { nome: 'Oslo', etapa: 'quick_confirm_service', contexto: {} };
  const originalGetLast = db.getLastCompletedAppointmentByPhone;
  let started = false;
  db.getLastCompletedAppointmentByPhone = async () => ({
    last_service: { id: 'svc-1', name: 'Corte' },
    last_professional: { id: null, name: null, active: false },
    appointment_date: '2026-06-01'
  });
  handler.carregarEstado = async () => estado;
  handler._startBookingFlow = async () => { started = true; };
  handler._send = async () => {};

  try {
    await handler._processInternal({ from: 'u1', body: '1' }, {});
  } finally {
    db.getLastCompletedAppointmentByPhone = originalGetLast;
  }

  assert.equal(started, true);
});

test('quick professional preference option 1 uses same professional and loads availability', async () => {
  const handler = buildHandler();
  handler.configs.services = { lista: [{ id: 'svc-1', name: 'Corte', duration_min: 30, ativo: true }] };
  const estado = {
    nome: 'Oslo',
    etapa: 'quick_professional_preference',
    contexto: {
      quick_last_completed: {
        last_service: { id: 'svc-1', name: 'Corte' },
        last_professional: { id: 'davi', name: 'Davi', active: true }
      }
    }
  };
  const calls = [];
  handler.carregarEstado = async () => estado;
  handler._sendBookingDateOptions = async (_client, _to, _estado, service, professionalId) => {
    calls.push({ service, professionalId });
  };
  handler._send = async () => {};

  await handler._processInternal({ from: 'u1', body: '1' }, {});
  assert.equal(estado.fluxo_atual, 'agendamento');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].professionalId, 'davi');
});

test('quick professional preference option 2 uses tanto faz and loads availability', async () => {
  const handler = buildHandler();
  handler.configs.services = { lista: [{ id: 'svc-1', name: 'Corte', duration_min: 30, ativo: true }] };
  const estado = {
    nome: 'Oslo',
    etapa: 'quick_professional_preference',
    contexto: {
      quick_last_completed: {
        last_service: { id: 'svc-1', name: 'Corte' },
        last_professional: { id: 'davi', name: 'Davi', active: true }
      }
    }
  };
  const calls = [];
  handler.carregarEstado = async () => estado;
  handler._sendBookingDateOptions = async (_client, _to, _estado, service, professionalId) => {
    calls.push({ service, professionalId });
  };
  handler._send = async () => {};

  await handler._processInternal({ from: 'u1', body: '2' }, {});
  assert.equal(estado.fluxo_atual, 'agendamento');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].professionalId, null);
  assert.equal(estado.contexto.booking.professionalName, 'Tanto faz');
});

test('quick professional preference option 3 starts traditional booking flow', async () => {
  const handler = buildHandler();
  const estado = {
    nome: 'Oslo',
    etapa: 'quick_professional_preference',
    contexto: { quick_last_completed: { last_service: { id: 'svc-1' }, last_professional: { id: 'davi', active: true } } }
  };
  let started = false;
  handler.carregarEstado = async () => estado;
  handler._startBookingFlow = async () => { started = true; };
  handler._send = async () => {};

  await handler._processInternal({ from: 'u1', body: '3' }, {});
  assert.equal(started, true);
});

test('menu command works during quick_professional_preference', async () => {
  const handler = buildHandler();
  const estado = { nome: 'Oslo', etapa: 'quick_professional_preference', contexto: {} };
  let menuShown = false;
  handler.carregarEstado = async () => estado;
  handler._enviarMenu = async () => { menuShown = true; };
  handler._send = async () => {};

  await handler._processInternal({ from: 'u1', body: 'menu' }, {});
  assert.equal(menuShown, true);
});

test('sair command works during quick_professional_preference', async () => {
  const handler = buildHandler();
  const estado = { nome: 'Oslo', etapa: 'quick_professional_preference', fluxo_atual: 'agendamento', contexto: {} };
  const sent = [];
  handler.carregarEstado = async () => estado;
  handler._send = async (_client, _to, text) => { sent.push(text); };

  await handler._processInternal({ from: 'u1', body: 'sair' }, {});
  assert.equal(estado.etapa, 'menu');
  assert.equal(estado.fluxo_atual, null);
  assert.match(sent[0], /Atendimento encerrado/i);
});
