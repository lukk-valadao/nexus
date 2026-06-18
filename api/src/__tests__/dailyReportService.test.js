const test = require('node:test');
const assert = require('node:assert/strict');

const { buildDailyReport, TOMORROW_INCLUDED_STATUSES } = require('../services/dailyReportService');

test('buildDailyReport returns consolidated report with financial items, grouped professionals, services and products', async () => {
  const pool = {
    async query(text, params) {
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

      if (text.includes("WHERE a.status = 'completed'")) {
        assert.deepEqual(params, ['2026-06-09']);
        return {
          rowCount: 2,
          rows: [
            {
              id: 'appt-1',
              customer_name: 'Carlos',
              customer_phone: '11999990000',
              service_name: 'Corte',
              professional_id: 'prof-1',
              professional_name: 'Ana',
              appointment_date: '2026-06-09',
              appointment_time: '09:00:00',
              finished_at: '2026-06-09T09:45:00.000Z',
              status: 'completed',
              total_price: 75,
              price: 60,
              items: [],
              appointment_financial_items: [
                {
                  item_type: 'service',
                  description: 'Corte',
                  quantity: 1,
                  unit_price: 60,
                  gross_amount: 60,
                  commission_amount: 30,
                  company_net_amount: 30,
                },
                {
                  item_type: 'product',
                  description: 'Pomada',
                  quantity: 1,
                  unit_price: 15,
                  gross_amount: 15,
                  commission_amount: 1.5,
                  company_net_amount: 13.5,
                },
              ],
              appointment_financial_summary: {
                total_gross_amount: 75,
                total_commission_amount: 31.5,
                total_company_net_amount: 43.5,
              },
            },
            {
              id: 'appt-2',
              customer_name: 'Marcos',
              customer_phone: '11888887777',
              service_name: 'Barba',
              professional_id: 'prof-2',
              professional_name: 'Bruno',
              appointment_date: '2026-06-09',
              appointment_time: '10:00:00',
              finished_at: '2026-06-09T10:40:00.000Z',
              status: 'completed',
              total_price: 50,
              price: 50,
              items: [],
              appointment_financial_items: [
                {
                  item_type: 'service',
                  description: 'Barba',
                  quantity: 1,
                  unit_price: 50,
                  gross_amount: 50,
                  commission_amount: 25,
                  company_net_amount: 25,
                },
              ],
              appointment_financial_summary: {
                total_gross_amount: 50,
                total_commission_amount: 25,
                total_company_net_amount: 25,
              },
            },
          ],
        };
      }

      if (text.includes("status IN ('cancelled', 'no_show')")) {
        assert.deepEqual(params, ['2026-06-09']);
        return {
          rowCount: 2,
          rows: [
            { status: 'cancelled', count: 2 },
            { status: 'no_show', count: 1 },
          ],
        };
      }

      if (text.includes('a.status = ANY($2::text[])')) {
        assert.deepEqual(params, ['2026-06-10', TOMORROW_INCLUDED_STATUSES]);
        return {
          rowCount: 2,
          rows: [
            {
              appointment_id: 'appt-t1',
              appointment_time: '08:30:00',
              customer_name: 'Joao',
              service_name: 'Corte',
              professional_name: 'Ana',
              status: 'scheduled',
            },
            {
              appointment_id: 'appt-t2',
              appointment_time: '09:00:00',
              customer_name: 'Paulo',
              service_name: 'Sobrancelha',
              professional_name: 'Bruno',
              status: 'in_progress',
            },
          ],
        };
      }

      throw new Error(`Unexpected query: ${text}`);
    },
  };

  const result = await buildDailyReport(pool, {
    date: '2026-06-09',
    timezone: 'America/Sao_Paulo',
  });

  assert.deepEqual(result.company, {
    name: 'Barbearia Estilo & Navalha',
    phone: '5511999998888',
    address: 'Av. Principal, 450 - Centro',
    instagram: '@estiloenavalha',
  });
  assert.deepEqual(result.summary, {
    completed_count: 2,
    cancelled_count: 2,
    no_show_count: 1,
    scheduled_tomorrow_count: 2,
  });
  assert.deepEqual(result.finance, {
    gross: 125,
    commissions: 56.5,
    company_net: 68.5,
    average_ticket: 62.5,
  });
  assert.deepEqual(result.professionals, [
    {
      id: 'prof-1',
      name: 'Ana',
      completed_count: 1,
      gross: 75,
      commissions: 31.5,
      company_net: 43.5,
    },
    {
      id: 'prof-2',
      name: 'Bruno',
      completed_count: 1,
      gross: 50,
      commissions: 25,
      company_net: 25,
    },
  ]);
  assert.deepEqual(result.services, [
    { description: 'Corte', quantity: 1, gross: 60 },
    { description: 'Barba', quantity: 1, gross: 50 },
  ]);
  assert.deepEqual(result.products, [
    { description: 'Pomada', quantity: 1, gross: 15 },
  ]);
  assert.deepEqual(result.tomorrowSchedule, [
    {
      appointment_id: 'appt-t1',
      time: '08:30',
      customer_name: 'Joao',
      service_name: 'Corte',
      professional_name: 'Ana',
      status: 'scheduled',
    },
    {
      appointment_id: 'appt-t2',
      time: '09:00',
      customer_name: 'Paulo',
      service_name: 'Sobrancelha',
      professional_name: 'Bruno',
      status: 'in_progress',
    },
  ]);
  assert.deepEqual(result.alerts, []);
});

test('buildDailyReport falls back to appointment totals when completed appointment has no financial items', async () => {
  const pool = {
    async query(text) {
      if (text.includes('FROM settings')) {
        return { rowCount: 0, rows: [] };
      }

      if (text.includes("WHERE a.status = 'completed'")) {
        return {
          rowCount: 1,
          rows: [{
            id: 'appt-legacy',
            customer_name: 'Cliente legado',
            customer_phone: '11911112222',
            service_name: 'Combo Corte + Barba',
            professional_id: 'prof-legacy',
            professional_name: 'Luciano',
            appointment_date: '2026-06-09',
            appointment_time: '11:00:00',
            finished_at: '2026-06-09T11:40:00.000Z',
            status: 'completed',
            total_price: 70,
            price: 50,
            items: [
              { name: 'Pomada', quantity: 1, price: 20 },
            ],
            appointment_financial_items: [],
            appointment_financial_summary: {
              total_gross_amount: 0,
              total_commission_amount: 0,
              total_company_net_amount: 0,
            },
          }],
        };
      }

      if (text.includes("status IN ('cancelled', 'no_show')")) {
        return { rowCount: 0, rows: [] };
      }

      if (text.includes('a.status = ANY($2::text[])')) {
        return { rowCount: 0, rows: [] };
      }

      throw new Error(`Unexpected query: ${text}`);
    },
  };

  const result = await buildDailyReport(pool, {
    date: '2026-06-09',
    timezone: 'America/Sao_Paulo',
  });

  assert.deepEqual(result.company, {
    name: 'Barbearia',
    phone: '',
    address: '',
    instagram: '',
  });
  assert.deepEqual(result.summary, {
    completed_count: 1,
    cancelled_count: 0,
    no_show_count: 0,
    scheduled_tomorrow_count: 0,
  });
  assert.deepEqual(result.finance, {
    gross: 70,
    commissions: 0,
    company_net: 70,
    average_ticket: 70,
  });
  assert.deepEqual(result.professionals, [
    {
      id: 'prof-legacy',
      name: 'Luciano',
      completed_count: 1,
      gross: 70,
      commissions: 0,
      company_net: 70,
    },
  ]);
  assert.deepEqual(result.services, [
    { description: 'Combo Corte + Barba', quantity: 1, gross: 50 },
  ]);
  assert.deepEqual(result.products, [
    { description: 'Pomada', quantity: 1, gross: 20 },
  ]);
});

test('buildDailyReport returns zeros and empty arrays on a day without movement', async () => {
  const pool = {
    async query(text) {
      if (text.includes('FROM settings')) {
        return { rowCount: 0, rows: [] };
      }

      if (text.includes("WHERE a.status = 'completed'")) {
        return { rowCount: 0, rows: [] };
      }

      if (text.includes("status IN ('cancelled', 'no_show')")) {
        return { rowCount: 0, rows: [] };
      }

      if (text.includes('a.status = ANY($2::text[])')) {
        return { rowCount: 0, rows: [] };
      }

      throw new Error(`Unexpected query: ${text}`);
    },
  };

  const result = await buildDailyReport(pool, {
    date: '2026-06-09',
    timezone: 'America/Sao_Paulo',
  });

  assert.deepEqual(result.summary, {
    completed_count: 0,
    cancelled_count: 0,
    no_show_count: 0,
    scheduled_tomorrow_count: 0,
  });
  assert.deepEqual(result.finance, {
    gross: 0,
    commissions: 0,
    company_net: 0,
    average_ticket: 0,
  });
  assert.deepEqual(result.professionals, []);
  assert.deepEqual(result.services, []);
  assert.deepEqual(result.products, []);
  assert.deepEqual(result.tomorrowSchedule, []);
  assert.deepEqual(result.alerts, []);
});
