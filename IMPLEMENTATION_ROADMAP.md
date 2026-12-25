# IMPLEMENTATION ROADMAP — Tribal AI Classroom

Living plan for turning the working MERN app into a production platform.
Status as of 2026-12-22.

## Phase 1 — Foundation (DONE)

- [x] MERN conversion: Express API + Mongoose models, React/Vite frontend
- [x] Same REST contract as the original app (no rewrite of the data shapes)
- [x] Numeric `id` strategy so references survive the SQL → MongoDB migration
- [x] Separate `backend/` and `frontend/` packages, connected via Vite proxy in dev
      and by the backend serving `frontend/dist` in production
- [x] Root `npm start` launches the MERN app; legacy app moved to `start:legacy`

## Phase 2 — Security & correctness (DONE in this pass)

- [x] School isolation on every classroom route (was missing)
- [x] Teacher ownership checks for classroom mutations
- [x] Helmet security headers, API rate limiting, JSON 404s, central error handler
- [x] Environment validation (refuse weak JWT secrets in production)
- [x] Structured JSON logging
- [x] Remove hardcoded demo credentials from the login UI
- [x] Backend integration test suite (10 tests: auth, isolation, ownership,
      lifecycle, quiz, master sync, uploads, reports)

## Phase 3 — Product depth (PARTIALLY DONE)

- [x] Student-aware dashboard and role-based navigation
- [x] Live classroom: playback speed, fullscreen, topic progress, Q&A history panel,
      role-aware controls, local smartboard
- [x] Quiz: answer review, elapsed time, attempt history
- [x] Reports: date filtering + CSV export
- [x] App-shell service worker + offline banner
- [ ] Student portal as a dedicated experience (achievements, learning history pages)
- [ ] Real-time classroom sync between teacher and students (needs WebSocket/SSE)
- [ ] Shared smartboard (currently per-browser)
- [ ] Avatar lip-sync / video presenter (needs an external avatar service adapter)

## Phase 3b — Dynamic class & subject management (DONE)

- [x] Odisha State Board defaults for Classes 3-8 (idempotent seed, `backend/seed/curriculum.js`)
- [x] Central subject directory (category, code, Odia name, description, textbook, active flag)
- [x] Class-subject relationship fields (academic year, mandatory/optional, language option, active, textbook)
- [x] Directory APIs with search/category/class filters, edit, deactivate and safe delete
- [x] Master Management workflow: Classes -> View Subjects -> Add (existing/new) / Edit / Remove
- [x] Classroom wizard and Book Repository read the same database relationships (no hardcoded subject list)
- [x] Tests: curriculum idempotency, dynamic subject lifecycle, duplicate prevention, deactivation, wizard visibility, permissions

## Phase 4 — AI engine (INTERFACE DONE, PROVIDER PENDING)

- [x] Provider architecture with timeout, retries, usage logging, honest stub
- [x] Interface for narrate, answer, transcribe, translate, evaluateAnswer,
      indexBook, generateLesson, tts, searchContent
- [x] Clear 503 "AI unavailable" state instead of fabricated answers
- [ ] Connect a real model provider (key + `AI_PROVIDER=http`, `AI_BASE_URL`)
- [ ] Curriculum-grounded retrieval (index approved books, cite sources)
- [ ] Speech recognition for Santali/Ho/Mundari/Kui (only after real model testing)

## Phase 5 — Multilingual & tribal languages (PARTIAL)

- [x] Ol Chiki/Odia/Devanagari font stack and script glyphs
- [x] Language-aware lesson/narration interfaces
- [ ] Verified vocabulary lists and translation memory
- [ ] Human translation review/approval workflow (needs schema + UI)
- [ ] Per-language STT/TTS only where a model is actually validated

## Phase 6 — Offline first (FOUNDATION DONE)

- [x] Service worker caching the app shell and static assets (never API/auth data)
- [x] Online/offline status banner
- [ ] Downloadable lessons and approved resources
- [ ] Local progress queue with retry + conflict handling
- [ ] Background sync tests

## Phase 7 — Production readiness (PARTIAL)

- [x] Health endpoint, env validation, structured logs, JSON errors
- [x] Deployment documentation (`DEPLOYMENT.md`)
- [x] Production build verified
- [ ] MongoDB Atlas deployment + backups rehearsal
- [ ] Error monitoring (e.g. Sentry) and log shipping
- [ ] HTTPS reverse proxy / managed platform hardening checklist
- [ ] Frontend component tests (Vitest + Testing Library)
- [ ] Load testing

## Guiding rules

1. Never claim a feature works until it is tested.
2. Never invent tribal-language content or pretend the stub is real AI.
3. Keep the warm tribal design identity; no generic SaaS restyle.
4. Preserve existing functionality while improving it.
