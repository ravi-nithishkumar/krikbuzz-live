import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createApp } from '../server/index.js';
import { config } from '../server/config.js';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-guest-'));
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

async function req(baseUrl, urlPath, opts = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test('Guest public browsing works and protected APIs enforce server-side auth', async () => {
  const srv = await startTestServer();
  try {
    // Seed a fan user, admin ball, prediction, and chat message so public feeds are non-empty
    const signup = await req(srv.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'secret-fan@example.com',
        password: 'password123',
        name: 'PublicFan',
        role: 'admin'
      })
    });
    assert.equal(signup.status, 201);
    assert.equal(signup.data.user.role, 'fan');
    const fanToken = signup.data.token;

    const adminLogin = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword })
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token;

    // Fan submits prediction and chat message
    const predRes = await req(srv.baseUrl, '/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' })
    });
    assert.equal(predRes.status, 201);

    const chatRes = await req(srv.baseUrl, '/api/matches/demo/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'Let us go India!' })
    });
    assert.equal(chatRes.status, 201);
    const chatMsgId = chatRes.data.message.id;

    // Admin simulates 1 ball
    const simRes = await req(srv.baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ runs: 4 })
    });
    assert.equal(simRes.status, 200);

    // --- 1. Public guest endpoints succeed WITHOUT Authorization header ---
    for (const urlPath of [
      '/api/health',
      '/api/matches',
      '/api/matches/demo',
      '/api/matches/demo/insights',
      '/api/matches/demo/commentary',
      '/api/matches/demo/balls?since=0',
      '/api/matches/demo/leaderboard',
      '/api/matches/demo/chat'
    ]) {
      const r = await req(srv.baseUrl, urlPath);
      assert.equal(r.status, 200, `Expected 200 for guest GET ${urlPath}, got ${r.status}`);
    }

    // Ask AI allows guest access via optionalAuth
    const askRes = await req(srv.baseUrl, '/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'What is the current run rate?' })
    });
    assert.equal(askRes.status, 200);
    assert.equal(typeof askRes.data.answer, 'string');

    // --- 2. No protected user information leaked to guests ---
    const lbRes = await req(srv.baseUrl, '/api/matches/demo/leaderboard');
    const lbRaw = JSON.stringify(lbRes.data);
    assert.equal(lbRaw.includes('secret-fan@example.com'), false);
    assert.equal(lbRaw.includes('password'), false);
    assert.equal(lbRaw.includes(config.adminEmail), false);

    const publicChat = await req(srv.baseUrl, '/api/matches/demo/chat');
    const chatRaw = JSON.stringify(publicChat.data);
    assert.equal(chatRaw.includes('secret-fan@example.com'), false);
    assert.equal(chatRaw.includes('password'), false);
    assert.equal(chatRaw.includes(config.adminEmail), false);

    // --- 3. Identity & privileged endpoints return 401 for guests ---
    assert.equal((await req(srv.baseUrl, '/api/auth/me')).status, 401);
    assert.equal((await req(srv.baseUrl, '/api/matches/demo/predictions')).status, 401);
    assert.equal(
      (
        await req(srv.baseUrl, '/api/matches/demo/predictions', {
          method: 'POST',
          body: JSON.stringify({ innings: 1, over: 2, bucket: '0-5' })
        })
      ).status,
      401
    );
    assert.equal(
      (
        await req(srv.baseUrl, '/api/matches/demo/chat', {
          method: 'POST',
          body: JSON.stringify({ text: 'Unauthorized hello' })
        })
      ).status,
      401
    );
    assert.equal(
      (await req(srv.baseUrl, `/api/matches/demo/chat/${chatMsgId}`, { method: 'DELETE' })).status,
      401
    );
    assert.equal(
      (
        await req(srv.baseUrl, '/api/matches/demo/chat/mute', {
          method: 'POST',
          body: JSON.stringify({ userId: signup.data.user.id })
        })
      ).status,
      401
    );
    assert.equal(
      (await req(srv.baseUrl, '/api/matches/demo/simulate', { method: 'POST' })).status,
      401
    );
    assert.equal((await req(srv.baseUrl, '/api/admin/users')).status, 401);
    assert.equal(
      (
        await req(srv.baseUrl, `/api/admin/users/${signup.data.user.id}/role`, {
          method: 'PATCH',
          body: JSON.stringify({ role: 'admin' })
        })
      ).status,
      401
    );

    // --- 4. Fan cannot access moderator or admin endpoints (403) ---
    assert.equal(
      (
        await req(srv.baseUrl, '/api/admin/users', {
          headers: { Authorization: `Bearer ${fanToken}` }
        })
      ).status,
      403
    );
    assert.equal(
      (
        await req(srv.baseUrl, `/api/admin/users/${signup.data.user.id}/role`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${fanToken}` },
          body: JSON.stringify({ role: 'admin' })
        })
      ).status,
      403
    );
    assert.equal(
      (
        await req(srv.baseUrl, '/api/matches/demo/simulate', {
          method: 'POST',
          headers: { Authorization: `Bearer ${fanToken}` }
        })
      ).status,
      403
    );
    assert.equal(
      (
        await req(srv.baseUrl, `/api/matches/demo/chat/${chatMsgId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${fanToken}` }
        })
      ).status,
      403
    );

    // --- 5. Unauthenticated guest WebSocket connects cleanly ---
    const connectedMsg = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${srv.wsUrl}/ws?matchId=demo&since=0`);
      const timer = setTimeout(() => reject(new Error('WS timeout')), 4000);
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'connected') {
          clearTimeout(timer);
          ws.close();
          resolve(msg);
        }
      });
      ws.on('error', reject);
    });
    assert.equal(connectedMsg.type, 'connected');
    assert.equal(connectedMsg.matchId, 'demo');

    // --- 6. Unknown /api/* routes return JSON 404 (never HTML) ---
    const missingApi = await fetch(`${srv.baseUrl}/api/nonexistent-route`);
    assert.equal(missingApi.status, 404);
    assert.ok((missingApi.headers.get('content-type') || '').includes('application/json'));
    const missingBody = await missingApi.json();
    assert.equal(typeof missingBody.error, 'string');
  } finally {
    await srv.cleanup();
  }
});
