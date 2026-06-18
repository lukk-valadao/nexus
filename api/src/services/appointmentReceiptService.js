const crypto = require('node:crypto');
const { buildSettingsService } = require('./settingsService');

const EMPTY_FINANCIAL_SUMMARY = {
  total_gross_amount: 0,
  total_commission_amount: 0,
  total_company_net_amount: 0,
  service_gross_amount: 0,
  product_gross_amount: 0,
  service_commission_amount: 0,
  product_commission_amount: 0,
};

const APPOINTMENT_RECEIPT_SELECT = `
    SELECT
        a.*,
        a.professional_name AS appointment_professional_name,
        p.name AS professional_join_name,
        COALESCE(financial_items.items, '[]'::jsonb) AS appointment_financial_items,
        COALESCE(financial_items.summary, '{
            "total_gross_amount": 0,
            "total_commission_amount": 0,
            "total_company_net_amount": 0,
            "service_gross_amount": 0,
            "product_gross_amount": 0,
            "service_commission_amount": 0,
            "product_commission_amount": 0
        }'::jsonb) AS appointment_financial_summary
    FROM appointments a
    LEFT JOIN professionals p ON p.id = a.professional_id
    LEFT JOIN LATERAL (
        SELECT
            jsonb_agg(jsonb_build_object(
                'description', description,
                'quantity', quantity,
                'unit_price', unit_price,
                'gross_amount', gross_amount
            ) ORDER BY id) AS items,
            jsonb_build_object(
                'total_gross_amount', COALESCE(SUM(gross_amount), 0),
                'total_commission_amount', COALESCE(SUM(commission_amount), 0),
                'total_company_net_amount', COALESCE(SUM(company_net_amount), 0),
                'service_gross_amount', COALESCE(SUM(CASE WHEN item_type = 'service' THEN gross_amount ELSE 0 END), 0),
                'product_gross_amount', COALESCE(SUM(CASE WHEN item_type = 'product' THEN gross_amount ELSE 0 END), 0),
                'service_commission_amount', COALESCE(SUM(CASE WHEN item_type = 'service' THEN commission_amount ELSE 0 END), 0),
                'product_commission_amount', COALESCE(SUM(CASE WHEN item_type = 'product' THEN commission_amount ELSE 0 END), 0)
            ) AS summary
        FROM appointment_financial_items
        WHERE appointment_id = a.id
    ) financial_items ON true
    WHERE a.id = $1
`;

const toNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const cleanText = (value) => String(value || '').trim();

const formatDate = (value) => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const asString = String(value);
  if (asString.includes('T')) return asString.slice(0, 10);
  return asString.slice(0, 10);
};

const formatTime = (value) => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(11, 16);
  return String(value).slice(0, 5);
};

const formatTimestamp = (value) => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString();
  return String(value);
};

const generateReceiptNumber = (appointmentId, finishedAt, appointmentDate) => {
  const datePart = formatDate(finishedAt || appointmentDate).replace(/-/g, '') || '00000000';
  const hash = crypto
    .createHash('sha1')
    .update(`${appointmentId}:${formatTimestamp(finishedAt)}:${formatDate(appointmentDate)}`)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();

  return `REC-${datePart}-${hash}`;
};

const normalizeFinancialItems = (items) => {
  if (!Array.isArray(items)) return [];

  return items.map((item) => {
    const quantity = toNumber(item.quantity || 1) || 1;
    const unitPrice = toNumber(item.unit_price);
    const grossAmount = toNumber(item.gross_amount || (quantity * unitPrice));

    return {
      description: String(item.description || item.name || item.item_id || 'Item').trim(),
      quantity,
      unit_price: unitPrice,
      gross_amount: grossAmount,
    };
  });
};

const normalizeAppointmentFallbackItems = (appointment) => {
  const items = [];

  if (appointment.service_name || appointment.price !== undefined) {
    items.push({
      description: String(appointment.service_name || 'Serviço').trim(),
      quantity: 1,
      unit_price: toNumber(appointment.price),
      gross_amount: toNumber(appointment.price),
    });
  }

  if (Array.isArray(appointment.items)) {
    for (const item of appointment.items) {
      const quantity = toNumber(item.quantity || 1) || 1;
      const unitPrice = toNumber(item.unit_price ?? item.price);
      items.push({
        description: String(item.description || item.name || item.item_id || 'Item').trim(),
        quantity,
        unit_price: unitPrice,
        gross_amount: toNumber(item.gross_amount || (quantity * unitPrice)),
      });
    }
  }

  return items;
};

const sumGross = (items) => items.reduce((acc, item) => acc + toNumber(item.gross_amount), 0);

const pickFirstValue = (...values) => {
  for (const value of values) {
    const normalized = cleanText(value);
    if (normalized) return normalized;
  }
  return '';
};

const resolveBusinessInfo = async (db, options = {}) => {
  const settingsService = options.settingsService || buildSettingsService(db);
  const settings = await settingsService.loadAll({
    companyId: options.companyId || null,
    allowGlobalFallback: options.allowGlobalFallback !== false,
  });
  const candidates = [
    settings.configs?.company?.empresa,
    settings.configs?.company?.principal,
  ];

  for (const value of candidates) {
    if (!value || typeof value !== 'object') continue;
    const name = pickFirstValue(value?.nome, value?.name, value?.razao_social);
    const phone = pickFirstValue(value?.telefone_atendimento, value?.phone, value?.telefone);
    const address = pickFirstValue(value?.endereco_completo, value?.address, value?.endereco);
    const email = pickFirstValue(value?.email);
    const instagram = pickFirstValue(value?.instagram);

    if (name || phone || address || email || instagram) {
      return {
        name: name || 'Barbearia',
        phone,
        address,
        email,
        instagram,
      };
    }
  }

  return {
    name: 'Barbearia',
    phone: '',
    address: '',
    email: '',
    instagram: '',
  };
};

const resolveBusinessName = async (db, options = {}) => {
  const business = await resolveBusinessInfo(db, options);
  return business.name;
};

const buildAppointmentReceipt = async (db, appointmentId, options = {}) => {
  const params = [appointmentId];
  let appointmentQuery = APPOINTMENT_RECEIPT_SELECT;
  if (options.companyId) {
    appointmentQuery = `${APPOINTMENT_RECEIPT_SELECT.trim().replace(/;$/, '')} AND a.company_id = $2`;
    params.push(options.companyId);
  }

  const appointmentResult = await db.query(appointmentQuery, params);
  if (appointmentResult.rowCount === 0) {
    const error = new Error('Appointment not found');
    error.code = 'APPOINTMENT_NOT_FOUND';
    throw error;
  }

  const appointment = appointmentResult.rows[0];
  if (appointment.status !== 'completed') {
    const error = new Error('Receipt available only for completed appointments');
    error.code = 'APPOINTMENT_NOT_COMPLETED';
    throw error;
  }

  const business = await resolveBusinessInfo(db, options);
  const financialItems = normalizeFinancialItems(appointment.appointment_financial_items);
  const fallbackItems = normalizeAppointmentFallbackItems(appointment);
  const items = financialItems.length > 0 ? financialItems : fallbackItems;

  const summaryGross = toNumber(appointment.appointment_financial_summary?.total_gross_amount);
  const gross = financialItems.length > 0
    ? (summaryGross || sumGross(items))
    : (toNumber(appointment.total_price) || sumGross(items));

  const discount = 0;
  const net = gross - discount;

  return {
    appointment_id: appointment.id,
    receipt_number: generateReceiptNumber(appointment.id, appointment.finished_at, appointment.appointment_date),
    receipt_type: 'operational_service_receipt',
    business_name: business.name,
    business,
    title: 'COMPROVANTE DE ATENDIMENTO',
    customer: {
      name: cleanText(appointment.customer_name || 'Cliente'),
      phone: cleanText(appointment.customer_phone),
    },
    professional: {
      name: cleanText(appointment.professional_join_name || appointment.appointment_professional_name || 'Profissional'),
    },
    appointment: {
      date: formatDate(appointment.appointment_date),
      time: formatTime(appointment.appointment_time),
      finished_at: formatTimestamp(appointment.finished_at),
    },
    items,
    totals: {
      gross,
      discount,
      net,
    },
    metadata: {
      is_fiscal: false,
      source: financialItems.length > 0 ? 'appointment_financial_items' : 'appointments',
    },
  };
};

module.exports = {
  APPOINTMENT_RECEIPT_SELECT,
  buildAppointmentReceipt,
  generateReceiptNumber,
  normalizeFinancialItems,
  normalizeAppointmentFallbackItems,
  resolveBusinessInfo,
  resolveBusinessName,
};
