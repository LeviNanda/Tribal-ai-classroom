/**
 * Small request-validation helpers shared by the routes.
 * They always produce the same { error } shape the frontend expects.
 */
const toId = v => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const text = (v, max = 200) => {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ');
  return s && s.length <= max ? s : null;
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const badRequest = message => new HttpError(400, message);
const forbidden = message => new HttpError(403, message || 'You do not have access to this.');
const notFound = message => new HttpError(404, message || 'Not found.');

module.exports = { toId, text, HttpError, badRequest, forbidden, notFound };
