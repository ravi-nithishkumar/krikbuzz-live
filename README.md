# Krikbuzz Live — Real-Time Cricket Match Centre with AI

A mobile-first, real-time cricket match centre featuring sub-second WebSocket fan-out, ordered reconnect replay, grounded AI commentary, over-by-over predictions with a live leaderboard, AI-moderated fan chat, grounded "Ask the match" Q&A (with voice input!), wicket browser notifications, and an offline-capable PWA scorecard.

## Quick Start

```bash
# 1. Install dependencies (root server + React client)
npm install
npm --prefix client install

# 2. Build the frontend
npm run build

# 3. Start the server (serves API, WebSocket hub, demo simulator, and UI on port 3000)
npm start
```

Open **http://localhost:3000** on desktop or mobile!

### Default Admin Login
- **Email:** `admin@krikbuzz.live`
- **Password:** `admin123`

(Public signup always assigns role `fan` server-side.)

### Optional Environment Variables (`.env`)
Copy `.env.example` to `.env`:
- `PORT` (default `3000`)
- `JWT_SECRET` (HMAC-SHA256 signing secret)
- `SIM_INTERVAL_MS` (default `2500` ms — always-live `demo` match loops forever)
- `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` (optional LLM provider; automatically falls back to the grounded deterministic engine when unset)
- `REDIS_URL` (optional pub/sub URL for G1 horizontal scaling — see `docker-compose.yml`)

## Architecture

```
React + Vite + Tailwind (PWA, Offline Scorecard, Voice Ask, Wicket Alerts)
            │                     │
      REST /api/*          WebSocket /ws?matchId=demo&since=<seq>
            ▼                     ▼
     Express API Server  ◄──►  WebSocket Hub (room fan-out + replay queue)
            │                     ▲
            ├── Auth (scrypt + HMAC-SHA256 JWT, fan/admin roles)
            ├── SQLite (WAL mode via node:sqlite — users, matches, balls, predictions, chat, summaries)
            ├── Ball Simulator (drives always-live `demo` match forever)
            └── Grounded AI Engine (async commentary, moderation, anti-hallucination Q&A, innings summary)
```

## API & WebSocket Contract

| Endpoint | Auth | Description |
| --- | --- | --- |
| `GET /api/health` | Public | `{ "status": "ok" }` plus WS room stats |
| `POST /api/auth/signup` | Public | `{email, password, name}` → `{token, user}` (always `fan`) |
| `POST /api/auth/login` | Public | `{email, password}` → `{token, user}` |
| `GET /api/matches` | Public | List matches with live score summary |
| `GET /api/matches/:id` | Public | Full derived scorecard, partnership, live insights, online count |
| `GET /api/matches/:id/insights` | Public | Transparent baseline win probability, projected score & match insights |
| `GET /api/matches/:id/commentary` | Public | Recent ball-by-ball grounded commentary feed |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ "balls": [...] }` every ball after `seq`, ascending |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Streams `ball`, `ball_commentary`, `insights`, `presence`, `chat`, `leaderboard`; replays missed balls in order first |
| `POST /api/matches/:id/predictions` | Bearer | `{innings, over, bucket}` (`0-5`, `6-10`, `11+`); locked once over starts; unique per fan/over |
| `GET /api/matches/:id/leaderboard` | Public | Ranked leaderboard (`+10` exact, `+3` adjacent, `accuracyPct`) |
| `POST /api/matches/:id/chat` | Bearer | `{text}`; rate-limited (`5 msgs / 10s` → `429`), AI moderated (`422` on abuse) |
| `POST /api/matches/:id/ask` | Public | `{question}` → `{answer, grounded, refused, citations}` |
| `POST /api/matches/:id/simulate` | Admin | Advances match by 1 ball (or `{count, runs, isWicket}`); `401`/`403` otherwise |

## Testing

```bash
# Unit tests (cricket math, overs, run rate, scoring, auth, moderation, Q&A guardrails)
npm test

# Full API + WebSocket contract test (including ordered reconnect replay)
npm run test:contract

# 50 concurrent WebSocket clients fan-out latency test (< 1s check)
npm run test:load
```

## Walkthrough Notes

1. **How a reconnecting fan gets missed balls (no gaps, no duplicates):**
   Every delivery is persisted with a unique, strictly increasing integer `seq` per match (`UNIQUE(match_id, seq)` + index on `(match_id, seq)`). When a client reconnects to `/ws?matchId=demo&since=<lastSeq>`, the hub sets `client.replaying = true`, buffers any live frames arriving during catch-up in `client.liveQueue`, streams every stored row with `seq > since` in ascending order, and only then flushes `liveQueue` while skipping any `seq <= client.lastSentSeq`.
2. **How we stop the AI from inventing stats:**
   - **Ball commentary** is generated asynchronously from a strict JSON fact packet of that delivery only — never blocking the live WebSocket broadcast.
   - **"Ask the match"** uses a scope guard to refuse out-of-scope questions (weather, odds, ball speed, career stats). When an LLM provider is configured, every numeric token in the LLM's output is cross-checked against the numbers present in the match DB JSON snapshot; if any ungrounded number appears, the output is rejected and replaced with the verified SQL/scorecard answer.
3. **What breaks first at 100,000 fans:**
   - Single-process WebSocket memory/FD limits and JSON serialization on every ball broadcast (fix: shard rooms across a fleet of WS gateway nodes behind Redis Pub/Sub or NATS, pre-serialize each frame once per room, and tune `ulimit`/epoll).
   - Single SQLite writer lock during bursty chat/prediction writes (fix: migrate to Postgres with connection pooling, move chat rate limits & hot leaderboards to Redis sorted sets).
   - Thundering herd on reconnect after a mobile network blip (fix: exponential backoff with jitter + CDN/edge caching for `GET /api/matches/:id` and `GET /api/matches/:id/balls?since=...`).
   - LLM API rate limits on commentary/moderation under massive chat volume (fix: queue & batch commentary once per ball, run fast deterministic filters before calling an LLM for chat moderation).

## Deployment

- **Backend (Render):** Use [render.yaml](render.yaml). Set `JWT_SECRET`, `SIM_INTERVAL_MS=2500`, and optional `GEMINI_API_KEY` / `GROQ_API_KEY`. Health check: `/api/health`.
- **Frontend (Vercel):** Deploy `client/` with [client/vercel.json](client/vercel.json) SPA rewrites and configure your backend proxy/URL.
- **Database (Supabase PostgreSQL):** Run [server/migrations/001_init_postgres.sql](server/migrations/001_init_postgres.sql) to provision `users`, `teams`, `players`, `matches`, `innings`, `balls`, `predictions`, `chat_messages`, `innings_summaries`, and `leaderboard_view`. (Local runtime uses built-in `node:sqlite` in WAL mode with zero setup.)
- **Horizontal WS scaling (G1):** Reference 2-instance + Redis setup is in [docker-compose.yml](docker-compose.yml).

## Hackathon Walkthrough Plan (3–5 minutes)

1. **Live Match Centre (`http://localhost:3000`):** Show the always-live `demo` match updating every 2.5s without refresh — score, overs, CRR/RRR, partnership, live viewer count, and animated win probability bar.
2. **Reconnect Replay:** Explain and demo `/ws?matchId=demo&since=<seq>` (covered by `npm run test:contract` returning `[2, 3, 4]` with zero gaps/duplicates).
3. **Predictions & Leaderboard:** Sign in, pick a bucket (`0-5`, `6-10`, `11+`) for the next over, show locking once the over begins, and watch the leaderboard auto-update with accuracy %.
4. **Admin Controls & Fan Chat Moderation:** Log in as `admin@krikbuzz.live` / `admin123` to trigger a wicket or six; send a normal chat message and an abusive one to show HTTP `422` AI moderation and rate limiting (`429`).
5. **Grounded "Ask the Match" (Voice + Text):** Ask *"Who is the top scorer?"* and *"What is the winning probability?"* (grounded), then *"What is the weather forecast?"* (refused cleanly without inventing numbers).
6. **Engineering Proof:** Show `npm test` (8/8 unit tests), `npm run test:contract` (full API + WS replay), and `npm run test:load` (50 concurrent clients well under 1s latency).
