const VALID_STATUSES = ['queued', 'active', 'completed', 'failed', 'dead_letter'];

function cleanText(value, fallback = '') {
  const text = String(value ?? '').trim();
  return text || fallback;
}

function truncate(value, maxLength = 2000) {
  const text = cleanText(value);
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength);
}

function buildPayloadSummary(payload) {
  if (!payload || typeof payload !== 'object') {
    return '{}';
  }

  const summary = {
    jobId: cleanText(payload.jobId),
    companyId: cleanText(payload.companyId),
    type: cleanText(payload.type),
    requestedBy: cleanText(payload.requestedBy),
    requestId: cleanText(payload.requestId),
    payloadKeys: Object.keys(payload.payload || {}),
  };

  return truncate(JSON.stringify(summary));
}

function normalizeStatus(status) {
  const normalized = cleanText(status);
  if (!VALID_STATUSES.includes(normalized)) {
    throw new Error(`Invalid job log status: ${status}`);
  }

  return normalized;
}

async function createJobLog(pool, entry) {
  const status = normalizeStatus(entry.status || 'queued');
  const result = await pool.query(
    `INSERT INTO job_logs (
        company_id,
        queue_name,
        job_name,
        job_id,
        status,
        attempts,
        payload_summary,
        error_message,
        request_id,
        created_at,
        started_at,
        finished_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP, $10, $11)
      RETURNING *`,
    [
      entry.companyId || null,
      cleanText(entry.queueName),
      cleanText(entry.jobName),
      cleanText(entry.jobId),
      status,
      Number(entry.attempts) || 0,
      truncate(entry.payloadSummary || '{}'),
      cleanText(entry.errorMessage, null),
      cleanText(entry.requestId, null),
      entry.startedAt || null,
      entry.finishedAt || null,
    ]
  );

  return result.rows[0] || null;
}

async function updateJobLog(pool, {
  companyId = null,
  queueName,
  jobId,
  status,
  attempts,
  errorMessage = null,
  startedAt = null,
  finishedAt = null,
}) {
  const normalizedStatus = normalizeStatus(status);
  const result = await pool.query(
    `UPDATE job_logs
        SET status = $4,
            attempts = COALESCE($5, attempts),
            error_message = $6,
            started_at = COALESCE($7, started_at),
            finished_at = COALESCE($8, finished_at)
      WHERE job_id = $1
        AND queue_name = $2
        AND ($3::varchar IS NULL OR company_id = $3)
      RETURNING *`,
    [
      cleanText(jobId),
      cleanText(queueName),
      companyId || null,
      normalizedStatus,
      Number.isFinite(Number(attempts)) ? Number(attempts) : null,
      cleanText(errorMessage, null),
      startedAt || null,
      finishedAt || null,
    ]
  );

  return result.rows[0] || null;
}

function logJobEvent(logger, event, metadata = {}) {
  const payload = {
    event,
    company_id: metadata.companyId || null,
    queue_name: metadata.queueName || null,
    job_name: metadata.jobName || null,
    job_id: metadata.jobId || null,
    status: metadata.status || null,
    request_id: metadata.requestId || null,
    attempts: metadata.attempts || null,
    error_message: metadata.errorMessage || null,
  };

  if (metadata.errorMessage) {
    logger?.error?.('[JOB]', payload);
    return;
  }

  logger?.info?.('[JOB]', payload);
}

module.exports = {
  buildPayloadSummary,
  createJobLog,
  logJobEvent,
  normalizeStatus,
  truncate,
  VALID_STATUSES,
  updateJobLog,
};
