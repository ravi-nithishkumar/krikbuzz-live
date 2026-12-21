import { WebSocketServer, WebSocket } from 'ws';

/**
 * Real-time WebSocket hub with ordered reconnect replay (seq > since).
 * Also supports optional Redis Pub/Sub hook for horizontal scaling (G1).
 */
export function createWsHub({ server, db, instanceId = 'local' }) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const rooms = new Map(); // matchId -> Set<ClientState>
  let redisPub = null;
  let redisSub = null;

  function getRoom(matchId) {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    return rooms.get(matchId);
  }

  function safeSend(ws, payloadStr) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payloadStr);
    }
  }

  function deliverToClient(client, message) {
    if (message.type === 'ball') {
      if (client.replaying) {
        client.liveQueue.push(message);
        return;
      }
      if (typeof message.seq === 'number' && message.seq <= client.lastSentSeq) {
        return; // Deduplicate already-replayed balls
      }
      client.lastSentSeq = message.seq;
    } else if (client.replaying) {
      client.liveQueue.push(message);
      return;
    }
    safeSend(client.ws, JSON.stringify(message));
  }

  function localBroadcast(matchId, message) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;
    for (const client of room) {
      deliverToClient(client, message);
    }
  }

  function broadcast(matchId, message) {
    localBroadcast(matchId, message);
    if (redisPub) {
      redisPub(
        JSON.stringify({
          origin: instanceId,
          matchId,
          message
        })
      );
    }
  }

  function flushLiveQueue(client) {
    client.replaying = false;
    if (!client.liveQueue.length) return;
    // Ensure queued balls are delivered strictly ordered and deduplicated
    const pending = client.liveQueue.splice(0, client.liveQueue.length);
    for (const msg of pending) {
      if (msg.type === 'ball') {
        if (typeof msg.seq === 'number' && msg.seq <= client.lastSentSeq) continue;
        client.lastSentSeq = msg.seq;
      }
      safeSend(client.ws, JSON.stringify(msg));
    }
  }

  function broadcastPresence(matchId) {
    const room = rooms.get(matchId);
    const onlineCount = room ? room.size : 0;
    localBroadcast(matchId, {
      type: 'presence',
      matchId,
      onlineCount
    });
  }

  wss.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/ws', 'http://localhost');
    const matchId = reqUrl.searchParams.get('matchId') || 'demo';
    const sinceRaw = reqUrl.searchParams.get('since');
    const hasSince = sinceRaw !== null && sinceRaw !== '';
    const sinceSeq = hasSince && Number.isFinite(Number(sinceRaw)) ? Math.max(0, Math.floor(Number(sinceRaw))) : null;

    const client = {
      ws,
      matchId,
      replaying: true,
      lastSentSeq: sinceSeq !== null ? sinceSeq : 0,
      liveQueue: []
    };

    const room = getRoom(matchId);
    room.add(client);

    // Confirm connection & handle ordered replay before live frames
    try {
      const missedBalls = sinceSeq !== null ? db.getBallsSince(matchId, sinceSeq) : [];
      safeSend(
        ws,
        JSON.stringify({
          type: 'connected',
          matchId,
          since: sinceSeq,
          replayed: missedBalls.length,
          onlineCount: room.size,
          instanceId,
          serverTime: Date.now()
        })
      );

      for (const ball of missedBalls) {
        if (ball.seq > client.lastSentSeq) {
          client.lastSentSeq = ball.seq;
          safeSend(ws, JSON.stringify({ type: 'ball', ...ball }));
        }
      }

      if (sinceSeq === null) {
        client.lastSentSeq = db.getLastSeq(matchId);
      }
    } finally {
      flushLiveQueue(client);
      broadcastPresence(matchId);
    }

    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(String(raw));
        if (data?.type === 'ping') {
          safeSend(ws, JSON.stringify({ type: 'pong', serverTime: Date.now() }));
        }
      } catch {
        // ignore malformed client frames
      }
    });

    ws.on('close', () => {
      room.delete(client);
      if (room.size === 0) rooms.delete(matchId);
      broadcastPresence(matchId);
    });

    ws.on('error', () => {
      room.delete(client);
      broadcastPresence(matchId);
    });
  });

  // Heartbeat keepalive to reap stale sockets
  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, 30_000);
  heartbeat.unref?.();

  /**
   * Optional G1 hook: attach external Redis pub/sub publisher/subscriber.
   */
  function attachPubSub({ publish, subscribe }) {
    redisPub = publish;
    redisSub = subscribe((raw) => {
      try {
        const env = JSON.parse(raw);
        if (env.origin === instanceId) return; // avoid echo
        localBroadcast(env.matchId, env.message);
      } catch {
        // ignore bad pubsub payload
      }
    });
  }

  function getStats() {
    let totalClients = 0;
    const byMatch = {};
    for (const [m, set] of rooms.entries()) {
      byMatch[m] = set.size;
      totalClients += set.size;
    }
    return { totalClients, byMatch, instanceId };
  }

  function close() {
    clearInterval(heartbeat);
    if (typeof redisSub === 'function') redisSub();
    wss.close();
  }

  return { broadcast, localBroadcast, attachPubSub, getStats, close };
}
