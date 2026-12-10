import { pool, closePool } from './src/db/pool.js';

(async () => {
  try {
    const dbInfo = await pool.query('SELECT current_database() as db, version() as ver');
    const dbName = dbInfo.rows[0].db;
    const dbVersion = dbInfo.rows[0].ver;
    const migrationExists = await pool.query("SELECT 1 FROM schema_migrations WHERE name='0010_doctor_date_availabilities' LIMIT 1");
    const btree = await pool.query("SELECT 1 FROM pg_extension WHERE extname='btree_gist' LIMIT 1");
    const doctorIdType = await pool.query("SELECT data_type FROM information_schema.columns WHERE table_name='doctor_profiles' AND column_name='id'");
    console.log(JSON.stringify({
      dbName,
      dbVersion,
      migrationApplied: migrationExists.rowCount > 0,
      btreeGistInstalled: btree.rowCount > 0,
      doctorIdType: doctorIdType.rows[0]?.data_type || null
    }));
  } catch (e) {
    console.error('Error', e);
  } finally {
    await closePool();
  }
})();