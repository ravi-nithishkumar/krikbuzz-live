# Krikbuzz Live — Architecture & Technical Design

## System Architecture

```mermaid
flowchart LR
    Guest["Guest / Fan Browser\n(React + Vite + Tailwind PWA)"]
    Vercel["Vercel\n(krikbuzz-live-orcin.vercel.app)"]
    API["Express API Server\n(Node >= 22.5, 0.0.0.0:PORT)"]
    WS["WebSocket Hub\n/ws?matchId=<id>&since=<seq>"]
    Sim["Match Simulator\n(always-live demo loop)"]
    AI["Grounded AI Engine\n(LLM optional + deterministic fallback)"]
    DB[("SQLite (WAL mode)\nnode:sqlite DatabaseSync")]
    Redis[("Optional Redis Pub/Sub\n(horizontal WS scaling)")]

    Guest --> Vercel
    Guest -->|"REST /api/*"| API
    Guest <-->|"WS /ws"| WS
    API --> DB
    API --> AI
    API --> WS
    Sim --> DB
    Sim --> WS
    Sim -.->|"async"| AI
    WS -.->|"optional G1"| Redis
```

## Runtime Data Model

The active runtime database uses Node's built-in `node:sqlite` (`DatabaseSync`) in WAL mode with foreign keys enabled (`server/db.js`). A matching target PostgreSQL schema is provided in `server/migrations/001_init_postgres.sql` for future multi-instance deployment.

| Table | Purpose | Key Constraints / Indexes |
| --- | --- | --- |
| `users` | Fan, moderator, and admin accounts | `email UNIQUE`, `role CHECK IN ('fan','moderator','admin')` |
| `matches` | Match metadata, status, toss, current innings, cycle | `id PRIMARY KEY` (`demo` seeded automatically) |
| `balls` | Append-only ball-by-ball event log | `UNIQUE(match_id, seq)`, `idx_balls_match_seq`, `idx_balls_match_inn_over` |
| `predictions` | Over-by-over run-bucket predictions & scores | `UNIQUE(match_id, user_id, innings, over_num)`, `bucket IN ('0-5','6-10','11+')` |
| `chat_messages` | Public match chat feed | `idx_chat_match_created` |
| `muted_users` | Active moderator chat mutes per match | `PRIMARY KEY(match_id, user_id)` |
| `innings_summaries` | Generated innings highlight cards | `UNIQUE(match_id, innings)` |

## Real-Time Delivery & Ordered Reconnect Replay

```mermaid
sequenceDiagram
    participant C as Client (WebSocket)
    participant H as WS Hub (server/hub.js)
    participant D as SQLite (balls table)

    Note over C,H: Client reconnects after dropping at seq #1
    C->>H: Connect /ws?matchId=demo&since=1
    H->>H: Set client.replaying = true (buffer live frames)
    H->>D: SELECT * FROM balls WHERE match_id='demo' AND seq > 1 ORDER BY seq ASC
    D-->>H: [ball #2, ball #3]
    H-->>C: connected { since: 1, replayed: 2, onlineCount }
    H-->>C: ball #2
    H-->>C: ball #3
    Note over H: Live ball #4 arrives during replay -> buffered in liveQueue
    H->>H: flushLiveQueue (skip any seq <= lastSentSeq)
    H-->>C: ball #4
```

**Why there are no gaps or duplicates:**
- Every ball is written to SQLite with a strictly increasing `seq` (`UNIQUE(match_id, seq)`) **before** broadcast.
- Reconnecting clients pass `?since=<lastSeq>`. While DB catch-up runs, live frames are buffered in `client.liveQueue`.
- Only after all missed rows are sent does the hub flush `liveQueue`, deduplicating any frame with `seq <= client.lastSentSeq`.

## Grounded AI Flow

1. **Async One-Line Ball Commentary (`generateBallCommentary`):**
   - Triggered **after** the live ball frame is already broadcast so AI latency never delays the scoreboard.
   - Receives only the structured fact packet for that ball (over, batter, bowler, runs, extras, wicket).
   - Emits a follow-up `ball_commentary` WebSocket frame.
2. **Anti-Hallucination Q&A (`answerMatchQuestion`):**
   - Checks a scope guard first to refuse out-of-scope questions (weather, betting odds, ball speed, career stats).
   - If an LLM provider key (`GEMINI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY`) is configured, every numeric token in the LLM output is checked against the numbers present in the match DB JSON snapshot. Any ungrounded number causes the response to fall back to the verified deterministic SQL/scorecard answer.
3. **Chat Moderation (`moderateChatMessage`):**
   - Runs fast deterministic abuse/profanity/spam checks first, plus optional LLM moderation when configured.
   - Blocked messages return HTTP `422` and are never persisted or broadcast.
   - Accepted messages are rate-limited to **5 messages per 10 seconds per user** (`429` with `Retry-After`).

## Key Technical Trade-Offs

| Decision | Benefit | Trade-Off & Scale-Up Path |
| --- | --- | --- |
| Built-in `node:sqlite` (WAL mode) | Zero external DB setup for local dev & single-node hosting; fast indexed replay | Requires Node `>=22.5.0`; single writer lock at extreme write throughput. Path: migrate to PostgreSQL using `server/migrations/001_init_postgres.sql`. |
| In-memory WS rooms (`ws`) | Sub-100ms fan-out (`max=66ms` for 50 clients) with minimal memory (`73.2 MB` RSS) | Single-process room state. Path: enable `REDIS_URL` pub/sub hook in `server/hub.js` (see `docker-compose.yml`). |
| Derived scorecard from `balls` | Single source of truth; impossible for score/wickets/overs/RR to drift from ball log | Recomputes over match balls; fine for T6/T20 matches (~120 balls). Path: add materialized innings snapshots for multi-day formats. |
| Deterministic AI fallback | Works reliably with zero API cost, zero hallucinations, and guaranteed uptime | Less varied phrasing than a live LLM when no API key is configured. |
