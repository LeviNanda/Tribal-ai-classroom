// Starts a local embedded PostgreSQL server for development (no Neon account needed).
// Usage: npm run db:local   (keep it running in its own terminal)
require('dotenv').config();
const path = require('path'), fs = require('fs');

(async () => {
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const dir = path.join(__dirname, '..', '.pgdata');
  const port = +(process.env.LOCAL_PG_PORT || 5433);
  const dbName = process.env.LOCAL_PG_DB || 'tribal_ai';
  const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port, persistent: true });

  if (!fs.existsSync(path.join(dir, 'PG_VERSION'))) {
    console.log('Initialising local Postgres cluster in', dir);
    await pg.initialise();
  }
  await pg.start();

  const client = pg.getPgClient('postgres');
  await client.connect();
  const { rowCount } = await client.query(`SELECT 1 FROM pg_database WHERE datname=$1`, [dbName]);
  if (!rowCount) await client.query(`CREATE DATABASE ${dbName}`);
  await client.end();

  console.log(`Local Postgres ready: postgresql://postgres:postgres@localhost:${port}/${dbName}`);
})().catch(e => { console.error(e); process.exit(1); });
