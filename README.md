# Tribal AI Classroom

Multilingual AI-powered educational platform for tribal and rural communities.

MERN stack: **M**ongoDB + **M**ongoose, **E**xpress, **R**eact (Vite), **N**ode.js.

```
backend/    Express API + Mongoose models (own package.json)
frontend/   React app built with Vite (own package.json)
docs        PROJECT_AUDIT.md · SECURITY_AUDIT.md · IMPLEMENTATION_ROADMAP.md
            DEPLOYMENT.md · FINAL_IMPLEMENTATION_REPORT.md
legacy      server.js, public/, db/  (original single-file Express + Postgres app)
```

## Quick start

```powershell
npm run install:all

# terminal 1 - database (skip if you have MongoDB installed / use Atlas)
npm run db

# terminal 2 - seed demo data (once)
npm run seed

# terminal 2 - API
npm run dev:backend

# terminal 3 - React dev server
npm run dev            # http://localhost:5173
```

Production (single server): `npm run build` then `npm start` → http://localhost:3000.

Login for the seeded demo: School ID `GOV-TW-0142`, password `teacher123`.
Set `LOGIN_MODE=school_email` to sign in students with their email.

## Tests

```powershell
npm test               # backend integration suite (node --test)
```

## What is inside

- School-scoped multi-tenant API with JWT auth and role-based access
  (admin / teacher / student)
- Classroom wizard, live class with presenter stage, AI Q&A, smartboard
- Quizzes with answer review and attempt history
- Reports with date filtering and CSV export
- Master management (classes, subjects, covers, history)
- Book repository (PDF upload, preview, replace, delete)
- Student-aware dashboard
- Offline app-shell caching (service worker) and connection status
- AI provider architecture with honest stub, retries, timeouts and logging

See `FINAL_IMPLEMENTATION_REPORT.md` for what is complete, partial or needs an
external integration. See `DEPLOYMENT.md` for production setup.
