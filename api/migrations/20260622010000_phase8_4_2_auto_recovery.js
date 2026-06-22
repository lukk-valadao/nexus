exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE bot_status
      ADD COLUMN IF NOT EXISTS recovery_attempts INTEGER DEFAULT 0,
      ADD COLUMN IF NOT EXISTS last_recovery_at TIMESTAMP,
      ADD COLUMN IF NOT EXISTS session_corrupted BOOLEAN DEFAULT FALSE;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE bot_status
      DROP COLUMN IF EXISTS recovery_attempts,
      DROP COLUMN IF EXISTS last_recovery_at,
      DROP COLUMN IF EXISTS session_corrupted;
  `);
};
