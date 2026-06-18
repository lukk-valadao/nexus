exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE settings
      ADD COLUMN IF NOT EXISTS company_id UUID;

    UPDATE settings
       SET company_id = singleton_company.id
      FROM (
        SELECT id
          FROM companies
         WHERE active = true
         ORDER BY created_at ASC NULLS LAST, id ASC
         LIMIT 1
      ) AS singleton_company
     WHERE settings.company_id IS NULL
       AND 1 = (
         SELECT COUNT(*)
           FROM companies
          WHERE active = true
       );

    ALTER TABLE settings
      DROP CONSTRAINT IF EXISTS settings_category_key_key;

    ALTER TABLE settings
      ADD CONSTRAINT settings_company_id_fkey
      FOREIGN KEY (company_id)
      REFERENCES companies(id)
      ON DELETE SET NULL;

    CREATE INDEX IF NOT EXISTS idx_settings_company_id
      ON settings(company_id);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_settings_company_category_key
      ON settings(company_id, category, key)
      WHERE company_id IS NOT NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_settings_global_category_key
      ON settings(category, key)
      WHERE company_id IS NULL;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_settings_global_category_key;
    DROP INDEX IF EXISTS idx_settings_company_category_key;
    DROP INDEX IF EXISTS idx_settings_company_id;

    ALTER TABLE settings
      DROP CONSTRAINT IF EXISTS settings_company_id_fkey;

    ALTER TABLE settings
      ADD CONSTRAINT settings_category_key_key UNIQUE (category, key);

    ALTER TABLE settings
      DROP COLUMN IF EXISTS company_id;
  `);
};
