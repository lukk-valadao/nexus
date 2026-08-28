exports.up = (pgm) => {
  pgm.sql(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_appointment_notifications_reminders_unique
      ON appointment_notifications(company_id, appointment_id, type)
      WHERE type IN ('reminder_24h', 'reminder_2h');
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_appointment_notifications_reminders_unique;
  `);
};
