const test = require('node:test');
const assert = require('node:assert/strict');

const { buildAppointmentReceiptPdf } = require('../services/appointmentReceiptPdfService');

test('buildAppointmentReceiptPdf returns a valid PDF buffer', async () => {
  const receipt = {
    appointment_id: 'appt-123',
    receipt_number: 'REC-20260618-ABC123',
    receipt_type: 'operational_service_receipt',
    business_name: 'Barbearia Fictícia',
    business: {
      name: 'Barbearia Fictícia',
      phone: '11999999999',
      address: 'Rua Um, 123',
      email: 'barba@example.com',
    },
    title: 'COMPROVANTE DE ATENDIMENTO',
    customer: {
      name: 'João Cliente',
      phone: '11988888888',
    },
    professional: {
      name: 'Carlos Barbeiro',
    },
    appointment: {
      date: '2026-06-18',
      time: '14:30',
      finished_at: '2026-06-18T15:15:00.000Z',
    },
    items: [
      {
        description: 'Corte de Cabelo',
        quantity: 1,
        unit_price: 50.00,
        gross_amount: 50.00,
      },
    ],
    totals: {
      gross: 50.00,
      discount: 0.00,
      net: 50.00,
    },
    metadata: {
      is_fiscal: false,
      source: 'appointments',
    },
  };

  const pdfBuffer = await buildAppointmentReceiptPdf(receipt);

  assert.equal(Buffer.isBuffer(pdfBuffer), true);
  assert.ok(pdfBuffer.length > 500);
  assert.equal(pdfBuffer.slice(0, 4).toString('utf8'), '%PDF');
});
