const mongoose = require('mongoose');

// Cache connection across serverless invocations.
let cached = global.__mongooseConn;
if (!cached) cached = global.__mongooseConn = { conn: null, promise: null };

/**
 * Connect to MongoDB.
 * - MONGODB_URI set  -> connect to it (local mongod, Atlas, ...).
 * - MONGODB_URI empty -> start an embedded MongoDB for development
 *   (mongodb-memory-server) so the MERN stack runs with zero installs.
 */
async function connect() {
  if (cached.conn && mongoose.connection.readyState === 1) return cached.conn;
  if (cached.promise) return cached.promise;

  let uri = process.env.MONGODB_URI;
  let mem = null;

  cached.promise = (async () => {
    if (!uri) {
      if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
        throw new Error('MONGODB_URI is required in production/Vercel. Set it to a MongoDB Atlas connection string.');
      }
      // Embedded MongoDB is for local dev only (not supported on Vercel/serverless).
      const path = require('path');
      const fs = require('fs');
      const { MongoMemoryServer } = require('mongodb-memory-server');
      const dbPath = path.join(__dirname, '..', '.mongo-data');
      fs.mkdirSync(dbPath, { recursive: true });
      mem = await MongoMemoryServer.create({
        instance: { port: +(process.env.MONGO_PORT || 27017), dbPath, storageEngine: 'wiredTiger' }
      });
      uri = mem.getUri('tribal_ai');
      console.log('Using embedded MongoDB at', uri);
      const stop = async () => {
        try { await mongoose.disconnect(); } catch (e) { /* ignore */ }
        try { await mem.stop({ doCleanup: false }); } catch (e) { /* ignore */ }
        process.exit(0);
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
    }

    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
    });
    console.log('MongoDB connected:', uri.replace(/\/\/[^@/]+@/, '//***@'));
    cached.conn = { uri, mem };
    return cached.conn;
  })().catch((err) => {
    cached.promise = null;
    throw err;
  });

  return cached.promise;
}

module.exports = { connect };
