# Krikbuzz Live — Hackathon Final Audit Report

**Project:** Krikbuzz Live — AI-Powered Real-Time Cricket Match Centre  
**Event:** India AI Open Hackathon Round 2  
**Date:** 2026-12-21  
**Local Runtime URL:** `http://localhost:3000` (Public deployment URL: *Not yet deployed — configs ready*)

---

## 1. Overall Project Architecture

- **Frontend (`client/`):** React 18 + Vite 6 + TypeScript + Tailwind CSS (dark navy broadcast UI, 6 tabs: `Live`, `Scorecard`, `Predict`, `Chat`, `Ask AI`, `Profile`, PWA service worker + `localStorage` offline scorecard).
- **Backend (`server/`):** Node.js (v24) + Express 4 + native `ws` WebSocket hub (`/ws?matchId=<id>&since=<seq>`).
- **Database:** Built-in `node:sqlite` (WAL mode, foreign keys, indexed `UNIQUE` constraints) for zero-config local execution. Ready-to-apply PostgreSQL schema migration at `server/migrations/001_init_postgres.sql` for Supabase / Render Postgres.
- **Realtime:** Single-authoritative `ws` hub with room-scoped fan-out, ordered reconnect replay queue (`liveQueue` buffered while replaying `seq > since`), deduplication (`lastSentSeq`), live viewer presence (`onlineCount`), and optional Redis Pub/Sub hook (`attachPubSub`).
- **Ball Simulator:** Drives match ID `demo` every `2500ms`, looping forever across 2-innings T6 matches without duplicate deliveries.
- **AI Engine (`server/ai.js`):** Provider-agnostic (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`) with automatic grounded deterministic fallback when keys are unset.

---

## 2. Official Evaluation Checklist

| Category | Max Pts | Status | Test Evidence | Remaining Work |
| --- | --- | --- | --- | --- |
| **Auth and roles** | 10 | **PASS** | `scrypt` password hashing, HMAC-SHA256 JWT with expiry, public signup forces `fan`, admin-only `/simulate` & chat `DELETE` verified (`401`/`403`). | Optional dedicated `moderator` role if required separately from `admin`. |
| **Live feed & data model** | 12 | **PASS** | `UNIQUE(match_id, seq)`, legal vs illegal balls, extras, strike rotation, partnership, CRR/RRR, target. **TEST I** verified scorecard totals match raw stored `balls` exactly. | Apply `001_init_postgres.sql` when deploying to managed Postgres. |
| **Realtime** | 20 | **PASS** | **TEST A** replayed `[2, 3, 4, 5, 6]` in order with 0 duplicates. **TEST C** delivered live ball to `50/50` clients at `p95: 82ms`, `max: 82ms` (limit `1000ms`). | Attach Redis adapter (`docker-compose.yml` reference) for multi-instance production fan-out. |
| **Predictions & leaderboard** | 15 | **PASS** | **TEST D** duplicate blocked (`409`). **TEST E** locked over blocked (`409`). Exact (`+10`) / adjacent (`+3`) scoring & `accuracyPct` verified. | None for core spec. |
| **Fan chat** | 10 | **PASS** | **TEST F** abusive message blocked (`422`), 6th msg in 10s rate-limited (`429`), fan delete rejected (`403`), admin delete succeeded (`200`). | None for core spec. |
| **AI features** | 18 | **PASS** | Async non-blocking commentary, transparent `baseline-v1` win probability & projected score with `generatedAt` timestamp, scope guard + numeric verification rejecting hallucinated stats (**TEST B** `refused: true`). | Configure `GEMINI_API_KEY` or `GROQ_API_KEY` in production to enable live LLM phrasing. |
| **Engineering** | 15 | **PASS** | Unit (`8/8`), Contract (`1/1`), Scenarios A–I (`1/1`), 50-client load (`50/50`), clean Vite production build, security headers, `.env.example`, `README.md`. | Push to remote Git repo & deploy publicly. |
| **Bonus** | +30 | **PASS** | PWA offline scorecard, browser wicket push notifications, Voice "Ask the match" (Web Speech API), Share Match Insight clipboard button, AI innings 3-highlight summaries (G2). | Optional Tamil commentary toggle. |

---

## 3. Actual Automated Test Results

| Command | Result | Details |
| --- | --- | --- |
| `node --test tests/unit.test.js` | **PASS (8/8)** | `830ms` — overs, run rate, buckets, wides/noballs, scrypt/JWT, moderation, Ask AI guardrails, partnership & win probability insights. |
| `node --test tests/contract.test.js` | **PASS (1/1)** | `2.90s` — full API + WS contract including ordered replay `[2, 3, 4]`. |
| `node --test tests/scenarios.test.js` | **PASS (1/1)** | `3.18s` — **Scenarios A, B, D, E, F, G, H, and I** end-to-end against real HTTP, WS, and SQLite persistence across restart. |
| `node tests/load-50-clients.js` | **PASS (50/50)** | `p95: 82ms` / `max: 82ms` delivery latency (well under `1000ms` limit). |
| `npm run build` | **PASS** | Production bundle built via Vite (`client/dist/`). |

---

## 4. Security Findings

- **Fixed in audit:** Added `app.disable('x-powered-by')` and HTTP security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`) in `server/index.js`.
- **Verified:**
  - Password hashing uses `crypto.scryptSync` with random per-user 16-byte salt and `crypto.timingSafeEqual`.
  - JWT signing uses HMAC-SHA256 with expiry check (`exp`).
  - Public signup hardcodes `role: 'fan'` server-side (ignores client-supplied `role`).
  - All SQL queries use parameterized prepared statements (SQL injection safe).
  - React escapes all rendered chat/commentary text (XSS safe).
  - Frontend code contains zero hardcoded API keys, `JWT_SECRET`, or `localhost:3000` URLs.
- **Recommendation for production:** Set a strong random `JWT_SECRET` and restrict `cors()` origin to your deployed Vercel domain.

---

## 5. Known Limitations & Public Deployment Status

- **Public Deployment:** Not yet pushed to a live host. Configs are ready:
  - Backend (Render): `render.yaml`
  - Frontend (Vercel): `client/vercel.json`
  - Database (Supabase PostgreSQL): `server/migrations/001_init_postgres.sql`
  - Multi-instance WS scaling (Redis): `docker-compose.yml`
- **LLM API Keys:** No paid API keys are committed or required locally; setting `GEMINI_API_KEY` or `GROQ_API_KEY` activates live LLM responses with the same grounding & anti-hallucination checks.
- **Scale Claim:** Proven locally with **50 simultaneous WebSocket clients (`82ms` max latency)**. We do **not** claim 100,000 concurrent users on a single SQLite/Node process; production scaling path is documented in `README.md`.

---

## 6. Judge Walkthrough Instructions

1. Start locally: `npm start` → open `http://localhost:3000`.
2. Show live score, CRR/RRR, partnership, online viewer count, **Share** button, and animated win probability bar updating every 2.5s.
3. Switch tabs: **Scorecard** (batting/bowling/FOW), **Predict** (bucket lock + live leaderboard with `accuracyPct`), **Chat** (test moderation `422` & rate limit `429`), **Ask AI** (ask *"Who is the top scorer?"* vs *"What was the ball speed in kmph?"* + Voice mic), **Profile**.
4. Log in with your configured admin account (`ADMIN_EMAIL` / `ADMIN_PASSWORD` env vars; dev-only defaults are disabled in production) to trigger `+ Six`, `+ Wicket`, or `Full over`.
5. Run automated proof: `npm test`, `npm run test:contract`, `node --test tests/scenarios.test.js`, and `npm run test:load`.
