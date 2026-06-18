const { resolveBusinessInfo } = require('./appointmentReceiptService');

const TOMORROW_INCLUDED_STATUSES = ['scheduled', 'confirmed', 'waiting', 'calling', 'checked_in', 'in_progress'];

const COMPLETED_APPOINTMENTS_QUERY = `
    SELECT
        a.id,
        a.customer_name,
        a.customer_phone,
        a.service_name,
        a.professional_id,
        COALESCE(NULLIF(a.professional_name, ''), p.name, 'Profissional') AS professional_name,
        a.appointment_date,
        a.appointment_time,
        a.finished_at,
        a.status,
        COALESCE(a.total_price, 0) AS total_price,
        COALESCE(a.price, 0) AS price,
        COALESCE(a.items, '[]'::jsonb) AS items,
        COALESCE(financial_items.items, '[]'::jsonb) AS appointment_financial_items,
        COALESCE(financial_items.summary, '{
            "total_gross_amount": 0,
            "total_commission_amount": 0,
            "total_company_net_amount": 0
        }'::jsonb) AS appointment_financial_summary
    FROM appointments a
    LEFT JOIN professionals p ON p.id = a.professional_id
    LEFT JOIN LATERAL (
        SELECT
            jsonb_agg(jsonb_build_object(
                'item_type', item_type,
                'description', description,
                'quantity', quantity,
                'unit_price', unit_price,
                'gross_amount', gross_amount,
                'commission_amount', commission_amount,
                'company_net_amount', company_net_amount
            ) ORDER BY id) AS items,
            jsonb_build_object(
                'total_gross_amount', COALESCE(SUM(gross_amount), 0),
                'total_commission_amount', COALESCE(SUM(commission_amount), 0),
                'total_company_net_amount', COALESCE(SUM(company_net_amount), 0)
            ) AS summary
        FROM appointment_financial_items
        WHERE appointment_id = a.id
    ) financial_items ON true
    WHERE a.status = 'completed'
      AND a.appointment_date = $1
    ORDER BY a.appointment_time ASC, a.id ASC
`;

const STATUS_COUNTS_QUERY = `
    SELECT
        status,
        COUNT(*)::int AS count
    FROM appointments
    WHERE appointment_date = $1
      AND status IN ('cancelled', 'no_show')
    GROUP BY status
`;

const TOMORROW_SCHEDULE_QUERY = `
    SELECT
        a.id AS appointment_id,
        a.appointment_time,
        a.customer_name,
        a.service_name,
        COALESCE(NULLIF(a.professional_name, ''), p.name, 'Profissional') AS professional_name,
        a.status
    FROM appointments a
    LEFT JOIN professionals p ON p.id = a.professional_id
    WHERE a.appointment_date = $1
      AND a.status = ANY($2::text[])
    ORDER BY a.appointment_time ASC, a.id ASC
`;

const COMPLETED_APPOINTMENTS_QUERY_BY_TENANT = `
${COMPLETED_APPOINTMENTS_QUERY.trim().replace('ORDER BY a.appointment_time ASC, a.id ASC', '  AND a.company_id = $2\n    ORDER BY a.appointment_time ASC, a.id ASC')}
`;

const STATUS_COUNTS_QUERY_BY_TENANT = `
${STATUS_COUNTS_QUERY.trim().replace('GROUP BY status', '  AND company_id = $2\n    GROUP BY status')}
`;

const TOMORROW_SCHEDULE_QUERY_BY_TENANT = `
${TOMORROW_SCHEDULE_QUERY.trim().replace('ORDER BY a.appointment_time ASC, a.id ASC', '  AND a.company_id = $3\n    ORDER BY a.appointment_time ASC, a.id ASC')}
`;

const toNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const roundMoney = (value) => Number(toNumber(value).toFixed(2));

const cleanText = (value, fallback = '') => {
  const text = String(value ?? '').trim();
  return text || fallback;
};

const formatDate = (value) => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

const formatTime = (value) => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(11, 16);
  return String(value).slice(0, 5);
};

const addDaysToDateString = (date, days) => {
  const base = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) {
    throw new Error('Invalid date. Use YYYY-MM-DD.');
  }
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
};

const normalizeFinancialItems = (items) => {
  if (!Array.isArray(items)) return [];

  return items.map((item) => {
    const quantity = Math.max(1, toNumber(item.quantity || 1));
    const unitPrice = toNumber(item.unit_price);
    const grossAmount = roundMoney(item.gross_amount || (quantity * unitPrice));

    return {
      item_type: cleanText(item.item_type, 'product'),
      description: cleanText(item.description || item.name || item.item_id, 'Item'),
      quantity,
      unit_price: roundMoney(unitPrice),
      gross_amount: grossAmount,
      commission_amount: roundMoney(item.commission_amount),
      company_net_amount: roundMoney(item.company_net_amount),
    };
  });
};

const normalizeFallbackItems = (appointment) => {
  const items = [];

  if (appointment.service_name || appointment.price !== undefined) {
    items.push({
      item_type: 'service',
      description: cleanText(appointment.service_name, 'Serviço'),
      quantity: 1,
      unit_price: roundMoney(appointment.price),
      gross_amount: roundMoney(appointment.price),
      commission_amount: 0,
      company_net_amount: roundMoney(appointment.price),
    });
  }

  if (Array.isArray(appointment.items)) {
    for (const item of appointment.items) {
      const quantity = Math.max(1, toNumber(item.quantity || 1));
      const unitPrice = toNumber(item.unit_price ?? item.price);
      const grossAmount = roundMoney(item.gross_amount || (quantity * unitPrice));

      items.push({
        item_type: 'product',
        description: cleanText(item.description || item.name || item.item_id, 'Item'),
        quantity,
        unit_price: roundMoney(unitPrice),
        gross_amount: grossAmount,
        commission_amount: 0,
        company_net_amount: grossAmount,
      });
    }
  }

  return items;
};

const buildFallbackSummary = (appointment, fallbackItems) => {
  const fallbackGross = roundMoney(toNumber(appointment.total_price) || toNumber(appointment.price));
  const gross = fallbackGross || roundMoney(fallbackItems.reduce((sum, item) => sum + toNumber(item.gross_amount), 0));

  return {
    total_gross_amount: gross,
    total_commission_amount: 0,
    total_company_net_amount: gross,
  };
};

const accumulateItem = (map, item) => {
  const key = cleanText(item.description, 'Item');
  const current = map.get(key) || { description: key, quantity: 0, gross: 0 };
  current.quantity += toNumber(item.quantity || 0);
  current.gross = roundMoney(current.gross + toNumber(item.gross_amount));
  map.set(key, current);
};

const sortRankedItems = (items) => items.sort((a, b) => {
  if (b.quantity !== a.quantity) return b.quantity - a.quantity;
  if (b.gross !== a.gross) return b.gross - a.gross;
  return a.description.localeCompare(b.description, 'pt-BR');
});

const normalizeCompany = (company) => ({
  name: cleanText(company?.name, 'Barbearia'),
  phone: cleanText(company?.phone),
  address: cleanText(company?.address),
  instagram: cleanText(company?.instagram),
});

const buildDailyReport = async (pool, { date, timezone = 'America/Sao_Paulo', companyId = null } = {}) => {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A database pool with query(text, params) is required');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) {
    throw new Error('date is required in YYYY-MM-DD format');
  }

  const tomorrowDate = addDaysToDateString(date, 1);
  const completedQuery = companyId
    ? COMPLETED_APPOINTMENTS_QUERY_BY_TENANT
    : COMPLETED_APPOINTMENTS_QUERY;
  const statusCountsQuery = companyId
    ? STATUS_COUNTS_QUERY_BY_TENANT
    : STATUS_COUNTS_QUERY;
  const tomorrowQuery = companyId
    ? TOMORROW_SCHEDULE_QUERY_BY_TENANT
    : TOMORROW_SCHEDULE_QUERY;

  const [company, completedResult, statusCountsResult, tomorrowResult] = await Promise.all([
    resolveBusinessInfo(pool, { companyId }),
    pool.query(completedQuery, companyId ? [date, companyId] : [date]),
    pool.query(statusCountsQuery, companyId ? [date, companyId] : [date]),
    pool.query(tomorrowQuery, companyId ? [tomorrowDate, TOMORROW_INCLUDED_STATUSES, companyId] : [tomorrowDate, TOMORROW_INCLUDED_STATUSES]),
  ]);

  const professionalMap = new Map();
  const serviceMap = new Map();
  const productMap = new Map();

  let gross = 0;
  let commissions = 0;
  let companyNet = 0;

  for (const appointment of completedResult.rows || []) {
    const financialItems = normalizeFinancialItems(appointment.appointment_financial_items);
    const fallbackItems = normalizeFallbackItems(appointment);
    const items = financialItems.length > 0 ? financialItems : fallbackItems;
    const summary = financialItems.length > 0
      ? {
        total_gross_amount: roundMoney(appointment.appointment_financial_summary?.total_gross_amount),
        total_commission_amount: roundMoney(appointment.appointment_financial_summary?.total_commission_amount),
        total_company_net_amount: roundMoney(appointment.appointment_financial_summary?.total_company_net_amount),
      }
      : buildFallbackSummary(appointment, fallbackItems);

    gross = roundMoney(gross + summary.total_gross_amount);
    commissions = roundMoney(commissions + summary.total_commission_amount);
    companyNet = roundMoney(companyNet + summary.total_company_net_amount);

    const professionalId = appointment.professional_id ? String(appointment.professional_id) : '';
    const professionalName = cleanText(appointment.professional_name, 'Profissional');
    const currentProfessional = professionalMap.get(professionalId || professionalName) || {
      id: professionalId,
      name: professionalName,
      completed_count: 0,
      gross: 0,
      commissions: 0,
      company_net: 0,
    };

    currentProfessional.completed_count += 1;
    currentProfessional.gross = roundMoney(currentProfessional.gross + summary.total_gross_amount);
    currentProfessional.commissions = roundMoney(currentProfessional.commissions + summary.total_commission_amount);
    currentProfessional.company_net = roundMoney(currentProfessional.company_net + summary.total_company_net_amount);
    professionalMap.set(professionalId || professionalName, currentProfessional);

    for (const item of items) {
      if (item.item_type === 'service') {
        accumulateItem(serviceMap, item);
      } else if (item.item_type === 'product') {
        accumulateItem(productMap, item);
      }
    }
  }

  const statusCounts = Object.fromEntries((statusCountsResult.rows || []).map((row) => [row.status, Number(row.count) || 0]));
  const tomorrowSchedule = (tomorrowResult.rows || []).map((row) => ({
    appointment_id: row.appointment_id,
    time: formatTime(row.appointment_time),
    customer_name: cleanText(row.customer_name, 'Cliente'),
    service_name: cleanText(row.service_name, 'Serviço'),
    professional_name: cleanText(row.professional_name, 'Profissional'),
    status: cleanText(row.status),
  }));

  const completedCount = (completedResult.rows || []).length;

  return {
    date,
    timezone,
    company: normalizeCompany(company),
    summary: {
      completed_count: completedCount,
      cancelled_count: statusCounts.cancelled || 0,
      no_show_count: statusCounts.no_show || 0,
      scheduled_tomorrow_count: tomorrowSchedule.length,
    },
    finance: {
      gross,
      commissions,
      company_net: companyNet,
      average_ticket: completedCount > 0 ? roundMoney(gross / completedCount) : 0,
    },
    professionals: Array.from(professionalMap.values()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    services: sortRankedItems(Array.from(serviceMap.values())),
    products: sortRankedItems(Array.from(productMap.values())),
    tomorrowSchedule,
    alerts: [],
  };
};

module.exports = {
  TOMORROW_INCLUDED_STATUSES,
  COMPLETED_APPOINTMENTS_QUERY,
  STATUS_COUNTS_QUERY,
  TOMORROW_SCHEDULE_QUERY,
  buildDailyReport,
};
