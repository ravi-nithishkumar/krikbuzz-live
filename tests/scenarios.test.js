import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createApp } from '../server/index.js';
import { config } from '../server/config.js';

function startOnDb(dbPath) {
  const ctx = createApp({ dbPath, startSimulator: false });
  return new Promise((resolve) => {
    ctx.server.listen(0, '127.0.0.1', () => {
      const addr = ctx.server.address();
      resolve({
        ...ctx,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        wsUrl: `ws://127.0.0.1:${addr.port}`,
        stop: () =>
          new Promise((done) => {
            ctx.simulator.stopDemoLoop();
            ctx.hub.close();
            ctx.db.close();
            ctx.server.close(done);
          })
      });
    });
  });
}

async function req(baseUrl, urlPath, opts = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test('Judge Scenarios A, B, D, E, F, G, H (end-to-end)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-qa-'));
  const dbPath = path.join(tmpDir, 'qa.db');
  let srv = await startOnDb(dbPath);

  try {
    // Setup fan & admin tokens
    const fanRes = await req(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: 'judgefan@test.com', password: 'password123', name: 'Judge Fan', role: 'admin' })
    });
    assert.equal(fanRes.status, 201);
    assert.equal(fanRes.data.user.role, 'fan');
    const fanToken = fanRes.data.token;

    const adminRes = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword })
    });
    assert.equal(adminRes.status, 200);
    const adminToken = adminRes.data.token;

    // SCENARIO G: Unauthorized admin action rejected server-side
    assert.equal((await req(srv.baseUrl, '/api/matches/demo/simulate', { method: 'POST' })).status, 401);
    assert.equal(
      (await req(srv.baseUrl, '/api/matches/demo/simulate', { method: 'POST', headers: { Authorization: `Bearer ${fanToken}` } })).status,
      403
    );

    // SCENARIO D: Duplicate prediction rejected with 409
    const p1 = await req(srv.baseUrl, '/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' })
    });
    assert.equal(p1.status, 201);
    const pDup = await req(srv.baseUrl, '/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' })
    });
    assert.equal(pDup.status, 409);

    // Deliver initial ball #1 so client records lastSeq = 1
    const b1 = await req(srv.baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ runs: 1 })
    });
    assert.equal(b1.data.lastSeq, 1);

    // SCENARIO E: Prediction after over 1 started (locked) rejected with 409
    const pLocked = await req(srv.baseUrl, '/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '11+' })
    });
    assert.equal(pLocked.status, 409);

    // SCENARIO A: Client disconnects while 5 balls are delivered (seq 2..6), reconnects with since=1
    for (let i = 0; i < 5; i++) {
      const s = await req(srv.baseUrl, '/api/matches/demo/simulate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ runs: 1 })
      });
      assert.equal(s.status, 200);
    }

    const replayedSeqs = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${srv.wsUrl}/ws?matchId=demo&since=1`);
      const seqs = [];
      const timer = setTimeout(() => reject(new Error('Replay timeout')), 4000);
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ball') {
          seqs.push(msg.seq);
          if (seqs.length === 5) {
            clearTimeout(timer);
            ws.close();
            resolve(seqs);
          }
        }
      });
      ws.on('error', reject);
    });
    assert.deepEqual(replayedSeqs, [2, 3, 4, 5, 6]);
    assert.equal(new Set(replayedSeqs).size, 5, 'No duplicate balls in replay');

    // SCENARIO B: Ask AI for unavailable statistic -> refuses without inventing numbers
    const refuseSpeed = await req(srv.baseUrl, '/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'What was the ball speed in kmph?' })
    });
    assert.equal(refuseSpeed.status, 200);
    assert.equal(refuseSpeed.data.refused, true);

    // SCENARIO F: Abusive chat blocked (422) + rate limit enforced (429) + admin delete
    const abusive = await req(srv.baseUrl, '/api/matches/demo/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'you are a fucking moron' })
    });
    assert.equal(abusive.status, 422);

    let firstMsgId = null;
    for (let i = 1; i <= 5; i++) {
      const ok = await req(srv.baseUrl, '/api/matches/demo/chat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ text: `Cheer #${i}` })
      });
      assert.equal(ok.status, 201);
      if (i === 1) firstMsgId = ok.data.message.id;
    }
    const rateLimited = await req(srv.baseUrl, '/api/matches/demo/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'Too fast!' })
    });
    assert.equal(rateLimited.status, 429);

    // Fan cannot delete chat messages; moderator & admin can
    const modLogin = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'mod@krikbuzz.live', password: 'mod123' })
    });
    assert.equal(modLogin.status, 200);
    assert.equal(modLogin.data.user.role, 'moderator');
    const modToken = modLogin.data.token;

    // Refresh token flow works; invalid refresh token rejected
    assert.ok(fanRes.data.refreshToken);
    const refreshed = await req(srv.baseUrl, '/api/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: fanRes.data.refreshToken })
    });
    assert.equal(refreshed.status, 200);
    assert.ok(refreshed.data.token);
    assert.equal(
      (await req(srv.baseUrl, '/api/auth/refresh', {
        method: 'POST',
        body: JSON.stringify({ refreshToken: fanRes.data.token })
      })).status,
      401
    );

    // Moderator CANNOT trigger admin-only /simulate or /api/admin/users
    assert.equal(
      (await req(srv.baseUrl, '/api/matches/demo/simulate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${modToken}` }
      })).status,
      403
    );
    assert.equal(
      (await req(srv.baseUrl, '/api/admin/users', {
        headers: { Authorization: `Bearer ${modToken}` }
      })).status,
      403
    );
    assert.equal(
      (await req(srv.baseUrl, '/api/admin/users', {
        headers: { Authorization: `Bearer ${adminToken}` }
      })).status,
      200
    );

    // Fan cannot delete chat messages; moderator can
    assert.equal(
      (await req(srv.baseUrl, `/api/matches/demo/chat/${firstMsgId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${fanToken}` }
      })).status,
      403
    );
    assert.equal(
      (await req(srv.baseUrl, `/api/matches/demo/chat/${firstMsgId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${modToken}` }
      })).status,
      200
    );

    // Moderator can mute & unmute a fan
    const muteRes = await req(srv.baseUrl, '/api/matches/demo/chat/mute', {
      method: 'POST',
      headers: { Authorization: `Bearer ${modToken}` },
      body: JSON.stringify({ userId: fanRes.data.user.id, reason: 'spam test', durationSec: 60 })
    });
    assert.equal(muteRes.status, 201);
    const mutedPost = await req(srv.baseUrl, '/api/matches/demo/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'Trying while muted' })
    });
    assert.equal(mutedPost.status, 403);
    const unmuteRes = await req(srv.baseUrl, `/api/matches/demo/chat/mute/${fanRes.data.user.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${modToken}` }
    });
    assert.equal(unmuteRes.status, 200);

    // SCENARIO H: Restart backend against the SAME database file -> history persists & seq resumes cleanly
    await srv.stop();
    srv = await startOnDb(dbPath);

    const afterRestart = await req(srv.baseUrl, '/api/matches/demo/balls?since=0');
    assert.equal(afterRestart.status, 200);
    assert.equal(afterRestart.data.lastSeq, 6);
    assert.equal(afterRestart.data.balls.length, 6);

    const adminAfter = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword })
    });
    const nextBall = await req(srv.baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminAfter.data.token}` },
      body: JSON.stringify({ runs: 4 })
    });
    assert.equal(nextBall.status, 200);
    assert.equal(nextBall.data.lastSeq, 7);

    // TEST I: Verify scoreboard totals independently against stored ball events
    const allBallsRes = await req(srv.baseUrl, '/api/matches/demo/balls?since=0');
    const scRes = await req(srv.baseUrl, '/api/matches/demo');
    const rawBalls = allBallsRes.data.balls;
    const expectedRuns = rawBalls.reduce((sum, b) => sum + b.totalRuns, 0);
    const expectedWkts = rawBalls.filter((b) => b.isWicket).length;
    const expectedLegal = rawBalls.filter((b) => b.isLegal).length;
    const expectedOvers = `${Math.floor(expectedLegal / 6)}.${expectedLegal % 6}`;
    assert.equal(scRes.data.score.runs, expectedRuns);
    assert.equal(scRes.data.score.wickets, expectedWkts);
    assert.equal(scRes.data.score.legalBalls, expectedLegal);
    assert.equal(scRes.data.score.overs, expectedOvers);
    assert.ok(typeof scRes.data.insights.generatedAt === 'number');
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
