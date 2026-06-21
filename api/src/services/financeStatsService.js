const redisCacheService = require('./redisCacheService');
const metricsRepository = require('./metricsRepository');
const appointmentFinanceApiService = require('./appointmentFinanceApiService');

const DEFAULT_TIMEZONE = 'America/Sao_Paulo';

function getLastNDates(n) {
  const dates = [];
  const now = new Date();
  for (let i = 0; i < n; i++) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const dateStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: DEFAULT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
    dates.push(dateStr);
  }
  return dates;
}

function aggregateFromMetricsRows(rows, professional_id = null) {
  const summary = {
    total_atendimentos: 0,
    faturamento_bruto: 0,
    comissao_total_pagar: 0,
    receita_liquida_empresa: 0,
    vendas_servicos: 0,
    vendas_produtos: 0,
    ticket_medio: 0
  };

  const professionalsMap = new Map();
  const servicesMap = new Map();

  for (const row of rows) {
    const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
    if (!data) continue;

    const financials = data.financials || {};
    const topProfessionals = data.top_professionals || [];
    const topServices = data.top_services || [];

    // Filter topProfessionals if professional_id is provided
    const filteredProfessionals = professional_id 
      ? topProfessionals.filter(p => (p.id === professional_id || p.professional_id === professional_id))
      : topProfessionals;

    if (filteredProfessionals.length === 0 && professional_id) {
      continue;
    }

    if (professional_id) {
      for (const p of filteredProfessionals) {
        summary.faturamento_bruto += Number(p.revenue || p.faturamento_bruto || 0);
        summary.comissao_total_pagar += Number(p.commission || p.comissao_total_pagar || 0);
        summary.receita_liquida_empresa += Number(p.net || p.receita_liquida_empresa || 0);
      }
    } else {
      summary.faturamento_bruto += Number(financials.gross_revenue || financials.gross_amount || 0);
      summary.comissao_total_pagar += Number(financials.commissions || financials.commission_amount || 0);
      summary.receita_liquida_empresa += Number(financials.net_revenue || financials.company_net_amount || 0);
    }

    for (const p of filteredProfessionals) {
      const pId = p.id || p.professional_id || 'unassigned';
      const pName = p.name || p.professional_name || 'Desconhecido';
      
      if (!professionalsMap.has(pId)) {
        professionalsMap.set(pId, {
          professional_id: pId,
          professional_name: pName,
          total_atendimentos: 0,
          services_sold: 0,
          products_sold: 0,
          faturamento_bruto: 0,
          comissao_total_pagar: 0,
          receita_liquida_empresa: 0,
          ticket_medio: 0
        });
      }
      
      const existing = professionalsMap.get(pId);
      existing.total_atendimentos += Number(p.quantity || p.total_atendimentos || 0);
      existing.services_sold += Number(p.quantity || p.total_atendimentos || 0);
      existing.faturamento_bruto += Number(p.revenue || p.faturamento_bruto || 0);
      existing.comissao_total_pagar += Number(p.commission || p.comissao_total_pagar || 0);
      existing.receita_liquida_empresa += Number(p.net || p.receita_liquida_empresa || 0);
    }

    if (!professional_id) {
      for (const s of topServices) {
        const sName = s.name || s.service_name || 'Serviço';
        if (!servicesMap.has(sName)) {
          servicesMap.set(sName, {
            gross_amount: 0,
            quantity_sold: 0,
          });
        }
        const existing = servicesMap.get(sName);
        existing.gross_amount += Number(s.revenue || s.gross_amount || 0);
        existing.quantity_sold += Number(s.quantity || s.quantity_sold || 0);
      }
    }
  }

  for (const [_, p] of professionalsMap) {
    summary.total_atendimentos += p.total_atendimentos;
    p.ticket_medio = p.total_atendimentos > 0 ? Number((p.faturamento_bruto / p.total_atendimentos).toFixed(2)) : 0;
    p.faturamento_bruto = Number(p.faturamento_bruto.toFixed(2));
    p.comissao_total_pagar = Number(p.comissao_total_pagar.toFixed(2));
    p.receita_liquida_empresa = Number(p.receita_liquida_empresa.toFixed(2));
  }

  let totalServiceRevenue = 0;
  let totalServiceQuantity = 0;
  if (professional_id) {
    totalServiceRevenue = summary.faturamento_bruto;
    totalServiceQuantity = summary.total_atendimentos;
  } else {
    for (const [_, s] of servicesMap) {
      totalServiceRevenue += s.gross_amount;
      totalServiceQuantity += s.quantity_sold;
    }
  }

  summary.vendas_servicos = Number(totalServiceRevenue.toFixed(2));
  summary.vendas_produtos = Number(Math.max(0, summary.faturamento_bruto - summary.vendas_servicos).toFixed(2));
  summary.ticket_medio = summary.total_atendimentos > 0 ? Number((summary.faturamento_bruto / summary.total_atendimentos).toFixed(2)) : 0;

  summary.faturamento_bruto = Number(summary.faturamento_bruto.toFixed(2));
  summary.comissao_total_pagar = Number(summary.comissao_total_pagar.toFixed(2));
  summary.receita_liquida_empresa = Number(summary.receita_liquida_empresa.toFixed(2));

  const by_professional = Array.from(professionalsMap.values());
  by_professional.sort((a, b) => a.professional_name.localeCompare(b.professional_name));

  const commission_by_professional = by_professional.map(p => ({
    professional_id: p.professional_id,
    professional_name: p.professional_name,
    commission_amount: p.comissao_total_pagar
  }));

  const commission_by_item_type = [
    {
      item_type: 'service',
      gross_amount: summary.vendas_servicos,
      commission_amount: summary.comissao_total_pagar,
      company_net_amount: Number((summary.vendas_servicos - summary.comissao_total_pagar).toFixed(2)),
      quantity_sold: totalServiceQuantity
    },
    {
      item_type: 'product',
      gross_amount: summary.vendas_produtos,
      commission_amount: 0,
      company_net_amount: summary.vendas_produtos,
      quantity_sold: 0
    }
  ];

  return {
    summary,
    by_professional,
    commission_by_professional,
    commission_by_item_type
  };
}

async function getFinanceRange(pool, { companyId, startDate, endDate, professional_id = null, requestId = null, logger = console, redis = null }) {
  const isSingleDay = startDate === endDate && !professional_id;
  let key;
  let ttlType;

  if (isSingleDay) {
    key = redisCacheService.buildFinanceDailyKey(companyId, startDate);
    ttlType = 'daily';
  } else {
    const crypto = require('crypto');
    const hash = crypto.createHash('md5').update(JSON.stringify({ startDate, endDate, professional_id })).digest('hex');
    key = redisCacheService.buildFinanceRangeKey(companyId, hash);
    ttlType = 'range';
  }

  // 1. Redis Cache lookup
  const cached = await redisCacheService.getJson(key, { requestId, logger, redis });
  if (cached !== null) {
    logger.info(`[FINANCE_CACHE_HIT] key=${key} companyId=${companyId} requestId=${requestId}`);
    return cached;
  }

  logger.info(`[FINANCE_CACHE_MISS] key=${key} companyId=${companyId} requestId=${requestId}`);

  // 2. Rebuild Awareness
  const rebuilding = await redisCacheService.isRebuilding(key, { requestId, logger, redis });
  if (rebuilding) {
    logger.info(`[FINANCE_CACHE_REBUILD] key=${key} companyId=${companyId} requestId=${requestId}`);
    const rows = await metricsRepository.findMetricsRange(pool, { companyId, startDate, endDate });
    return aggregateFromMetricsRows(rows, professional_id);
  }

  // 3. company_operational_metrics lookup
  const rows = await metricsRepository.findMetricsRange(pool, { companyId, startDate, endDate });
  if (rows && rows.length > 0) {
    logger.info(`[FINANCE_CACHE_POPULATE] key=${key} companyId=${companyId} requestId=${requestId}`);
    const aggregated = aggregateFromMetricsRows(rows, professional_id);
    const ttl = redisCacheService.resolveFinanceTTL(ttlType);
    await redisCacheService.setJson(key, aggregated, ttl, { requestId, logger, redis });
    return aggregated;
  }

  // 4. PostgreSQL raw tables fallback
  logger.info(`[FINANCE_POSTGRES_FALLBACK] key=${key} companyId=${companyId} requestId=${requestId}`);
  const rawStats = await appointmentFinanceApiService.getFinanceStats(pool, {
    companyId,
    startDate,
    endDate,
    professional_id,
  });

  const ttl = redisCacheService.resolveFinanceTTL(ttlType);
  await redisCacheService.setJson(key, rawStats, ttl, { requestId, logger, redis });
  
  return rawStats;
}

async function getFinanceSummary(pool, { companyId, limit = 30, requestId = null, logger = console, redis = null }) {
  const key = redisCacheService.buildFinanceSummaryKey(companyId);
  const ttlType = 'summary';

  // 1. Redis Cache lookup
  const cached = await redisCacheService.getJson(key, { requestId, logger, redis });
  if (cached !== null) {
    logger.info(`[FINANCE_CACHE_HIT] key=${key} companyId=${companyId} requestId=${requestId}`);
    return cached;
  }

  logger.info(`[FINANCE_CACHE_MISS] key=${key} companyId=${companyId} requestId=${requestId}`);

  const dates = getLastNDates(limit);
  const endDate = dates[0];
  const startDate = dates[dates.length - 1];

  // 2. Rebuild Awareness
  const rebuilding = await redisCacheService.isRebuilding(key, { requestId, logger, redis });
  if (rebuilding) {
    logger.info(`[FINANCE_CACHE_REBUILD] key=${key} companyId=${companyId} requestId=${requestId}`);
    const rows = await metricsRepository.findMetricsRange(pool, { companyId, startDate, endDate });
    return aggregateFromMetricsRows(rows);
  }

  // 3. company_operational_metrics lookup
  const rows = await metricsRepository.findMetricsRange(pool, { companyId, startDate, endDate });
  if (rows && rows.length > 0) {
    logger.info(`[FINANCE_CACHE_POPULATE] key=${key} companyId=${companyId} requestId=${requestId}`);
    const aggregated = aggregateFromMetricsRows(rows);
    const ttl = redisCacheService.resolveFinanceTTL(ttlType);
    await redisCacheService.setJson(key, aggregated, ttl, { requestId, logger, redis });
    return aggregated;
  }

  // 4. PostgreSQL raw tables fallback
  logger.info(`[FINANCE_POSTGRES_FALLBACK] key=${key} companyId=${companyId} requestId=${requestId}`);
  const rawStats = await appointmentFinanceApiService.getFinanceStats(pool, {
    companyId,
    startDate,
    endDate,
  });

  const ttl = redisCacheService.resolveFinanceTTL(ttlType);
  await redisCacheService.setJson(key, rawStats, ttl, { requestId, logger, redis });

  return rawStats;
}

async function getFinanceStats(pool, filters = {}, options = {}) {
  const companyId = filters.companyId || filters.company_id;
  if (!companyId) {
    throw new Error('companyId/company_id is required');
  }

  const { startDate, endDate, professional_id } = filters;
  const requestId = filters.requestId || options.requestId || null;
  const logger = filters.logger || options.logger || console;
  const redis = filters.redis || options.redis || null;

  if (startDate && endDate) {
    return getFinanceRange(pool, {
      companyId,
      startDate,
      endDate,
      professional_id,
      requestId,
      logger,
      redis,
    });
  } else {
    return getFinanceSummary(pool, {
      companyId,
      requestId,
      logger,
      redis,
    });
  }
}

module.exports = {
  getFinanceStats,
  getFinanceRange,
  getFinanceSummary,
  aggregateFromMetricsRows,
};
