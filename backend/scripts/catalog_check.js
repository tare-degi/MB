const { Pool } = require('pg');
const util = require('util');

async function queryDb(dbName) {
  const pool = new Pool({
    host: '127.0.0.1',
    port: 5432,
    database: dbName,
    // user and password omitted to use defaults/trust authentication
  });
  try {
    const client = await pool.connect();
    const res1 = await client.query('SELECT datname, datistemplate, datallowconn FROM pg_database ORDER BY datname;');
    const res2 = await client.query('SELECT rolname, rolsuper, rolcreatedb, rolcanlogin FROM pg_roles ORDER BY rolname;');
    const res3 = await client.query('SELECT inet_server_addr() AS server_addr, inet_server_port() AS server_port, version() AS server_version, data_directory FROM pg_settings WHERE name = \"data_directory\";');
    client.release();
    await pool.end();
    return { dbName, databases: res1.rows, roles: res2.rows, serverInfo: res3.rows[0] };
  } catch (e) {
    console.error(`Error connecting to ${dbName}:`, e.message);
    process.exit(1);
  }
}

async function main() {
  console.log('=== Environment variables ===');
  const envVars = ['DATABASE_URL','PGHOST','PGPORT','PGDATABASE'];
  envVars.forEach(v=> console.log(`${v}: ${process.env[v] ? 'SET' : 'UNSET'}`));
  const results = [];
  for (const db of ['postgres','carepoint']) {
    console.log(`\n--- Querying ${db} ---`);
    const result = await queryDb(db);
    console.log('pg_database rows:');
    console.table(result.databases);
    console.log('pg_roles rows:');
    console.table(result.roles);
    console.log('Server info:');
    console.log(result.serverInfo);
    results.push(result);
  }
  // existence checks
  console.log('\n=== Existence Checks ===');
  const carepointDbExists = results[0].databases.some(r=> r.datname === 'carepoint'); // from postgres connection
  const testDbExists = results[0].databases.some(r=> r.datname === 'carepoint_migration_test');
  const carepointAppRoleExists = results[0].roles.some(r=> r.rolname === 'carepoint_app');
  console.log(`carepoint DB exists: ${carepointDbExists}`);
  console.log(`carepoint_migration_test DB exists: ${testDbExists}`);
  console.log(`carepoint_app role exists: ${carepointAppRoleExists}`);
}

main();
