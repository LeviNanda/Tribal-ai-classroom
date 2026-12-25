const path = require('path');

// Load local backend env when present (Vercel injects env vars via dashboard).
try { require('dotenv').config({ path: path.join(__dirname, '..', 'backend', '.env') }); } catch (e) { /* ignore */ }

const { connect } = require('../backend/config/db');
const app = require('../backend/app');

let ready;
async function ensureReady() {
  if (!ready) {
    ready = (async () => {
      await connect();
      try {
        const { ensureDefaultClasses } = require('../backend/lib/default-classes');
        await ensureDefaultClasses();
      } catch (e) {
        // Non-fatal on cold start (e.g. DB not ready yet / already seeded).
        console.error('ensureDefaultClasses failed:', e.message);
      }
    })().catch((err) => {
      ready = null; // allow retry on next request
      throw err;
    });
  }
  return ready;
}

module.exports = async (req, res) => {
  try {
    await ensureReady();
    return app(req, res);
  } catch (err) {
    console.error('Serverless handler error:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Server error. Check MONGODB_URI / server logs.' }));
  }
};
