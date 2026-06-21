exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS company_operational_metrics (
      id SERIAL PRIMARY KEY,
      company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      date DATE NOT NULL,
      metric_type VARCHAR(50) NOT NULL DEFAULT 'daily',
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_company_operational_metrics_uniq
      ON company_operational_metrics(company_id, date, metric_type);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_company_operational_metrics_uniq;
    DROP TABLE IF EXISTS company_operational_metrics;
  `);
};
