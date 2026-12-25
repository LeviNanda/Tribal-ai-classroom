const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { School, User } = require('../models');
const { h, ciEqual } = require('../lib/helpers');

const router = express.Router();

const LOGIN_MODE = process.env.LOGIN_MODE === 'school_email' ? 'school_email' : 'school_only';
const LOGIN_MAX = 5, LOGIN_WINDOW = 15 * 60 * 1000, loginFails = new Map();
const loginKey = (req, id) => (req.ip || req.socket.remoteAddress || '?') + '|' + String(id || '');
function loginAllowed(key) {
  const now = Date.now(), r = loginFails.get(key);
  if (!r || r.until < now) { loginFails.set(key, { count: 0, until: now + LOGIN_WINDOW }); return true; }
  return r.count < LOGIN_MAX;
}
function loginFail(key) {
  const r = loginFails.get(key) || { count: 0, until: Date.now() + LOGIN_WINDOW };
  r.count++; loginFails.set(key, r);
}
function loginClear(key) { loginFails.delete(key); }
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of loginFails) if (v.until < now) loginFails.delete(k);
}, 5 * 60 * 1000).unref();

// Auto-session for trusted LAN users (ipAuth middleware sets req.user on private IPs).
router.get('/session', h(async (req, res) => {
  if (!req.user || !req.user.id) return res.status(401).json({ error: 'No LAN session.' });
  const expiresIn = process.env.JWT_EXPIRES_IN || '30d';
  const user = { id: req.user.id, name: req.user.name, role: req.user.role, schoolId: req.user.schoolId };
  res.json({ token: jwt.sign(user, process.env.JWT_SECRET, { expiresIn }), user });
}));

router.post('/login', h(async (req, res) => {
  const { schoolId, email, password } = req.body;
  const key = loginKey(req, schoolId || email);
  if (!loginAllowed(key)) return res.status(429).json({ error: 'Too many attempts. Please try again later.' });

  let u;
  if (LOGIN_MODE === 'school_only') {
    if (!schoolId || !password) { loginFail(key); return res.status(401).json({ error: 'School ID or password is incorrect.' }); }
    const s = await School.findOne(ciEqual('code', schoolId));
    if (!s || !s.password_hash || !(await bcrypt.compare(password, s.password_hash))) {
      loginFail(key); return res.status(401).json({ error: 'School ID or password is incorrect.' });
    }
    u = await User.findOne({ school_id: s.id, role: { $in: ['teacher', 'admin'] } }).sort({ role: 1, id: 1 });
  } else {
    if (!schoolId || !email || !password) { loginFail(key); return res.status(401).json({ error: 'School ID, email or password is incorrect.' }); }
    const s = await School.findOne(ciEqual('code', schoolId));
    u = s ? await User.findOne({ ...ciEqual('email', email), school_id: s.id }) : null;
    if (!u || !(await bcrypt.compare(password, u.password_hash))) {
      loginFail(key); return res.status(401).json({ error: 'School ID, email or password is incorrect.' });
    }
  }
  if (!u) { loginFail(key); return res.status(401).json({ error: 'School ID or password is incorrect.' }); }
  loginClear(key);
  const user = { id: u.id, name: u.name, role: u.role, schoolId: u.school_id };
  // Session length is configurable via JWT_EXPIRES_IN (e.g. '12h', '7d', '30d'); default 30d for deployed tablets/classroom PCs.
  const expiresIn = process.env.JWT_EXPIRES_IN || '30d';
  res.json({ token: jwt.sign(user, process.env.JWT_SECRET, { expiresIn }), user });
}));

module.exports = router;
