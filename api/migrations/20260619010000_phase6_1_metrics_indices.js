exports.up = (pgm) => {
  pgm.sql(`
    CREATE INDEX IF NOT EXISTS idx_company_operational_metrics_company_date
      ON company_operational_metrics(company_id, date DESC);

    CREATE INDEX IF NOT EXISTS idx_company_operational_metrics_company_updated_at
      ON company_operational_metrics(company_id, updated_at DESC);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_company_operational_metrics_company_updated_at;
    DROP INDEX IF EXISTS idx_company_operational_metrics_company_date;
  `);
};
