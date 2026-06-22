exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE company_registration_requests
      ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS approved_at TIMESTAMP,
      ADD COLUMN IF NOT EXISTS rejected_by UUID REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMP,
      ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

    UPDATE company_registration_requests
       SET approved_at = COALESCE(approved_at, reviewed_at),
           approved_by = COALESCE(approved_by, reviewed_by)
     WHERE status = 'approved';

    UPDATE company_registration_requests
       SET rejected_at = COALESCE(rejected_at, reviewed_at),
           rejected_by = COALESCE(rejected_by, reviewed_by),
           rejection_reason = COALESCE(rejection_reason, review_notes)
     WHERE status = 'rejected';

    CREATE INDEX IF NOT EXISTS idx_company_registration_requests_approved_at
      ON company_registration_requests(approved_at DESC);

    CREATE INDEX IF NOT EXISTS idx_company_registration_requests_rejected_at
      ON company_registration_requests(rejected_at DESC);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_company_registration_requests_rejected_at;
    DROP INDEX IF EXISTS idx_company_registration_requests_approved_at;

    ALTER TABLE company_registration_requests
      DROP COLUMN IF EXISTS rejection_reason,
      DROP COLUMN IF EXISTS rejected_at,
      DROP COLUMN IF EXISTS rejected_by,
      DROP COLUMN IF EXISTS approved_at,
      DROP COLUMN IF EXISTS approved_by;
  `);
};
