# Krikbuzz Live — Final Hackathon Submission Checklist & 20-Minute Walkthrough Script

**GitHub Repository:** https://github.com/ravi-nithishkumar/krikbuzz-live  
**Event:** India AI Open Hackathon — Round 2

---

## 1. Final Submission Checklist

### Already Completed & Verified in Codebase
- [x] **M1 Auth & Roles:** `scrypt` password hashing with per-user random salt, HS256 JWT access + refresh tokens (`POST /api/auth/refresh`), `alg === 'HS256'` check, public signup forced to `fan`, server-side `fan` / `moderator` / `admin` RBAC.
- [x] **M2 Live Feed & Data Model:** Always-live `demo` match (`SIM_INTERVAL_MS=2500`, loops forever), unique increasing `seq` (`UNIQUE(match_id, seq)`), legal-only overs, extras, strike rotation, partnership, chase projection capped at `target`, and verified scorecard totals.
- [x] **M3 Realtime Hub & Replay:** Native WebSocket (`ws`) at `/ws?matchId=<id>&since=<seq>`, ordered reconnect replay before live frames, deduplication via `lastSentSeq`, live viewer presence count, **50/50 clients delivered under 100ms**.
- [x] **M4 Predictions & Leaderboard:** `0-5`, `6-10`, `11+` buckets, one prediction per fan per over, server-side locking once over starts (`409`), deterministic scoring (`+10` exact / `+3` adjacent), live leaderboard with `accuracyPct`.
- [x] **M5 Fan Chat & Moderation:** Realtime chat with DB persistence, sliding-window rate limit (`5 msgs / 10s` → `429`), AI moderation blocking abuse (`422`), mute/unmute (`muted_users`), moderator/admin delete (`DELETE /api/matches/:id/chat/:msgId`).
- [x] **M6 Grounded AI:** Non-blocking per-ball commentary, transparent `baseline-v1` win probability & projected score with `generatedAt` timestamp, scope-guarded "Ask the Match" with numeric anti-hallucination gate, graceful fallback when LLM API keys are unset, mocked Gemini tests passing.
- [x] **M7 Mobile UI & A11y:** Dark navy broadcast scoreboard (progress bar, Current Batsmen card, Current Bowler card, Share Insight button), 6 tabs, loading/empty/error states, `aria-live`, keyboard tab navigation.
- [x] **Bonus:** PWA offline scorecard (`sw.js`, `manifest.webmanifest`, `localStorage` fallback), browser wicket push notifications, Voice "Ask the Match" (Web Speech API), AI innings summaries (G2).
- [x] **Security Hardening:** `x-powered-by` disabled, security headers (`nosniff`, `DENY`, `strict-origin-when-cross-origin`), configurable `ALLOWED_ORIGINS` production CORS, `VITE_API_URL` / `VITE_WS_URL` support for split Vercel + backend deployments, parameterized SQL, 0 leaked secrets.
- [x] **Automated Tests:** Unit (`10/10`), Contract (`1/1`), Scenarios A–I (`1/1`), 50-client Load Test (`50/50`, `< 100ms`).
- [x] **GitHub Repo:** Pushed with 7 clean commits to `https://github.com/ravi-nithishkumar/krikbuzz-live`.

### Action Required by You Before Final Submission (Dashboard Credentials Needed)
- [ ] **Deploy Public Backend (Render or Railway/Koyeb):** Connect `ravi-nithishkumar/krikbuzz-live`.
  - Build command: `npm install && npm --prefix client install && npm run build`
  - Start command: `npm start`
  - Health check path: `/api/health`
- [ ] **Optional Separate Frontend (Vercel):** If deploying `client/` separately, set `VITE_API_URL=https://<your-backend>` and `VITE_WS_URL=wss://<your-backend>`, and set `ALLOWED_ORIGINS=https://<your-vercel-app>.vercel.app` on the backend. (If serving everything from one backend service, leave all three blank — same-origin works automatically.)
- [ ] **Production Environment Variables (never commit secrets!):**
  - `NODE_ENV=production`
  - `JWT_SECRET=<generate a 64-char random hex string>`
  - `ADMIN_EMAIL=<your-real-admin-email>`
  - `ADMIN_PASSWORD=<strong-unique-password>`
  - `SIM_INTERVAL_MS=2500`
  - *(Optional)* `GEMINI_API_KEY` or `GROQ_API_KEY` (enables live LLM commentary & Q&A; grounded fallback works without it)
  - *(Optional)* `DATABASE_URL` (apply `server/migrations/001_init_postgres.sql` to Supabase / Render Postgres)
- [ ] **Verify on Public URL:** Open `https://<your-live-url>/api/health` and test login, live score tick, Ask AI, Predictions, Chat, and mobile layout before pasting the link into the submission form.

---

## 2. Secure Admin Setup Process

Do **not** keep default credentials (`admin@krikbuzz.live` / `admin123`) in production:
1. Set `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` as **environment variables** in your hosting dashboard before the first boot.
2. On startup, `server/db.js` seeds that account with a `scrypt`-hashed password and random 16-byte salt (idempotent — won't overwrite on restart).
3. Public `POST /api/auth/signup` **always** assigns `role = 'fan'` server-side; users cannot escalate privileges.
4. Only an existing `admin` can promote another user via `PATCH /api/admin/users/:id/role`.

---

## 3. 20-Minute Hackathon Walkthrough Script

| Time | Segment | What to Show / Explain |
| --- | --- | --- |
| **0:00–2:00** | **Problem & Architecture** | Millions opening the same cricket screen at once: <1s updates, zero missed balls on mobile drops, grounded AI. Show architecture: React PWA ↔ Express API + `ws` Hub ↔ SQLite WAL / Postgres migration ↔ Async AI Engine. |
| **2:00–5:00** | **Live Match Centre & Scoreboard** | Open the live URL. Point out the always-live `demo` match (every 2.5s), target/overs progress bar, Current Batsmen & Bowler cards, partnership, live viewer count, **Share** button, and animated Win Probability bar. |
| **5:00–8:00** | **Reconnect Replay Deep Dive** | Explain how every delivery gets a strictly increasing `seq` (`UNIQUE(match_id, seq)`). When a fan reconnects to `/ws?matchId=demo&since=<lastSeq>`, `client.liveQueue` buffers live frames while stored balls `seq > since` replay in ascending order, then flushes with deduplication. |
| **8:00–11:00** | **Auth, Roles & Admin Controls** | Sign up as a new fan (server forces `role: 'fan'`). Show that `/api/matches/demo/simulate` returns `403`. Log in as admin to trigger `+ Six`, `+ Wicket`, or `Full over` live. |
| **11:00–13:30** | **Predictions & Leaderboard** | Lock a bucket (`0-5`, `6-10`, `11+`) for the next over. Try submitting twice (`409`) or after the over starts (`409`). Watch auto-scoring (`+10` exact / `+3` adjacent) and `accuracyPct` update on the leaderboard. |
| **13:30–16:00** | **Fan Chat & Moderation** | Send a normal cheer (appears instantly). Send an abusive message → blocked with HTTP `422`. Send 6 messages rapidly → HTTP `429`. Log in as moderator (`mod`) to delete a message or mute a fan live. |
| **16:00–18:00** | **Grounded AI ("Ask the Match")** | Ask *"Who is the top scorer?"* and *"What is the winning probability?"* (shows DB-backed answer + citations). Ask *"What was the ball speed in kmph?"* (refused — never invents stats!). Explain the numeric anti-hallucination gate that checks every LLM number against the DB snapshot. |
| **18:00–20:00** | **Proof & Scaling to 100k Fans** | Show `npm test` (10/10), `npm run test:contract`, `node --test tests/scenarios.test.js` (Scenarios A–I), and `npm run test:load` (`50/50` clients, `<100ms`). Explain what breaks first at 100k fans: single-node WS/FD limits (fix: Redis Pub/Sub gateway fleet), SQLite writer lock (fix: Postgres + Redis sorted sets), reconnect thundering herd (fix: jittered backoff + edge cache), and LLM rate limits (fix: async queue + deterministic pre-filter). |
