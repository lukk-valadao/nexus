#!/usr/bin/env node

const bcrypt = require('bcryptjs');
const databaseRouter = require('../src/db/databaseRouter');

const CONFIRMATION = 'reset-local-admin-password';
const MIN_PASSWORD_LENGTH = 12;

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_LOCAL_ADMIN_PASSWORD_RESET !== 'true') {
    throw new Error('Refusing to run in NODE_ENV=production without ALLOW_LOCAL_ADMIN_PASSWORD_RESET=true.');
  }

  const confirmation = requireEnv('CONFIRM_LOCAL_ADMIN_PASSWORD_RESET');
  if (confirmation !== CONFIRMATION) {
    throw new Error(`CONFIRM_LOCAL_ADMIN_PASSWORD_RESET must be exactly "${CONFIRMATION}".`);
  }

  const login = requireEnv('ADMIN_LOGIN').trim();
  const newPassword = requireEnv('ADMIN_NEW_PASSWORD');

  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`ADMIN_NEW_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
  }

  const pool = databaseRouter.getWritePool();

  try {
    const userResult = await pool.query(
      `SELECT id, name, email, role, company_id, active
         FROM users
        WHERE email = $1 OR name = $1`,
      [login]
    );

    if (userResult.rowCount === 0) {
      throw new Error('No user found for ADMIN_LOGIN.');
    }

    if (userResult.rowCount > 1) {
      throw new Error('ADMIN_LOGIN matched multiple users; use a unique email before resetting.');
    }

    const user = userResult.rows[0];

    if (!user.active) {
      throw new Error('Refusing to reset password for inactive user.');
    }

    if (user.role === 'professional') {
      throw new Error('Refusing to reset password for professional users through the admin reset script.');
    }

    if (!user.company_id) {
      throw new Error('Refusing to reset password for user without company_id.');
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);

    await pool.query(
      `UPDATE users
          SET password_hash = $1,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $2`,
      [passwordHash, user.id]
    );

    console.log('[ADMIN PASSWORD RESET] Password reset completed.');
    console.log(`[ADMIN PASSWORD RESET] user_id=${user.id} email=${user.email || '<empty>'} role=${user.role}`);
  } finally {
    await databaseRouter.closePools();
  }
}

main().catch((error) => {
  console.error('[ADMIN PASSWORD RESET] Failed:', error.message);
  process.exit(1);
});
