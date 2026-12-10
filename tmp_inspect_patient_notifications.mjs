import { pool } from './backend/src/db/pool.js';
(async () => {
  const client = await pool.connect();
  try {
    const cols = await client.query(`SELECT column_name, data_type, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema='public' AND table_name='patient_notifications' ORDER BY ordinal_position`);
    console.log('COLUMNS', JSON.stringify(cols.rows, null, 2));
    const cons = await client.query(`SELECT conname, pg_get_constraintdef(oid) as definition
      FROM pg_constraint
      WHERE conrelid='patient_notifications'::regclass`);
    console.log('CONSTRAINTS', JSON.stringify(cons.rows, null, 2));
    const idx = await client.query(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='patient_notifications'`);
    console.log('INDEXES', JSON.stringify(idx.rows, null, 2));
  } finally {
    client.release();
    await pool.end();
  }
})();
