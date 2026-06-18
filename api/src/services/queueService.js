const OPERATIONAL_STATUS_WEIGHTS = {
  scheduled: 1,
  confirmed: 1,
  waiting: 2,
  calling: 2,
  in_progress: 3,
};

const OPERATIONAL_STATUSES = Object.keys(OPERATIONAL_STATUS_WEIGHTS);

async function getActiveProfessionals(client, companyId = null) {
  if (!companyId) return [];

  const profsRes = await client.query(
    'SELECT id, name FROM professionals WHERE active = true AND company_id = $1 ORDER BY name ASC',
    [companyId]
  );

  return profsRes.rows.map((row) => ({ id: row.id, name: row.name }));
}

async function getQueueCycleState(client, companyId = null, options = {}) {
  const { forUpdate = false } = options;
  const metaQuery = `SELECT current_round FROM tanto_faz_meta WHERE id = 1${forUpdate ? ' FOR UPDATE' : ''}`;
  const metaRes = await client.query(metaQuery);
  const currentRound = metaRes.rowCount > 0 ? Number(metaRes.rows[0].current_round) : 1;

  const active = await getActiveProfessionals(client, companyId);
  if (active.length === 0) {
    return {
      currentRound,
      effectiveRound: currentRound,
      active: [],
      assignedIds: new Set(),
      assignedInRound: [],
      available: [],
      cyclePool: [],
      roundWrapped: false,
    };
  }

  if (!companyId) {
    return {
      currentRound,
      effectiveRound: currentRound,
      active: [],
      assignedIds: new Set(),
      assignedInRound: [],
      available: [],
      cyclePool: [],
      roundWrapped: false,
    };
  }

  const assignedRes = await client.query(
    'SELECT professional_id FROM tanto_faz_assignments WHERE round = $1 AND company_id = $2',
    [currentRound, companyId]
  );

  const assignedInRound = assignedRes.rows.map((row) => row.professional_id);
  const assignedIds = new Set(assignedInRound);
  const available = active.filter((professional) => !assignedIds.has(professional.id));
  const roundWrapped = available.length === 0;
  const cyclePool = roundWrapped ? active.slice() : available;

  return {
    currentRound,
    effectiveRound: roundWrapped ? currentRound + 1 : currentRound,
    active,
    assignedIds,
    assignedInRound,
    available,
    cyclePool,
    roundWrapped,
  };
}

async function getOperationalLoadMap(client, appointmentDate, companyId = null) {
  if (!appointmentDate) return new Map();

  if (!companyId) return new Map();
  const params = [appointmentDate, OPERATIONAL_STATUSES, companyId];

  const loadRes = await client.query(
    `
      SELECT
        a.professional_id,
        a.status,
        COUNT(*)::int AS count
      FROM appointments a
      INNER JOIN professionals p ON p.id = a.professional_id
      WHERE a.appointment_date = $1
        AND a.professional_id IS NOT NULL
        AND a.status = ANY($2)
        AND p.company_id = $3
      GROUP BY a.professional_id, a.status
    `,
    params
  );

  const loadMap = new Map();

  for (const row of loadRes.rows) {
    if (!loadMap.has(row.professional_id)) {
      loadMap.set(row.professional_id, {
        total: 0,
        weighted: 0,
        counts: {},
        hasInProgress: false,
      });
    }

    const count = Number(row.count) || 0;
    const status = row.status;
    const entry = loadMap.get(row.professional_id);
    entry.total += count;
    entry.weighted += (OPERATIONAL_STATUS_WEIGHTS[status] || 0) * count;
    entry.counts[status] = count;
    if (status === 'in_progress' && count > 0) {
      entry.hasInProgress = true;
    }
  }

  return loadMap;
}

function buildProfessionalLoadRows(professionals, loadMap, assignedIds, rodizioOrder) {
  return professionals.map((professional) => {
    const loadEntry = loadMap.get(professional.id) || {};
    return {
      id: professional.id,
      name: professional.name,
      weighted_load: Number(loadEntry.weighted) || 0,
      active_appointments: Number(loadEntry.total) || 0,
      has_in_progress: Boolean(loadEntry.hasInProgress),
      counts: {
        scheduled: Number(loadEntry.counts?.scheduled) || 0,
        confirmed: Number(loadEntry.counts?.confirmed) || 0,
        waiting: Number(loadEntry.counts?.waiting) || 0,
        calling: Number(loadEntry.counts?.calling) || 0,
        in_progress: Number(loadEntry.counts?.in_progress) || 0,
      },
      already_assigned_in_round: assignedIds.has(professional.id),
      rodizio_rank: rodizioOrder.get(professional.id) ?? Number.MAX_SAFE_INTEGER,
    };
  });
}

function chooseRecommendedProfessional(candidates) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  const avoidInProgress = candidates.length > 1 && candidates.some((candidate) => !candidate.has_in_progress);
  const eligible = avoidInProgress
    ? candidates.filter((candidate) => !candidate.has_in_progress)
    : candidates;

  let best = eligible[0];
  for (const candidate of eligible.slice(1)) {
    if (candidate.weighted_load < best.weighted_load) {
      best = candidate;
      continue;
    }

    if (candidate.weighted_load === best.weighted_load && candidate.rodizio_rank < best.rodizio_rank) {
      best = candidate;
    }
  }

  return best || null;
}

async function getQueueSnapshot(client, companyId = null, appointmentDate = null, options = {}) {
  const cycle = await getQueueCycleState(client, companyId, options);
  const loadMap = await getOperationalLoadMap(client, appointmentDate, companyId);
  const rodizioSequence = cycle.available.length > 0
    ? [...cycle.available, ...cycle.active.filter((professional) => cycle.assignedIds.has(professional.id))]
    : cycle.active;
  const rodizioOrder = new Map(rodizioSequence.map((professional, index) => [professional.id, index]));
  const professionalRows = buildProfessionalLoadRows(cycle.active, loadMap, cycle.assignedIds, rodizioOrder);
  const rowById = new Map(professionalRows.map((row) => [row.id, row]));
  const cycleRows = cycle.cyclePool.map((professional) => rowById.get(professional.id)).filter(Boolean);
  const orderedRows = rodizioSequence.map((professional) => rowById.get(professional.id)).filter(Boolean);

  const daVezRodizio = cycleRows[0] || null;
  const recomendadoAgora = chooseRecommendedProfessional(orderedRows);

  return {
    current_round: cycle.currentRound,
    effective_round: cycle.effectiveRound,
    da_vez_rodizio: daVezRodizio,
    recomendado_agora: recomendadoAgora,
    da_vez: daVezRodizio,
    ja_recebeu: professionalRows.filter((row) => row.already_assigned_in_round),
    aguardando: professionalRows.filter((row) => !row.already_assigned_in_round),
    professionals: professionalRows,
  };
}

async function selectNextProfessional(client, companyId = null, appointmentDate = null) {
  const snapshot = await getQueueSnapshot(client, companyId, appointmentDate, { forUpdate: true });
  const chosen = snapshot.recomendado_agora;

  if (!chosen) return null;

  const roundToPersist = snapshot.effective_round;
  if (roundToPersist !== snapshot.current_round) {
    await client.query('UPDATE tanto_faz_meta SET current_round = $1 WHERE id = 1', [roundToPersist]);
  }

  await client.query(
    'INSERT INTO tanto_faz_assignments (round, professional_id, company_id) VALUES ($1, $2, $3)',
    [roundToPersist, chosen.id, companyId]
  );

  return { id: chosen.id, name: chosen.name, round: roundToPersist };
}

module.exports = {
  OPERATIONAL_STATUS_WEIGHTS,
  OPERATIONAL_STATUSES,
  getQueueSnapshot,
  getOperationalLoadMap,
  selectNextProfessional,
};
