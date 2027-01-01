const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit').rateLimit;
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const master = require('./routes/master');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(cors({
  origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map(s => s.trim()) : true,
  credentials: true
}));
app.use(express.json({ limit: '5mb' }));

// ---- IP‑only Wi‑Fi auth: automatically logs in teachers whose IP is inside the school LAN ----
// LAN auto-login disabled: users must sign in through the login page.
// app.use('/', require('./middleware/ipAuth'));

// Coarse API protection; login has its own stricter per-IP + per-school limiter.
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down.' }
});
app.use('/api', apiLimiter);

app.get('/api/health', (_req, res) => {
  const ok = mongoose.connection.readyState === 1;
  res.status(ok ? 200 : 503).json({
    ok,
    db: mongoose.connection.name || null,
    uptime: Math.round(process.uptime()),
    version: require('./package.json').version
  });
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api', require('./routes/core'));
app.use('/api', master.router);
app.use('/api', require('./routes/books'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/model2', require('./routes/model2'));
app.use('/api', require('./routes/chapters'));

// Subject cover files (public images, served at the root like before).
app.get('/covers/:key', master.coverFile);

// Unknown API route -> JSON, never HTML.
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

// Serve the built React app when it exists (single-server production mode).
const dist = path.join(__dirname, '..', 'frontend', 'dist');
if (fs.existsSync(path.join(dist, 'index.html'))) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

// Central error handler.
app.use((err, req, res, next) => {
  if (err.code === 'LIMIT_FILE_SIZE') {
    const { MAX_BYTES, MAX_COVER_BYTES } = require('./storage');
    const isImage = req.originalUrl.startsWith('/api/class-subjects/');
    const limit = isImage ? MAX_COVER_BYTES : MAX_BYTES;
    const what = isImage ? 'image' : 'PDF';
    return res.status(400).json({
      error: Number.isFinite(limit) ? `The ${what} is larger than ${Math.round(limit / (1024 * 1024))} MB.` : `The ${what} is too large.`
    });
  }
  if (err.code === 'BAD_IMAGE_TYPE') return res.status(400).json({ error: 'Only JPG, PNG or WebP images are allowed.' });
  if (err.code === 'BAD_FILE_TYPE' || err.message === 'Only PDF files are allowed.') return res.status(400).json({ error: 'Only PDF files are allowed.' });
  if (err.name === 'CastError' || err.name === 'ValidationError') return res.status(400).json({ error: 'Invalid request.' });
  require('./lib/logger').error('http.error', { path: req.originalUrl, method: req.method, error: err.message });
  if (res.headersSent) return next(err);
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 400;
  res.status(status).json({ error: err.message || 'Invalid request.' });
});

module.exports = app;
