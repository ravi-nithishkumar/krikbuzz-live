import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createApp } from '../server/index.js';
import { config } from '../server/config.js';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const ctx = createApp({ dbPath, startSimulator: false });
  return new Promise((resolve) => {
    ctx.server.listen(0, '127.0.0.1', () => {
      const addr = ctx.server.address();
      resolve({
        ...ctx,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        wsUrl: `ws://127.0.0.1:${addr.port}`,
        cleanup: () =>
          new Promise((done) => {
            ctx.simulator.stopDemoLoop();
            ctx.hub.close();
            ctx.db.close();
            ctx.server.close(() => {
              fs.rmSync(tmpDir, { recursive: true, force: true });
              done();
            });
          })
      });
    });
  });
}

async function jsonReq(baseUrl, urlPath, opts = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test('Full API & WebSocket contract test', async () => {
  const srv = await startTestServer();
  try {
    // 1. Health
    const health = await jsonReq(srv.baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');

    // 2. Auth signup (always fan even if role=admin passed)
    const signup = await jsonReq(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: 'fan1@test.com', password: 'password123', name: 'Fan One', role: 'admin' })
    });
    assert.equal(signup.status, 201);
    assert.ok(signup.data.token);
    assert.equal(signup.data.user.role, 'fan');
    const fanToken = signup.data.token;

    // 3. Admin login
    const adminLogin = await jsonReq(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword })
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    const adminToken = adminLogin.data.token;

    // 4. Simulate is admin-only
    const simNoAuth = await jsonReq(srv.baseUrl, '/api/matches/demo/simulate', { method: 'POST' });
    assert.equal(simNoAuth.status, 401);

    const simFan = await jsonReq(srv.baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` }
    });
    assert.equal(simFan.status, 403);

    // 5. Prediction before over 1 starts (exact bucket test: 6 legal balls of 1 run = 6 runs -> bucket '6-10')
    const pred = await jsonReq(srv.baseUrl, '/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' })
    });
    assert.equal(pred.status, 201);

    // Duplicate prediction rejected with 409
    const dupPred = await jsonReq(srv.baseUrl, '/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' })
    });
    assert.equal(dupPred.status, 409);

    // 6. Simulate 3 balls (over 1 starts -> locked)
    for (let i = 0; i < 3; i++) {
      const s = await jsonReq(srv.baseUrl, '/api/matches/demo/simulate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ runs: 1 })
      });
      assert.equal(s.status, 200);
    }

    // Check replay API ?since=1 returns seq 2 and 3
    const ballsSince1 = await jsonReq(srv.baseUrl, '/api/matches/demo/balls?since=1');
    assert.equal(ballsSince1.status, 200);
    assert.deepEqual(ballsSince1.data.balls.map((b) => b.seq), [2, 3]);

    // Check WebSocket reconnect replay (?matchId=demo&since=1) sends 2 and 3 in order BEFORE live 4
    const receivedSeqs = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${srv.wsUrl}/ws?matchId=demo&since=1`);
      const seqs = [];
      const timeout = setTimeout(() => reject(new Error('WS timeout')), 4000);
      ws.on('message', async (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ball') {
          seqs.push(msg.seq);
          if (seqs.length === 2) {
            // Now trigger live ball #4
            await jsonReq(srv.baseUrl, '/api/matches/demo/simulate', {
              method: 'POST',
              headers: { Authorization: `Bearer ${adminToken}` },
              body: JSON.stringify({ runs: 1 })
            });
          }
          if (seqs.length === 3) {
            clearTimeout(timeout);
            ws.close();
            resolve(seqs);
          }
        }
      });
      ws.on('error', reject);
    });
    assert.deepEqual(receivedSeqs, [2, 3, 4]);

    // Finish over 1 (balls 5 and 6) -> prediction scored automatically (+10 pts for '6-10')
    await jsonReq(srv.baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ runs: 1 })
    });
    await jsonReq(srv.baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ runs: 1 })
    });

    const lb = await jsonReq(srv.baseUrl, '/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.data.leaderboard[0].points, 10);

    // 7. Chat moderation (422) & rate limit (5 msgs / 10s -> 6th returns 429)
    const badChat = await jsonReq(srv.baseUrl, '/api/matches/demo/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'shut up asshole' })
    });
    assert.equal(badChat.status, 422);

    for (let i = 1; i <= 5; i++) {
      const okChat = await jsonReq(srv.baseUrl, '/api/matches/demo/chat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ text: `Great match! #${i}` })
      });
      assert.equal(okChat.status, 201);
    }
    const rlChat = await jsonReq(srv.baseUrl, '/api/matches/demo/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'One too fast!' })
    });
    assert.equal(rlChat.status, 429);

    // 8. Ask the match
    const ask = await jsonReq(srv.baseUrl, '/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'Who is the top scorer?' })
    });
    assert.equal(ask.status, 200);
    assert.ok(ask.data.answer.length > 0);
    assert.equal(ask.data.grounded, true);

    const refuse = await jsonReq(srv.baseUrl, '/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'What is the weather tomorrow?' })
    });
    assert.equal(refuse.status, 200);
    assert.equal(refuse.data.refused, true);
  } finally {
    await srv.cleanup();
  }
});
