-- Krikbuzz Live · PostgreSQL Migration (Supabase / Render Postgres ready)
-- Matches the local SQLite schema with full relational integrity, indexes, and leaderboard view.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'moderator', 'admin')),
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS muted_users (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_by TEXT NOT NULL,
  reason TEXT,
  expires_at BIGINT,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (match_id, user_id)
);

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  short_name TEXT UNIQUE NOT NULL,
  primary_color TEXT,
  logo_url TEXT
);

CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'all-rounder'
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  team_a TEXT NOT NULL,
  team_a_short TEXT NOT NULL,
  team_b TEXT NOT NULL,
  team_b_short TEXT NOT NULL,
  venue TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'T6',
  total_overs INTEGER NOT NULL DEFAULT 6,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('upcoming', 'live', 'completed')),
  toss TEXT NOT NULL,
  batting_first TEXT NOT NULL,
  current_innings INTEGER NOT NULL DEFAULT 1,
  result TEXT,
  cycle INTEGER NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS innings (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  innings_num INTEGER NOT NULL CHECK (innings_num IN (1, 2)),
  batting_team TEXT NOT NULL,
  bowling_team TEXT NOT NULL,
  runs INTEGER NOT NULL DEFAULT 0,
  wickets INTEGER NOT NULL DEFAULT 0,
  legal_balls INTEGER NOT NULL DEFAULT 0,
  UNIQUE (match_id, innings_num)
);

CREATE TABLE IF NOT EXISTS balls (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  over_num INTEGER NOT NULL,
  ball_in_over INTEGER NOT NULL,
  is_legal BOOLEAN NOT NULL DEFAULT TRUE,
  extra_type TEXT CHECK (extra_type IN ('wide', 'noball', 'bye', 'legbye')),
  runs_bat INTEGER NOT NULL DEFAULT 0,
  runs_extra INTEGER NOT NULL DEFAULT 0,
  total_runs INTEGER NOT NULL DEFAULT 0,
  is_wicket BOOLEAN NOT NULL DEFAULT FALSE,
  wicket_type TEXT,
  dismissed_batter TEXT,
  batter TEXT NOT NULL,
  bowler TEXT NOT NULL,
  commentary TEXT,
  commentary_source TEXT,
  timestamp BIGINT NOT NULL,
  UNIQUE (match_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq);
CREATE INDEX IF NOT EXISTS idx_balls_match_inn_over ON balls (match_id, innings, over_num);

CREATE TABLE IF NOT EXISTS predictions (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings INTEGER NOT NULL,
  over_num INTEGER NOT NULL,
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  actual_runs INTEGER,
  actual_bucket TEXT,
  points INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scored')),
  created_at BIGINT NOT NULL,
  scored_at BIGINT,
  UNIQUE (match_id, user_id, innings, over_num)
);

CREATE INDEX IF NOT EXISTS idx_pred_match_inn_over ON predictions (match_id, innings, over_num);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name TEXT NOT NULL,
  user_role TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages (match_id, created_at);

CREATE TABLE IF NOT EXISTS innings_summaries (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  innings INTEGER NOT NULL,
  batting_team TEXT NOT NULL,
  score_summary TEXT NOT NULL,
  highlights_json JSONB NOT NULL,
  source TEXT NOT NULL DEFAULT 'grounded',
  created_at BIGINT NOT NULL,
  UNIQUE (match_id, innings)
);

CREATE OR REPLACE VIEW leaderboard_view AS
SELECT
  p.match_id,
  u.id AS user_id,
  u.name,
  COALESCE(SUM(CASE WHEN p.status = 'scored' THEN p.points ELSE 0 END), 0) AS points,
  COUNT(CASE WHEN p.status = 'scored' THEN 1 END) AS scored_count,
  COUNT(CASE WHEN p.status = 'scored' AND p.points = 10 THEN 1 END) AS exact_hits,
  COUNT(CASE WHEN p.status = 'scored' AND p.points = 3 THEN 1 END) AS close_hits,
  COUNT(p.id) AS total_predictions,
  CASE
    WHEN COUNT(CASE WHEN p.status = 'scored' THEN 1 END) = 0 THEN 0
    ELSE ROUND(
      (COUNT(CASE WHEN p.status = 'scored' AND p.points = 10 THEN 1 END)::numeric
       / COUNT(CASE WHEN p.status = 'scored' THEN 1 END)::numeric) * 100, 1
    )
  END AS accuracy_pct
FROM predictions p
JOIN users u ON u.id = p.user_id
GROUP BY p.match_id, u.id, u.name
ORDER BY points DESC, exact_hits DESC, close_hits DESC, total_predictions ASC;
