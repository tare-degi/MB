console.log('=== Env vars ===');
['DATABASE_URL','PGHOST','PGPORT','PGDATABASE'].forEach(v=> console.log(`${v}: ${process.env[v] ? 'SET' : 'UNSET'}`));
