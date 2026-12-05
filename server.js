'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const handleAdminRequest = require('./admin');

const PORT = Number(process.env.PORT) || 3000;
const HTML_PATH = path.join(__dirname, 'index.html');
const MAX_MESSAGE_BYTES = 8 * 1024;
const rooms = new Map();

const server = http.createServer((req, res) => {
  // Minimal browser security headers.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self' https: data: blob:; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline' https:; script-src 'self' 'unsafe-inline' https:; connect-src 'self' https: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");

  const pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    fs.readFile(HTML_PATH, (err, data) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('index.html topilmadi');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
    return;
  }

  if (handleAdminRequest(req, res, pathname, { rooms, wss, PORT, safeSend })) {
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Topilmadi');
});

const wss = new WebSocketServer({
  server,
  maxPayload: MAX_MESSAGE_BYTES,
  perMessageDeflate: false,
  verifyClient: ({ origin, req }, done) => {
    // Browser clients must come from the same host as this site.
    if (!origin) return done(true);
    try {
      const originUrl = new URL(origin);
      done(originUrl.host === req.headers.host && ['https:', 'http:'].includes(originUrl.protocol));
    } catch (_) {
      done(false, 403, 'Forbidden origin');
    }
  }
});

function generateCode() {
  for (let attempt = 0; attempt < 50; attempt++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-4);
}

function safeSend(ws, payload) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function cleanupClient(ws) {
  const code = ws.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  ws.roomCode = null;
  if (!room) return;
  const idx = room.players.indexOf(ws);
  if (idx !== -1) room.players[idx] = null;
  const other = room.players.find(p => p && p !== ws && p.readyState === 1);
  if (other) safeSend(other, { type: 'opp_left' });
  if (!room.players.some(p => p && p.readyState === 1)) rooms.delete(code);
}

wss.on('connection', ws => {
  ws.roomCode = null;
  ws.playerIndex = -1;
  ws.lastMessageAt = 0;

  ws.on('message', raw => {
    // Small per-connection message throttle.
    const now = Date.now();
    if (now - ws.lastMessageAt < 35) return;
    ws.lastMessageAt = now;

    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (_) { return; }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'create') {
      cleanupClient(ws);
      const code = generateCode();
      const seed = Math.floor(100000 + Math.random() * 900000);
      const profile = {
        name: String(msg.profile?.name || 'Player').replace(/[<>]/g, '').slice(0, 18),
        devId: String(msg.profile?.devId || 'FB-0000').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 12)
      };
      ws.roomCode = code;
      ws.playerIndex = 0;
      rooms.set(code, { code, seed, players: [ws, null], profiles: [profile, null] });
      safeSend(ws, { type: 'created', code });
      return;
    }

    if (msg.type === 'join') {
      const code = String(msg.code || '').trim();
      if (!/^\d{4}$/.test(code)) return safeSend(ws, { type: 'error', msg: 'room_not_found' });
      const room = rooms.get(code);
      if (!room) return safeSend(ws, { type: 'error', msg: 'room_not_found' });
      if (room.players[1] && room.players[1].readyState === 1) return safeSend(ws, { type: 'error', msg: 'room_full' });
      cleanupClient(ws);
      const p0 = room.profiles[0] || { name: 'Player 1', devId: 'FB-0000' };
      const p1 = {
        name: String(msg.profile?.name || 'Player 2').replace(/[<>]/g, '').slice(0, 18),
        devId: String(msg.profile?.devId || 'FB-0000').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 12)
      };
      ws.roomCode = code;
      ws.playerIndex = 1;
      room.players[1] = ws;
      room.profiles[1] = p1;
      safeSend(room.players[0], { type: 'start', seed: room.seed, me: 0, opp: p1 });
      safeSend(room.players[1], { type: 'start', seed: room.seed, me: 1, opp: p0 });
      return;
    }

    if (msg.type === 'move') {
      const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
      if (!room || !Number.isInteger(msg.i) || msg.i < 0 || msg.i > 2 ||
          !Number.isInteger(msg.r) || msg.r < 0 || msg.r > 7 ||
          !Number.isInteger(msg.c) || msg.c < 0 || msg.c > 7) return;
      const other = room.players[ws.playerIndex === 0 ? 1 : 0];
      safeSend(other, { type: 'move', i: msg.i, r: msg.r, c: msg.c });
    }
  });

  ws.on('close', () => cleanupClient(ws));
  ws.on('error', () => cleanupClient(ws));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`FIRST BLOCK 4K server ishga tushdi: port ${PORT}`);
});
