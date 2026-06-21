exports.up = (pgm) => {
  pgm.sql(`
    -- 1. Otimizações de tabelas de agendamentos
    CREATE INDEX IF NOT EXISTS idx_appointments_company_date
      ON appointments(company_id, appointment_date DESC);

    CREATE INDEX IF NOT EXISTS idx_appointments_company_status_date
      ON appointments(company_id, status, appointment_date DESC);

    CREATE INDEX IF NOT EXISTS idx_appointments_company_professional_date
      ON appointments(company_id, professional_id, appointment_date DESC);

    CREATE INDEX IF NOT EXISTS idx_appointments_company_customer_date
      ON appointments(company_id, phone_id, appointment_date DESC);

    -- 2. Otimizações de leads
    CREATE INDEX IF NOT EXISTS idx_leads_company_saved_at
      ON leads(company_id, salvo_em DESC);

    CREATE INDEX IF NOT EXISTS idx_leads_company_hidden_saved_at
      ON leads(company_id, oculto, salvo_em DESC);

    -- 3. Otimizações de itens financeiros de agendamentos
    CREATE INDEX IF NOT EXISTS idx_appointment_financial_items_company_created
      ON appointment_financial_items(company_id, created_at DESC);

    -- 4. Otimizações de cadastros operacionais (para evitar Seq Scan cross-tenant)
    CREATE INDEX IF NOT EXISTS idx_professionals_company_id
      ON professionals(company_id);

    CREATE INDEX IF NOT EXISTS idx_services_company_id
      ON services(company_id);

    CREATE INDEX IF NOT EXISTS idx_products_company_id
      ON products(company_id);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_products_company_id;
    DROP INDEX IF EXISTS idx_services_company_id;
    DROP INDEX IF EXISTS idx_professionals_company_id;
    DROP INDEX IF EXISTS idx_appointment_financial_items_company_created;
    DROP INDEX IF EXISTS idx_leads_company_hidden_saved_at;
    DROP INDEX IF EXISTS idx_leads_company_saved_at;
    DROP INDEX IF EXISTS idx_appointments_company_customer_date;
    DROP INDEX IF EXISTS idx_appointments_company_professional_date;
    DROP INDEX IF EXISTS idx_appointments_company_status_date;
    DROP INDEX IF EXISTS idx_appointments_company_date;
  `);
};
