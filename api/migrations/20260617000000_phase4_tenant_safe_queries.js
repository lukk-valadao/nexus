exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE customers
      ADD COLUMN IF NOT EXISTS company_id UUID;

    ALTER TABLE sessions
      ADD COLUMN IF NOT EXISTS company_id UUID;

    ALTER TABLE blocked_slots
      ADD COLUMN IF NOT EXISTS company_id UUID;

    ALTER TABLE appointment_notifications
      ADD COLUMN IF NOT EXISTS company_id UUID;

    ALTER TABLE daily_report_dispatches
      ADD COLUMN IF NOT EXISTS company_id UUID;

    ALTER TABLE security_events
      ADD COLUMN IF NOT EXISTS company_id UUID;

    ALTER TABLE fallback_logs
      ADD COLUMN IF NOT EXISTS company_id UUID;

    ALTER TABLE metrics
      ADD COLUMN IF NOT EXISTS company_id UUID;

    ALTER TABLE ai_suggestions
      ADD COLUMN IF NOT EXISTS company_id UUID;

    ALTER TABLE requests
      ADD COLUMN IF NOT EXISTS company_id UUID;

    ALTER TABLE refresh_tokens
      ADD COLUMN IF NOT EXISTS company_id UUID;

    ALTER TABLE appointment_financial_items
      ADD COLUMN IF NOT EXISTS company_id UUID;

    CREATE INDEX IF NOT EXISTS idx_customers_company_id ON customers(company_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_company_id ON sessions(company_id);
    CREATE INDEX IF NOT EXISTS idx_blocked_slots_company_id ON blocked_slots(company_id);
    CREATE INDEX IF NOT EXISTS idx_appointment_notifications_company_id ON appointment_notifications(company_id);
    CREATE INDEX IF NOT EXISTS idx_daily_report_dispatches_company_id ON daily_report_dispatches(company_id);
    CREATE INDEX IF NOT EXISTS idx_security_events_company_id ON security_events(company_id);
    CREATE INDEX IF NOT EXISTS idx_fallback_logs_company_id ON fallback_logs(company_id);
    CREATE INDEX IF NOT EXISTS idx_metrics_company_id ON metrics(company_id);
    CREATE INDEX IF NOT EXISTS idx_ai_suggestions_company_id ON ai_suggestions(company_id);
    CREATE INDEX IF NOT EXISTS idx_requests_company_id ON requests(company_id);
    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_company_id ON refresh_tokens(company_id);
    CREATE INDEX IF NOT EXISTS idx_appointment_financial_items_company_id ON appointment_financial_items(company_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_phone_company
      ON customers(phone_id, company_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_phone_company
      ON sessions(phone_id, company_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_phone_company
      ON leads(id, company_id);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_metrics_company_date
      ON metrics(company_id, date);

    CREATE INDEX IF NOT EXISTS idx_appointment_notifications_company_appointment_type
      ON appointment_notifications(company_id, appointment_id, type);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_appointment_notifications_company_appointment_type;
    DROP INDEX IF EXISTS idx_metrics_company_date;
    DROP INDEX IF EXISTS idx_appointment_financial_items_company_id;
    DROP INDEX IF EXISTS idx_refresh_tokens_company_id;
    DROP INDEX IF EXISTS idx_requests_company_id;
    DROP INDEX IF EXISTS idx_ai_suggestions_company_id;
    DROP INDEX IF EXISTS idx_fallback_logs_company_id;
    DROP INDEX IF EXISTS idx_security_events_company_id;
    DROP INDEX IF EXISTS idx_daily_report_dispatches_company_id;
    DROP INDEX IF EXISTS idx_appointment_notifications_company_id;
    DROP INDEX IF EXISTS idx_blocked_slots_company_id;
    DROP INDEX IF EXISTS idx_sessions_company_id;
    DROP INDEX IF EXISTS idx_customers_company_id;
    DROP INDEX IF EXISTS idx_leads_phone_company;
    DROP INDEX IF EXISTS idx_sessions_phone_company;
    DROP INDEX IF EXISTS idx_customers_phone_company;

    ALTER TABLE appointment_financial_items DROP COLUMN IF EXISTS company_id;
    ALTER TABLE refresh_tokens DROP COLUMN IF EXISTS company_id;
    ALTER TABLE requests DROP COLUMN IF EXISTS company_id;
    ALTER TABLE ai_suggestions DROP COLUMN IF EXISTS company_id;
    ALTER TABLE metrics DROP COLUMN IF EXISTS company_id;
    ALTER TABLE fallback_logs DROP COLUMN IF EXISTS company_id;
    ALTER TABLE security_events DROP COLUMN IF EXISTS company_id;
    ALTER TABLE daily_report_dispatches DROP COLUMN IF EXISTS company_id;
    ALTER TABLE appointment_notifications DROP COLUMN IF EXISTS company_id;
    ALTER TABLE blocked_slots DROP COLUMN IF EXISTS company_id;
    ALTER TABLE sessions DROP COLUMN IF EXISTS company_id;
    ALTER TABLE customers DROP COLUMN IF EXISTS company_id;
  `);
};
