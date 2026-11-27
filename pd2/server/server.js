// Potato Dungeons 2.0 — Server: liefert die statischen Dateien aus und
// betreibt die Mehrspieler-Räume. Die Simulation läuft hier (der Server ist
// der autoritative Host), Clients schicken nur Eingaben und Lager-Befehle.
//
//   PORT=3000 node server/server.js

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createWorld, step, campCommand, joinWorld, rollCdMax } from '../src/sim/world.js';
import { playerSpeed, privateView } from '../src/sim/player.js';
import { buildShared, packSnapshot, selfState, bindSpeedFns, TICK_HZ, SNAP_EVERY } from '../src/net/protocol.js';
import { CHARACTERS } from '../src/data/characters.js';
import { BIOMES } from '../src/data/biomes.js';
import { STARTER_ARTIFACTS } from '../src/data/artifacts.js';

bindSpeedFns(playerSpeed, rollCdMax);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +process.env.PORT || 3000;
const DEV = !!process.env.DEV;
const MAX_ROOMS = +process.env.MAX_ROOMS || 60;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.hdr': 'application/octet-stream', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
const SERVE_DIRS = ['src', 'css', 'vendor', 'assets'];

// --- Build-Stempel: Hash über alle ausgelieferten Textdateien inkl. HTML ----
function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
function computeBuild() {
  const h = crypto.createHash('sha1');
  const files = ['index.html', 'sw.js', 'manifest.webmanifest'].map((f) => path.join(ROOT, f));
  for (const d of ['src', 'css', 'vendor']) files.push(...walk(path.join(ROOT, d)));
  for (const f of files.sort()) if (fs.existsSync(f)) h.update(f.slice(ROOT.length)).update(fs.readFileSync(f));
  return h.digest('hex').slice(0, 10);
}
let BUILD = computeBuild();
let INDEX = null;
function indexHtml() {
  if (INDEX && !DEV) return INDEX;
  if (DEV) BUILD = computeBuild();
  const raw = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  INDEX = raw
    .replace(/(["'(])\.\/(src|css|vendor)\//g, `$1/v/${BUILD}/$2/`)
    .replace('<!--BUILD-->', `<script>window.PD_BUILD=${JSON.stringify(BUILD)};window.PD_ASSETS='/assets/';</script>`);
  return INDEX;
}

function send(res, code, body, headers = {}) {
  res.writeHead(code, { 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

function serveFile(req, res, rel, cache) {
  const p = path.normalize(path.join(ROOT, rel));
  if (!p.startsWith(ROOT + path.sep)) return send(res, 403, 'nein');
  const top = rel.split('/')[0];
  if (!SERVE_DIRS.includes(top) && !['sw.js', 'manifest.webmanifest', 'CREDITS.md'].includes(rel)) return send(res, 404, 'nicht gefunden');
  fs.stat(p, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'nicht gefunden');
    const type = TYPES[path.extname(p)] || 'application/octet-stream';
    const etag = `"${st.size.toString(36)}-${st.mtimeMs.toString(36)}"`;
    if (req.headers['if-none-match'] === etag) return send(res, 304, '', { ETag: etag, 'Cache-Control': cache });
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': cache, ETag: etag, 'X-Content-Type-Options': 'nosniff' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(p).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, 'kaputt'); }
  const pth = decodeURIComponent(url.pathname);
  if (pth === '/healthz') return send(res, 200, JSON.stringify({ ok: true, build: BUILD, rooms: rooms.size, players: [...rooms.values()].reduce((n, r) => n + r.members.size, 0), tickMsMax: +tickStat.max.toFixed(2), tickMsAvg: +(tickStat.sum / Math.max(1, tickStat.n)).toFixed(3) }), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  if (pth === '/' || pth === '/index.html' || /^\/r\/[A-Z0-9]{4}$/i.test(pth)) {
    return send(res, 200, indexHtml(), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache, must-revalidate' });
  }
  const m = pth.match(/^\/v\/([0-9a-f]{6,12})\/(.+)$/);
  if (m) {
    // Alte Build-Pfade bleiben gültig (Dateien sind dieselben), nur der Stempel bricht den Cache
    return serveFile(req, res, m[2], DEV ? 'no-cache' : 'public, max-age=31536000, immutable');
  }
  const rel = pth.replace(/^\/+/, '');
  if (rel === 'sw.js') return serveFile(req, res, rel, 'no-cache, must-revalidate');
  if (rel.startsWith('assets/')) return serveFile(req, res, rel, 'public, max-age=604800');
  if (rel.startsWith('src/') || rel.startsWith('css/') || rel.startsWith('vendor/')) return serveFile(req, res, rel, 'no-cache');
  return serveFile(req, res, rel, 'no-cache');
});

// --- Räume --------------------------------------------------------------------
const rooms = new Map();
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => { for (;;) { let c = ''; for (let i = 0; i < 4; i++) c += CODE_ABC[crypto.randomInt(CODE_ABC.length)]; if (!rooms.has(c)) return c; } };
const clean = (s, n = 16) => String(s || '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, n);

function roomInfo(r) {
  return {
    t: 'room', code: r.code, host: r.hostId, state: r.state, cfg: r.cfg,
    players: [...r.members.values()].map((m) => ({ id: m.id, name: m.name, charId: m.charId, artifact: m.artifact, ready: m.ready, connected: m.connected })),
  };
}
function broadcast(r, msg) {
  const s = typeof msg === 'string' ? msg : JSON.stringify(msg);
  for (const m of r.members.values()) if (m.ws && m.ws.readyState === 1) m.ws.send(s);
}
function sendTo(m, msg) { if (m.ws && m.ws.readyState === 1) m.ws.send(JSON.stringify(msg)); }

function makeRoom(cfg) {
  const r = { code: newCode(), hostId: 0, members: new Map(), state: 'lobby', cfg, W: null, nextId: 1, created: Date.now(), emptySince: 0, evBuf: [], snapN: 0 };
  rooms.set(r.code, r);
  return r;
}

function sanitizeCfg(c = {}) {
  return {
    biome: BIOMES[c.biome] ? c.biome : 'keller',
    diff: Math.max(0, Math.min(4, c.diff | 0)),
    waves: c.waves === 20 ? 20 : 10,
  };
}

function addMember(r, ws, msg) {
  if (r.members.size >= 6) return null;
  const m = {
    id: r.nextId++, name: clean(msg.name) || 'Knolle', charId: CHARACTERS[msg.charId] ? msg.charId : 'knolle',
    artifact: STARTER_ARTIFACTS.includes(msg.artifact) ? msg.artifact : 'knollenbombe', ready: false,
    ws, token: crypto.randomBytes(12).toString('hex'), connected: true, lastSeen: Date.now(), inputs: 0, inputWin: Date.now(), privSent: -1,
  };
  r.members.set(m.id, m);
  if (!r.hostId) r.hostId = m.id;
  ws.member = m; ws.room = r;
  return m;
}

function startGame(r) {
  const players = [...r.members.values()].filter((m) => m.connected).map((m) => ({ id: m.id, name: m.name, charId: m.charId, artifact: m.artifact }));
  if (!players.length) return;
  const seed = crypto.randomInt(1, 2 ** 31);
  r.W = createWorld({ seed, biomeId: r.cfg.biome, difficulty: r.cfg.diff, players, waves: r.cfg.waves });
  r.state = 'game';
  r.snapN = 0; r.evBuf = [];
  for (const m of r.members.values()) m.privSent = -1;
  broadcast(r, { t: 'start', seed, cfg: r.cfg, players });
  broadcast(r, roomInfo(r));
}

function endGame(r) {
  const res = r.W.result;
  broadcast(r, { t: 'end', result: res });
  r.state = 'lobby';
  r.W = null;
  for (const m of r.members.values()) m.ready = false;
  broadcast(r, roomInfo(r));
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024, perMessageDeflate: false });

wss.on('connection', (ws, req) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    try { handle(ws, msg); } catch (err) { console.error('[ws]', err); }
  });
  ws.on('close', () => {
    const m = ws.member, r = ws.room;
    if (!m || !r) return;
    if (m.ws !== ws) return; // längst durch Wiederverbindung ersetzt
    m.connected = false; m.ws = null; m.lastSeen = Date.now();
    if (r.W) { const p = r.W.players.find((x) => x.id === m.id); if (p) { p.connected = false; p.inputQ.length = 0; } }
    if (r.state === 'lobby') {
      // In der Lobby gleich entfernen
      r.members.delete(m.id);
      if (r.hostId === m.id) r.hostId = r.members.size ? r.members.keys().next().value : 0;
    }
    broadcast(r, roomInfo(r));
  });
});

function handle(ws, msg) {
  const m = ws.member, r = ws.room;
  switch (msg.t) {
    case 'ping': ws.send(JSON.stringify({ t: 'pong', c: msg.c, s: Date.now() })); return;
    case 'create': {
      if (m) return;
      if (rooms.size >= MAX_ROOMS) return ws.send(JSON.stringify({ t: 'err', msg: 'Server voll – bitte später nochmal.' }));
      const room = makeRoom(sanitizeCfg(msg.cfg));
      const me = addMember(room, ws, msg);
      sendTo(me, { t: 'welcome', id: me.id, token: me.token, code: room.code });
      broadcast(room, roomInfo(room));
      return;
    }
    case 'join': {
      if (m) return;
      const code = clean(msg.code, 4).toUpperCase();
      const room = rooms.get(code);
      if (!room) return ws.send(JSON.stringify({ t: 'err', msg: `Raum ${code} gibt es nicht (mehr).` }));
      // Wiederverbinden mit Token
      if (msg.token) {
        const old = [...room.members.values()].find((x) => x.token === msg.token);
        if (old) {
          if (old.ws && old.ws !== ws) try { old.ws.close(4000, 'ersetzt'); } catch { /* egal */ }
          old.ws = ws; old.connected = true; old.lastSeen = Date.now(); old.privSent = -1;
          ws.member = old; ws.room = room;
          if (room.W) { const p = room.W.players.find((x) => x.id === old.id); if (p) { p.connected = true; p.inputQ.length = 0; } }
          sendTo(old, { t: 'welcome', id: old.id, token: old.token, code: room.code, resumed: true });
          if (room.state === 'game') sendTo(old, { t: 'start', seed: room.W.seed, cfg: room.cfg, players: room.W.players.map((p) => ({ id: p.id, name: p.name, charId: p.charId })), resumed: true });
          broadcast(room, roomInfo(room));
          return;
        }
      }
      if (room.members.size >= 6) return ws.send(JSON.stringify({ t: 'err', msg: 'Der Raum ist voll (6 von 6).' }));
      if (room.state === 'game' && room.W.phase !== 'camp') return ws.send(JSON.stringify({ t: 'err', msg: 'Die Gruppe kämpft gerade – Einstieg geht in der nächsten Pause im Lager.', retry: true }));
      const me = addMember(room, ws, msg);
      sendTo(me, { t: 'welcome', id: me.id, token: me.token, code: room.code });
      if (room.state === 'game') {
        joinWorld(room.W, { id: me.id, name: me.name, charId: me.charId, artifact: me.artifact });
        sendTo(me, { t: 'start', seed: room.W.seed, cfg: room.cfg, players: room.W.players.map((p) => ({ id: p.id, name: p.name, charId: p.charId })), resumed: true });
      }
      broadcast(room, roomInfo(room));
      return;
    }
  }
  if (!m || !r) return;
  m.lastSeen = Date.now();
  switch (msg.t) {
    case 'lobby': {
      if (r.state !== 'lobby') return;
      if (msg.name != null) m.name = clean(msg.name) || m.name;
      if (CHARACTERS[msg.charId]) m.charId = msg.charId;
      if (STARTER_ARTIFACTS.includes(msg.artifact)) m.artifact = msg.artifact;
      if (msg.ready != null) m.ready = !!msg.ready;
      broadcast(r, roomInfo(r));
      return;
    }
    case 'cfg': {
      if (r.state !== 'lobby' || m.id !== r.hostId) return;
      r.cfg = sanitizeCfg({ ...r.cfg, ...msg.cfg });
      broadcast(r, roomInfo(r));
      return;
    }
    case 'start': {
      if (r.state !== 'lobby' || m.id !== r.hostId) return;
      const all = [...r.members.values()].filter((x) => x.connected);
      if (!all.every((x) => x.ready || x.id === r.hostId)) return sendTo(m, { t: 'err', msg: 'Noch nicht alle sind bereit.' });
      startGame(r);
      return;
    }
    case 'kick': {
      if (m.id !== r.hostId || msg.id === m.id) return;
      const k = r.members.get(msg.id);
      if (k && r.state === 'lobby') { sendTo(k, { t: 'kicked' }); if (k.ws) k.ws.close(4001, 'gekickt'); r.members.delete(k.id); broadcast(r, roomInfo(r)); }
      return;
    }
    case 'in': {
      if (!r.W || r.state !== 'game') return;
      const now = Date.now();
      if (now - m.inputWin > 1000) { m.inputWin = now; m.inputs = 0; }
      if (++m.inputs > 80) return; // Flut abwehren
      const p = r.W.players.find((x) => x.id === m.id);
      if (!p || !Array.isArray(msg.b)) return;
      for (const b of msg.b.slice(0, 8)) {
        if (!Array.isArray(b)) continue;
        p.inputQ.push({ s: b[0] | 0, x: +b[1] || 0, y: +b[2] || 0, dt: +b[3] || 0, r: b[4] | 0, a: [b[5] | 0, b[6] | 0, b[7] | 0, b[8] | 0] });
      }
      return;
    }
    case 'cmd': {
      if (!r.W) return;
      const p = r.W.players.find((x) => x.id === m.id);
      if (p && msg.c) campCommand(r.W, p, msg.c);
      return;
    }
    case 'leave': {
      ws.close(1000, 'tschüss');
      r.members.delete(m.id);
      if (r.W) { const i = r.W.players.findIndex((x) => x.id === m.id); if (i >= 0) { r.W.players[i].connected = false; r.W.players[i].out = true; } }
      if (r.hostId === m.id) r.hostId = r.members.size ? r.members.keys().next().value : 0;
      broadcast(r, roomInfo(r));
      return;
    }
  }
}

// --- Spielschleife --------------------------------------------------------------
const DT = 1 / TICK_HZ;
let last = performance.now(), acc = 0;
let tickMsMax = 0, tickCount = 0;
const tickStat = { max: 0, sum: 0, n: 0 };
setInterval(() => {
  const now = performance.now();
  acc += Math.min(250, now - last);
  last = now;
  while (acc >= DT * 1000) {
    acc -= DT * 1000;
    const t0 = performance.now();
    for (const r of rooms.values()) if (r.state === 'game' && r.W) tickRoom(r);
    const ms = performance.now() - t0;
    tickMsMax = Math.max(tickMsMax, ms); tickCount++;
    if (rooms.size) { tickStat.max = Math.max(tickStat.max, ms); tickStat.sum += ms; tickStat.n++; }
  }
}, 1000 / TICK_HZ / 2);

function tickRoom(r) {
  const W = r.W;
  step(W, DT);
  if (W.ev.length) { for (const e of W.ev) r.evBuf.push(e); W.ev.length = 0; }
  if (r.evBuf.length > 600) r.evBuf.splice(0, r.evBuf.length - 600);
  r.snapN++;
  if (r.snapN % SNAP_EVERY === 0 || W.phase !== 'wave') {
    if (W.phase !== 'wave' && r.snapN % 6 !== 0 && !r.evBuf.length) { sendPrivs(r); return; }
    const shared = buildShared(W, Date.now(), r.evBuf, r.snapN % 30 === 0 || r.wkey !== weaponKey(W));
    r.wkey = weaponKey(W);
    r.evBuf = [];
    for (const m of r.members.values()) {
      if (!m.ws || m.ws.readyState !== 1) continue;
      const p = W.players.find((x) => x.id === m.id);
      if (m.ws.bufferedAmount > 256 * 1024) continue; // langsamer Client: Bild auslassen
      m.ws.send(packSnapshot(shared, p ? selfState(W, p) : null));
    }
  }
  sendPrivs(r);
  if (W.phase === 'win' || W.phase === 'lose') endGame(r);
}

function weaponKey(W) { return W.players.map((p) => p.charId + ':' + p.weapons.map((w) => w.def.id).join(',')).join('|'); }

function sendPrivs(r) {
  for (const m of r.members.values()) {
    if (!m.ws || m.ws.readyState !== 1) continue;
    const p = r.W.players.find((x) => x.id === m.id);
    if (!p || p.priv === m.privSent) continue;
    m.privSent = p.priv;
    sendTo(m, { t: 'priv', d: privateView(r.W, p) });
  }
}

// Aufräumen: tote Verbindungen, leere Räume
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch { /* egal */ }
  }
  const now = Date.now();
  for (const r of rooms.values()) {
    const online = [...r.members.values()].some((m) => m.connected);
    if (!online) { if (!r.emptySince) r.emptySince = now; if (now - r.emptySince > 120000) rooms.delete(r.code); }
    else r.emptySince = 0;
    // Länger als 3 min Weggebliebene im Spiel entfernen
    for (const m of r.members.values()) {
      if (!m.connected && now - m.lastSeen > 180000) {
        r.members.delete(m.id);
        if (r.W) { const p = r.W.players.find((x) => x.id === m.id); if (p) { p.out = true; } }
        if (r.hostId === m.id) r.hostId = r.members.size ? r.members.keys().next().value : 0;
      }
    }
  }
}, 15000);

setInterval(() => {
  if (!tickCount) return;
  if (process.env.LOG_TICKS) console.log(`[tick] ${rooms.size} Räume, max ${tickMsMax.toFixed(2)} ms`);
  tickMsMax = 0; tickCount = 0;
}, 60000);

server.listen(PORT, () => console.log(`Potato Dungeons 2.0 läuft auf :${PORT} (Build ${BUILD}${DEV ? ', DEV' : ''})`));

export { rooms };
