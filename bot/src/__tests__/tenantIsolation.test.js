const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'test-password-for-tenant-isolation';

const db = require('../services/DatabaseService');

function withTenantQueryStub(resolver) {
  const originalQuery = db.pool.query;
  db.pool.query = async (text, params = []) => resolver(text, params);
  return () => {
    db.pool.query = originalQuery;
  };
}

test('tenant isolation keeps company A and company B data separated across core entities', async () => {
  const companyA = '11111111-1111-1111-1111-111111111111';
  const companyB = '22222222-2222-2222-2222-222222222222';

  const restore = withTenantQueryStub((text, params) => {
    if (text.includes('FROM professionals p')) {
      const companyId = params[params.length - 1];
      return {
        rowCount: 1,
        rows: companyId === companyA
          ? [{ id: 'prof-a', name: 'Ana A', company_id: companyA }]
          : [{ id: 'prof-b', name: 'Bruno B', company_id: companyB }],
      };
    }

    if (text.includes('FROM services WHERE 1 = 1')) {
      const companyId = params[params.length - 1];
      return {
        rowCount: 1,
        rows: companyId === companyA
          ? [{ id: 'svc-a', name: 'Corte A', company_id: companyA }]
          : [{ id: 'svc-b', name: 'Corte B', company_id: companyB }],
      };
    }

    if (text.includes('FROM products WHERE 1 = 1')) {
      const companyId = params[params.length - 1];
      return {
        rowCount: 1,
        rows: companyId === companyA
          ? [{ id: 'prd-a', name: 'Pomada A', company_id: companyA, price: 10 }]
          : [{ id: 'prd-b', name: 'Pomada B', company_id: companyB, price: 12 }],
      };
    }

    if (text.includes('FROM appointments') && text.includes('appointment_date BETWEEN')) {
      const companyId = params[params.length - 1];
      return {
        rowCount: 1,
        rows: companyId === companyA
          ? [{ id: 'appt-a', company_id: companyA, customer_name: 'Cliente A' }]
          : [{ id: 'appt-b', company_id: companyB, customer_name: 'Cliente B' }],
      };
    }

    if (text.includes('FROM customers WHERE phone_id = $1 AND company_id = $2')) {
      const companyId = params[1];
      return {
        rowCount: 1,
        rows: companyId === companyA
          ? [{ phone_id: '5511999990000@c.us', company_id: companyA, name: 'Cliente A' }]
          : [{ phone_id: '5511888880000@c.us', company_id: companyB, name: 'Cliente B' }],
      };
    }

    throw new Error(`Unexpected query: ${text}`);
  });

  try {
    const professionalsA = await db.getProfessionals(true, companyA);
    const professionalsB = await db.getProfessionals(true, companyB);
    const servicesA = await db.getServices(true, companyA);
    const servicesB = await db.getServices(true, companyB);
    const productsA = await db.getProducts(true, companyA);
    const productsB = await db.getProducts(true, companyB);
    const appointmentsA = await db.getAppointmentsByDateRange('2026-06-09', '2026-06-09', { companyId: companyA });
    const appointmentsB = await db.getAppointmentsByDateRange('2026-06-09', '2026-06-09', { companyId: companyB });
    const customerA = await db.getCustomer('5511999990000@c.us', companyA);
    const customerB = await db.getCustomer('5511888880000@c.us', companyB);

    assert.deepEqual(professionalsA, [{ id: 'prof-a', name: 'Ana A', company_id: companyA }]);
    assert.deepEqual(professionalsB, [{ id: 'prof-b', name: 'Bruno B', company_id: companyB }]);
    assert.deepEqual(servicesA, [{ id: 'svc-a', name: 'Corte A', company_id: companyA }]);
    assert.deepEqual(servicesB, [{ id: 'svc-b', name: 'Corte B', company_id: companyB }]);
    assert.deepEqual(productsA, [{ id: 'prd-a', name: 'Pomada A', company_id: companyA, price: 10 }]);
    assert.deepEqual(productsB, [{ id: 'prd-b', name: 'Pomada B', company_id: companyB, price: 12 }]);
    assert.deepEqual(appointmentsA, [{ id: 'appt-a', company_id: companyA, customer_name: 'Cliente A' }]);
    assert.deepEqual(appointmentsB, [{ id: 'appt-b', company_id: companyB, customer_name: 'Cliente B' }]);
    assert.equal(customerA.company_id, companyA);
    assert.equal(customerB.company_id, companyB);
    assert.notEqual(customerA.name, customerB.name);
  } finally {
    restore();
  }
});
