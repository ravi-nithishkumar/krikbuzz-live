# Krikbuzz Live — Real-Time Cricket Match Centre with AI

A mobile-first, real-time cricket match centre featuring public **Guest Mode** browsing, sub-second WebSocket fan-out, ordered reconnect replay, grounded AI commentary, over-by-over predictions with a live leaderboard, AI-moderated fan chat, grounded "Ask the Match" Q&A (text + voice), wicket browser notifications, and an offline-capable PWA scorecard.

## Live Demo

- **Frontend (Vercel):** https://krikbuzz-live-orcin.vercel.app/
- **Backend API & WebSocket (Render):** https://krikbuzz-live-api-mkfp.onrender.com/

Vercel hosts the React + Vite frontend (`client/`), and Render hosts the Node.js/Express backend API, WebSocket hub (`/ws`), and live match simulator (`GET /api/health` for health checks).

Open the frontend link directly to access the live cricket dashboard in **Guest Mode** without signing in—including the live scoreboard, ball-by-ball commentary, scorecard, match insights, Ask AI, and public leaderboard. Signing in is optional and only required for submitting predictions and sending fan chat messages.

## Key Features
- **Public Guest Mode:** Opens directly to the Live Match dashboard with a clear Guest Mode indicator and optional **Sign in** button. Guests can view the live scoreboard, ball-by-ball feed, scorecard, match insights, Ask AI, and public leaderboard without signing in.
- **Role-Based Auth (Server-Enforced):** Public signup always creates role `fan`. Predictions and sending fan chat require Bearer JWT auth (`401` otherwise). Moderation (`moderator`/`admin`) and match simulation (`admin`) enforce RBAC on the server (`403` otherwise).
- **Real-Time & Replay:** Every ball is persisted with a monotonically increasing `seq` (`UNIQUE(match_id, seq)`). Reconnecting to `/ws?matchId=demo&since=<lastSeq>` replays missed balls in strict order before flushing buffered live frames.
- **Predictions & Leaderboard:** One prediction per fan per over (`0-5`, `6-10`, `11+`), locked once the over begins (`409`). Automatic scoring when each over completes (`+10` exact, `+3` adjacent) with live leaderboard broadcast.
- **Fan Chat Moderation:** Rate-limited to `5 messages / 10 seconds` per user (`429` + `Retry-After`) with AI moderation blocking abusive content (`422`).
- **Grounded AI with Deterministic Fallback:** One-line ball commentary runs asynchronously from ball facts only. "Ask the Match" answers strictly from stored DB data and refuses unsupported questions. When no LLM API key is configured, all AI features use the deterministic grounded fallback engine with zero hallucinated stats.

## Feature Status

| Feature | Status | Notes |
| --- | --- | --- |
| Public Guest Mode (no mandatory login) | **Done** | Opens directly to the live match dashboard with Guest Mode indicators |
| Auth & RBAC (`fan` / `moderator` / `admin`) | **Done** | `scrypt` hashing + HS256 JWT; signup forced to `fan`; server-enforced |
| Always-Live Match Simulator & Cycle Reset | **Done** | `demo` match updates every 2.5s; clean reset across cycles (`tests/cycle-reset.test.js`) |
| WebSocket Hub & Ordered Reconnect Replay | **Done** | `/ws?matchId=demo&since=<seq>` replays missed balls without gaps/duplicates |
| Over Predictions & Live Leaderboard | **Done** | One pick per fan/over, locked on start (`409`), `+10`/`+3`/`0` scoring |
| Fan Chat, Rate Limiting & AI Moderation | **Done** | `5 msgs / 10s` (`429`), abuse blocked (`422`), mute/delete for mod/admin |
| Grounded AI Commentary & Ask the Match | **Done** | Async commentary, scope guard, numeric anti-hallucination check, deterministic fallback |
| Split Vercel + Render Production Deployment | **Done** | Vercel hosts `client/`; Render hosts API, WS, and simulator |
| GitHub Actions CI (`Node 22`) | **Done** | Runs installs, `tsc --noEmit`, `npm run build`, and server tests on every push |
| PostgreSQL Runtime Adapter | **Planned** | Target schema ready in `server/migrations/001_init_postgres.sql`; runtime uses `node:sqlite` (WAL) |
| Redis Pub/Sub Multi-Node WS Scaling | **Planned** | Optional hook in `server/hub.js` + reference `docker-compose.yml` |

## Quick Start

Requires **Node.js `>= 22.5.0`** (uses built-in `node:sqlite`).

```bash
# 1. Install dependencies (root server + React client)
npm install
npm --prefix client install

# 2. Optional: configure environment variables
cp .env.example .env

# 3. Build the frontend
npm run build

# 4. Start the server (serves API, WebSocket hub, demo simulator, and UI)
npm start
```

Open **http://localhost:3000** on desktop or mobile.

### Staff / Test Accounts
- **Public signup:** Use the **Sign in / Sign up** modal (always assigns role `fan`).
- **Local development (`NODE_ENV != production`):** Development-only defaults are configured in `server/config.js` when `ADMIN_EMAIL`/`ADMIN_PASSWORD` or `MOD_EMAIL`/`MOD_PASSWORD` are unset.
- **Production (`NODE_ENV=production`):** Default staff credentials are **disabled**. You must explicitly set `JWT_SECRET` (24+ chars) and optional `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `MOD_EMAIL` / `MOD_PASSWORD` environment variables.

## Environment Variables
See [.env.example](.env.example) for safe placeholders:

| Variable | Required | Description |
| --- | --- | --- |
| `NODE_ENV` | Prod | `production` enables fail-fast `JWT_SECRET` check and disables dev default logins |
| `NODE_VERSION` | Render | Set to `22` / `22.14.0` (required for `node:sqlite`) |
| `PORT` | Optional | Server port (Render injects this automatically; default `3000`) |
| `HOST` | Optional | Bind host (default `0.0.0.0`) |
| `ALLOWED_ORIGINS` | Prod | Comma-separated CORS origins (e.g. `https://krikbuzz-live-orcin.vercel.app`) |
| `JWT_SECRET` | Prod | HMAC-SHA256 signing secret (minimum 24 chars; auto-generated in `render.yaml`) |
| `DB_PATH` | Optional | SQLite file path (default `./data/krikbuzz.db`) |
| `SIM_INTERVAL_MS` | Optional | Live demo ball interval in ms (default `2500`) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Optional | Seeded admin account credentials (env-only in production) |
| `MOD_EMAIL` / `MOD_PASSWORD` | Optional | Seeded moderator account credentials (env-only in production) |
| `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` | Optional | Optional LLM providers; falls back to deterministic grounded engine when unset |
| `REDIS_URL` | Optional | Optional Redis pub/sub URL for horizontal WS scaling |

## API & WebSocket Contract

| Endpoint | Auth | Description |
| --- | --- | --- |
| `GET /api/health` | Public | `{ "status": "ok" }`, instance ID, uptime, and WS room stats |
| `POST /api/auth/signup` | Public | `{email, password, name}` → `{token, refreshToken, user}` (always `fan`) |
| `POST /api/auth/login` | Public | `{email, password}` → `{token, refreshToken, user}` |
| `GET /api/matches` | Public | List matches with live score summary |
| `GET /api/matches/:id` | Public | Full derived scorecard, partnership, live insights, online count |
| `GET /api/matches/:id/insights` | Public | Win probability, projected score & match insights |
| `GET /api/matches/:id/commentary` | Public | Recent ball-by-ball commentary feed |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ "balls": [...] }` every ball after `seq`, ascending |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays missed balls in order, then streams live events |
| `POST /api/matches/:id/predictions` | Bearer | `{innings, over, bucket}` (`0-5`, `6-10`, `11+`); locked once over starts |
| `GET /api/matches/:id/leaderboard` | Public | Ranked leaderboard (`+10` exact, `+3` adjacent, `accuracyPct`) |
| `POST /api/matches/:id/chat` | Bearer | `{text}`; rate-limited (`5 / 10s` → `429`), AI moderated (`422` on abuse) |
| `POST /api/matches/:id/ask` | Public (`optionalAuth`) | `{question}` → `{answer, grounded, refused, citations}` |
| `POST /api/matches/:id/simulate` | Admin | Advances match by 1+ balls (`401` guest / `403` fan) |

## AI Usage & Deterministic Fallback Log
- **Providers supported:** Gemini (`GEMINI_API_KEY`), Groq (`GROQ_API_KEY`), OpenRouter (`OPENROUTER_API_KEY`) — auto-selected in that order.
- **When API keys are unset or time out:**
  - **Ball commentary** uses deterministic grounded templates built strictly from the ball's JSON fields (`over`, `batter`, `bowler`, `runsBat`, `extraType`, `isWicket`).
  - **Ask the Match** uses verified SQL/scorecard computation and a scope guard that refuses out-of-scope questions (weather, odds, ball speed, career stats).
  - **LLM anti-hallucination check:** Every numeric token returned by an LLM is verified against the DB snapshot; any ungrounded number triggers fallback to the verified deterministic answer.
  - **Chat moderation** runs deterministic abuse/profanity/spam pattern checks before any optional LLM check.

## Testing

```bash
# Unit tests (cricket math, overs, run rate, scoring, auth, moderation, Q&A guardrails)
npm test

# Full API + WebSocket contract test (including ordered reconnect replay)
npm run test:contract

# Guest public access + server-side auth/RBAC + data-leak tests
node --test tests/guest-access.test.js

# End-to-end judge scenario tests
node --test tests/scenarios.test.js

# 50 concurrent WebSocket clients fan-out latency test (< 1s check)
npm run test:load
```

### Latest Recorded Test Results (Local Sandbox)
- `npm run test:all` (**14/14 passed**):
  - `tests/unit.test.js`: **10/10 passed**
  - `tests/contract.test.js`: **1/1 passed**
  - `tests/guest-access.test.js`: **1/1 passed**
  - `tests/scenarios.test.js`: **1/1 passed**
  - `tests/cycle-reset.test.js`: **1/1 passed**
- `npm run typecheck`: **PASS** (`0` errors)
- `tests/load-50-clients.js`: **PASS** — `50/50` connected (`0` failures, `0` errors), `150/150` balls delivered (`0` missing, `0` duplicates, `0` out-of-order), latency `p50=61ms | p95=73ms | p99=74ms | max=74ms` (limit `1000ms`), reconnect replay `since=1` returned `[2, 3]`, `RSS=74.1MB`, `Heap=16.6MB`.

## Deployment Notes
- **Render Backend:** See [render.yaml](render.yaml) and [.node-version](.node-version). Two root causes identified in the config were:
  1. Missing Node 22 version pin (`node:sqlite` requires Node `>=22.5.0`).
  2. `buildCommand` omitted `--include=dev`, which causes `npm install` to skip `vite`/build deps when `NODE_ENV=production` is set.
- **Database Note:** Runtime currently persists to **SQLite (`node:sqlite`, WAL mode)**. [server/migrations/001_init_postgres.sql](server/migrations/001_init_postgres.sql) is provided as a ready PostgreSQL migration schema for future scaling, but `DATABASE_URL` is not yet wired into `server/db.js`.
- **Architecture Details:** See [ARCHITECTURE.md](ARCHITECTURE.md).
