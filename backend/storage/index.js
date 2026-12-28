/**
 * Storage adapter.
 *
 * Modes:
 * - local (default): files in backend/uploads (dev/tests). Preserves existing behavior.
 * - r2: Cloudflare R2 (S3-compatible). Used in production/Vercel.
 *
 * R2 env vars: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME
 * Optional: R2_PUBLIC_URL (NOT used for private resources), R2_SIGNED_URL_TTL_SECONDS
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const isServerless = !!process.env.VERCEL;
const R2_ENDPOINT = process.env.R2_ENDPOINT || process.env.FILEBASE_ENDPOINT || process.env.endpoint || (process.env.R2_ACCOUNT_ID ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : '');
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || process.env.FILEBASE_ACCESS_KEY_ID || process.env.accessKeyId;
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || process.env.FILEBASE_SECRET_ACCESS_KEY || process.env.secretAccessKey;
const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME || process.env.FILEBASE_BUCKET_NAME;
const R2_REGION = process.env.R2_REGION || process.env.FILEBASE_REGION || process.env.region || 'auto';
const hasR2 = !!(R2_ENDPOINT && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET_NAME);
const mode = hasR2 ? 'r2' : 'local';

const envMb = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n * 1024 * 1024 : null; };
const MAX_BYTES = envMb(process.env.MAX_UPLOAD_MB) || Infinity;
const MAX_COVER_BYTES = envMb(process.env.MAX_COVER_MB) || 100 * 1024 * 1024;
const SIGNED_TTL = Math.max(60, Math.min(3600, +(process.env.R2_SIGNED_URL_TTL_SECONDS || 900))); // 15 min default

function safeKey(key) {
  const base = path.basename(String(key || ''));
  if (!base || base === '.' || base === '..') throw Object.assign(new Error('Invalid file key.'), { status: 400 });
  return base;
}

function bookKeyFromName(name) {
  const safe = path.basename(String(name || 'book.pdf')).replace(/[^a-zA-Z0-9._-]+/g, '_');
  return `books/${crypto.randomUUID()}-${safe.endsWith('.pdf') ? safe : safe + '.pdf'}`;
}
function coverKey(ext) {
  const e = String(ext || 'webp').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'webp';
  return `covers/${crypto.randomUUID()}.${e}`;
}

/* ---------- local backend ---------- */
const defaultLocalDir = path.join(__dirname, '..', 'uploads', 'books');
const localDir = isServerless ? path.join('/tmp', 'uploads', 'books') : defaultLocalDir;
try { fs.mkdirSync(localDir, { recursive: true }); } catch (e) { /* ignore */ }

const disk = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, localDir),
  filename: (_req, file, cb) => cb(null, crypto.randomUUID() + '.pdf')
});
const upload = multer({
  storage: disk,
  limits: { fileSize: MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype !== 'application/pdf' || !/\.pdf$/i.test(file.originalname || '')) {
      return cb(Object.assign(new Error('Only PDF files are allowed.'), { code: 'BAD_FILE_TYPE' }));
    }
    cb(null, true);
  }
});

const localKeyPath = key => path.join(localDir, safeKey(key));

const defaultCoverDir = path.join(__dirname, '..', 'uploads', 'covers');
const coverDir = isServerless ? path.join('/tmp', 'uploads', 'covers') : defaultCoverDir;
try { fs.mkdirSync(coverDir, { recursive: true }); } catch (e) { /* ignore */ }
const coverKeyPath = key => path.join(coverDir, safeKey(key));

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_COVER_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.mimetype || '')) {
      return cb(Object.assign(new Error('Only JPG, PNG or WebP images are allowed.'), { code: 'BAD_IMAGE_TYPE' }));
    }
    cb(null, true);
  }
});

function imageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return { ext: 'png', mime: 'image/png' };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  return null;
}

/* ---------- R2 backend ---------- */
let s3 = null;
function getS3() {
  if (s3) return s3;
  const { S3Client } = require('@aws-sdk/client-s3');
  s3 = new S3Client({
    region: R2_REGION,
    endpoint: R2_ENDPOINT,
    credentials: {
      accessKeyId: R2_ACCESS_KEY_ID,
      secretAccessKey: R2_SECRET_ACCESS_KEY,
    },
    forcePathStyle: true,
  });
  return s3;
}
const bucket = () => R2_BUCKET_NAME;

async function r2Put(key, body, contentType) {
  const { PutObjectCommand } = require('@aws-sdk/client-s3');
  await getS3().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }));
  return key;
}
async function r2GetStream(key) {
  const { GetObjectCommand } = require('@aws-sdk/client-s3');
  const r = await getS3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  return r.Body; // Node readable stream
}
async function r2Head(key) {
  const { HeadObjectCommand } = require('@aws-sdk/client-s3');
  try { return await getS3().send(new HeadObjectCommand({ Bucket: bucket(), Key: key })); }
  catch (e) { if (e?.$metadata?.httpStatusCode === 404 || e?.name === 'NotFound') return null; throw e; }
}
async function r2Delete(key) {
  const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
  try { await getS3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key })); } catch (e) { /* already gone */ }
}
async function r2SignedGet(key, { filename, download = false, contentType } = {}) {
  const { GetObjectCommand } = require('@aws-sdk/client-s3');
  const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
  const cmd = new GetObjectCommand({
    Bucket: bucket(), Key: key,
    ...(contentType ? { ResponseContentType: contentType } : {}),
    ...(filename ? { ResponseContentDisposition: `${download ? 'attachment' : 'inline'}; filename="${path.basename(filename).replace(/"/g, '')}"` } : {}),
  });
  return getSignedUrl(getS3(), cmd, { expiresIn: SIGNED_TTL });
}
async function r2SignedPut({ key, contentType, contentLength }) {
  const { PutObjectCommand } = require('@aws-sdk/client-s3');
  const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
  // NOTE: Do not sign ContentLength here. Some S3-compatible providers (e.g. Filebase)
  // can reject signed PUTs when ContentLength is included for certain content types.
  // Size is validated at presign request time and again at finalize.
  const cmd = new PutObjectCommand({
    Bucket: bucket(), Key: key, ContentType: contentType,
  });
  const uploadUrl = await getSignedUrl(getS3(), cmd, { expiresIn: SIGNED_TTL });
  return { uploadUrl, key, method: 'PUT', headers: { 'Content-Type': contentType }, expiresIn: SIGNED_TTL };
}

function normalizeStoredKey(key) {
  // Support legacy local keys (filename only) and new R2 keys (books/..., covers/...)
  const raw = String(key || '');
  if (!raw) return '';
  if (raw.includes('/')) return raw.replace(/^\/+/, '');
  return raw; // legacy filename
}

/* ---------- unified API ---------- */
const api = {
  mode,
  isR2: () => mode === 'r2',
  MAX_BYTES,
  MAX_COVER_BYTES,
  SIGNED_TTL,
  upload,
  imageUpload,
  imageType,

  // Books
  save: async (file) => {
    const key = safeKey(file.filename);
    if (mode !== 'r2') return key;
    // Fallback path (should not be used for direct uploads): move local file to R2
    const body = fs.createReadStream(localKeyPath(key));
    await r2Put(`books/${key}`, body, 'application/pdf');
    try { fs.unlinkSync(localKeyPath(key)); } catch (e) { /* ignore */ }
    return `books/${key}`;
  },
  read: async (key) => {
    const k = normalizeStoredKey(key);
    if (mode === 'r2') return r2GetStream(k.includes('/') ? k : `books/${k}`);
    return fs.createReadStream(localKeyPath(k));
  },
  signedBookUrl: async (key, { filename, download = false } = {}) => {
    const k = normalizeStoredKey(key);
    if (mode !== 'r2') return null;
    return r2SignedGet(k.includes('/') ? k : `books/${k}`, { filename, download, contentType: 'application/pdf' });
  },
  remove: async (key) => {
    const k = normalizeStoredKey(key);
    if (mode === 'r2') return r2Delete(k.includes('/') ? k : `books/${k}`);
    try { fs.unlinkSync(localKeyPath(k)); } catch (e) { /* already gone */ }
  },
  exists: async (key) => {
    const k = normalizeStoredKey(key);
    if (mode === 'r2') return !!(await r2Head(k.includes('/') ? k : `books/${k}`));
    return fs.existsSync(localKeyPath(k));
  },
  isPdf: async (key) => {
    const k = normalizeStoredKey(key);
    try {
      if (mode === 'r2') {
        const stream = await r2GetStream(k.includes('/') ? k : `books/${k}`);
        const chunks = [];
        try {
          for await (const chunk of stream) { chunks.push(Buffer.from(chunk)); if (Buffer.concat(chunks).length >= 5) break; }
        } finally {
          if (stream && typeof stream.destroy === 'function') stream.destroy();
        }
        const buf = Buffer.concat(chunks).slice(0, 5);
        return buf.toString('ascii', 0, 4) === '%PDF';
      }
      const fd = fs.openSync(localKeyPath(k), 'r');
      const buf = Buffer.alloc(5);
      fs.readSync(fd, buf, 0, 5, 0); fs.closeSync(fd);
      return buf.toString('ascii', 0, 4) === '%PDF';
    } catch (e) { return false; }
  },
  head: async (key) => {
    const k = normalizeStoredKey(key);
    if (mode === 'r2') return r2Head(k.includes('/') ? k : `books/${k}`);
    try { const st = fs.statSync(localKeyPath(k)); return { ContentLength: st.size }; } catch (e) { return null; }
  },
  presignBookUpload: async ({ filename, contentType, size, schoolId }) => {
    if (mode !== 'r2') return null;
    const name = String(filename || 'book.pdf');
    if (!/\.pdf$/i.test(name)) throw Object.assign(new Error('Only PDF files are allowed.'), { status: 400 });
    if (String(contentType || '').toLowerCase() !== 'application/pdf') throw Object.assign(new Error('Only PDF files are allowed.'), { status: 400 });
    if (Number.isFinite(MAX_BYTES) && Number(size) > MAX_BYTES) throw Object.assign(new Error(`The PDF is larger than ${Math.round(MAX_BYTES / (1024 * 1024))} MB.`), { status: 400 });
    const key = `books/school-${schoolId}/${crypto.randomUUID()}-${path.basename(name).replace(/[^a-zA-Z0-9._-]+/g, '_')}`;
    return r2SignedPut({ key, contentType: 'application/pdf', contentLength: Number(size) || undefined });
  },

  // Covers
  saveCover: async (buf, ext, { schoolId } = {}) => {
    const name = crypto.randomUUID() + '.' + ext;
    if (mode !== 'r2') {
      fs.writeFileSync(coverKeyPath(name), buf);
      return name; // legacy local filename
    }
    const key = `covers/school-${schoolId || '0'}/${name}`;
    await r2Put(key, buf, ext === 'png' ? 'image/png' : ext === 'jpg' ? 'image/jpeg' : 'image/webp');
    return key; // full R2 key
  },
  readCover: async (key) => {
    const k = normalizeStoredKey(key);
    if (mode === 'r2') return r2GetStream(k.includes('/') ? k : `covers/${k}`);
    return fs.createReadStream(coverKeyPath(k));
  },
  signedCoverUrl: async (key) => {
    const k = normalizeStoredKey(key);
    if (mode !== 'r2') return null;
    const mime = /\.png$/i.test(k) ? 'image/png' : /\.jpe?g$/i.test(k) ? 'image/jpeg' : 'image/webp';
    return r2SignedGet(k.includes('/') ? k : `covers/${k}`, { contentType: mime });
  },
  removeCover: async (key) => {
    const k = normalizeStoredKey(key);
    if (!k) return;
    if (mode === 'r2') return r2Delete(k.includes('/') ? k : `covers/${k}`);
    try { fs.unlinkSync(coverKeyPath(k)); } catch (e) { /* already gone */ }
  },
  coverExists: async (key) => {
    const k = normalizeStoredKey(key);
    if (!k) return false;
    if (mode === 'r2') return !!(await r2Head(k.includes('/') ? k : `covers/${k}`));
    return fs.existsSync(coverKeyPath(k));
  },
  presignCoverUpload: async ({ contentType, size, schoolId }) => {
    if (mode !== 'r2') return null;
    const allowed = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    const ext = allowed[String(contentType || '').toLowerCase()];
    if (!ext) throw Object.assign(new Error('Only JPG, PNG or WebP images are allowed.'), { status: 400 });
    if (Number.isFinite(MAX_COVER_BYTES) && Number(size) > MAX_COVER_BYTES) throw Object.assign(new Error('The image is too large.'), { status: 400 });
    const key = `covers/school-${schoolId}/${crypto.randomUUID()}.${ext}`;
    return r2SignedPut({ key, contentType: String(contentType).toLowerCase(), contentLength: Number(size) || undefined });
  },

  // Audio (TTS cache)
  audioKey: (hash) => `audio/${safeKey(hash)}.wav`,
  saveAudio: async (key, buf) => {
    const k = normalizeStoredKey(key);
    if (mode !== 'r2') {
      const p = path.join(localDir, safeKey(path.basename(k)));
      fs.writeFileSync(p, buf);
      return safeKey(path.basename(k));
    }
    await r2Put(k, buf, 'audio/wav');
    return k;
  },
  readAudio: async (key) => {
    const k = normalizeStoredKey(key);
    if (mode === 'r2') return r2GetStream(k.includes('/') ? k : `audio/${k}`);
    return fs.createReadStream(localKeyPath(k));
  },
  signedAudioUrl: async (key) => {
    const k = normalizeStoredKey(key);
    if (mode !== 'r2') return null;
    return r2SignedGet(k.includes('/') ? k : `audio/${k}`, { contentType: 'audio/wav' });
  },
  audioExists: async (key) => {
    const k = normalizeStoredKey(key);
    if (!k) return false;
    if (mode === 'r2') return !!(await r2Head(k.includes('/') ? k : `audio/${k}`));
    return fs.existsSync(localKeyPath(k));
  },
  audioHead: async (key) => {
    const k = normalizeStoredKey(key);
    if (mode === 'r2') return r2Head(k.includes('/') ? k : `audio/${k}`);
    try { const st = fs.statSync(localKeyPath(k)); return { ContentLength: st.size }; } catch (e) { return null; }
  },

  // Lesson Santali audio (teacher-approved)
  presignLessonAudioUpload: async ({ filename, contentType, size, schoolId, lessonId }) => {
    if (mode !== 'r2') return null;
    const name = String(filename || 'audio');
    const ext = /.mp3$/i.test(name) || String(contentType).toLowerCase() === 'audio/mpeg' ? 'mp3'
      : (/.wav$/i.test(name) || String(contentType).toLowerCase().includes('wav') ? 'wav' : '');
    if (!ext) throw Object.assign(new Error('Only WAV or MP3 files are allowed.'), { status: 400 });
    const ct = ext === 'mp3' ? 'audio/mpeg' : 'audio/wav';
    const max = 25 * 1024 * 1024;
    if (Number(size) > max) throw Object.assign(new Error('Audio file is too large (max 25 MB).'), { status: 400 });
    const key = `lesson-audio/school-${schoolId}/lesson-${lessonId}/${crypto.randomUUID()}.${ext}`;
    return r2SignedPut({ key, contentType: ct, contentLength: Number(size) || undefined });
  },
  saveLessonAudio: async (file, { schoolId, lessonId }) => {
    const name = String(file?.originalname || 'audio');
    const ext = /.mp3$/i.test(name) ? 'mp3' : (/.wav$/i.test(name) ? 'wav' : '');
    if (!ext) throw Object.assign(new Error('Only WAV or MP3 files are allowed.'), { status: 400 });
    const key = `lesson-audio/school-${schoolId}/lesson-${lessonId}/${crypto.randomUUID()}.${ext}`;
    if (mode !== 'r2') {
      // local: file already saved by multer as filename; keep it
      return file.filename;
    }
    const data = await fs.promises.readFile(file.path);
    await r2Put(key, data, ext === 'mp3' ? 'audio/mpeg' : 'audio/wav');
    try { fs.unlinkSync(file.path); } catch {}
    return key;
  },
  readLessonAudio: async (key) => {
    const k = normalizeStoredKey(key);
    if (mode === 'r2') return r2GetStream(k.includes('/') ? k : `lesson-audio/${k}`);
    return fs.createReadStream(localKeyPath(k));
  },
  signedLessonAudioUrl: async (key, contentType) => {
    const k = normalizeStoredKey(key);
    if (mode !== 'r2') return null;
    return r2SignedGet(k.includes('/') ? k : `lesson-audio/${k}`, { contentType: contentType || undefined });
  },
  lessonAudioHead: async (key) => {
    const k = normalizeStoredKey(key);
    if (mode === 'r2') return r2Head(k.includes('/') ? k : `lesson-audio/${k}`);
    try { const st = fs.statSync(localKeyPath(k)); return { ContentLength: st.size }; } catch (e) { return null; }
  },
  removeLessonAudio: async (key) => {
    const k = normalizeStoredKey(key);
    if (!k) return;
    if (mode === 'r2') return r2Delete(k.includes('/') ? k : `lesson-audio/${k}`);
    try { fs.unlinkSync(localKeyPath(k)); } catch {}
  },
};

module.exports = api;
