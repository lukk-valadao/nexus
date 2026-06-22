exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE bot_status
      ADD COLUMN IF NOT EXISTS connection_state VARCHAR(50),
      ADD COLUMN IF NOT EXISTS state_changed_at TIMESTAMP;

    UPDATE bot_status
       SET connection_state = COALESCE(
             connection_state,
             CASE
               WHEN status = 'starting' THEN 'starting'
               WHEN status = 'waiting_qr' THEN 'waiting_qr'
               WHEN status = 'online' THEN 'ready'
               ELSE 'disconnected'
             END
           ),
           state_changed_at = COALESCE(state_changed_at, last_update, last_seen, CURRENT_TIMESTAMP);

    CREATE INDEX IF NOT EXISTS idx_bot_status_connection_state
      ON bot_status(connection_state);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_bot_status_connection_state;

    ALTER TABLE bot_status
      DROP COLUMN IF EXISTS state_changed_at,
      DROP COLUMN IF EXISTS connection_state;
  `);
};
