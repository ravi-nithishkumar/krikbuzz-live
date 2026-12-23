import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { config, ROOT_DIR } from './config.js';
import { createDatabase } from './db.js';
import { hashPassword, verifyPassword, signToken, verifyToken, createAuthMiddleware } from './auth.js';
import { VALID_BUCKETS, computeScorecard, computeMatchInsights } from './cricket.js';
import { moderateChatMessage, answerMatchQuestion } from './ai.js';
import { createWsHub } from './hub.js';
import { createMatchSimulator } from './simulator.js';

export function createApp(options = {}) {
  const dbPath = options.dbPath || config.dbPath;
  const startSimulator = options.startSimulator !== undefined ? options.startSimulator : true;
  const simIntervalMs = options.simIntervalMs || config.simIntervalMs;

  const db = createDatabase(dbPath, {
    adminEmail: config.adminEmail,
    adminPassword: config.adminPassword,
    adminName: config.adminName,
    modEmail: config.modEmail,
    modPassword: config.modPassword
  });

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(
    '/api',
    cors((req, callback) => {
      const origin = req.headers.origin;
      const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      let isSameOrigin = false;
      if (origin && reqHost) {
        try {
          isSameOrigin = new URL(origin).host === reqHost;
        } catch {
          isSameOrigin = false;
        }
      }
      const allowed =
        !origin ||
        isSameOrigin ||
        config.allowedOrigins.length === 0 ||
        config.allowedOrigins.includes(origin);
      if (allowed) {
        return callback(null, { origin: true, credentials: true });
      }
      return callback(new Error(`Origin ${origin} not allowed by CORS`));
    })
  );
  app.use(express.json({ limit: '1mb' }));

  const server = http.createServer(app);
  const hub = createWsHub({ server, db, instanceId: config.instanceId });
  const simulator = createMatchSimulator({ db, hub, intervalMs: simIntervalMs });
  const { optionalAuth, requireAuth, requireAdmin, requireModerator } = createAuthMiddleware(
    config.jwtSecret,
    (id) => db.getUserById(id)
  );

  // Sliding-window rate limiter for chat: 5 messages per 10 seconds per user
  const chatTimestamps = new Map(); // userId -> number[]
  function checkChatRateLimit(userId, record = true) {
    const now = Date.now();
    const { maxMessages, windowMs } = config.chatRateLimit;
    const list = (chatTimestamps.get(userId) || []).filter((ts) => now - ts < windowMs);
    if (list.length >= maxMessages) {
      const oldest = list[0];
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      chatTimestamps.set(userId, list);
      return { allowed: false, retryAfterSec };
    }
    if (record) {
      list.push(now);
      chatTimestamps.set(userId, list);
    }
    return { allowed: true };
  }

  // --- Health ---
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      instanceId: config.instanceId,
      ws: hub.getStats(),
      uptimeSec: Math.round(process.uptime())
    });
  });

  // --- Auth (M1) ---
  app.post('/api/auth/signup', (req, res) => {
    const { email, password, name } = req.body || {};
    if (!email || !password || !name) {
      return res.status(400).json({ error: 'email, password, and name are required.' });
    }
    const cleanEmail = String(email).toLowerCase().trim();
    if (!cleanEmail.includes('@') || String(password).length < 6) {
      return res.status(400).json({ error: 'Provide a valid email and a password of at least 6 characters.' });
    }
    if (db.getUserByEmail(cleanEmail)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    // Always enforce role='fan' on public signup (never trust client-supplied role)
    const user = db.createUser({
      email: cleanEmail,
      name: String(name).trim().slice(0, 60),
      passwordHash: hashPassword(password),
      role: 'fan'
    });
    const token = signToken({ sub: user.id, role: user.role, name: user.name, type: 'access' }, config.jwtSecret, 60 * 60 * 24);
    const refreshToken = signToken({ sub: user.id, type: 'refresh' }, config.jwtSecret, 60 * 60 * 24 * 7);
    return res.status(201).json({ token, refreshToken, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'email and password are required.' });
    }
    const record = db.getUserByEmail(email);
    if (!record || !verifyPassword(password, record.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    const user = {
      id: record.id,
      email: record.email,
      name: record.name,
      role: record.role,
      createdAt: record.created_at
    };
    const token = signToken({ sub: user.id, role: user.role, name: user.name, type: 'access' }, config.jwtSecret, 60 * 60 * 24);
    const refreshToken = signToken({ sub: user.id, type: 'refresh' }, config.jwtSecret, 60 * 60 * 24 * 7);
    return res.json({ token, refreshToken, user });
  });

  app.post('/api/auth/refresh', (req, res) => {
    const { refreshToken } = req.body || {};
    const payload = verifyToken(refreshToken, config.jwtSecret);
    if (!payload?.sub || payload.type !== 'refresh') {
      return res.status(401).json({ error: 'Invalid or expired refresh token.' });
    }
    const user = db.getUserById(payload.sub);
    if (!user) return res.status(401).json({ error: 'User account not found.' });
    const token = signToken({ sub: user.id, role: user.role, name: user.name, type: 'access' }, config.jwtSecret, 60 * 60 * 24);
    return res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // --- Admin User Management ---
  app.get('/api/admin/users', requireAdmin, (_req, res) => {
    res.json({ users: db.listUsers() });
  });

  app.patch('/api/admin/users/:id/role', requireAdmin, (req, res) => {
    const role = String(req.body?.role || '').toLowerCase();
    if (!['fan', 'moderator', 'admin'].includes(role)) {
      return res.status(400).json({ error: 'role must be fan, moderator, or admin.' });
    }
    const updated = db.updateUserRole(req.params.id, role);
    if (!updated) return res.status(404).json({ error: 'User not found.' });
    return res.json({ user: updated });
  });

  // --- Matches & Live Feed (M2) ---
  app.get('/api/matches', (_req, res) => {
    const matches = db.listMatches().map((m) => {
      const balls = db.getAllBalls(m.id);
      const summaries = db.getInningsSummaries(m.id);
      const sc = computeScorecard(m, balls, summaries);
      return {
        id: m.id,
        title: m.title,
        teamA: m.team_a,
        teamAShort: m.team_a_short,
        teamB: m.team_b,
        teamBShort: m.team_b_short,
        venue: m.venue,
        format: m.format,
        totalOvers: m.total_overs,
        status: m.status,
        toss: m.toss,
        currentInnings: m.current_innings,
        battingTeam: sc.activeInnings.battingTeam,
        bowlingTeam: sc.activeInnings.bowlingTeam,
        score: sc.score,
        result: m.result,
        lastSeq: sc.lastSeq
      };
    });
    res.json({ matches });
  });

  app.get('/api/matches/:id', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    const balls = db.getAllBalls(match.id);
    const summaries = db.getInningsSummaries(match.id);
    const sc = computeScorecard(match, balls, summaries);
    const insights = computeMatchInsights(sc);
    res.json({ ...sc, insights, onlineCount: hub.getStats().byMatch[match.id] || 0 });
  });

  app.get('/api/matches/:id/insights', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    const balls = db.getAllBalls(match.id);
    const summaries = db.getInningsSummaries(match.id);
    const sc = computeScorecard(match, balls, summaries);
    res.json(computeMatchInsights(sc));
  });

  app.get('/api/matches/:id/commentary', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 30)));
    const balls = db.getAllBalls(match.id).slice(-limit).reverse();
    res.json({
      matchId: match.id,
      commentary: balls.map((b) => ({
        seq: b.seq,
        innings: b.innings,
        over: `${b.over - 1}.${b.ballInOver}`,
        batter: b.batter,
        bowler: b.bowler,
        totalRuns: b.totalRuns,
        isWicket: b.isWicket,
        commentary: b.commentary,
        source: b.commentarySource || 'grounded',
        timestamp: b.timestamp
      }))
    });
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    const since = req.query.since !== undefined ? Number(req.query.since) : 0;
    const balls = db.getBallsSince(match.id, Number.isFinite(since) ? since : 0);
    res.json({
      matchId: match.id,
      since: Number.isFinite(since) ? Math.max(0, Math.floor(since)) : 0,
      lastSeq: db.getLastSeq(match.id),
      balls
    });
  });

  // --- Predictions & Leaderboard (M4) ---
  app.get('/api/matches/:id/predictions', requireAuth, (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    res.json({
      predictions: db.getUserPredictions(match.id, req.user.id)
    });
  });

  app.post('/api/matches/:id/predictions', requireAuth, (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });

    const { innings, over, bucket } = req.body || {};
    const innNum = Number(innings);
    const overNum = Number(over);

    if (![1, 2].includes(innNum)) {
      return res.status(400).json({ error: 'innings must be 1 or 2.' });
    }
    if (!Number.isInteger(overNum) || overNum < 1 || overNum > match.total_overs) {
      return res.status(400).json({ error: `over must be an integer between 1 and ${match.total_overs}.` });
    }
    if (!VALID_BUCKETS.includes(bucket)) {
      return res.status(400).json({ error: `bucket must be one of: ${VALID_BUCKETS.join(', ')}.` });
    }

    // Lock check: once innings has moved past or any ball in that over has been bowled, locked!
    if (innNum < match.current_innings || match.status === 'completed') {
      return res.status(409).json({ error: 'Predictions for this over are locked.' });
    }
    if (db.hasBallsInOver(match.id, innNum, overNum)) {
      return res.status(409).json({ error: `Over ${overNum} has already started. Predictions are locked.` });
    }

    try {
      const created = db.createPrediction({
        matchId: match.id,
        userId: req.user.id,
        innings: innNum,
        overNum,
        bucket
      });
      return res.status(201).json({
        prediction: {
          id: created.id,
          matchId: created.match_id,
          userId: created.user_id,
          innings: created.innings,
          over: created.over_num,
          bucket: created.bucket,
          status: created.status,
          createdAt: created.created_at
        }
      });
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        return res.status(409).json({ error: `You already submitted a prediction for Innings ${innNum}, Over ${overNum}.` });
      }
      throw err;
    }
  });

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    res.json({
      matchId: match.id,
      leaderboard: db.getLeaderboard(match.id)
    });
  });

  // --- Fan Chat (M5) ---
  app.get('/api/matches/:id/chat', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    res.json({ messages: db.getRecentChat(match.id, 60) });
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });

    const text = String(req.body?.text ?? '').trim();
    if (!text) {
      return res.status(400).json({ error: 'Chat message text is required.' });
    }

    // Check active mute
    const mute = db.getActiveMute(match.id, req.user.id);
    if (mute) {
      return res.status(403).json({
        error: `You are muted in this match chat${mute.reason ? `: ${mute.reason}` : '.'}`
      });
    }

    // Rate limit check: 5 messages per 10 seconds (only counts accepted messages)
    const rl = checkChatRateLimit(req.user.id, false);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return res.status(429).json({
        error: `Rate limit exceeded: max 5 messages per 10 seconds. Try again in ${rl.retryAfterSec}s.`
      });
    }

    // AI moderation (blocks abuse with HTTP 422)
    const mod = await moderateChatMessage(text);
    if (!mod.allowed) {
      return res.status(422).json({
        error: mod.reason || 'Message blocked by AI moderation.',
        moderation: mod
      });
    }

    // Record accepted message timestamp
    checkChatRateLimit(req.user.id, true);

    const message = db.insertChatMessage({ matchId: match.id, user: req.user, text });
    hub.broadcast(match.id, { type: 'chat', message });
    return res.status(201).json({ message });
  });

  // Moderator / Admin delete chat message & mute users
  app.delete('/api/matches/:id/chat/:msgId', requireModerator, (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    const removed = db.deleteChatMessage(match.id, req.params.msgId);
    if (!removed) return res.status(404).json({ error: 'Chat message not found.' });
    hub.broadcast(match.id, { type: 'chat_deleted', matchId: match.id, msgId: req.params.msgId });
    return res.json({ deleted: true, msgId: req.params.msgId });
  });

  app.post('/api/matches/:id/chat/mute', requireModerator, (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    const { userId, reason, durationSec } = req.body || {};
    if (!userId) return res.status(400).json({ error: 'userId is required.' });
    const target = db.getUserById(userId);
    if (!target) return res.status(404).json({ error: 'Target user not found.' });
    if (target.role === 'admin') {
      return res.status(403).json({ error: 'Cannot mute an admin account.' });
    }
    const mute = db.muteUser(
      match.id,
      userId,
      req.user.id,
      reason ? String(reason).slice(0, 140) : 'Muted by moderator',
      Number(durationSec) > 0 ? Math.min(86400, Number(durationSec)) : 300
    );
    return res.status(201).json({ mute });
  });

  app.delete('/api/matches/:id/chat/mute/:userId', requireModerator, (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    const unmuted = db.unmuteUser(match.id, req.params.userId);
    return res.json({ unmuted, userId: req.params.userId });
  });

  // --- Ask the match (M6b) ---
  app.post('/api/matches/:id/ask', optionalAuth, async (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });

    const question = String(req.body?.question ?? '').trim();
    if (!question) {
      return res.status(400).json({ error: 'question is required.' });
    }

    const balls = db.getAllBalls(match.id);
    const summaries = db.getInningsSummaries(match.id);
    const scorecard = computeScorecard(match, balls, summaries);
    const result = await answerMatchQuestion(question, scorecard, balls);
    return res.json(result);
  });

  // --- Admin Simulator Trigger (Contract: admin only) ---
  app.post('/api/matches/:id/simulate', requireAdmin, (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });

    const count = Math.min(36, Math.max(1, Number(req.body?.count || 1)));
    const override = req.body?.override || (typeof req.body?.runs === 'number' || req.body?.isWicket || req.body?.extraType ? req.body : null);

    let last = null;
    for (let i = 0; i < count; i++) {
      last = simulator.stepMatch(match.id, override);
    }
    return res.json({
      simulated: count,
      ball: last.ball,
      score: last.scorecard.score,
      lastSeq: last.scorecard.lastSeq,
      overCompleted: last.overCompleted,
      scoredPredictions: last.scoredPredictions
    });
  });

  // Never return HTML for unknown /api/* routes
  app.use('/api', (req, res) => {
    return res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
  });

  // Serve built React frontend in production if present
  const clientDist = path.join(ROOT_DIR, 'client', 'dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) return next();
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // Error handler
  app.use((err, _req, res, _next) => {
    console.error('[server] unhandled error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  if (startSimulator) {
    simulator.startDemoLoop();
  }

  return { app, server, db, hub, simulator };
}

// Start directly when executed as main module
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(ROOT_DIR, 'server', 'index.js');
if (isMain) {
  const { server, db, hub, simulator } = createApp();
  server.listen(config.port, config.host, () => {
    console.log(`\n🏏 Krikbuzz Live server running on http://localhost:${config.port} (${config.nodeEnv})`);
    console.log(`   WebSocket hub: ws://localhost:${config.port}/ws?matchId=demo`);
    console.log(`   Demo simulator: every ${config.simIntervalMs}ms (always-live match id: demo)`);
    if (!config.isProd && config.adminEmail) {
      console.log(`   Dev admin account configured: ${config.adminEmail}\n`);
    } else {
      console.log(`   Production mode: secrets loaded from environment variables.\n`);
    }
  });

  const shutdown = () => {
    simulator.stopDemoLoop();
    hub.close();
    db.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
