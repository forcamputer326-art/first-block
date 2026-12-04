const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const HTML_PATH = path.join(__dirname, 'index.html');

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url.startsWith('/index')) {
    fs.readFile(HTML_PATH, (err, data) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('index.html topilmadi');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Topilmadi');
});

const wss = new WebSocketServer({ server });

// rooms: code -> { code, seed, players: [ws0, ws1], profiles: [p0, p1] }
const rooms = new Map();

function generateCode() {
  let code = '';
  for (let attempt = 0; attempt < 50; attempt++) {
    code = String(Math.floor(1000 + Math.random() * 9000));
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-4);
}

function safeSend(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function cleanupClient(ws) {
  const code = ws.roomCode;
  if (!code) return;

  const room = rooms.get(code);
  ws.roomCode = null;
  if (!room) return;

  const idx = room.players.indexOf(ws);
  if (idx !== -1) {
    room.players[idx] = null;
  }

  const other = room.players.find((p) => p && p !== ws && p.readyState === 1);
  if (other) {
    safeSend(other, { type: 'opp_left' });
  }

  const hasAnyActive = room.players.some((p) => p && p.readyState === 1);
  if (!hasAnyActive) {
    rooms.delete(code);
  }
}

wss.on('connection', (ws) => {
  ws.roomCode = null;
  ws.playerIndex = -1;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch (_) {
      return;
    }

    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'create') {
      cleanupClient(ws);

      const code = generateCode();
      const seed = Math.floor(100000 + Math.random() * 900000);
      const profile = {
        name: String(msg.profile?.name || 'Player').slice(0, 18),
        devId: String(msg.profile?.devId || 'FB-0000').slice(0, 12)
      };

      ws.roomCode = code;
      ws.playerIndex = 0;

      rooms.set(code, {
        code,
        seed,
        players: [ws, null],
        profiles: [profile, null]
      });

      safeSend(ws, { type: 'created', code });
      return;
    }

    if (msg.type === 'join') {
      const code = String(msg.code || '').trim();
      const room = rooms.get(code);

      if (!room) {
        safeSend(ws, { type: 'error', msg: 'room_not_found' });
        return;
      }

      if (room.players[1] && room.players[1].readyState === 1) {
        safeSend(ws, { type: 'error', msg: 'room_full' });
        return;
      }

      cleanupClient(ws);

      const p0 = room.profiles[0] || { name: 'Player 1', devId: 'FB-0000' };
      const p1 = {
        name: String(msg.profile?.name || 'Player 2').slice(0, 18),
        devId: String(msg.profile?.devId || 'FB-0000').slice(0, 12)
      };

      ws.roomCode = code;
      ws.playerIndex = 1;
      room.players[1] = ws;
      room.profiles[1] = p1;

      safeSend(room.players[0], {
        type: 'start',
        seed: room.seed,
        me: 0,
        opp: p1
      });

      safeSend(room.players[1], {
        type: 'start',
        seed: room.seed,
        me: 1,
        opp: p0
      });
      return;
    }

    if (msg.type === 'move') {
      const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
      if (!room) return;

      const otherIdx = ws.playerIndex === 0 ? 1 : 0;
      const other = room.players[otherIdx];
      safeSend(other, {
        type: 'move',
        i: msg.i,
        r: msg.r,
        c: msg.c
      });
    }
  });

  ws.on('close', () => {
    cleanupClient(ws);
  });

  ws.on('error', () => {
    cleanupClient(ws);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`FIRST BLOCK 4K server ishga tushdi: http://localhost:${PORT}`);
});
