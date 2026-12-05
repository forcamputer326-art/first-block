'use strict';

const crypto = require('crypto');

const ADMIN_PASS = process.env.ADMIN_PASS || 'admin123';
const ADMIN_TOKEN = crypto
  .createHash('sha256')
  .update(ADMIN_PASS + '|first-block-admin')
  .digest('hex');

const loginAttempts = new Map();

function isRateLimited(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip) || { count: 0, resetAt: now + 60000 };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + 60000;
  }
  entry.count++;
  loginAttempts.set(ip, entry);
  return entry.count > 10;
}

function isAdminAuthed(req) {
  const authHeader = req.headers['x-admin-token'] || '';
  return authHeader === ADMIN_TOKEN;
}

function getAdminStats(rooms, wss, port) {
  const activeRooms = [];
  for (const [code, room] of rooms.entries()) {
    const p0Connected = !!(room.players[0] && room.players[0].readyState === 1);
    const p1Connected = !!(room.players[1] && room.players[1].readyState === 1);
    activeRooms.push({
      code,
      seed: room.seed,
      playersCount: (p0Connected ? 1 : 0) + (p1Connected ? 1 : 0),
      p0: room.profiles[0] ? `${room.profiles[0].name} (${room.profiles[0].devId})` : "Bo'sh",
      p1: room.profiles[1] ? `${room.profiles[1].name} (${room.profiles[1].devId})` : "Bo'sh"
    });
  }
  return {
    port,
    uptimeSec: Math.floor(process.uptime()),
    totalRooms: activeRooms.length,
    totalWsClients: wss.clients.size,
    rooms: activeRooms
  };
}

const ADMIN_HTML = `<!DOCTYPE html>
<html lang="uz">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>FIRST BLOCK — Admin Panel</title>
<style>
  *{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
  body{margin:0;min-height:100vh;background:linear-gradient(135deg,#031b4e,#0a3d91,#0288d1);color:#fff;padding:20px}
  .card{max-width:760px;margin:0 auto 16px;background:rgba(255,255,255,.12);backdrop-filter:blur(18px);border:1px solid rgba(255,255,255,.28);border-radius:18px;padding:20px;box-shadow:0 12px 36px rgba(0,10,40,.35)}
  h2,h3{margin:0 0 12px}
  .row{display:flex;gap:8px;flex-wrap:wrap}
  input,button{padding:11px 14px;border-radius:12px;border:1px solid rgba(255,255,255,.3);font-weight:700;font-size:14px}
  input{background:rgba(0,0,0,.25);color:#fff;flex:1;min-width:180px;outline:none}
  button{background:linear-gradient(135deg,#00e5ff,#2979ff);color:#031b4e;cursor:pointer;border:0}
  button.warn{background:#ff5252;color:#fff;padding:6px 12px;font-size:12px}
  button.ghost{background:rgba(255,255,255,.16);color:#fff}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:12px}
  .stat{background:rgba(255,255,255,.08);padding:14px;border-radius:14px;text-align:center;border:1px solid rgba(255,255,255,.16)}
  .stat small{opacity:.8;display:block;margin-bottom:4px}
  .stat b{font-size:24px}
  table{width:100%;border-collapse:collapse;margin-top:10px;font-size:14px}
  th,td{padding:10px 8px;border-bottom:1px solid rgba(255,255,255,.14);text-align:left}
</style>
</head>
<body>
  <div class="card" id="loginBox" style="max-width:420px;margin-top:10vh">
    <h2>Admin kirish</h2>
    <p style="opacity:.85;font-size:13px;margin-top:0">Server boshqaruv paneliga kirish uchun admin parolini kiriting.</p>
    <div class="row">
      <input type="password" id="passInp" placeholder="Admin paroli" onkeydown="if(event.key==='Enter')login()">
      <button onclick="login()">Kirish</button>
    </div>
    <p id="errMsg" style="color:#ffd180;font-size:13px;margin:10px 0 0"></p>
  </div>

  <div id="dashBox" style="display:none">
    <div class="card">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h2 style="margin:0">FIRST BLOCK — Admin Panel</h2>
        <div class="row">
          <button class="ghost" onclick="loadStats()">Yangilash</button>
          <button class="ghost" onclick="logout()">Chiqish</button>
        </div>
      </div>
      <div class="grid" id="statsGrid"></div>
    </div>

    <div class="card">
      <h3>Faol multiplayer xonalar</h3>
      <table>
        <thead><tr><th>Kod</th><th>1-o'yinchi</th><th>2-o'yinchi</th><th>Amal</th></tr></thead>
        <tbody id="roomsBody"></tbody>
      </table>
    </div>

    <div class="card">
      <h3>Barcha onlayn o'yinchilarga xabar yuborish</h3>
      <div class="row">
        <input type="text" id="bcInp" maxlength="140" placeholder="Masalan: Server 5 daqiqada yangilanadi...">
        <button onclick="sendBroadcast()">Yuborish</button>
      </div>
    </div>
  </div>

<script>
let token = sessionStorage.getItem('fb_admin_token') || '';
if (token) showDash();

async function login() {
  const password = document.getElementById('passInp').value;
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password })
  });
  const data = await res.json();
  if (!res.ok) {
    document.getElementById('errMsg').textContent = data.error || 'Xato parol';
    return;
  }
  token = data.token;
  sessionStorage.setItem('fb_admin_token', token);
  showDash();
}

function logout() {
  sessionStorage.removeItem('fb_admin_token');
  token = '';
  location.reload();
}

function showDash() {
  document.getElementById('loginBox').style.display = 'none';
  document.getElementById('dashBox').style.display = 'block';
  loadStats();
  setInterval(loadStats, 4000);
}

async function loadStats() {
  const res = await fetch('/api/admin/stats', { headers: { 'x-admin-token': token } });
  if (res.status === 401) { logout(); return; }
  if (!res.ok) return;
  const d = await res.json();
  document.getElementById('statsGrid').innerHTML =
    '<div class="stat"><small>Faol xonalar</small><b>' + d.totalRooms + '</b></div>' +
    '<div class="stat"><small>Onlayn ulanishlar</small><b>' + d.totalWsClients + '</b></div>' +
    '<div class="stat"><small>Ishlash vaqti</small><b>' + d.uptimeSec + 's</b></div>';
  document.getElementById('roomsBody').innerHTML = d.rooms.length ? d.rooms.map(r =>
    '<tr><td><b>' + r.code + '</b></td><td>' + r.p0 + '</td><td>' + r.p1 + '</td>' +
    '<td><button class="warn" onclick="closeRoom(\'' + r.code + '\')">Yopish</button></td></tr>'
  ).join('') : '<tr><td colspan="4" style="opacity:.7">Hozircha faol xonalar yo\'q</td></tr>';
}

async function closeRoom(code) {
  await fetch('/api/admin/close-room', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
    body: JSON.stringify({ code })
  });
  loadStats();
}

async function sendBroadcast() {
  const inp = document.getElementById('bcInp');
  const message = inp.value.trim();
  if (!message) return;
  await fetch('/api/admin/broadcast', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
    body: JSON.stringify({ message })
  });
  inp.value = '';
  alert('Xabar barcha o\'yinchilarga yuborildi!');
}
</script>
</body>
</html>`;

function handleAdminRequest(req, res, pathname, ctx) {
  const { rooms, wss, PORT, safeSend } = ctx;

  if (req.method === 'GET' && pathname === '/admin') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(ADMIN_HTML);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/login') {
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(ip)) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: "Juda ko'p urinish. 1 daqiqa kuting." }));
      return true;
    }
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 4096) req.destroy(); });
    req.on('end', () => {
      try {
        const { password } = JSON.parse(body || '{}');
        if (password === ADMIN_PASS) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ token: ADMIN_TOKEN }));
        } else {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Parol noto'g'ri!" }));
        }
      } catch (_) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: "Noto'g'ri so'rov" }));
      }
    });
    return true;
  }

  if (pathname.startsWith('/api/admin/')) {
    if (!isAdminAuthed(req)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: "Ruxsat yo'q" }));
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/admin/stats') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(getAdminStats(rooms, wss, PORT)));
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/admin/close-room') {
      let body = '';
      req.on('data', chunk => { body += chunk; if (body.length > 2048) req.destroy(); });
      req.on('end', () => {
        try {
          const { code } = JSON.parse(body || '{}');
          const room = rooms.get(String(code || ''));
          if (room) {
            room.players.forEach(p => { if (p && p.readyState === 1) safeSend(p, { type: 'opp_left' }); });
            rooms.delete(String(code));
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } catch (_) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Xato so'rov" }));
        }
      });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/admin/broadcast') {
      let body = '';
      req.on('data', chunk => { body += chunk; if (body.length > 2048) req.destroy(); });
      req.on('end', () => {
        try {
          const { message } = JSON.parse(body || '{}');
          if (typeof message === 'string' && message.trim()) {
            wss.clients.forEach(client => {
              if (client.readyState === 1) {
                safeSend(client, { type: 'admin_notice', message: message.trim().slice(0, 140) });
              }
            });
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } catch (_) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Xato so'rov" }));
        }
      });
      return true;
    }
  }

  return false;
}

module.exports = handleAdminRequest;
