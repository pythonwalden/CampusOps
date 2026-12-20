# Implementation decisions

## Backend slice (T3–T7)

- The Node fallback uses `node:sqlite` with `BEGIN IMMEDIATE`; all domain operations can join an existing transaction so confirmation owns the single atomic boundary.
- Confirmation token hashes are durable in SQLite. The plaintext token is kept only in the app process after planning and is returned through the owning session's run view. Restarting the process drops access to an unconfirmed batch's token; the user must cancel or have the run replanned. This keeps raw confirmation tokens out of the database and traces.
- API rate-limit windows are process-local and keyed by forwarded client IP plus session. They suit the single-process local Node fallback; a multi-instance deployment needs a shared limiter.
- `POST /api/runs` returns immediately with HTTP 202 by default. `?wait=1` waits for planning and is used by deterministic scripts/tests.
- The local rule mock is explicitly reported as `llm_mode: mock`; it handles only a narrow seeded demo path and is not evidence of real-model quality.
- Live traces are always scoped by the anonymous session cookie. No live-run listing endpoint is provided.

## Frontend, evaluation, and closeout (T8–T10)

- The browser uses same-origin JSON requests against the existing run endpoints. It never prints the confirmation token; only the confirm request body carries it, and trace JSON remains independently expandable.
- The desktop dispatch order and trace sit side by side; at 390 CSS pixels the workspace becomes one column. The success color is only used when a server receipt is present.
- The shipped `LLM_PROVIDER=mock` path remains a narrow local demonstration. The evaluation uses `ScriptedMockProvider` with scenario-specific tool replies and the same outcome assertions; its 22 passing cases are not evidence of real-model quality.
- Each evaluation scenario gets its own temporary SQLite file and actual ephemeral HTTP listener. The committed result snapshot includes run traces, response codes, timings, and assertion outcomes, while leaving cookies and confirmation tokens out.
- The Vite development proxy targets the Node server's default port 3000. `DATABASE_PATH` is the SQLite environment variable; `COOKIE_SECURE=1` adds the `Secure` attribute for HTTPS deployments.
- Production static assets and `/api` are served from the same Node process. No public deployment or hosting configuration is included.

## Remaining scope

Real-model evaluation, physical mobile-device verification, public deployment, P1 route lookup, interactive filtering of eval results, and ablation testing remain unfinished. The local fallback's rate limit is process-local, and an unconfirmed in-memory token is lost on server restart.
