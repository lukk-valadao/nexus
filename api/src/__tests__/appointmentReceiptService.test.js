const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildAppointmentReceipt,
  generateReceiptNumber,
} = require('../services/appointmentReceiptService');

test('buildAppointmentReceipt uses appointment_financial_items when available', async () => {
  const db = {
    async query(text, params) {
      if (text.includes('FROM appointments a')) {
        assert.deepEqual(params, ['appt-100']);
        return {
          rowCount: 1,
          rows: [{
            id: 'appt-100',
            status: 'completed',
            customer_name: 'Carlos',
            customer_phone: '11999990000',
            service_name: 'Corte',
            appointment_date: '2026-06-09',
            appointment_time: '14:30:00',
            finished_at: '2026-06-09T15:05:00.000Z',
            total_price: 75,
            items: [{ name: 'Pomada', price: 15 }],
            appointment_financial_items: [
              { description: 'Corte', quantity: 1, unit_price: 60, gross_amount: 60 },
              { description: 'Pomada', quantity: 1, unit_price: 15, gross_amount: 15 },
            ],
            appointment_financial_summary: {
              total_gross_amount: 75,
            },
            professional_join_name: 'Luciano',
            appointment_professional_name: 'Luciano legado',
          }],
        };
      }

      if (text.includes('FROM settings')) {
        return {
          rowCount: 1,
          rows: [{
            category: 'company',
            key: 'empresa',
            company_id: null,
            value: {
              nome: 'Barbearia Estilo & Navalha',
              telefone_atendimento: '5511999998888',
              endereco_completo: 'Av. Principal, 450 - Centro',
              instagram: '@estiloenavalha',
            },
          }],
        };
      }

      throw new Error(`Unexpected query: ${text}`);
    },
  };

  const result = await buildAppointmentReceipt(db, 'appt-100');

  assert.equal(result.appointment_id, 'appt-100');
  assert.equal(result.business_name, 'Barbearia Estilo & Navalha');
  assert.deepEqual(result.business, {
    name: 'Barbearia Estilo & Navalha',
    phone: '5511999998888',
    address: 'Av. Principal, 450 - Centro',
    email: '',
    instagram: '@estiloenavalha',
  });
  assert.equal(result.professional.name, 'Luciano');
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].description, 'Corte');
  assert.equal(result.totals.gross, 75);
  assert.equal(result.totals.discount, 0);
  assert.equal(result.totals.net, 75);
  assert.equal(result.metadata.is_fiscal, false);
  assert.equal(result.metadata.source, 'appointment_financial_items');
  assert.match(result.receipt_number, /^REC-20260609-[A-F0-9]{6}$/);
});

test('buildAppointmentReceipt falls back to appointment data when there are no financial items', async () => {
  const db = {
    async query(text, params) {
      if (text.includes('FROM appointments a')) {
        assert.deepEqual(params, ['appt-200']);
        return {
          rowCount: 1,
          rows: [{
            id: 'appt-200',
            status: 'completed',
            customer_name: 'Marcos',
            customer_phone: '11888887777',
            service_name: 'Barba',
            appointment_date: '2026-06-10',
            appointment_time: '10:00:00',
            finished_at: '2026-06-10T10:40:00.000Z',
            price: 50,
            total_price: 70,
            items: [{ name: 'Pomada', quantity: 1, price: 20 }],
            appointment_financial_items: [],
            appointment_financial_summary: {
              total_gross_amount: 0,
            },
            professional_join_name: null,
            appointment_professional_name: 'Davi',
          }],
        };
      }

      if (text.includes('FROM settings')) {
        return {
          rowCount: 0,
          rows: [],
        };
      }

      throw new Error(`Unexpected query: ${text}`);
    },
  };

  const result = await buildAppointmentReceipt(db, 'appt-200');

  assert.equal(result.business_name, 'Barbearia');
  assert.deepEqual(result.business, {
    name: 'Barbearia',
    phone: '',
    address: '',
    email: '',
    instagram: '',
  });
  assert.equal(result.professional.name, 'Davi');
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].description, 'Barba');
  assert.equal(result.items[1].description, 'Pomada');
  assert.equal(result.totals.gross, 70);
  assert.equal(result.metadata.source, 'appointments');
});

test('generateReceiptNumber is stable for the same appointment and completion timestamp', () => {
  const first = generateReceiptNumber('appt-xyz', '2026-06-11T19:33:00.000Z', '2026-06-11');
  const second = generateReceiptNumber('appt-xyz', '2026-06-11T19:33:00.000Z', '2026-06-11');

  assert.equal(first, second);
  assert.match(first, /^REC-20260611-[A-F0-9]{6}$/);
});
