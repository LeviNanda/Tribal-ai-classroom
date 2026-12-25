/**
 * Validates environment configuration before the app starts.
 * Throws on values that would be unsafe in production.
 */
const DEV_SECRETS = [
  'tribal-ai-classroom-local-dev-secret-9f2c4b7a1e6d',
  'local-dev-secret-change-me-9f2c4b7a1e6d',
  'change-me-to-a-long-random-string'
];

function validateEnv() {
  const problems = [];
  const warnings = [];
  const secret = process.env.JWT_SECRET;
  const isProd = process.env.NODE_ENV === 'production';

  if (!secret) problems.push('JWT_SECRET is required.');
  else if (secret.length < 32) warnings.push('JWT_SECRET is shorter than 32 characters.');
  if (isProd && secret && (DEV_SECRETS.includes(secret) || secret.length < 32)) {
    problems.push('JWT_SECRET must be a strong, unique value in production.');
  }
  if (!process.env.MONGODB_URI) warnings.push('MONGODB_URI is not set; an embedded development MongoDB will be used.');
  if (!process.env.CORS_ORIGIN && isProd) warnings.push('CORS_ORIGIN is not set; all origins are allowed.');
  if (process.env.PORT && !/^\d+$/.test(String(process.env.PORT))) problems.push('PORT must be a number.');

  return { problems, warnings };
}

module.exports = { validateEnv };
