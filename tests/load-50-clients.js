import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createApp } from '../server/index.js';
import { config } from '../server/config.js';

const CLIENT_COUNT = 50;
const BALLS_TO_SEND = 3;

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-load-'));
  const dbPath = path.join(tmpDir, 'load.db');
  const ctx = createApp({ dbPath, startSimulator: false });

  await new Promise((resolve) => ctx.server.listen(0, '127.0.0.1', resolve));
  const { port } = ctx.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo`;

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword })
  });
  const { token } = await loginRes.json();

  const cpuStart = process.cpuUsage();
  const sockets = [];
  const perClientSeqs = Array.from({ length: CLIENT_COUNT }, () => []);
  const latencies = [];
  let connectionFailures = 0;
  let errors = 0;
  const sentAtBySeq = new Map();

  // 1. Connect 50 simultaneous WebSocket clients
  await Promise.all(
    Array.from({ length: CLIENT_COUNT }, (_, idx) =>
      new Promise((resolve) => {
        const ws = new WebSocket(wsUrl);
        sockets.push(ws);
        ws.on('open', resolve);
        ws.on('error', () => {
          connectionFailures += 1;
          errors += 1;
          resolve();
        });
        ws.on('message', (raw) => {
          const msg = JSON.parse(String(raw));
          if (msg.type === 'ball') {
            perClientSeqs[idx].push(msg.seq);
            const sentAt = sentAtBySeq.get(msg.seq);
            if (sentAt) latencies.push(Date.now() - sentAt);
          }
        });
      })
    )
  );

  // 2. Deliver BALLS_TO_SEND sequential balls and measure fan-out latency & ordering
  for (let i = 1; i <= BALLS_TO_SEND; i++) {
    sentAtBySeq.set(i, Date.now());
    const simRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ runs: i === 2 ? 6 : 1 })
    });
    if (!simRes.ok) errors += 1;
    await new Promise((r) => setTimeout(r, 80));
  }

  // Wait briefly for trailing frames
  await new Promise((r) => setTimeout(r, 250));

  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let missingCount = 0;
  for (const seqs of perClientSeqs) {
    if (seqs.length !== BALLS_TO_SEND) missingCount += Math.max(0, BALLS_TO_SEND - seqs.length);
    if (new Set(seqs).size !== seqs.length) duplicateCount += seqs.length - new Set(seqs).size;
    for (let j = 1; j < seqs.length; j++) {
      if (seqs[j] <= seqs[j - 1]) outOfOrderCount += 1;
    }
  }

  // 3. Reconnect & missed-event replay test (since=1 should replay [2, 3])
  const replayed = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsUrl}&since=1`);
    const got = [];
    const timer = setTimeout(() => reject(new Error('Reconnect replay timeout')), 3000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'ball') {
        got.push(msg.seq);
        if (got.length === BALLS_TO_SEND - 1) {
          clearTimeout(timer);
          ws.close();
          resolve(got);
        }
      }
    });
    ws.on('error', reject);
  });

  latencies.sort((a, b) => a - b);
  const p50Ms = latencies[Math.floor(latencies.length * 0.5)] ?? 0;
  const p95Ms = latencies[Math.floor(latencies.length * 0.95)] ?? 0;
  const p99Ms = latencies[Math.floor(latencies.length * 0.99)] ?? 0;
  const maxMs = latencies[latencies.length - 1] ?? 0;
  const cpuDiff = process.cpuUsage(cpuStart);
  const mem = process.memoryUsage();
  const rssMb = (mem.rss / 1024 / 1024).toFixed(1);
  const heapMb = (mem.heapUsed / 1024 / 1024).toFixed(1);

  console.log(`✅ 50-client fan-out test results:`);
  console.log(`   Connected: ${CLIENT_COUNT - connectionFailures}/${CLIENT_COUNT} (failures: ${connectionFailures}, errors: ${errors})`);
  console.log(`   Balls delivered: ${latencies.length}/${CLIENT_COUNT * BALLS_TO_SEND} (missing: ${missingCount}, duplicates: ${duplicateCount}, outOfOrder: ${outOfOrderCount})`);
  console.log(`   Latency: p50=${p50Ms}ms | p95=${p95Ms}ms | p99=${p99Ms}ms | max=${maxMs}ms (limit: 1000ms)`);
  console.log(`   Reconnect replay (since=1): [${replayed.join(', ')}]`);
  console.log(`   Resources: RSS=${rssMb}MB | Heap=${heapMb}MB | CPU user=${Math.round(cpuDiff.user / 1000)}ms sys=${Math.round(cpuDiff.system / 1000)}ms`);

  for (const ws of sockets) ws.close();
  ctx.hub.close();
  ctx.db.close();
  ctx.server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });

  const passed =
    connectionFailures === 0 &&
    errors === 0 &&
    missingCount === 0 &&
    duplicateCount === 0 &&
    outOfOrderCount === 0 &&
    replayed.join(',') === '2,3' &&
    maxMs < 1000;

  if (!passed) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('❌ Load test failed:', err);
  process.exit(1);
});
