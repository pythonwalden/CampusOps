# Implementation decisions

## Backend slice (T3–T7)

- The Node fallback uses `node:sqlite` with `BEGIN IMMEDIATE`; all domain operations can join an existing transaction so confirmation owns the single atomic boundary.
- Confirmation token hashes are durable in SQLite. The plaintext token is kept only in the app process after planning and is returned through the owning session's run view. Restarting the process drops access to an unconfirmed batch's token; the user must cancel or have the run replanned. This keeps raw confirmation tokens out of the database and traces.
- API rate-limit windows are process-local and keyed by forwarded client IP plus session. They suit the single-process local Node fallback; a multi-instance deployment needs a shared limiter.
- `POST /api/runs` returns immediately with HTTP 202 by default. `?wait=1` waits for planning and is used by deterministic scripts/tests.
- The local rule mock is explicitly reported as `llm_mode: mock`; it handles only a narrow seeded demo path and is not evidence of real-model quality.
- Live traces are always scoped by the anonymous session cookie. No live-run listing endpoint is provided.

## Remaining scope

This pass covers T3–T7 only. Frontend work (T8), evaluation fixtures/runner (T9), broader README/status/case-study work (T10), and public deployment remain outside this implementation slice.
