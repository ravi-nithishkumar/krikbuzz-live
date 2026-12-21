import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './auth.js';
import { scorePrediction } from './cricket.js';

export function createDatabase(dbPath, seedConfig = {}) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'fan' CHECK(role IN ('fan', 'moderator', 'admin')),
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS muted_users (
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      muted_by TEXT NOT NULL,
      reason TEXT,
      expires_at INTEGER,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(match_id, user_id),
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      team_a TEXT NOT NULL,
      team_a_short TEXT NOT NULL,
      team_b TEXT NOT NULL,
      team_b_short TEXT NOT NULL,
      venue TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'T20',
      total_overs INTEGER NOT NULL DEFAULT 6,
      status TEXT NOT NULL DEFAULT 'live',
      toss TEXT NOT NULL,
      batting_first TEXT NOT NULL,
      current_innings INTEGER NOT NULL DEFAULT 1,
      result TEXT,
      cycle INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      is_legal INTEGER NOT NULL DEFAULT 1,
      extra_type TEXT,
      runs_bat INTEGER NOT NULL DEFAULT 0,
      runs_extra INTEGER NOT NULL DEFAULT 0,
      total_runs INTEGER NOT NULL DEFAULT 0,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      wicket_type TEXT,
      dismissed_batter TEXT,
      batter TEXT NOT NULL,
      bowler TEXT NOT NULL,
      commentary TEXT,
      commentary_source TEXT,
      timestamp INTEGER NOT NULL,
      UNIQUE(match_id, seq),
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
    CREATE INDEX IF NOT EXISTS idx_balls_match_inn_over ON balls(match_id, innings, over_num);

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
      actual_runs INTEGER,
      actual_bucket TEXT,
      points INTEGER,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'scored')),
      created_at INTEGER NOT NULL,
      scored_at INTEGER,
      UNIQUE(match_id, user_id, innings, over_num),
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pred_match_inn_over ON predictions(match_id, innings, over_num);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages(match_id, created_at);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      innings INTEGER NOT NULL,
      batting_team TEXT NOT NULL,
      score_summary TEXT NOT NULL,
      highlights_json TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'grounded',
      created_at INTEGER NOT NULL,
      UNIQUE(match_id, innings),
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
    );
  `);

  function mapBallRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      matchId: row.match_id,
      seq: row.seq,
      innings: row.innings,
      over: row.over_num,
      over_num: row.over_num,
      ballInOver: row.ball_in_over,
      ball_in_over: row.ball_in_over,
      isLegal: Boolean(row.is_legal),
      is_legal: Boolean(row.is_legal),
      extraType: row.extra_type || null,
      extra_type: row.extra_type || null,
      runsBat: row.runs_bat,
      runs_bat: row.runs_bat,
      runsExtra: row.runs_extra,
      runs_extra: row.runs_extra,
      totalRuns: row.total_runs,
      total_runs: row.total_runs,
      isWicket: Boolean(row.is_wicket),
      is_wicket: Boolean(row.is_wicket),
      wicketType: row.wicket_type || null,
      wicket_type: row.wicket_type || null,
      dismissedBatter: row.dismissed_batter || null,
      dismissed_batter: row.dismissed_batter || null,
      batter: row.batter,
      bowler: row.bowler,
      commentary: row.commentary || null,
      commentarySource: row.commentary_source || null,
      timestamp: row.timestamp
    };
  }

  function sanitizeUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      createdAt: row.created_at
    };
  }

  // Safe migration for existing SQLite DBs created before moderator role
  try {
    const tableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql || '';
    if (tableSql && !tableSql.includes("'moderator'")) {
      db.exec(`
        PRAGMA foreign_keys = OFF;
        BEGIN;
        CREATE TABLE users_new (
          id TEXT PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'fan' CHECK(role IN ('fan', 'moderator', 'admin')),
          created_at INTEGER NOT NULL
        );
        INSERT INTO users_new SELECT id, email, name, password_hash, role, created_at FROM users;
        DROP TABLE users;
        ALTER TABLE users_new RENAME TO users;
        COMMIT;
        PRAGMA foreign_keys = ON;
      `);
    }
  } catch {
    // non-fatal if already migrated
  }

  // Seed admin user & moderator user only when credentials are configured
  // (in development config supplies local defaults; in production env vars are required)
  const adminEmail = (seedConfig.adminEmail || '').toLowerCase();
  const adminPassword = seedConfig.adminPassword || '';
  if (adminEmail && adminPassword) {
    const existingAdmin = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
    if (!existingAdmin) {
      db.prepare(
        'INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(
        'user-admin-seed',
        adminEmail,
        seedConfig.adminName || 'Match Admin',
        hashPassword(adminPassword),
        'admin',
        Date.now()
      );
    }
  }

  const modEmail = (seedConfig.modEmail || '').toLowerCase();
  const modPassword = seedConfig.modPassword || '';
  if (modEmail && modPassword) {
    const existingMod = db.prepare('SELECT id FROM users WHERE email = ?').get(modEmail);
    if (!existingMod) {
      db.prepare(
        'INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(
        'user-mod-seed',
        modEmail,
        'Chat Moderator',
        hashPassword(modPassword),
        'moderator',
        Date.now()
      );
    }
  }

  const existingDemo = db.prepare('SELECT id FROM matches WHERE id = ?').get('demo');
  if (!existingDemo) {
    const now = Date.now();
    db.prepare(
      `INSERT INTO matches (
        id, title, team_a, team_a_short, team_b, team_b_short,
        venue, format, total_overs, status, toss, batting_first,
        current_innings, result, cycle, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'demo',
      'India vs Australia · T6 Blast',
      'India',
      'IND',
      'Australia',
      'AUS',
      'Wankhede Stadium, Mumbai',
      'T6',
      6,
      'live',
      'India won the toss and elected to bat first',
      'IND',
      1,
      null,
      1,
      now,
      now
    );
  }

  return {
    raw: db,

    // Users
    createUser({ email, name, passwordHash, role = 'fan' }) {
      const id = `u_${crypto.randomUUID()}`;
      const now = Date.now();
      db.prepare(
        'INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(id, email.toLowerCase().trim(), name.trim(), passwordHash, role, now);
      return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id));
    },

    getUserByEmail(email) {
      return db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).toLowerCase().trim()) || null;
    },

    getUserById(id) {
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      return sanitizeUser(row);
    },

    listUsers() {
      return db.prepare('SELECT id, email, name, role, created_at as createdAt FROM users ORDER BY created_at DESC LIMIT 100').all();
    },

    updateUserRole(id, role) {
      if (!['fan', 'moderator', 'admin'].includes(role)) return null;
      db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
      return this.getUserById(id);
    },

    // Matches
    listMatches() {
      return db.prepare("SELECT * FROM matches ORDER BY (id = 'demo') DESC, updated_at DESC").all();
    },

    getMatch(matchId) {
      return db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) || null;
    },

    updateMatch(matchId, fields) {
      const keys = Object.keys(fields);
      if (!keys.length) return;
      const sets = keys.map((k) => `${k} = ?`).join(', ');
      const vals = keys.map((k) => fields[k]);
      db.prepare(`UPDATE matches SET ${sets}, updated_at = ? WHERE id = ?`).run(...vals, Date.now(), matchId);
    },

    resetDemoMatchForNewCycle(matchId, nextCycle, tossText, battingFirst) {
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM balls WHERE match_id = ?').run(matchId);
        db.prepare('DELETE FROM innings_summaries WHERE match_id = ?').run(matchId);
        db.prepare('DELETE FROM predictions WHERE match_id = ? AND status = ?').run(matchId, 'pending');
        db.prepare(
          `UPDATE matches
           SET current_innings = 1, batting_first = ?, toss = ?, status = 'live',
               result = NULL, cycle = ?, updated_at = ?
           WHERE id = ?`
        ).run(battingFirst, tossText, nextCycle, Date.now(), matchId);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    // Balls
    getBallsSince(matchId, sinceSeq = 0) {
      const safeSince = Math.max(0, Number.isFinite(Number(sinceSeq)) ? Math.floor(Number(sinceSeq)) : 0);
      const rows = db
        .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
        .all(matchId, safeSince);
      return rows.map(mapBallRow);
    },

    getAllBalls(matchId) {
      const rows = db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC').all(matchId);
      return rows.map(mapBallRow);
    },

    getLastSeq(matchId) {
      const row = db.prepare('SELECT MAX(seq) as max_seq FROM balls WHERE match_id = ?').get(matchId);
      return row?.max_seq || 0;
    },

    insertBall(ball) {
      const nextSeq = (ball.seq ?? this.getLastSeq(ball.matchId) + 1);
      const ts = ball.timestamp || Date.now();
      db.prepare(
        `INSERT INTO balls (
          match_id, seq, innings, over_num, ball_in_over, is_legal, extra_type,
          runs_bat, runs_extra, total_runs, is_wicket, wicket_type, dismissed_batter,
          batter, bowler, commentary, commentary_source, timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        ball.matchId,
        nextSeq,
        ball.innings,
        ball.overNum,
        ball.ballInOver,
        ball.isLegal ? 1 : 0,
        ball.extraType || null,
        ball.runsBat || 0,
        ball.runsExtra || 0,
        ball.totalRuns || 0,
        ball.isWicket ? 1 : 0,
        ball.wicketType || null,
        ball.dismissedBatter || null,
        ball.batter,
        ball.bowler,
        ball.commentary || null,
        ball.commentarySource || null,
        ts
      );
      const inserted = db
        .prepare('SELECT * FROM balls WHERE match_id = ? AND seq = ?')
        .get(ball.matchId, nextSeq);
      return mapBallRow(inserted);
    },

    updateBallCommentary(matchId, seq, commentary, source) {
      db.prepare(
        'UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?'
      ).run(commentary, source, matchId, seq);
    },

    hasBallsInOver(matchId, innings, overNum) {
      const row = db
        .prepare('SELECT COUNT(*) as cnt FROM balls WHERE match_id = ? AND innings = ? AND over_num = ?')
        .get(matchId, innings, overNum);
      return (row?.cnt || 0) > 0;
    },

    // Predictions
    createPrediction({ matchId, userId, innings, overNum, bucket }) {
      const id = `pred_${crypto.randomUUID()}`;
      const now = Date.now();
      db.prepare(
        `INSERT INTO predictions (id, match_id, user_id, innings, over_num, bucket, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
      ).run(id, matchId, userId, innings, overNum, bucket, now);
      return db.prepare('SELECT * FROM predictions WHERE id = ?').get(id);
    },

    getUserPredictions(matchId, userId) {
      return db
        .prepare(
          `SELECT id, match_id as matchId, innings, over_num as over, bucket,
                  actual_runs as actualRuns, actual_bucket as actualBucket,
                  points, status, created_at as createdAt, scored_at as scoredAt
           FROM predictions
           WHERE match_id = ? AND user_id = ?
           ORDER BY innings DESC, over_num DESC, created_at DESC`
        )
        .all(matchId, userId);
    },

    scorePredictionsForOver(matchId, innings, overNum, actualRuns) {
      const pending = db
        .prepare(
          `SELECT * FROM predictions
           WHERE match_id = ? AND innings = ? AND over_num = ? AND status = 'pending'`
        )
        .all(matchId, innings, overNum);

      if (!pending.length) return [];

      const now = Date.now();
      const stmt = db.prepare(
        `UPDATE predictions
         SET actual_runs = ?, actual_bucket = ?, points = ?, status = 'scored', scored_at = ?
         WHERE id = ?`
      );

      const scored = [];
      for (const p of pending) {
        const { points, actualBucket } = scorePrediction(p.bucket, actualRuns);
        stmt.run(actualRuns, actualBucket, points, now, p.id);
        scored.push({
          id: p.id,
          userId: p.user_id,
          innings,
          over: overNum,
          bucket: p.bucket,
          actualRuns,
          actualBucket,
          points
        });
      }
      return scored;
    },

    getLeaderboard(matchId) {
      return db
        .prepare(
          `SELECT
             u.id as userId,
             u.name as name,
             COALESCE(SUM(CASE WHEN p.status = 'scored' THEN p.points ELSE 0 END), 0) as points,
             COUNT(CASE WHEN p.status = 'scored' THEN 1 END) as scoredCount,
             COUNT(CASE WHEN p.status = 'scored' AND p.points = 10 THEN 1 END) as exactHits,
             COUNT(CASE WHEN p.status = 'scored' AND p.points = 3 THEN 1 END) as closeHits,
             COUNT(p.id) as totalPredictions,
             CASE
               WHEN COUNT(CASE WHEN p.status = 'scored' THEN 1 END) = 0 THEN 0
               ELSE ROUND((CAST(COUNT(CASE WHEN p.status = 'scored' AND p.points = 10 THEN 1 END) AS REAL) / COUNT(CASE WHEN p.status = 'scored' THEN 1 END)) * 100, 1)
             END as accuracyPct
           FROM predictions p
           JOIN users u ON u.id = p.user_id
           WHERE p.match_id = ?
           GROUP BY u.id, u.name
           ORDER BY points DESC, exactHits DESC, closeHits DESC, totalPredictions ASC, u.name ASC
           LIMIT 50`
        )
        .all(matchId);
    },

    // Chat
    insertChatMessage({ matchId, user, text }) {
      const id = `msg_${crypto.randomUUID()}`;
      const now = Date.now();
      db.prepare(
        `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(id, matchId, user.id, user.name, user.role, text, now);
      return {
        id,
        matchId,
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        text,
        createdAt: now
      };
    },

    getRecentChat(matchId, limit = 60) {
      const rows = db
        .prepare(
          `SELECT id, match_id as matchId, user_id as userId, user_name as userName,
                  user_role as userRole, text, created_at as createdAt
           FROM chat_messages
           WHERE match_id = ?
           ORDER BY created_at DESC
           LIMIT ?`
        )
        .all(matchId, limit);
      return rows.reverse();
    },

    deleteChatMessage(matchId, msgId) {
      const res = db
        .prepare('DELETE FROM chat_messages WHERE match_id = ? AND id = ?')
        .run(matchId, msgId);
      return res.changes > 0;
    },

    muteUser(matchId, userId, mutedBy, reason = 'Muted by moderator', durationSec = 300) {
      const now = Date.now();
      const expiresAt = durationSec ? now + durationSec * 1000 : null;
      db.prepare(
        `INSERT INTO muted_users (match_id, user_id, muted_by, reason, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(match_id, user_id) DO UPDATE SET
           muted_by = excluded.muted_by,
           reason = excluded.reason,
           expires_at = excluded.expires_at,
           created_at = excluded.created_at`
      ).run(matchId, userId, mutedBy, reason, expiresAt, now);
      return { matchId, userId, mutedBy, reason, expiresAt };
    },

    unmuteUser(matchId, userId) {
      const res = db
        .prepare('DELETE FROM muted_users WHERE match_id = ? AND user_id = ?')
        .run(matchId, userId);
      return res.changes > 0;
    },

    getActiveMute(matchId, userId) {
      const row = db
        .prepare('SELECT * FROM muted_users WHERE match_id = ? AND user_id = ?')
        .get(matchId, userId);
      if (!row) return null;
      if (row.expires_at && row.expires_at < Date.now()) {
        this.unmuteUser(matchId, userId);
        return null;
      }
      return row;
    },

    // Innings summaries (G2)
    saveInningsSummary({ matchId, innings, battingTeam, scoreSummary, highlights, source }) {
      const id = `sum_${matchId}_${innings}`;
      const now = Date.now();
      db.prepare(
        `INSERT INTO innings_summaries (id, match_id, innings, batting_team, score_summary, highlights_json, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(match_id, innings) DO UPDATE SET
           score_summary = excluded.score_summary,
           highlights_json = excluded.highlights_json,
           source = excluded.source,
           created_at = excluded.created_at`
      ).run(id, matchId, innings, battingTeam, scoreSummary, JSON.stringify(highlights), source, now);
      return {
        id,
        matchId,
        innings,
        battingTeam,
        scoreSummary,
        highlights,
        source,
        createdAt: now
      };
    },

    getInningsSummaries(matchId) {
      const rows = db
        .prepare(
          `SELECT id, match_id as matchId, innings, batting_team as battingTeam,
                  score_summary as scoreSummary, highlights_json, source, created_at as createdAt
           FROM innings_summaries
           WHERE match_id = ?
           ORDER BY innings ASC`
        )
        .all(matchId);
      return rows.map((r) => ({
        id: r.id,
        matchId: r.matchId,
        innings: r.innings,
        battingTeam: r.battingTeam,
        scoreSummary: r.scoreSummary,
        highlights: JSON.parse(r.highlights_json || '[]'),
        source: r.source,
        createdAt: r.createdAt
      }));
    },

    close() {
      db.close();
    }
  };
}
