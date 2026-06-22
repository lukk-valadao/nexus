exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS company_registration_requests (
      id UUID PRIMARY KEY,
      company_name VARCHAR(160) NOT NULL,
      company_slug VARCHAR(160) NOT NULL,
      contact_name VARCHAR(160) NOT NULL,
      contact_email VARCHAR(160) NOT NULL,
      contact_phone VARCHAR(40),
      whatsapp_number VARCHAR(40),
      requested_plan VARCHAR(80) NOT NULL DEFAULT 'manual_review',
      status VARCHAR(40) NOT NULL DEFAULT 'pending_activation',
      notes TEXT,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMP,
      review_notes TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT company_registration_requests_status_check
        CHECK (status IN ('pending_activation', 'approved', 'rejected'))
    );

    CREATE INDEX IF NOT EXISTS idx_company_registration_requests_status
      ON company_registration_requests(status, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_company_registration_requests_created_at
      ON company_registration_requests(created_at DESC);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_company_registration_requests_active_email
      ON company_registration_requests ((lower(contact_email)))
      WHERE status IN ('pending_activation', 'approved');

    CREATE UNIQUE INDEX IF NOT EXISTS idx_company_registration_requests_active_slug
      ON company_registration_requests (company_slug)
      WHERE status IN ('pending_activation', 'approved');
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_company_registration_requests_active_slug;
    DROP INDEX IF EXISTS idx_company_registration_requests_active_email;
    DROP INDEX IF EXISTS idx_company_registration_requests_created_at;
    DROP INDEX IF EXISTS idx_company_registration_requests_status;
    DROP TABLE IF EXISTS company_registration_requests;
  `);
};
