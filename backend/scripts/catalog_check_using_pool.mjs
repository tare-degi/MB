import { pool } from '../src/db/pool.js';

async function run() {
  console.log('=== Environment variables ===');
  ['DATABASE_URL','PGHOST','PGPORT','PGDATABASE','PGUSER','PGPASSWORD'].forEach(v=> console.log(`${v}: ${process.env[v] ? 'SET' : 'UNSET'}`));

  try {
    // Query postgres DB via default connection (carepoint DB) first
    console.log('\n--- Querying current configured database (', pool.options?.database ?? 'unknown', ') ---');
    const dbRes = await pool.query('SELECT datname, datistemplate, datallowconn FROM pg_database ORDER BY datname;');
    const roleRes = await pool.query('SELECT rolname, rolsuper, rolcreatedb, rolcanlogin FROM pg_roles ORDER BY rolname;');
    console.log('pg_database rows:');
    console.table(dbRes.rows);
    console.log('pg_roles rows:');
    console.table(roleRes.rows);
  } catch (e) {
    console.error('Error during query using configured pool:', e.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

run();
