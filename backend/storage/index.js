/**
 * Book storage adapter.
 *
 * Default: local disk. Files live in backend/uploads/books and are NEVER
 * exposed by express.static - they are only streamed through
 * GET /api/books/:id/file, which requires a valid JWT and school-scoped check.
 *
 * S3 / Cloudflare R2 option (documented contract):
 *   BOOK_STORAGE=s3
 *   S3_BUCKET=my-bucket
 *   S3_REGION=auto                 (R2 uses "auto")
 *   S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com   (R2 only)
 *   S3_ACCESS_KEY_ID=...  S3_SECRET_ACCESS_KEY=...
 *   S3_PUBLIC_BASE_URL=https://cdn.example.com/books         (optional)
 *
 * To switch, replace save/read/remove/exists below with SDK calls
 * (e.g. @aws-sdk/client-s3 PutObjectCommand / GetObjectCommand / DeleteObjectCommand)
 * using file_key as the object key. MongoDB keeps only the metadata + file_key.
 */
const fs = require('fs'), path = require('path'), crypto = require('crypto'), multer = require('multer');

const isServerless = !!process.env.VERCEL;
const defaultLocalDir = path.join(__dirname, '..', 'uploads', 'books');
const localDir = isServerless ? path.join('/tmp', 'uploads', 'books') : defaultLocalDir;
try { fs.mkdirSync(localDir, { recursive: true }); } catch (e) { /* serverless/read-only fallback handled by /tmp */ }

/*
 * Upload size limits. Unlimited by default; set MAX_UPLOAD_MB / MAX_COVER_MB
 * in .env to enforce a cap.
 */
const envMb = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n * 1024 * 1024 : null; };
const MAX_BYTES = envMb(process.env.MAX_UPLOAD_MB) || Infinity;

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

const keyPath = key => path.join(localDir, path.basename(String(key || '')));

/* ---------- Subject cover images (JPG/PNG/WebP) ---------- */
const defaultCoverDir = path.join(__dirname, '..', 'uploads', 'covers');
const coverDir = isServerless ? path.join('/tmp', 'uploads', 'covers') : defaultCoverDir;
try { fs.mkdirSync(coverDir, { recursive: true }); } catch (e) { /* serverless/read-only fallback handled by /tmp */ }
// Covers are resized in the browser before upload, so this is already generous;
// it guards the in-memory buffer rather than real usage. Override with MAX_COVER_MB.
const MAX_COVER_BYTES = envMb(process.env.MAX_COVER_MB) || 100 * 1024 * 1024;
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
// Magic-byte check - never trust the client mimetype alone.
function imageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return { ext: 'png', mime: 'image/png' };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  return null;
}
const coverPath = key => path.join(coverDir, path.basename(String(key || '')));

module.exports = {
  mode: process.env.BOOK_STORAGE === 's3' ? 's3' : 'local',
  MAX_BYTES,
  upload,
  save: file => path.basename(file.filename),
  read: key => fs.createReadStream(keyPath(key)),
  remove: key => { try { fs.unlinkSync(keyPath(key)); } catch (e) { /* already gone */ } },
  exists: key => fs.existsSync(keyPath(key)),
  isPdf: key => {
    try {
      const fd = fs.openSync(keyPath(key), 'r'), buf = Buffer.alloc(5);
      fs.readSync(fd, buf, 0, 5, 0); fs.closeSync(fd);
      return buf.toString('ascii', 0, 4) === '%PDF';
    } catch (e) { return false; }
  },
  MAX_COVER_BYTES,
  imageUpload,
  imageType,
  saveCover: (buf, ext) => { const key = crypto.randomUUID() + '.' + ext; fs.writeFileSync(coverPath(key), buf); return key; },
  readCover: key => fs.createReadStream(coverPath(key)),
  removeCover: key => { try { fs.unlinkSync(coverPath(key)); } catch (e) { /* already gone */ } },
  coverExists: key => fs.existsSync(coverPath(key))
};
