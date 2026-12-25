const jwt = require('jsonwebtoken');

const auth = (req, res, next) => {
  try {
    req.user = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Please sign in again.' });
  }
};

const teacherOnly = (req, res, next) =>
  req.user.role === 'student' ? res.status(403).json({ error: 'Teachers only.' }) : next();

module.exports = { auth, teacherOnly };
