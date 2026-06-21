exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE sessions
      ADD COLUMN IF NOT EXISTS bot_instance_id VARCHAR(120) DEFAULT 'default';

    UPDATE sessions
       SET bot_instance_id = COALESCE(NULLIF(bot_instance_id, ''), 'default');

    ALTER TABLE sessions
      ALTER COLUMN bot_instance_id SET NOT NULL;

    DROP INDEX IF EXISTS idx_sessions_phone_company;
    ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_pkey;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint
         WHERE conname = 'sessions_pkey'
      ) THEN
        ALTER TABLE sessions
          ADD CONSTRAINT sessions_pkey PRIMARY KEY (phone_id, company_id, bot_instance_id);
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS idx_sessions_company_instance
      ON sessions(company_id, bot_instance_id);

    ALTER TABLE bot_status
      ADD COLUMN IF NOT EXISTS company_id UUID,
      ADD COLUMN IF NOT EXISTS bot_instance_id VARCHAR(120),
      ADD COLUMN IF NOT EXISTS qr_required BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS health VARCHAR(30) DEFAULT 'unknown',
      ADD COLUMN IF NOT EXISTS last_seen TIMESTAMP DEFAULT CURRENT_TIMESTAMP;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_status_company_instance
      ON bot_status(company_id, bot_instance_id);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_bot_status_company_instance;
    ALTER TABLE bot_status
      DROP COLUMN IF EXISTS last_seen,
      DROP COLUMN IF EXISTS health,
      DROP COLUMN IF EXISTS qr_required,
      DROP COLUMN IF EXISTS bot_instance_id,
      DROP COLUMN IF EXISTS company_id;

    DROP INDEX IF EXISTS idx_sessions_company_instance;
    ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_pkey;
    ALTER TABLE sessions
      ADD CONSTRAINT sessions_pkey PRIMARY KEY (phone_id);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_phone_company
      ON sessions(phone_id, company_id);

    ALTER TABLE sessions
      DROP COLUMN IF EXISTS bot_instance_id;
  `);
};
