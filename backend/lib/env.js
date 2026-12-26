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
  const isVercel = !!process.env.VERCEL;
  const strict = isProd || isVercel;

  if (!secret) problems.push('JWT_SECRET is required.');
  else if (secret.length < 32) warnings.push('JWT_SECRET is shorter than 32 characters.');
  if (strict && secret && (DEV_SECRETS.includes(secret) || secret.length < 32)) {
    problems.push('JWT_SECRET must be a strong, unique value in production.');
  }

  if (!process.env.MONGODB_URI) {
    if (strict) problems.push('MONGODB_URI is required in production/Vercel (MongoDB Atlas). Embedded MongoDB is disabled.');
    else warnings.push('MONGODB_URI is not set; an embedded development MongoDB will be used.');
  }

  if (!process.env.CORS_ORIGIN && isProd) warnings.push('CORS_ORIGIN is not set; all origins are allowed.');
  if (process.env.PORT && !/^\d+$/.test(String(process.env.PORT))) problems.push('PORT must be a number.');

  // S3-compatible storage (Cloudflare R2 / Filebase / etc.) for persistent uploads.
  const hasEndpoint = !!(process.env.R2_ENDPOINT || process.env.FILEBASE_ENDPOINT || process.env.endpoint || process.env.R2_ACCOUNT_ID);
  const accessKey = process.env.R2_ACCESS_KEY_ID || process.env.FILEBASE_ACCESS_KEY_ID || process.env.accessKeyId;
  const secretKey = process.env.R2_SECRET_ACCESS_KEY || process.env.FILEBASE_SECRET_ACCESS_KEY || process.env.secretAccessKey;
  const bucketName = process.env.R2_BUCKET_NAME || process.env.FILEBASE_BUCKET_NAME;
  const r2Vals = [accessKey, secretKey, bucketName].filter(Boolean);
  const anyR2 = hasEndpoint || r2Vals.length > 0;
  if (strict && !anyR2) {
    warnings.push('Object storage (R2/Filebase) is not configured; uploads will use ephemeral /tmp storage on serverless and will not persist.');
  } else if (anyR2 && (!hasEndpoint || r2Vals.length < 3)) {
    const missing = [];
    if (!hasEndpoint) missing.push('R2_ENDPOINT/FILEBASE_ENDPOINT');
    if (!accessKey) missing.push('R2_ACCESS_KEY_ID/FILEBASE_ACCESS_KEY_ID');
    if (!secretKey) missing.push('R2_SECRET_ACCESS_KEY/FILEBASE_SECRET_ACCESS_KEY');
    if (!bucketName) missing.push('R2_BUCKET_NAME/FILEBASE_BUCKET_NAME');
    warnings.push(`Incomplete storage config (storage disabled until fixed). Missing: ${missing.join(', ')}.`);
  }

  return { problems, warnings };
}

module.exports = { validateEnv };
