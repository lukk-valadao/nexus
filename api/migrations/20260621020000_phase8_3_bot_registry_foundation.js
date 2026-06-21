exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE bot_status
      ADD COLUMN IF NOT EXISTS internal_host VARCHAR(120),
      ADD COLUMN IF NOT EXISTS enabled BOOLEAN DEFAULT true,
      ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS readiness VARCHAR(30) DEFAULT 'not_ready';

    CREATE INDEX IF NOT EXISTS idx_bot_status_enabled ON bot_status(enabled);
    CREATE INDEX IF NOT EXISTS idx_bot_status_heartbeat ON bot_status(last_heartbeat_at);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_bot_status_heartbeat;
    DROP INDEX IF EXISTS idx_bot_status_enabled;

    ALTER TABLE bot_status
      DROP COLUMN IF EXISTS readiness,
      DROP COLUMN IF EXISTS last_heartbeat_at,
      DROP COLUMN IF EXISTS enabled,
      DROP COLUMN IF EXISTS internal_host;
  `);
};
