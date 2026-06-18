const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addAppointmentItem,
  completeAppointment,
  fetchAppointmentWithFinancials,
  getFinanceStats,
  getProfessionalFinanceSnapshot,
} = require('../services/appointmentFinanceApiService');

test('addAppointmentItem saves item in appointment_financial_items and ignores frontend totals', async () => {
  const insertedRows = [];
  const queries = [];

  const client = {
    async query(text, params) {
      queries.push({ text, params });

      if (text.includes('SELECT id, company_id, service_id, service_name, price, items, total_price, professional_id FROM appointments')) {
        return {
          rowCount: 1,
          rows: [{
            id: 'appt-001',
            company_id: 'company-a',
            service_id: 'svc-001',
            service_name: 'Corte',
            price: 40,
            items: [],
            total_price: 0,
            professional_id: 'prof-001',
          }],
        };
      }

      if (text.includes('SELECT default_service_commission_percent, default_product_commission_percent FROM professionals')) {
        return {
          rowCount: 1,
          rows: [{ default_service_commission_percent: 50, default_product_commission_percent: 10 }],
        };
      }

      if (text.includes('SELECT commission_percent FROM services')) {
        return { rowCount: 0, rows: [] };
      }

      if (text.includes('UPDATE appointments SET items = $1, total_price = $2')) {
        const updatedItems = JSON.parse(params[0]);
        assert.equal(updatedItems.length, 1);
        assert.equal(updatedItems[0].name, 'Pomada');
        assert.equal(updatedItems[0].price, 20);
        assert.equal(params[1], 60);
        return { rowCount: 1, rows: [] };
      }

      if (text.includes('DELETE FROM appointment_financial_items')) {
        assert.equal(params[0], 'appt-001');
        return { rowCount: 1, rows: [] };
      }

      if (text.includes('INSERT INTO appointment_financial_items')) {
        insertedRows.push(params);
        return { rowCount: 1, rows: [] };
      }

      if (text.includes('FROM appointments a') && text.includes('WHERE a.id = $1')) {
        return {
          rowCount: 1,
          rows: [{
            id: params[0],
            appointment_financial_items: [{
              description: 'Corte',
              gross_amount: 40,
              commission_amount: 20,
              company_net_amount: 20,
              commission_percent: 50,
              item_type: 'service',
            }, {
              description: 'Pomada',
              gross_amount: 20,
              commission_amount: 2,
              company_net_amount: 18,
              commission_percent: 10,
              item_type: 'product',
            }],
            appointment_financial_summary: {
              total_gross_amount: 60,
              total_commission_amount: 22,
              total_company_net_amount: 38,
            },
          }],
        };
      }

      throw new Error(`Unexpected query: ${text}`);
    },
  };

  const result = await addAppointmentItem(client, 'appt-001', {
    name: 'Pomada',
    price: 20,
    gross_amount: 9999,
    commission_amount: 9999,
    company_net_amount: 9999,
    commission_percent: 10,
  }, 'company-a');

  assert.equal(insertedRows.length, 2);
  assert.equal(insertedRows[0][4], 'Corte');
  assert.equal(insertedRows[0][7], 40);
  assert.equal(insertedRows[0][8], 50);
  assert.equal(insertedRows[0][9], 20);
  assert.equal(insertedRows[0][10], 20);
  assert.equal(insertedRows[1][4], 'Pomada');
  assert.equal(insertedRows[1][7], 20);
  assert.equal(insertedRows[1][8], 10);
  assert.equal(insertedRows[1][9], 2);
  assert.equal(insertedRows[1][10], 18);
  assert.equal(result.appointment_financial_summary.total_gross_amount, 60);
  assert.ok(queries.some(({ text }) => text.includes('INSERT INTO appointment_financial_items')));
});

test('completeAppointment recalculates and rebuilds appointment_financial_items', async () => {
  const deleted = [];
  const inserted = [];

  const client = {
    async query(text, params) {
      if (text.includes('SELECT * FROM appointments WHERE id = $1 AND company_id = $2 FOR UPDATE')) {
        return {
          rowCount: 1,
          rows: [{
            id: 'appt-002',
            company_id: 'company-a',
            service_id: 'svc-001',
            service_name: 'Corte',
            price: 40,
            professional_id: 'prof-001',
            items: [{ name: 'Pomada', price: 20 }],
          }],
        };
      }

      if (text.includes('SELECT default_service_commission_percent, default_product_commission_percent FROM professionals')) {
        return {
          rowCount: 1,
          rows: [{ default_service_commission_percent: 50, default_product_commission_percent: 10 }],
        };
      }

      if (text.includes('SELECT commission_percent FROM services')) {
        return { rowCount: 0, rows: [] };
      }

      if (text.includes('SELECT commission_percent FROM products')) {
        return { rowCount: 0, rows: [] };
      }

      if (text.includes('DELETE FROM appointment_financial_items')) {
        deleted.push(params[0]);
        return { rowCount: 2, rows: [] };
      }

      if (text.includes('INSERT INTO appointment_financial_items')) {
        inserted.push(params);
        return { rowCount: 1, rows: [] };
      }

      if (text.includes('UPDATE appointments SET status = $1, total_price = $2')) {
        assert.equal(params[0], 'completed');
        assert.equal(params[1], 60);
        return { rowCount: 1, rows: [] };
      }

      if (text.includes('FROM appointments a') && text.includes('WHERE a.id = $1')) {
        return {
          rowCount: 1,
          rows: [{
            id: params[0],
            appointment_financial_items: [
              { item_type: 'service', gross_amount: 40 },
              { item_type: 'product', gross_amount: 20 },
            ],
            appointment_financial_summary: {
              total_gross_amount: 60,
              total_commission_amount: 22,
              total_company_net_amount: 38,
            },
          }],
        };
      }

      throw new Error(`Unexpected query: ${text}`);
    },
  };

  const result = await completeAppointment(client, 'appt-002', 'company-a');

  assert.deepEqual(deleted, ['appt-002']);
  assert.equal(inserted.length, 2);
  assert.equal(result.financials.total_gross_amount, 60);
  assert.equal(result.financials.total_commission_amount, 22);
  assert.equal(result.financials.total_company_net_amount, 38);
  assert.equal(result.appointment.appointment_financial_items.length, 2);
});

test('fetchAppointmentWithFinancials returns financial_items and financial_summary', async () => {
  const db = {
    async query() {
      return {
        rowCount: 1,
        rows: [{
          id: 'appt-003',
          financial_items: [{ description: 'Corte', gross_amount: 40 }],
          appointment_financial_items: [{ description: 'Corte', gross_amount: 40 }],
          financial_summary: { total_gross_amount: 40, total_commission_amount: 20, total_company_net_amount: 20 },
          appointment_financial_summary: { total_gross_amount: 40, total_commission_amount: 20, total_company_net_amount: 20 },
        }],
      };
    },
  };

  const result = await fetchAppointmentWithFinancials(db, 'appt-003', { companyId: 'company-a' });

  assert.equal(result.financial_items.length, 1);
  assert.equal(result.appointment_financial_items.length, 1);
  assert.equal(result.financial_summary.total_commission_amount, 20);
  assert.equal(result.appointment_financial_summary.total_company_net_amount, 20);
});

test('getFinanceStats returns bruto, comissão, líquido, serviços, produtos e equipe', async () => {
  const pool = {
    calls: 0,
    async query(text, params) {
      this.calls += 1;
      assert.deepEqual(params, ['2026-05-01', '2026-05-31']);

      if (this.calls === 1) {
        return {
          rows: [{
            summary: {
              total_atendimentos: 1,
              faturamento_bruto: 60,
              comissao_total_pagar: 12,
              receita_liquida_empresa: 48,
              vendas_servicos: 40,
              vendas_produtos: 20,
              ticket_medio: 60,
            },
            commission_by_professional: [
              { professional_id: 'prof-001', professional_name: 'Ana', commission_amount: 12 },
            ],
            commission_by_item_type: [
              { item_type: 'service', gross_amount: 40, commission_amount: 10, company_net_amount: 30, quantity_sold: 1 },
              { item_type: 'product', gross_amount: 20, commission_amount: 2, company_net_amount: 18, quantity_sold: 1 },
            ],
          }],
        };
      }

      assert.ok(text.includes('SELECT'));
      return {
        rows: [{
          professional_id: 'prof-001',
          professional_name: 'Ana',
          total_atendimentos: 1,
          services_sold: 1,
          products_sold: 1,
          faturamento_bruto: 60,
          comissao_total_pagar: 12,
          receita_liquida_empresa: 48,
          ticket_medio: 60,
        }],
      };
    },
  };

  const result = await getFinanceStats(pool, { startDate: '2026-05-01', endDate: '2026-05-31' });

  assert.equal(result.summary.faturamento_bruto, 60);
  assert.equal(result.summary.comissao_total_pagar, 12);
  assert.equal(result.summary.receita_liquida_empresa, 48);
  assert.equal(result.summary.vendas_servicos, 40);
  assert.equal(result.summary.vendas_produtos, 20);
  assert.equal(result.commission_by_professional[0].commission_amount, 12);
  assert.equal(result.commission_by_item_type[1].commission_amount, 2);
  assert.equal(result.by_professional[0].products_sold, 1);
});

test('fetchAppointmentWithFinancials keeps legacy appointments available with empty financial arrays', async () => {
  const db = {
    async query() {
      return {
        rowCount: 1,
        rows: [{
          id: 'legacy-appt',
          items: [{ name: 'Pomada', price: 20 }],
          total_price: 60,
          price: 40,
          financial_items: [],
          appointment_financial_items: [],
          financial_summary: {
            total_gross_amount: 0,
            total_commission_amount: 0,
            total_company_net_amount: 0,
          },
          appointment_financial_summary: {
            total_gross_amount: 0,
            total_commission_amount: 0,
            total_company_net_amount: 0,
          },
        }],
      };
    },
  };

  const result = await fetchAppointmentWithFinancials(db, 'legacy-appt');

  assert.equal(result.items.length, 1);
  assert.equal(result.total_price, 60);
  assert.equal(result.price, 40);
  assert.deepEqual(result.appointment_financial_items, []);
});

test('fetchAppointmentWithFinancials applies tenant filter when companyId is provided', async () => {
  const db = {
    async query(text, params) {
      assert.match(text, /a\.company_id = \$2/);
      assert.deepEqual(params, ['appt-001', 'company-001']);
      return {
        rowCount: 1,
        rows: [{ id: 'appt-001', company_id: 'company-001' }],
      };
    },
  };

  const result = await fetchAppointmentWithFinancials(db, 'appt-001', { companyId: 'company-001' });

  assert.equal(result.company_id, 'company-001');
});

test('getProfessionalFinanceSnapshot returns completed-only summary and ranked services', async () => {
  const pool = {
    async query(text, params) {
      assert.match(text, /a\.status = 'completed'/);
      assert.deepEqual(params, ['prof-001', '2026-06-01', '2026-06-07']);
      return {
        rows: [{
          summary: {
            professional_id: 'prof-001',
            professional_name: 'Ana',
            total_atendimentos: 2,
            valor_bruto: 150,
            comissao: 60,
            liquido: 60,
            ticket_medio: 75,
          },
          services: [
            { service_name: 'Corte', quantity: 2 },
            { service_name: 'Barba', quantity: 1 },
          ],
        }],
      };
    },
  };

  const result = await getProfessionalFinanceSnapshot(pool, {
    professionalId: 'prof-001',
    startDate: '2026-06-01',
    endDate: '2026-06-07',
  });

  assert.equal(result.summary.professional_name, 'Ana');
  assert.equal(result.summary.total_atendimentos, 2);
  assert.equal(result.summary.comissao, 60);
  assert.equal(result.summary.liquido, 60);
  assert.equal(result.services[0].service_name, 'Corte');
});

test('getProfessionalFinanceSnapshot falls back to zeros when no appointments exist', async () => {
  const pool = {
    async query() {
      return { rows: [] };
    },
  };

  const result = await getProfessionalFinanceSnapshot(pool, {
    professionalId: 'prof-empty',
    startDate: '2026-06-01',
    endDate: '2026-06-07',
  });

  assert.equal(result.summary.professional_id, 'prof-empty');
  assert.equal(result.summary.total_atendimentos, 0);
  assert.equal(result.summary.valor_bruto, 0);
  assert.deepEqual(result.services, []);
});

test('getProfessionalFinanceSnapshot filters by company_id when provided', async () => {
  const pool = {
    async query(text, params) {
      assert.match(text, /a\.company_id = \$4/);
      assert.deepEqual(params, ['prof-001', '2026-06-01', '2026-06-07', 'company-001']);
      return { rows: [] };
    },
  };

  await getProfessionalFinanceSnapshot(pool, {
    professionalId: 'prof-001',
    startDate: '2026-06-01',
    endDate: '2026-06-07',
    companyId: 'company-001',
  });
});
