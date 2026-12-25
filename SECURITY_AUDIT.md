# SECURITY AUDIT — Tribal AI Classroom

Date: 2026-12-22 · Scope: MERN app (`backend/`, `frontend/`)

Legend: **Fixed** = corrected in this pass · **Open** = documented, not yet done · **Accepted** = by design

## Findings

| # | Severity | Area | Finding | Status |
| --- | --- | --- | --- | --- |
| 1 | **High** | Authorization | `GET /api/classrooms/:id`, `start`, `end`, `control`, `ask` did not check that the classroom belonged to the caller's school. Any valid token could read/control another school's live class by guessing an ID. | **Fixed** — every classroom route now loads it with `school_id` from the JWT; cross-school requests get 404. |
| 2 | **High** | Authorization | Classroom mutations had no teacher-ownership check. | **Fixed** — start/end/control/delete require the owning teacher or a school admin (403 otherwise). Tests cover it. |
| 3 | Medium | Authorization | `classroomId` sent to the quiz endpoint was stored without validation (cross-school reference). | **Fixed** — the classroom must belong to the caller's school, otherwise it is stored as `null`. |
| 4 | Medium | Secrets | Login UI hardcoded demo credentials; `.env` files with real secrets sat in the project root. | **Fixed** (UI); `.env` stays local and git-ignored. `.env.example` documents the variables. |
| 5 | Medium | Config | No environment validation; the app would start with a missing/short `JWT_SECRET`. | **Fixed** — `backend/lib/env.js` fails fast in production on weak/default secrets, warns otherwise. |
| 6 | Medium | Transport/Headers | No security headers, no global API rate limiting. | **Fixed** — helmet (CSP disabled to keep the Google-Fonts/inline-style design working) and a 1000 req/15 min API limiter; login keeps its stricter 5/15 min per IP+school limiter. |
| 7 | Medium | Multi-tenancy | School isolation relied on ad-hoc filters. | **Reviewed** — every school-owned query derives `school_id` from the JWT; tests assert cross-school isolation for classrooms and books. |
| 8 | Low | Input validation | Many routes trusted raw params (e.g. `+req.params.id`). | **Partially fixed** — classroom routes validate IDs; malformed Mongoose casts return 400 via the error handler. Remaining routes rely on scoped lookups. |
| 9 | Low | Uploads | PDF and image upload validation. | **Reviewed** — multer size limits (25 MB PDF / 2 MB image), MIME + extension checks, magic-byte checks for images and `%PDF` for books, files never served statically, access requires JWT + school scope. |
| 10 | Low | Error leakage | Stack traces could reach clients via Express default handler. | **Fixed** — central error handler logs details server-side and returns generic JSON. |
| 11 | Low | CORS | `cors()` allowed every origin. | **Improved** — `CORS_ORIGIN` configurable; all origins only when unset (dev). |
| 12 | **Open** | Auth | No refresh-token rotation; a 12 h JWT cannot be revoked before expiry. Logout only clears the client. | **Open** — recommended: short-lived access + rotating refresh tokens with a revocation list. |
| 13 | **Open** | Auth | `school_only` login uses one shared school password and selects the first teacher/admin. | **Accepted for demo** — production should use per-user credentials; `school_email` mode already supports them. |
| 14 | **Open** | XSS | AI answers and lesson content are rendered as text (React escapes), but PDFs are embedded from object URLs. | **Accepted** — no `dangerouslySetInnerHTML` is used on user data (only the static SVG sprite). Add a CSP once font hosting is self-hosted. |
| 15 | **Open** | CSRF | Token is sent via the `Authorization` header, not cookies. | **Accepted** — header-based auth is not CSRF-prone; revisit if cookies are introduced. |
| 16 | **Open** | NoSQL injection | Mongoose casts query values; a few regexes are built from user input with escaping. | **Reviewed** — `escapeRegex` used for user-provided patterns. A schema-based validation layer is recommended. |
| 17 | **Open** | Secrets in legacy code | Root `.env` still holds the legacy Postgres URL/secret. | **Open** — legacy app remains for reference; do not deploy it, and rotate those secrets if the folder is shared. |

## Controls verified by the automated tests

- Wrong password → generic 401, rate-limited.
- Cross-school classroom read/manage → 404.
- Same-school non-owner teacher → can view, cannot manage (403).
- Student → 403 on `/classes`, `/books`, `/reports`; quiz read allowed.
- Book file access → 404 for another school.
- Uploaded PDF is streamed with the correct content type and never exposed statically.

## Recommendations (next)

1. Refresh-token rotation + server-side revocation.
2. Per-user login for all roles (retire the shared school password in production).
3. `express-mongo-sanitize`-style input validation and a Joi/Zod schema per route.
4. Self-host fonts and enable a strict CSP.
5. Rotate the legacy Postgres/JWT secrets or delete the legacy `.env`.
