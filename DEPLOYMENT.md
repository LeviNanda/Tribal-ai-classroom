# DEPLOYMENT GUIDE

## Prerequisites

- Node.js 20+ (tested on 22)
- MongoDB 7 (Atlas or self-hosted) for production
- A reverse proxy or managed platform with HTTPS

## Environment variables

### backend/.env

| Variable | Required | Description |
| --- | --- | --- |
| `MONGODB_URI` | yes (prod) | `mongodb+srv://user:pass@cluster.mongodb.net/tribal_ai` or `mongodb://127.0.0.1:27017/tribal_ai`. Empty = embedded dev MongoDB. |
| `JWT_SECRET` | yes | Long random string (32+ chars). The server refuses to start in production with a weak/default value. |
| `PORT` | no | API port (default 3000). |
| `CORS_ORIGIN` | recommended | Comma-separated allowed origins, e.g. `https://app.example.org`. |
| `LOGIN_MODE` | no | `school_only` (default) or `school_email`. |
| `AI_PROVIDER` | no | `stub` (default, honest placeholders) or `http`. |
| `AI_BASE_URL` | with `http` | Base URL of the AI service implementing the provider contract. |
| `AI_API_KEY` | with `http` | Bearer token for the AI service. |
| `AI_TIMEOUT_MS` / `AI_RETRIES` | no | AI call timeout (20000) and retry count (2). |
| `LOG_LEVEL` | no | `debug`, `info` (default), `warn`, `error`. |
| `BOOK_STORAGE` | no | `local` (default) or `s3` (adapter contract in `backend/storage/index.js`). |

### frontend

No variables are needed for the default setup: the React app calls `/api` on the same origin (dev: Vite proxies to `:3000`).

## Install

```powershell
npm run install:all   # root + backend + frontend
```

## Build and run (single server, recommended)

```powershell
cd frontend
npm run build          # creates frontend/dist

cd ..
$env:NODE_ENV='production'
npm start              # backend serves the API and the built React app on :3000
```

Open http://localhost:3000.

## Development (two servers)

```powershell
# terminal 1 - database (only if you have no MongoDB installed)
npm run db

# terminal 2 - API
npm run dev:backend

# terminal 3 - React
npm run dev            # http://localhost:5173
```

## Seed data

```powershell
npm run seed
```

Creates the demo school `GOV-TW-0142` (password `teacher123`), a teacher, three students, classes 4–6, subjects and chapters with lessons/questions. **Change the demo password before any real deployment.**

## Health check

`GET /api/health` → `{ ok, db, uptime, version }` (503 when MongoDB is down). Point your platform's health probe here.

## MongoDB in production

- Use MongoDB Atlas (or a managed cluster) with a dedicated database user and IP allow-list.
- Enable daily backups / point-in-time recovery.
- Manual backup: `mongodump --uri "$env:MONGODB_URI" --out backups/$(Get-Date -Format yyyyMMdd)`
- Restore: `mongorestore --uri "$env:MONGODB_URI" backups\<date>`

## File storage

Book PDFs and cover images live in `backend/uploads/` by default. Mount a persistent volume, or implement the documented S3/R2 adapter in `backend/storage/index.js` for multi-instance deployments.

## Production checklist

- [ ] Strong unique `JWT_SECRET`, real `MONGODB_URI`
- [ ] Change the demo school password / create real users
- [ ] `CORS_ORIGIN` set to the real frontend origin
- [ ] HTTPS termination (reverse proxy or platform)
- [ ] Persistent storage for `backend/uploads`
- [ ] Health probe on `/api/health`
- [ ] Log collection (`LOG_LEVEL=info`, JSON logs on stdout/stderr)
- [ ] Database backups enabled
- [ ] Rotate or remove the legacy root `.env` (Postgres/JWT secrets)
