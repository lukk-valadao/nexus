const test = require('node:test');
const assert = require('node:assert/strict');
const {
  authLoginSchema,
  companyRegistrationRequestSchema,
  registrationApprovalSchema,
  registrationRejectionSchema,
  dbRowBodySchema,
  exportRecipientSchema,
  appointmentStatusSchema,
  appointmentItemSchema,
  userCreateSchema,
} = require('../schemas/validations');

test('authLoginSchema accepts valid credentials payload', () => {
  const result = authLoginSchema.parse({ login: 'admin@example.com', password: 'secret123' });
  assert.equal(result.login, 'admin@example.com');
});

test('authLoginSchema rejects missing password', () => {
  assert.throws(() => authLoginSchema.parse({ login: 'admin' }));
});

test('companyRegistrationRequestSchema accepts minimal valid payload', () => {
  const result = companyRegistrationRequestSchema.parse({
    companyName: 'Nexus Labs',
    contactName: 'Luciano',
    contactEmail: 'luciano@example.com',
  });

  assert.equal(result.companyName, 'Nexus Labs');
  assert.equal(result.contactEmail, 'luciano@example.com');
});

test('companyRegistrationRequestSchema rejects invalid email', () => {
  assert.throws(() => companyRegistrationRequestSchema.parse({
    companyName: 'Nexus Labs',
    contactName: 'Luciano',
    contactEmail: 'nao-e-email',
  }));
});

test('registrationApprovalSchema accepts optional temporary password and notes', () => {
  const result = registrationApprovalSchema.parse({
    temporaryPassword: 'TempPass123!',
    reviewNotes: 'Liberado para QA',
  });

  assert.equal(result.temporaryPassword, 'TempPass123!');
});

test('registrationRejectionSchema accepts optional reason', () => {
  const result = registrationRejectionSchema.parse({
    reason: 'Duplicado comercial',
  });

  assert.equal(result.reason, 'Duplicado comercial');
});

test('registrationApprovalSchema treats empty strings as omitted fields', () => {
  const result = registrationApprovalSchema.parse({
    temporaryPassword: '   ',
    reviewNotes: '',
  });

  assert.equal(result.temporaryPassword, undefined);
  assert.equal(result.reviewNotes, undefined);
});

test('dbRowBodySchema rejects unsafe column names', () => {
  assert.throws(() => dbRowBodySchema.parse({ 'name"; DROP TABLE users; --': 'bad' }));
});

test('exportRecipientSchema validates email format', () => {
  assert.throws(() => exportRecipientSchema.parse({ email: 'not-an-email' }));
  assert.equal(exportRecipientSchema.parse({ email: 'ops@example.com' }).email, 'ops@example.com');
});

test('appointmentStatusSchema allows only known statuses', () => {
  assert.equal(appointmentStatusSchema.parse({ status: 'completed' }).status, 'completed');
  assert.throws(() => appointmentStatusSchema.parse({ status: 'hacked' }));
});

test('appointmentItemSchema keeps legacy items compatible', () => {
  const result = appointmentItemSchema.parse({ name: 'Pomada', price: 25 });
  assert.equal(result.name, 'Pomada');
  assert.equal(result.price, 25);
});

test('appointmentItemSchema validates quantity greater than zero', () => {
  assert.throws(() => appointmentItemSchema.parse({
    item_type: 'product',
    item_id: 'prd_001',
    description: 'Pomada',
    quantity: 0,
    unit_price: 10,
  }));
});

test('appointmentItemSchema validates non-negative unit_price', () => {
  assert.throws(() => appointmentItemSchema.parse({
    item_type: 'service',
    item_id: 'svc_001',
    description: 'Corte',
    quantity: 1,
    unit_price: -1,
  }));
});

test('appointmentItemSchema validates commission_percent boundaries', () => {
  assert.throws(() => appointmentItemSchema.parse({
    item_type: 'product',
    item_id: 'prd_002',
    description: 'Gel',
    quantity: 1,
    unit_price: 10,
    commission_percent: -0.01,
  }));

  assert.throws(() => appointmentItemSchema.parse({
    item_type: 'product',
    item_id: 'prd_003',
    description: 'Gel',
    quantity: 1,
    unit_price: 10,
    commission_percent: 100.01,
  }));
});

test('userCreateSchema requires password for professional users too', () => {
  assert.throws(() => userCreateSchema.parse({
    name: 'Luciano',
    role: 'professional',
    cargo: 'barbeiro',
  }));

  const result = userCreateSchema.parse({
    name: 'Luciano',
    role: 'professional',
    cargo: 'barbeiro',
    password: 'senhaSegura123',
  });
  assert.equal(result.role, 'professional');
});
