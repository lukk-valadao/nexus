const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const ADMIN_ROLES = new Set(['admin', 'superadmin']);

function createHttpError(statusCode, code, message, extras = {}) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  Object.assign(error, extras);
  return error;
}

function assertAdminRole(user) {
  if (!user || !ADMIN_ROLES.has(user.role)) {
    throw createHttpError(403, 'ADMIN_REQUIRED', 'Apenas admin/superadmin pode acessar este recurso.');
  }
}

function generateTemporaryPassword(length = 18) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*-_';
  const bytes = crypto.randomBytes(length);
  let password = '';

  for (let index = 0; index < length; index += 1) {
    password += alphabet[bytes[index] % alphabet.length];
  }

  return password;
}

function normalizeRegistrationRequest(row) {
  if (!row) return null;

  return {
    id: row.id,
    companyName: row.company_name,
    companySlug: row.company_slug,
    contactName: row.contact_name,
    contactEmail: row.contact_email,
    contactPhone: row.contact_phone,
    whatsappNumber: row.whatsapp_number,
    requestedPlan: row.requested_plan,
    status: row.status,
    notes: row.notes || null,
    metadata: row.metadata || {},
    reviewNotes: row.review_notes || null,
    reviewedAt: row.reviewed_at || null,
    reviewedBy: row.reviewed_by || null,
    approvedAt: row.approved_at || null,
    approvedBy: row.approved_by || null,
    approvedByName: row.approved_by_name || null,
    rejectedAt: row.rejected_at || null,
    rejectedBy: row.rejected_by || null,
    rejectedByName: row.rejected_by_name || null,
    rejectionReason: row.rejection_reason || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeCompany(row) {
  if (!row) return null;

  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    active: row.active,
    metadata: row.metadata || {},
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function normalizeUser(row) {
  if (!row) return null;

  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    email: row.email,
    role: row.role,
    active: row.active,
    cargo: row.cargo || null,
    metadata: row.metadata || {},
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

async function listRegistrationRequests(pool) {
  const result = await pool.query(
    `SELECT
        crr.*,
        approved_user.name AS approved_by_name,
        rejected_user.name AS rejected_by_name
     FROM company_registration_requests crr
     LEFT JOIN users approved_user ON approved_user.id = crr.approved_by
     LEFT JOIN users rejected_user ON rejected_user.id = crr.rejected_by
     ORDER BY crr.created_at DESC, crr.company_name ASC`
  );

  return result.rows.map(normalizeRegistrationRequest);
}

async function approveRegistrationRequest(pool, requestId, actorUser, input = {}) {
  assertAdminRole(actorUser);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const requestRes = await client.query(
      `SELECT *
         FROM company_registration_requests
        WHERE id = $1
        FOR UPDATE`,
      [requestId]
    );

    if (requestRes.rowCount === 0) {
      throw createHttpError(404, 'REGISTRATION_REQUEST_NOT_FOUND', 'Solicitação de cadastro não encontrada.');
    }

    const request = requestRes.rows[0];
    if (request.status !== 'pending_activation') {
      throw createHttpError(
        409,
        'REGISTRATION_REQUEST_NOT_PENDING',
        `A solicitação está com status ${request.status} e não pode mais ser aprovada.`,
        { request: normalizeRegistrationRequest(request) }
      );
    }

    let companyRes = await client.query(
      `SELECT *
         FROM companies
        WHERE slug = $1
        LIMIT 1`,
      [request.company_slug]
    );

    if (companyRes.rowCount === 0) {
      const companyId = crypto.randomUUID();
      const companyMetadata = {
        source: 'manual_registration_approval',
        registrationRequestId: request.id,
        requestedPlan: request.requested_plan,
      };

      companyRes = await client.query(
        `INSERT INTO companies (id, name, slug, active, metadata)
         VALUES ($1, $2, $3, true, $4::jsonb)
         RETURNING *`,
        [companyId, request.company_name, request.company_slug, JSON.stringify(companyMetadata)]
      );
    }

    const company = companyRes.rows[0];
    const existingUserRes = await client.query(
      `SELECT *
         FROM users
        WHERE lower(email) = lower($1)
        LIMIT 1`,
      [request.contact_email]
    );

    if (existingUserRes.rowCount > 0) {
      const existingUser = existingUserRes.rows[0];
      if (existingUser.company_id !== company.id) {
        throw createHttpError(
          409,
          'REGISTRATION_USER_ALREADY_EXISTS',
          'Já existe um usuário ativo com este e-mail vinculado a outra empresa.',
          {
            existingUser: normalizeUser(existingUser),
            company: normalizeCompany(company),
          }
        );
      }

      throw createHttpError(
        409,
        'REGISTRATION_USER_ALREADY_EXISTS',
        'Já existe um usuário inicial com este e-mail para esta empresa.',
        {
          existingUser: normalizeUser(existingUser),
          company: normalizeCompany(company),
        }
      );
    }

    const temporaryPassword = input.temporaryPassword?.trim() || generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, 10);
    const userId = crypto.randomUUID();
    const userMetadata = {
      source: 'company_registration_request_approval',
      registrationRequestId: request.id,
      requestedPlan: request.requested_plan,
    };

    const userRes = await client.query(
      `INSERT INTO users (
          id,
          company_id,
          professional_id,
          name,
          email,
          password_hash,
          role,
          active,
          metadata,
          cargo
      ) VALUES (
          $1, $2, NULL, $3, $4, $5, 'manager', true, $6::jsonb, $7
      )
      RETURNING *`,
      [
        userId,
        company.id,
        request.contact_name,
        request.contact_email,
        passwordHash,
        JSON.stringify(userMetadata),
        'Responsavel inicial',
      ]
    );

    const reviewNotes = input.reviewNotes?.trim() || null;
    const approvedRes = await client.query(
      `UPDATE company_registration_requests
          SET status = 'approved',
              approved_at = CURRENT_TIMESTAMP,
              approved_by = $2,
              rejected_at = NULL,
              rejected_by = NULL,
              rejection_reason = NULL,
              reviewed_at = CURRENT_TIMESTAMP,
              reviewed_by = $2,
              review_notes = $3,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *`,
      [requestId, actorUser.id, reviewNotes]
    );

    await client.query('COMMIT');

    return {
      request: normalizeRegistrationRequest(approvedRes.rows[0]),
      company: normalizeCompany(company),
      user: normalizeUser(userRes.rows[0]),
      temporaryPassword,
      generatedPassword: !input.temporaryPassword?.trim(),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function rejectRegistrationRequest(pool, requestId, actorUser, input = {}) {
  assertAdminRole(actorUser);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const requestRes = await client.query(
      `SELECT *
         FROM company_registration_requests
        WHERE id = $1
        FOR UPDATE`,
      [requestId]
    );

    if (requestRes.rowCount === 0) {
      throw createHttpError(404, 'REGISTRATION_REQUEST_NOT_FOUND', 'Solicitação de cadastro não encontrada.');
    }

    const request = requestRes.rows[0];
    if (request.status !== 'pending_activation') {
      throw createHttpError(
        409,
        'REGISTRATION_REQUEST_NOT_PENDING',
        `A solicitação está com status ${request.status} e não pode mais ser rejeitada.`,
        { request: normalizeRegistrationRequest(request) }
      );
    }

    const rejectionReason = input.reason?.trim() || null;
    const reviewNotes = input.reviewNotes?.trim() || rejectionReason;
    const rejectedRes = await client.query(
      `UPDATE company_registration_requests
          SET status = 'rejected',
              rejected_at = CURRENT_TIMESTAMP,
              rejected_by = $2,
              rejection_reason = $3,
              reviewed_at = CURRENT_TIMESTAMP,
              reviewed_by = $2,
              review_notes = $4,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *`,
      [requestId, actorUser.id, rejectionReason, reviewNotes]
    );

    await client.query('COMMIT');
    return {
      request: normalizeRegistrationRequest(rejectedRes.rows[0]),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  ADMIN_ROLES,
  assertAdminRole,
  createHttpError,
  generateTemporaryPassword,
  normalizeRegistrationRequest,
  normalizeCompany,
  normalizeUser,
  listRegistrationRequests,
  approveRegistrationRequest,
  rejectRegistrationRequest,
};
