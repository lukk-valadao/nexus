const test = require('node:test');
const assert = require('node:assert/strict');
const NotificationServiceInstance = require('../services/NotificationService');
const { NotificationService } = NotificationServiceInstance;

function createMockSseClient(reqOverrides = {}, resOverrides = {}) {
  const written = [];
  const reqListeners = {};
  const resListeners = {};
  const headers = {};
  let statusCode = 200;
  let jsonData = null;

  const req = {
    tenant: { companyId: 'tenant-a' },
    user: { company_id: 'tenant-a' },
    on(event, handler) {
      reqListeners[event] = reqListeners[event] || [];
      reqListeners[event].push(handler);
    },
    emit(event, ...args) {
      (reqListeners[event] || []).forEach((fn) => fn(...args));
    },
    ...reqOverrides,
  };

  const res = {
    headersSent: false,
    setHeader(key, val) {
      headers[key] = val;
    },
    flushHeaders() {},
    write(chunk) {
      written.push(chunk);
    },
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      jsonData = data;
      return this;
    },
    on(event, handler) {
      resListeners[event] = resListeners[event] || [];
      resListeners[event].push(handler);
    },
    emit(event, ...args) {
      (resListeners[event] || []).forEach((fn) => fn(...args));
    },
    ...resOverrides,
  };

  return {
    req,
    res,
    written,
    getMessages() {
      return written
        .filter((chunk) => chunk.startsWith('data: '))
        .map((chunk) => JSON.parse(chunk.replace(/^data: /, '').trim()));
    },
    getHeartbeats() {
      return written.filter((chunk) => chunk.includes(': keepalive'));
    },
    disconnect() {
      req.emit('close');
    },
    emitError(err = new Error('Socket error')) {
      req.emit('error', err);
    },
    getHeaders() {
      return headers;
    },
    getStatusCode() {
      return statusCode;
    },
    getJsonData() {
      return jsonData;
    },
  };
}

test.describe('NotificationService Multi-Tenant Hardening (GAP-01)', () => {
  let service;

  test.beforeEach(() => {
    service = new NotificationService();
  });

  test.afterEach(() => {
    service.reset();
  });

  test('TESTE 1 — Mesmo Tenant: Conexão A recebe evento do Tenant A', () => {
    const mockA = createMockSseClient({
      tenant: { companyId: 'tenant-alpha-uuid' },
      user: { company_id: 'tenant-alpha-uuid' },
    });

    const client = service.addClient(mockA.req, mockA.res);
    assert.ok(client, 'Cliente deve ser registrado');
    assert.equal(service.getClientCount('tenant-alpha-uuid'), 1);

    const eventPayload = {
      type: 'NEW_APPOINTMENT',
      data: { id: 'apt-101', cliente: 'Carlos Silva', valor: 50.0 },
      timestamp: new Date().toISOString(),
    };

    const dispatched = service.broadcastToTenant('tenant-alpha-uuid', eventPayload);
    assert.equal(dispatched, true, 'Evento deve ser despachado');

    const messages = mockA.getMessages();
    assert.equal(messages.length, 2, 'Deve ter recebido CONNECTED + evento');
    assert.equal(messages[0].type, 'CONNECTED');
    assert.equal(messages[1].type, 'NEW_APPOINTMENT');
    assert.equal(messages[1].data.cliente, 'Carlos Silva');
  });

  test('TESTE 2 — Cross-Tenant: Conexão A NÃO recebe evento do Tenant B (Segurança Crítica)', () => {
    const mockA = createMockSseClient({
      tenant: { companyId: 'tenant-alpha-uuid' },
      user: { company_id: 'tenant-alpha-uuid' },
    });

    const mockB = createMockSseClient({
      tenant: { companyId: 'tenant-beta-uuid' },
      user: { company_id: 'tenant-beta-uuid' },
    });

    service.addClient(mockA.req, mockA.res);
    service.addClient(mockB.req, mockB.res);

    assert.equal(service.getClientCount('tenant-alpha-uuid'), 1);
    assert.equal(service.getClientCount('tenant-beta-uuid'), 1);

    const secretEventB = {
      type: 'NEW_APPOINTMENT',
      data: { id: 'apt-999', cliente: 'Cliente Secreto Tenant B', valor: 150.0 },
      timestamp: new Date().toISOString(),
    };

    service.broadcastToTenant('tenant-beta-uuid', secretEventB);

    const messagesA = mockA.getMessages();
    assert.equal(messagesA.length, 1, 'Tenant A só deve ter a mensagem CONNECTED');
    assert.equal(messagesA[0].type, 'CONNECTED');

    const messagesB = mockB.getMessages();
    assert.equal(messagesB.length, 2, 'Tenant B deve receber o evento');
    assert.equal(messagesB[1].data.cliente, 'Cliente Secreto Tenant B');
  });

  test('TESTE 3 — Múltiplos Clientes do Mesmo Tenant: Ambos recebem evento', () => {
    const mockA1 = createMockSseClient({
      tenant: { companyId: 'tenant-alpha-uuid' },
    });
    const mockA2 = createMockSseClient({
      tenant: { companyId: 'tenant-alpha-uuid' },
    });

    service.addClient(mockA1.req, mockA1.res);
    service.addClient(mockA2.req, mockA2.res);

    assert.equal(service.getClientCount('tenant-alpha-uuid'), 2);

    const event = {
      type: 'NEW_LEAD',
      data: { nome: 'Lead Interessado', telefone: '5511999999999' },
    };

    service.broadcastToTenant('tenant-alpha-uuid', event);

    const msgs1 = mockA1.getMessages();
    const msgs2 = mockA2.getMessages();

    assert.equal(msgs1.length, 2);
    assert.equal(msgs2.length, 2);
    assert.equal(msgs1[1].type, 'NEW_LEAD');
    assert.equal(msgs2[1].type, 'NEW_LEAD');
    assert.equal(msgs1[1].data.nome, 'Lead Interessado');
    assert.equal(msgs2[1].data.nome, 'Lead Interessado');
  });

  test('TESTE 4 — Múltiplos Tenants com Múltiplas Conexões (Isolamento Cruzado Total)', () => {
    const mockA1 = createMockSseClient({ tenant: { companyId: 'tenant-A' } });
    const mockA2 = createMockSseClient({ tenant: { companyId: 'tenant-A' } });
    const mockB1 = createMockSseClient({ tenant: { companyId: 'tenant-B' } });
    const mockB2 = createMockSseClient({ tenant: { companyId: 'tenant-B' } });

    service.addClient(mockA1.req, mockA1.res);
    service.addClient(mockA2.req, mockA2.res);
    service.addClient(mockB1.req, mockB1.res);
    service.addClient(mockB2.req, mockB2.res);

    assert.equal(service.getClientCount('tenant-A'), 2);
    assert.equal(service.getClientCount('tenant-B'), 2);
    assert.equal(service.getClientCount(), 4);
    assert.equal(service.getTenantCount(), 2);

    // Enviar Evento A
    service.broadcastToTenant('tenant-A', { type: 'HUMAN_REQUEST', data: { nome: 'Ajuda Tenant A' } });

    assert.equal(mockA1.getMessages().length, 2);
    assert.equal(mockA2.getMessages().length, 2);
    assert.equal(mockB1.getMessages().length, 1);
    assert.equal(mockB2.getMessages().length, 1);

    // Enviar Evento B
    service.broadcastToTenant('tenant-B', { type: 'HUMAN_MESSAGE', data: { recado: 'Recado Tenant B' } });

    assert.equal(mockA1.getMessages().length, 2, 'A1 não deve ter recebido evento de B');
    assert.equal(mockA2.getMessages().length, 2, 'A2 não deve ter recebido evento de B');
    assert.equal(mockB1.getMessages().length, 2, 'B1 deve ter recebido evento de B');
    assert.equal(mockB2.getMessages().length, 2, 'B2 deve ter recebido evento de B');
    assert.equal(mockB1.getMessages()[1].data.recado, 'Recado Tenant B');
    assert.equal(mockB2.getMessages()[1].data.recado, 'Recado Tenant B');
  });

  test('TESTE 5 — Desconexão e Limpeza de Memória', () => {
    const mockA1 = createMockSseClient({ tenant: { companyId: 'tenant-A' } });
    const mockA2 = createMockSseClient({ tenant: { companyId: 'tenant-A' } });

    service.addClient(mockA1.req, mockA1.res);
    service.addClient(mockA2.req, mockA2.res);

    assert.equal(service.getClientCount('tenant-A'), 2);

    // Desconecta A1
    mockA1.disconnect();

    assert.equal(service.getClientCount('tenant-A'), 1, 'Restou apenas 1 cliente');

    // Envia novo evento
    service.broadcastToTenant('tenant-A', { type: 'STYLE_INTEREST', data: { corte: 'Degrade' } });

    assert.equal(mockA1.getMessages().length, 1, 'A1 desconectado não recebe novo evento');
    assert.equal(mockA2.getMessages().length, 2, 'A2 ativo continua recebendo eventos');

    // Desconecta A2
    mockA2.disconnect();
    assert.equal(service.getClientCount('tenant-A'), 0, 'Todos desconectados');
    assert.equal(service.getTenantCount(), 0, 'Chave do Map expurgada da memória');
  });

  test('TESTE 6 — Cliente sem tenant válido é rejeitado', () => {
    const mockWithoutTenant = createMockSseClient({
      tenant: null,
      user: null,
    });

    const result = service.addClient(mockWithoutTenant.req, mockWithoutTenant.res);
    assert.equal(result, null, 'Não deve registrar conexão sem tenant');
    assert.equal(mockWithoutTenant.getStatusCode(), 403);
    assert.deepEqual(mockWithoutTenant.getJsonData(), {
      error: 'Tenant context is required for SSE connection',
    });
    assert.equal(service.getClientCount(), 0);
  });

  test('TESTE 7 — company_id forjado no cliente é neutralizado', () => {
    // Contexto autenticado aponta para tenant-real
    const mockSpoofAttempt = createMockSseClient({
      tenant: { companyId: 'tenant-real' },
      user: { company_id: 'tenant-real' },
    });

    const client = service.addClient(mockSpoofAttempt.req, mockSpoofAttempt.res);
    assert.equal(client.companyId, 'tenant-real');
    assert.equal(service.getClientCount('tenant-real'), 1);
    assert.equal(service.getClientCount('tenant-atacante'), 0);

    // Broadcast para tenant atacante não deve chegar na conexão
    service.broadcastToTenant('tenant-atacante', { type: 'SHADOWSEC_EVENT', data: { attack: true } });
    assert.equal(mockSpoofAttempt.getMessages().length, 1, 'Apenas CONNECTED');
  });

  test('TESTE 8 — Todos os 6 Tipos Obrigatórios de Eventos com Isolamento Estrito', () => {
    const eventTypes = [
      { type: 'NEW_APPOINTMENT', data: { id: 'apt-1', cliente: 'Ana' } },
      { type: 'NEW_LEAD', data: { nome: 'Beatriz', telefone: '5511988887777' } },
      { type: 'HUMAN_REQUEST', data: { nome: 'Carlos', motivo: 'Dúvida preço' } },
      { type: 'HUMAN_MESSAGE', data: { recado: 'Por favor ligar de volta' } },
      { type: 'STYLE_INTEREST', data: { estilo: 'Social Clássico' } },
      { type: 'SHADOWSEC_EVENT', data: { rule: 'RATE_LIMIT', ip: '1.2.3.4' } },
    ];

    const mockA = createMockSseClient({ tenant: { companyId: 'tenant-alpha' } });
    const mockB = createMockSseClient({ tenant: { companyId: 'tenant-beta' } });

    service.addClient(mockA.req, mockA.res);
    service.addClient(mockB.req, mockB.res);

    for (const evt of eventTypes) {
      service.broadcastToTenant('tenant-alpha', evt);
    }

    const msgsA = mockA.getMessages();
    const msgsB = mockB.getMessages();

    // Tenant A deve ter 1 CONNECTED + 6 eventos = 7 mensagens
    assert.equal(msgsA.length, 7, 'Tenant A deve ter recebido todos os 6 eventos');
    assert.equal(msgsA[1].type, 'NEW_APPOINTMENT');
    assert.equal(msgsA[2].type, 'NEW_LEAD');
    assert.equal(msgsA[3].type, 'HUMAN_REQUEST');
    assert.equal(msgsA[4].type, 'HUMAN_MESSAGE');
    assert.equal(msgsA[5].type, 'STYLE_INTEREST');
    assert.equal(msgsA[6].type, 'SHADOWSEC_EVENT');

    // Tenant B deve ter apenas 1 CONNECTED
    assert.equal(msgsB.length, 1, 'Tenant B NÃO deve ter recebido nenhum dos eventos de A');
    assert.equal(msgsB[0].type, 'CONNECTED');
  });

  test('TESTE 9 — Heartbeat e Headers SSE', () => {
    const mock = createMockSseClient({ tenant: { companyId: 'tenant-h' } });
    const client = service.addClient(mock.req, mock.res);

    const headers = mock.getHeaders();
    assert.equal(headers['Content-Type'], 'text/event-stream');
    assert.equal(headers['Cache-Control'], 'no-store, no-cache, must-revalidate, proxy-revalidate');
    assert.equal(headers['Connection'], 'keep-alive');
    assert.ok(client.heartbeat, 'Heartbeat timer deve estar configurado');

    service.removeClient(client);
    assert.equal(client.heartbeat, null, 'Heartbeat deve ser limpo na desconexão');
  });

  test('TESTE 10 — Broadcast via objeto descarta eventos sem companyId para prevenir vazamento', () => {
    const mockA = createMockSseClient({ tenant: { companyId: 'tenant-a' } });
    service.addClient(mockA.req, mockA.res);

    // Evento sem companyId
    const dispatchedWithoutTenant = service.broadcast({ type: 'ANONYMOUS_LEAK', data: { secret: 123 } });
    assert.equal(dispatchedWithoutTenant, false, 'Broadcast sem companyId deve ser descartado');
    assert.equal(mockA.getMessages().length, 1, 'Nenhum evento anônimo vazado');

    // Evento com companyId encapsulado
    const dispatchedWithTenant = service.broadcast({ companyId: 'tenant-a', type: 'VALID_EVENT', data: { ok: true } });
    assert.equal(dispatchedWithTenant, true);
    assert.equal(mockA.getMessages().length, 2);
    assert.equal(mockA.getMessages()[1].type, 'VALID_EVENT');
  });
});
