const { Pool } = require('pg');

async function queryDb(dbName) {
  const pool = new Pool({
    connectionString: `postgresql://postgres:@127.0.0.1:5432/${dbName}`
  });
  const client = await pool.connect();
  try {
    const dbRes = await client.query('SELECT datname, datistemplate, datallowconn FROM pg_database ORDER BY datname;');
    const roleRes = await client.query('SELECT rolname, rolsuper, rolcreatedb, rolcanlogin FROM pg_roles ORDER BY rolname;');
    const serverRes = await client.query('SELECT inet_server_addr() AS server_addr, inet_server_port() AS server_port, version() AS server_version FROM pg_settings WHERE name = \'data_directory\';');
    return { dbName, databases: dbRes.rows, roles: roleRes.rows, serverInfo: serverRes.rows[0] };
  } finally {
    client.release();
    await pool.end();
  }
}

(async () => {
  console.log('=== Env vars ===');
  ['DATABASE_URL','PGHOST','PGPORT','PGDATABASE'].forEach(v=> console.log(`${v}: ${process.env[v] ? 'SET' : 'UNSET'}`));
  const results = [];
  for (const db of ['postgres','carepoint']) {
    console.log('\n--- Connecting to', db, '---');
    const r = await queryDb(db);
    console.log('pg_database rows:');
    console.table(r.databases);
    console.log('pg_roles rows:');
    console.table(r.roles);
    console.log('Server info:');
    console.log(r.serverInfo);
    results.push(r);
  }
  // Existence checks
  const postgresRes = results.find(r=> r.dbName==='postgres');
  const carepointRes = results.find(r=> r.dbName==='carepoint');
  const carepointDbExists = postgresRes.databases.some(row=> row.datname==='carepoint');
  const testDbExists = postgresRes.databases.some(row=> row.datname==='carepoint_migration_test');
  const carepointAppRoleExists = postgresRes.roles.some(row=> row.rolname==='carepoint_app');
  console.log('\n=== Existence Checks ===');
  console.log('carepoint DB exists (via postgres connection):', carepointDbExists);
  console.log('carepoint_migration_test DB exists:', testDbExists);
  console.log('carepoint_app role exists:', carepointAppRoleExists);
})();
