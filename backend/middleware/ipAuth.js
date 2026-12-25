// ipAuth.js – auto‑login when the request originates from a private (office) network.
// ------------------------------------------------------------------
// This middleware logs in the demo teacher (the account created by `npm run seed`)
// automatically for any request whose source IP is a private RFC 1918 address:
//   10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
// Requests from public IPs (e.g. cellular data, home Wi‑Fi on a public IP) will
// fall through to the normal `auth` guard and show the login form.
// ------------------------------------------------------------------

const { User } = require('../models');

// Helper: check if an IP is a private RFC 1918 address
function isPrivateIp(ip) {
  // Strip possible IPv4‑mapped IPv6 prefix
  const clean = ip.replace(/^::ffff:/, '');
  return (
    clean.startsWith('10.') ||
    (clean.startsWith('172.') && parseInt(clean.slice(5, 7), 10) >= 16 && parseInt(clean.slice(5, 7), 10) <= 31) ||
    clean.startsWith('192.168.')
  );
}

// ---------------------------------------------------------------
// Express middleware
// ---------------------------------------------------------------
module.exports = function ipAuth(req, res, next) {
  const clientIp = req.ip || req.socket.remoteAddress || '';

  // If the IP is NOT a private office IP, let the normal auth flow run.
  if (!isPrivateIp(clientIp)) return next();

  // IP is private (likely office LAN) → try to attach the demo teacher.
  User.findOne({ school_id: 1, role: 'teacher' })
    .then(user => {
      if (user) {
        // Attach a minimal user object that the existing guards expect.
        req.user = {
          id: user.id,
          name: user.name,
          role: user.role,
          schoolId: user.school_id
        };
        // optional console log (remove in production)
        // console.log(`[ipAuth] Auto‑login for teacher ${user.name} (IP=${clientIp})`);
      }
      // If no teacher record is found, req.user stays undefined;
      // the downstream route guard will return 401/403 as usual.
      next();
    })
    .catch(err => {
      console.error('[ipAuth] DB error:', err);
      res.status(500).json({ error: 'Internal auth failure.' });
    });
};