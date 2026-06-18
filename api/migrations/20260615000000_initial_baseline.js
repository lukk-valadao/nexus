const { gunzipSync } = require('zlib');
const {
  snapshotDate,
  schemaSha256,
  compressedSchemaBase64,
} = require('./_snapshots/20260615-schema-baseline');

function decodeSchemaSnapshot() {
  return gunzipSync(Buffer.from(compressedSchemaBase64, 'base64')).toString('utf8');
}

exports.up = (pgm) => {
  pgm.sql(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name = 'appointments'
      ) THEN
        RAISE NOTICE 'Baseline % already represented in target schema; mark this migration as applied instead of executing it on populated databases.', '${snapshotDate}';
      END IF;
    END $$;
  `);

  pgm.sql(decodeSchemaSnapshot());
};

exports.down = () => {
  throw new Error(
    `The baseline snapshot from ${snapshotDate} (sha256 ${schemaSha256}) is irreversible. Restore from backup instead.`
  );
};
