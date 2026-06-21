exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE bot_status
      ADD COLUMN IF NOT EXISTS runtime VARCHAR(80),
      ADD COLUMN IF NOT EXISTS session_path TEXT,
      ADD COLUMN IF NOT EXISTS internal_port INTEGER
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE bot_status
      DROP COLUMN IF EXISTS internal_port,
      DROP COLUMN IF EXISTS session_path,
      DROP COLUMN IF EXISTS runtime
  `);
};
