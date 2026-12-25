require('dotenv').config();
const { Pool } = require('pg');
// Neon requires TLS; local Postgres (npm run db:local) does not support it.
const url = process.env.DATABASE_URL || '';
const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
module.exports = new Pool({ connectionString: url, ssl: isLocal ? false : { rejectUnauthorized: false }, max: 10 });
