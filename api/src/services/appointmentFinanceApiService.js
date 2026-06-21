const databaseRouter = require('../db/databaseRouter');
const { calculateAppointmentFinancials } = require('./financialCalculator');
const {
  normalizeAppointmentItemPayload,
  getProfessionalFinancialConfig,
  getCatalogCommission,
  buildAppointmentFinancialItems,
} = require('./appointmentFinancialService');

async function performRead(pool, query, params) {
  const isProdPool = !pool || pool === databaseRouter.getReadPool() || pool === databaseRouter.getWritePool() || pool.constructor.name === 'Pool';
  if (isProdPool) {
    return databaseRouter.queryRead(query, params);
  }
  return pool.query(query, params);
}

const appointmentWithFinancialsSelect = `
    SELECT
        a.*,
        p.name as professional_name,
        COALESCE(financial_items.items, '[]'::jsonb) as financial_items,
        COALESCE(financial_items.items, '[]'::jsonb) as appointment_financial_items,
        COALESCE(financial_items.summary, '{
            "total_gross_amount": 0,
            "total_commission_amount": 0,
            "total_company_net_amount": 0,
            "service_gross_amount": 0,
            "product_gross_amount": 0,
            "service_commission_amount": 0,
            "product_commission_amount": 0
        }'::jsonb) as financial_summary,
        COALESCE(financial_items.summary, '{
            "total_gross_amount": 0,
            "total_commission_amount": 0,
            "total_company_net_amount": 0,
            "service_gross_amount": 0,
            "product_gross_amount": 0,
            "service_commission_amount": 0,
            "product_commission_amount": 0
        }'::jsonb) as appointment_financial_summary
    FROM appointments a
    LEFT JOIN professionals p ON a.professional_id = p.id
    LEFT JOIN LATERAL (
        SELECT
            jsonb_agg(jsonb_build_object(
                'id', id,
                'item_type', item_type,
                'item_id', item_id,
                'description', description,
                'quantity', quantity,
                'unit_price', unit_price,
                'gross_amount', gross_amount,
                'commission_percent', commission_percent,
                'commission_amount', commission_amount,
                'company_net_amount', company_net_amount
            ) ORDER BY id) as items,
            jsonb_build_object(
                'total_gross_amount', COALESCE(SUM(gross_amount), 0),
                'total_commission_amount', COALESCE(SUM(commission_amount), 0),
                'total_company_net_amount', COALESCE(SUM(company_net_amount), 0),
                'service_gross_amount', COALESCE(SUM(CASE WHEN item_type = 'service' THEN gross_amount ELSE 0 END), 0),
                'product_gross_amount', COALESCE(SUM(CASE WHEN item_type = 'product' THEN gross_amount ELSE 0 END), 0),
                'service_commission_amount', COALESCE(SUM(CASE WHEN item_type = 'service' THEN commission_amount ELSE 0 END), 0),
                'product_commission_amount', COALESCE(SUM(CASE WHEN item_type = 'product' THEN commission_amount ELSE 0 END), 0)
            ) as summary
        FROM appointment_financial_items
        WHERE appointment_id = a.id
    ) financial_items ON true
`;

const insertAppointmentFinancialItems = async (client, appointmentId, items, companyId = null) => {
  if (!Array.isArray(items) || items.length === 0) return;
  const insertQuery = `
        INSERT INTO appointment_financial_items (
            appointment_id,
            professional_id,
        item_type,
        item_id,
        description,
        quantity,
        unit_price,
        gross_amount,
        commission_percent,
        commission_amount,
        company_net_amount,
        company_id,
        created_at,
        updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
    `;

  for (const item of items) {
    await client.query(insertQuery, [
      appointmentId,
      item.professional_id,
      item.item_type,
      item.item_id,
      item.description,
      item.quantity,
      item.unit_price,
      item.gross_amount,
      item.commission_percent,
      item.commission_amount,
      item.company_net_amount,
      companyId || item.company_id || null,
    ]);
  }
};

const fetchAppointmentWithFinancials = async (db, appointmentId, options = {}) => {
  const params = [appointmentId];
  let whereClause = 'WHERE a.id = $1';

  if (options.companyId) {
    params.push(options.companyId);
    whereClause += ` AND a.company_id = $${params.length}`;
  }

  const result = await db.query(`${appointmentWithFinancialsSelect} ${whereClause}`, params);
  return result.rows[0] || null;
};

const addAppointmentItem = async (client, appointmentId, rawPayload, companyId = null) => {
  const selectParams = [appointmentId];
  let selectQuery = 'SELECT id, company_id, service_id, service_name, price, items, total_price, professional_id FROM appointments WHERE id = $1';
  if (companyId) {
    selectParams.push(companyId);
    selectQuery += ` AND company_id = $${selectParams.length}`;
  }
  selectQuery += ' FOR UPDATE';

  const appRes = await client.query(selectQuery, selectParams);
  if (appRes.rowCount === 0) {
    const error = new Error('Appointment not found');
    error.code = 'APPOINTMENT_NOT_FOUND';
    throw error;
  }

  const appointment = appRes.rows[0];
  const itemPayload = normalizeAppointmentItemPayload(rawPayload, appointmentId, appointment.professional_id);

  const currentItems = Array.isArray(appointment.items) ? appointment.items : [];
  const storedItem = {
    name: itemPayload.description || itemPayload.item_id || 'Item',
    price: itemPayload.unit_price,
    item_type: itemPayload.item_type,
    item_id: itemPayload.item_id,
    description: itemPayload.description,
    quantity: itemPayload.quantity,
    added_at: new Date().toISOString(),
  };
  const updatedItems = [...currentItems, storedItem];
  const appointmentForRebuild = {
    ...appointment,
    items: updatedItems,
  };
  const financials = await buildAppointmentFinancialItems(client, appointmentForRebuild);
  const newTotalPrice = financials.total_gross_amount;
  const companyClause = appointment.company_id
    ? 'company_id = $4'
    : 'company_id IS NULL';

  await client.query(
    `UPDATE appointments SET items = $1, total_price = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3 AND ${companyClause}`,
    appointment.company_id
      ? [JSON.stringify(updatedItems), newTotalPrice, appointmentId, appointment.company_id]
      : [JSON.stringify(updatedItems), newTotalPrice, appointmentId]
  );

  if (appointment.professional_id) {
    await client.query(
      appointment.company_id
        ? 'DELETE FROM appointment_financial_items WHERE appointment_id = $1 AND company_id = $2'
        : 'DELETE FROM appointment_financial_items WHERE appointment_id = $1 AND company_id IS NULL',
      appointment.company_id ? [appointmentId, appointment.company_id] : [appointmentId]
    );
    await insertAppointmentFinancialItems(client, appointmentId, financials.items, appointment.company_id);
  }

  return fetchAppointmentWithFinancials(client, appointmentId, { companyId: companyId || appointment.company_id });
};

const completeAppointment = async (client, appointmentId, companyId = null) => {
  const selectParams = [appointmentId];
  let selectQuery = 'SELECT * FROM appointments WHERE id = $1';
  if (companyId) {
    selectParams.push(companyId);
    selectQuery += ` AND company_id = $${selectParams.length}`;
  }
  selectQuery += ' FOR UPDATE';

  const appointmentRes = await client.query(selectQuery, selectParams);
  if (appointmentRes.rowCount === 0) {
    const error = new Error('Appointment not found');
    error.code = 'APPOINTMENT_NOT_FOUND';
    throw error;
  }

  const appointment = appointmentRes.rows[0];
  const financials = await buildAppointmentFinancialItems(client, appointment);

  if (appointment.professional_id) {
    await client.query(
      appointment.company_id
        ? 'DELETE FROM appointment_financial_items WHERE appointment_id = $1 AND company_id = $2'
        : 'DELETE FROM appointment_financial_items WHERE appointment_id = $1 AND company_id IS NULL',
      appointment.company_id ? [appointmentId, appointment.company_id] : [appointmentId]
    );
    await insertAppointmentFinancialItems(client, appointmentId, financials.items, appointment.company_id || null);
  }

  const updateClause = appointment.company_id ? 'company_id = $4' : 'company_id IS NULL';
  await client.query(
    `UPDATE appointments SET status = $1, total_price = $2, finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $3 AND ${updateClause}`,
    appointment.company_id
      ? ['completed', financials.total_gross_amount, appointmentId, appointment.company_id || null]
      : ['completed', financials.total_gross_amount, appointmentId]
  );

  return {
    appointment: await fetchAppointmentWithFinancials(client, appointmentId, { companyId: companyId || appointment.company_id || null }),
    financials,
  };
};

const getFinanceStats = async (pool, filters = {}) => {
  const { startDate, endDate, professional_id } = filters;
  const companyId = filters.company_id || filters.companyId || null;
  let query = "WHERE a.status IN ('confirmed', 'completed')";
  const params = [];

  if (companyId) {
    params.push(companyId);
    query += ` AND a.company_id = $${params.length}`;
  }

  if (startDate && endDate) {
    params.push(startDate);
    query += ` AND a.appointment_date >= $${params.length}`;
    params.push(endDate);
    query += ` AND a.appointment_date <= $${params.length}`;
  }

  if (professional_id) {
    params.push(professional_id);
    query += ` AND a.professional_id = $${params.length}`;
  }

  const summaryQuery = `
            WITH filtered_appointments AS (
                SELECT
                    a.id,
                    a.professional_id,
                    COALESCE(NULLIF(a.professional_name, ''), p.name, 'Desconhecido') AS professional_name,
                    COALESCE(a.total_price, 0) AS total_price,
                    COALESCE(a.price, 0) AS service_price,
                    COALESCE(a.items, '[]'::jsonb) AS items
                FROM appointments a
                LEFT JOIN professionals p ON p.id = a.professional_id
                ${query}
            ),
            appointment_item_presence AS (
                SELECT DISTINCT appointment_id
                FROM appointment_financial_items
            ),
            financial_item_totals AS (
                SELECT
                    fa.id AS appointment_id,
                    COUNT(*) FILTER (WHERE afi.item_type = 'service') AS service_rows,
                    COUNT(*) FILTER (WHERE afi.item_type = 'product') AS product_rows,
                    COALESCE(SUM(afi.quantity) FILTER (WHERE afi.item_type = 'service'), 0) AS services_sold,
                    COALESCE(SUM(afi.quantity) FILTER (WHERE afi.item_type = 'product'), 0) AS products_sold,
                    COALESCE(SUM(afi.gross_amount), 0) AS gross_amount,
                    COALESCE(SUM(afi.commission_amount), 0) AS commission_amount,
                    COALESCE(SUM(afi.company_net_amount), 0) AS company_net_amount,
                    COALESCE(SUM(afi.gross_amount) FILTER (WHERE afi.item_type = 'service'), 0) AS service_sales,
                    COALESCE(SUM(afi.gross_amount) FILTER (WHERE afi.item_type = 'product'), 0) AS product_sales,
                    COALESCE(SUM(afi.commission_amount) FILTER (WHERE afi.item_type = 'service'), 0) AS service_commission_amount,
                    COALESCE(SUM(afi.commission_amount) FILTER (WHERE afi.item_type = 'product'), 0) AS product_commission_amount
                FROM filtered_appointments fa
                INNER JOIN appointment_financial_items afi ON afi.appointment_id = fa.id
                GROUP BY fa.id
            ),
            legacy_item_totals AS (
                SELECT
                    fa.id AS appointment_id,
                    1 AS service_rows,
                    CASE
                        WHEN jsonb_typeof(fa.items) = 'array' THEN jsonb_array_length(fa.items)
                        ELSE 0
                    END AS product_rows,
                    1 AS services_sold,
                    COALESCE((
                        SELECT SUM(
                            CASE
                                WHEN jsonb_typeof(item) = 'object' THEN COALESCE(NULLIF(item->>'quantity', '')::numeric, 1)
                                ELSE 1
                            END
                        )
                        FROM jsonb_array_elements(
                            CASE
                                WHEN jsonb_typeof(fa.items) = 'array' THEN fa.items
                                ELSE '[]'::jsonb
                            END
                        ) AS item
                    ), 0) AS products_sold,
                    COALESCE(NULLIF(fa.total_price, 0), fa.service_price, 0) AS gross_amount,
                    0::numeric AS commission_amount,
                    COALESCE(NULLIF(fa.total_price, 0), fa.service_price, 0) AS company_net_amount,
                    fa.service_price AS service_sales,
                    COALESCE((
                        SELECT SUM(COALESCE(NULLIF(item->>'price', '')::numeric, 0))
                        FROM jsonb_array_elements(
                            CASE
                                WHEN jsonb_typeof(fa.items) = 'array' THEN fa.items
                                ELSE '[]'::jsonb
                            END
                        ) AS item
                    ), GREATEST(COALESCE(NULLIF(fa.total_price, 0), fa.service_price, 0) - fa.service_price, 0)) AS product_sales,
                    0::numeric AS service_commission_amount,
                    0::numeric AS product_commission_amount
                FROM filtered_appointments fa
                LEFT JOIN appointment_item_presence aip ON aip.appointment_id = fa.id
                WHERE aip.appointment_id IS NULL
            ),
            appointment_totals AS (
                SELECT * FROM financial_item_totals
                UNION ALL
                SELECT * FROM legacy_item_totals
            ),
            professional_totals AS (
                SELECT
                    fa.professional_id,
                    MAX(fa.professional_name) AS professional_name,
                    COUNT(*) AS total_atendimentos,
                    COALESCE(SUM(at.services_sold), 0) AS services_sold,
                    COALESCE(SUM(at.products_sold), 0) AS products_sold,
                    COALESCE(SUM(at.gross_amount), 0) AS gross_amount,
                    COALESCE(SUM(at.commission_amount), 0) AS commission_amount,
                    COALESCE(SUM(at.company_net_amount), 0) AS company_net_amount
                FROM filtered_appointments fa
                INNER JOIN appointment_totals at ON at.appointment_id = fa.id
                GROUP BY fa.professional_id
            ),
            item_type_totals AS (
                SELECT
                    item_type,
                    COALESCE(SUM(gross_amount), 0) AS gross_amount,
                    COALESCE(SUM(commission_amount), 0) AS commission_amount,
                    COALESCE(SUM(company_net_amount), 0) AS company_net_amount,
                    COALESCE(SUM(quantity), 0) AS quantity_sold
                FROM (
                    SELECT
                        afi.item_type,
                        afi.gross_amount,
                        afi.commission_amount,
                        afi.company_net_amount,
                        afi.quantity
                    FROM filtered_appointments fa
                    INNER JOIN appointment_financial_items afi ON afi.appointment_id = fa.id

                    UNION ALL

                    SELECT
                        'service'::varchar AS item_type,
                        fa.service_price AS gross_amount,
                        0::numeric AS commission_amount,
                        fa.service_price AS company_net_amount,
                        1::numeric AS quantity
                    FROM filtered_appointments fa
                    LEFT JOIN appointment_item_presence aip ON aip.appointment_id = fa.id
                    WHERE aip.appointment_id IS NULL

                    UNION ALL

                    SELECT
                        'product'::varchar AS item_type,
                        COALESCE(NULLIF(item->>'price', '')::numeric, 0) AS gross_amount,
                        0::numeric AS commission_amount,
                        COALESCE(NULLIF(item->>'price', '')::numeric, 0) AS company_net_amount,
                        COALESCE(NULLIF(item->>'quantity', '')::numeric, 1) AS quantity
                    FROM filtered_appointments fa
                    LEFT JOIN appointment_item_presence aip ON aip.appointment_id = fa.id
                    CROSS JOIN LATERAL jsonb_array_elements(
                        CASE
                            WHEN jsonb_typeof(fa.items) = 'array' THEN fa.items
                            ELSE '[]'::jsonb
                        END
                    ) AS item
                    WHERE aip.appointment_id IS NULL
                ) item_type_source
                GROUP BY item_type
            )
            SELECT jsonb_build_object(
                'total_atendimentos', COALESCE((SELECT SUM(total_atendimentos) FROM professional_totals), 0),
                'faturamento_bruto', COALESCE((SELECT SUM(gross_amount) FROM professional_totals), 0),
                'comissao_total_pagar', COALESCE((SELECT SUM(commission_amount) FROM professional_totals), 0),
                'receita_liquida_empresa', COALESCE((SELECT SUM(company_net_amount) FROM professional_totals), 0),
                'vendas_servicos', COALESCE((SELECT SUM(service_sales) FROM appointment_totals), 0),
                'vendas_produtos', COALESCE((SELECT SUM(product_sales) FROM appointment_totals), 0),
                'ticket_medio', COALESCE((
                    SELECT
                        CASE
                            WHEN SUM(total_atendimentos) > 0 THEN ROUND(SUM(gross_amount) / SUM(total_atendimentos), 2)
                            ELSE 0
                        END
                    FROM professional_totals
                ), 0)
            ) AS summary,
            COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'professional_id', professional_id,
                    'professional_name', professional_name,
                    'commission_amount', commission_amount
                ) ORDER BY professional_name)
                FROM professional_totals
            ), '[]'::jsonb) AS commission_by_professional,
            COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'item_type', item_type,
                    'gross_amount', gross_amount,
                    'commission_amount', commission_amount,
                    'company_net_amount', company_net_amount,
                    'quantity_sold', quantity_sold
                ) ORDER BY item_type)
                FROM item_type_totals
            ), '[]'::jsonb) AS commission_by_item_type
        `;

  const byProfessionalQuery = `
            WITH filtered_appointments AS (
                SELECT
                    a.id,
                    a.professional_id,
                    COALESCE(NULLIF(a.professional_name, ''), p.name, 'Desconhecido') AS professional_name,
                    COALESCE(a.total_price, 0) AS total_price,
                    COALESCE(a.price, 0) AS service_price,
                    COALESCE(a.items, '[]'::jsonb) AS items
                FROM appointments a
                LEFT JOIN professionals p ON p.id = a.professional_id
                ${query}
            ),
            appointment_item_presence AS (
                SELECT DISTINCT appointment_id
                FROM appointment_financial_items
            ),
            appointment_totals AS (
                SELECT
                    fa.id AS appointment_id,
                    fa.professional_id,
                    fa.professional_name,
                    COALESCE(SUM(afi.quantity) FILTER (WHERE afi.item_type = 'service'), 0) AS services_sold,
                    COALESCE(SUM(afi.quantity) FILTER (WHERE afi.item_type = 'product'), 0) AS products_sold,
                    COALESCE(SUM(afi.gross_amount), 0) AS gross_amount,
                    COALESCE(SUM(afi.commission_amount), 0) AS commission_amount,
                    COALESCE(SUM(afi.company_net_amount), 0) AS company_net_amount
                FROM filtered_appointments fa
                INNER JOIN appointment_financial_items afi ON afi.appointment_id = fa.id
                GROUP BY fa.id, fa.professional_id, fa.professional_name

                UNION ALL

                SELECT
                    fa.id AS appointment_id,
                    fa.professional_id,
                    fa.professional_name,
                    1 AS services_sold,
                    COALESCE((
                        SELECT SUM(
                            CASE
                                WHEN jsonb_typeof(item) = 'object' THEN COALESCE(NULLIF(item->>'quantity', '')::numeric, 1)
                                ELSE 1
                            END
                        )
                        FROM jsonb_array_elements(
                            CASE
                                WHEN jsonb_typeof(fa.items) = 'array' THEN fa.items
                                ELSE '[]'::jsonb
                            END
                        ) AS item
                    ), 0) AS products_sold,
                    COALESCE(NULLIF(fa.total_price, 0), fa.service_price, 0) AS gross_amount,
                    0::numeric AS commission_amount,
                    COALESCE(NULLIF(fa.total_price, 0), fa.service_price, 0) AS company_net_amount
                FROM filtered_appointments fa
                LEFT JOIN appointment_item_presence aip ON aip.appointment_id = fa.id
                WHERE aip.appointment_id IS NULL
            )
            SELECT
                professional_id,
                professional_name,
                COUNT(*) AS total_atendimentos,
                COALESCE(SUM(services_sold), 0) AS services_sold,
                COALESCE(SUM(products_sold), 0) AS products_sold,
                COALESCE(SUM(gross_amount), 0) AS faturamento_bruto,
                COALESCE(SUM(commission_amount), 0) AS comissao_total_pagar,
                COALESCE(SUM(company_net_amount), 0) AS receita_liquida_empresa,
                CASE
                    WHEN COUNT(*) > 0 THEN ROUND(SUM(gross_amount) / COUNT(*), 2)
                    ELSE 0
                END AS ticket_medio
            FROM appointment_totals
            GROUP BY professional_id, professional_name
            ORDER BY professional_name
        `;

  const summaryResult = await performRead(pool, summaryQuery, params);
  const byProfessionalResult = await performRead(pool, byProfessionalQuery, params);
  const payload = summaryResult.rows[0] || {};

  return {
    summary: payload.summary || {},
    by_professional: byProfessionalResult.rows,
    commission_by_professional: payload.commission_by_professional || [],
    commission_by_item_type: payload.commission_by_item_type || [],
  };
};

const getProfessionalFinanceSnapshot = async (pool, filters = {}) => {
  const { professionalId, startDate, endDate } = filters;
  const companyId = filters.company_id || filters.companyId || null;
  if (!professionalId) {
    throw new Error('professionalId is required');
  }

  const params = [professionalId];
  let query = `WHERE a.status = 'completed' AND a.professional_id = $1`;

  if (startDate && endDate) {
    params.push(startDate);
    query += ` AND a.appointment_date >= $${params.length}`;
    params.push(endDate);
    query += ` AND a.appointment_date <= $${params.length}`;
  }

  if (companyId) {
    params.push(companyId);
    query += ` AND a.company_id = $${params.length}`;
  }

  const summaryQuery = `
        WITH filtered_appointments AS (
            SELECT
                a.id,
                a.professional_id,
                COALESCE(NULLIF(a.professional_name, ''), p.name, 'Desconhecido') AS professional_name,
                COALESCE(NULLIF(a.service_name, ''), 'Serviço') AS service_name,
                COALESCE(a.total_price, 0) AS total_price,
                COALESCE(a.price, 0) AS service_price,
                COALESCE(a.items, '[]'::jsonb) AS items
            FROM appointments a
            LEFT JOIN professionals p ON p.id = a.professional_id
            ${query}
        ),
        appointment_item_presence AS (
            SELECT DISTINCT appointment_id
            FROM appointment_financial_items
        ),
        appointment_totals AS (
            SELECT
                fa.id AS appointment_id,
                MAX(fa.professional_name) AS professional_name,
                COALESCE(SUM(afi.gross_amount), 0) AS gross_amount,
                COALESCE(SUM(afi.commission_amount), 0) AS commission_amount
            FROM filtered_appointments fa
            INNER JOIN appointment_financial_items afi ON afi.appointment_id = fa.id
            GROUP BY fa.id

            UNION ALL

            SELECT
                fa.id AS appointment_id,
                MAX(fa.professional_name) AS professional_name,
                COALESCE(NULLIF(fa.total_price, 0), fa.service_price, 0) AS gross_amount,
                0::numeric AS commission_amount
            FROM filtered_appointments fa
            LEFT JOIN appointment_item_presence aip ON aip.appointment_id = fa.id
            WHERE aip.appointment_id IS NULL
            GROUP BY fa.id, fa.total_price, fa.service_price
        ),
        service_totals AS (
            SELECT
                COALESCE(NULLIF(afi.description, ''), fa.service_name, 'Serviço') AS service_name,
                COALESCE(SUM(afi.quantity), 0) AS quantity_sold
            FROM filtered_appointments fa
            INNER JOIN appointment_financial_items afi
                ON afi.appointment_id = fa.id
               AND afi.item_type = 'service'
            GROUP BY COALESCE(NULLIF(afi.description, ''), fa.service_name, 'Serviço')

            UNION ALL

            SELECT
                fa.service_name,
                COUNT(*)::numeric AS quantity_sold
            FROM filtered_appointments fa
            LEFT JOIN appointment_item_presence aip ON aip.appointment_id = fa.id
            WHERE aip.appointment_id IS NULL
            GROUP BY fa.service_name
        ),
        merged_service_totals AS (
            SELECT
                service_name,
                COALESCE(SUM(quantity_sold), 0) AS quantity_sold
            FROM service_totals
            GROUP BY service_name
        )
        SELECT
            jsonb_build_object(
                'professional_id', $1::text,
                'professional_name', COALESCE(MAX(appointment_totals.professional_name), 'Profissional'),
                'total_atendimentos', COUNT(*),
                'valor_bruto', COALESCE(SUM(appointment_totals.gross_amount), 0),
                'comissao', COALESCE(SUM(appointment_totals.commission_amount), 0),
                'liquido', COALESCE(SUM(appointment_totals.commission_amount), 0),
                'ticket_medio', CASE
                    WHEN COUNT(*) > 0 THEN ROUND(COALESCE(SUM(appointment_totals.gross_amount), 0) / COUNT(*), 2)
                    ELSE 0
                END
            ) AS summary,
            COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'service_name', service_name,
                    'quantity', quantity_sold
                ) ORDER BY quantity_sold DESC, service_name ASC)
                FROM merged_service_totals
            ), '[]'::jsonb) AS services
        FROM appointment_totals
    `;

  const result = await performRead(pool, summaryQuery, params);
  const row = result.rows[0] || {};

  return {
    summary: row.summary || {
      professional_id: professionalId,
      professional_name: 'Profissional',
      total_atendimentos: 0,
      valor_bruto: 0,
      comissao: 0,
      liquido: 0,
      ticket_medio: 0,
    },
    services: row.services || [],
  };
};

module.exports = {
  appointmentWithFinancialsSelect,
  insertAppointmentFinancialItems,
  fetchAppointmentWithFinancials,
  addAppointmentItem,
  completeAppointment,
  getFinanceStats,
  getProfessionalFinanceSnapshot,
};
