const fs = require('fs'), path = require('path'), pool = require('./pool');
pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'))
  .then(() => { console.log('Schema ready'); process.exit(0); })
  .catch(e => { console.error(e); process.exit(1); });
