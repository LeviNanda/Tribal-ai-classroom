// Starts a local embedded MongoDB for development (no MongoDB install needed).
// Usage: npm run db    (keep it running in its own terminal)
require('dotenv').config();
const path = require('path');
const fs = require('fs');

(async () => {
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const dbPath = path.join(__dirname, '..', '.mongo-data');
  fs.mkdirSync(dbPath, { recursive: true });
  const port = +(process.env.MONGO_PORT || 27017);
  const mem = await MongoMemoryServer.create({
    instance: { port, dbPath, storageEngine: 'wiredTiger' }
  });
  console.log(`Local MongoDB ready: mongodb://127.0.0.1:${port}/tribal_ai`);

  const stop = async () => {
    try { await mem.stop({ doCleanup: false }); } catch (e) { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  await new Promise(() => {});
})().catch(e => { console.error(e); process.exit(1); });
