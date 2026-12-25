# PROJECT AUDIT — Tribal AI Classroom

Date: 2026-12-22 · Scope: entire repository at `tribal-ai-classroom/`

## 1. Repository map: active vs legacy

| Area | Status | Notes |
| --- | --- | --- |
| `backend/` | **Active** | Express + Mongoose API, own `package.json` |
| `frontend/` | **Active** | React 18 + Vite SPA, own `package.json` |
| `server.js`, `public/index.html`, `db/`, `ai/`, `storage/`, `covers.js` | **Legacy** | Original single-file Express + Postgres app, kept for reference only |
| `.pgdata/`, root `.env` | **Legacy** | Embedded Postgres data and legacy env |
| `public/index.html.bak`, `public/index.html.corrupt` | **Dead files** | Old backups, not referenced anywhere |
| `=0` | **Dead file** | Empty file from a mistyped command (removed) |

Active entry points:
- Backend: `backend/server.js` → `backend/app.js` (Express app exported for tests)
- Frontend: `frontend/index.html` → `frontend/src/main.jsx` → `frontend/src/App.jsx` (hash router)
- Root: `npm start` now launches the MERN backend; `npm run start:legacy` runs the old app.

## 2. Architecture

- **Database**: MongoDB via Mongoose. Every document keeps the numeric `id` the old API returned (auto-increment `Counter` collection), so the frontend and all cross-references stayed compatible during the migration.
- **Auth**: JWT (12 h) with `{ id, name, role, schoolId }`. Two login modes: `school_only` (School ID + shared school password, default) and `school_email` (legacy per-user email flow, needed for student logins).
- **Multi-tenancy**: every school-owned document carries `school_id`; routes derive it from the JWT, never from the request body.
- **AI**: `backend/ai/provider.js` is the only AI surface. Default is an honest offline stub; `AI_PROVIDER=http` calls an external service.
- **File storage**: local disk adapter for book PDFs and subject cover images (`backend/storage/index.js`), S3/R2 contract documented.

## 3. Page → API map (React app)

| Page | API calls |
| --- | --- |
| Login | `POST /api/auth/login` |
| Home | `GET /api/dashboard`, `GET /api/classrooms` |
| Classrooms | `GET /api/classrooms`, `GET /api/meta`, `POST /api/classrooms/:id/start`, `DELETE /api/classrooms/:id` |
| Wizard | `GET /api/meta`, `GET /api/classes`, `GET /api/classes/:id/subjects` or `GET /api/subjects?class=`, `GET /api/modules`, `GET /api/modules/:id/lessons`, `POST /api/classrooms` |
| Live | `GET /api/classrooms/:id`, `GET /api/meta`, `GET /api/classrooms/:id/questions`, `POST .../start`, `POST .../control`, `POST .../ask`, `POST .../end` |
| Quiz | `GET /api/classrooms`, `GET/POST /api/modules/:id/quiz`, `GET /api/attempts/mine` |
| Reports | `GET /api/reports` (`class`, `subject`, `from`, `to`) |
| Settings | `GET/PUT /api/settings` |
| Master | `GET/POST/PUT/DELETE /api/classes`, `/api/subjects`, `GET /api/class-subjects`, `GET /api/classes/:id/subjects`, `GET /api/subjects/suggestions`, `POST /api/class-subjects/sync`, `POST/DELETE /api/class-subjects/:id/cover`, `GET /api/master-history` |
| Books | `GET /api/classes`, `GET /api/class-subjects`, `GET /api/classes/:id/subjects`, `GET/POST/PUT/DELETE /api/books`, `GET /api/books/:id/file` |

## 4. Authorization boundaries

- `teacherOnly`: master data, books, reports, classroom mutations.
- Classroom read: any member of the same school. Classroom manage (start/end/control/delete): owning teacher or school admin.
- Students: may read their school's classrooms, ask questions, and take quizzes. Teacher-only APIs return 403.
- Books and book files are school-scoped and teacher-only.

## 5. Findings (verified in code, not assumed)

Working:
- School login with rate limiting, JWT auth, role checks.
- Classroom creation wizard (class → subject → chapter → topics → language → presenter → review), live class controls, ask-the-AI flow, quiz scoring, reports, settings, master management, book repository.
- Subject cover upload/reset and propagation to wizard/books/master views.

Incomplete / mocked / broken before this pass:
- **Missing `GET /api/subjects`**: the directory endpoint was never ported, so the Master page's subject list request failed. Added with search/category/class filters, and covered by tests.
- **Mocked AI**: the stub answers with placeholder text; no model is connected. The presenter is a static image with CSS animation, not a lip-synced avatar.
- **Cross-school classroom access**: `GET /api/classrooms/:id` and the live controls did not verify school ownership (any valid token could read or control any classroom by ID). Fixed.
- **No student experience**: dashboard was teacher-only in shape; reports were visible in the student nav though the API rejects students. Fixed (student dashboard + nav).
- **Hardcoded demo credentials** in the login form. Removed.
- **No tests**. Backend integration suite added (10 tests).
- **No security headers, no API rate limiting, no env validation**. Added.
- **Two competing servers/frontends** in one repo. Documented; root start command now targets the MERN app.
- **No offline support**. App-shell service worker added; lesson download/sync queue still missing.
- **No smartboard**. Local canvas smartboard added to the live classroom.
- **No answer review / attempt history** in quizzes. Added.

## 6. Data relationships

`School 1─n User`, `School 1─n Class`, `School 1─n Subject`, `Class n─n Subject` via `ClassSubject`, `ClassSubject 1─n Book`, `Module 1─n Lesson/Question`, `Classroom n─1 Module`, `Classroom 1─n Session`, `Session 1─n Interaction`, `Attempt → User/Module/Classroom`, `MasterHistory → School/User`.

Orphan prevention: classroom deletion removes its sessions and interactions (attempts keep a nullable classroom reference); master deletion removes dependent class-subjects/books/chapters and their files, keeping chapters referenced by classrooms or attempts.
