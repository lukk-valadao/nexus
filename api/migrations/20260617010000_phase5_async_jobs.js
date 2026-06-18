exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS job_logs (
      id SERIAL PRIMARY KEY,
      company_id VARCHAR(50),
      queue_name VARCHAR(80) NOT NULL,
      job_name VARCHAR(120) NOT NULL,
      job_id VARCHAR(120) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'queued',
      attempts INT NOT NULL DEFAULT 0,
      payload_summary TEXT NOT NULL DEFAULT '{}',
      error_message TEXT,
      request_id VARCHAR(120),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      started_at TIMESTAMP,
      finished_at TIMESTAMP,
      CONSTRAINT job_logs_status_check CHECK (status IN ('queued', 'active', 'completed', 'failed', 'dead_letter'))
    );

    CREATE INDEX IF NOT EXISTS idx_job_logs_company_id
      ON job_logs(company_id);

    CREATE INDEX IF NOT EXISTS idx_job_logs_queue_name
      ON job_logs(queue_name);

    CREATE INDEX IF NOT EXISTS idx_job_logs_status
      ON job_logs(status);

    CREATE INDEX IF NOT EXISTS idx_job_logs_created_at
      ON job_logs(created_at DESC);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_job_logs_created_at;
    DROP INDEX IF EXISTS idx_job_logs_status;
    DROP INDEX IF EXISTS idx_job_logs_queue_name;
    DROP INDEX IF EXISTS idx_job_logs_company_id;
    DROP TABLE IF EXISTS job_logs;
  `);
};
