// Mehrspieler-Test: N Bots (Standard 6) mit dem echten Client-Code
// (NetGame: Interpolation, Vorhersage, Abgleich) gegen einen Server.
//   node dev/mp-bots.mjs [ws-url] [bots] [wellen]
// Prüft: alle treten bei, Start, Wellen werden gespielt, Lager-Befehle,
// Wiederverbinden nach Abriss, Vorhersagefehler, Paketgrößen, Fehler.

import WebSocket from 'ws';
import { NetGame } from '../src/net/client.js';

const URL = process.argv[2] || 'ws://localhost:3177/ws';
const N = +(process.argv[3] || 6);
const WAVES = +(process.argv[4] || 2);
const CHARS = ['knolle', 'pommes', 'suess', 'chips', 'frost', 'stahl'];
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const T0 = Date.now();
const errors = [];

class Bot {
  constructor(i) { this.i = i; this.name = 'Bot' + (i + 1); this.id = 0; this.token = null; this.code = null; this.msgs = 0; this.snaps = 0; this.bytes = 0; this.priv = null; this.net = null; this.rollN = 0; this.artN = [0, 0, 0, 0]; this.room = null; this.lastPhase = ''; this.campDone = -1; this.reconnects = 0; this.predErr = []; }
  connect() {
    return new Promise((res, rej) => {
      const ws = new WebSocket(URL);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      ws.on('open', res);
      ws.on('error', (e) => { errors.push(`${this.name}: ${e.message}`); rej(e); });
      ws.on('message', (data, bin) => this.onMsg(data, bin));
      ws.on('close', () => { this.closed = true; });
    });
  }
  send(o) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  onMsg(data, bin) {
    this.msgs++;
    if (bin) {
      const ab = data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      this.snaps++; this.bytes += ab.byteLength;
      if (this.net) {
        const before = { x: this.net.pred.x, y: this.net.pred.y };
        try { this.net.onSnap(ab); } catch (e) { errors.push(`${this.name} snap: ${e.stack}`); }
        if (this.net.me) this.predErr.push(Math.hypot(before.x - this.net.pred.x, before.y - this.net.pred.y));
      }
      return;
    }
    const m = JSON.parse(Buffer.from(data).toString());
    if (m.t === 'welcome') { this.id = m.id; this.token = m.token; this.code = m.code; if (m.resumed) { this.reconnects++; log(`${this.name} wieder verbunden (id ${m.id})`); } }
    if (m.t === 'room') this.room = m;
    if (m.t === 'err') errors.push(`${this.name} server: ${m.msg}`);
    if (m.t === 'start') {
      const conn = { id: this.id, send: (o) => this.send(o) };
      const old = this.net;
      this.net = new NetGame(conn, m);
      if (old && m.resumed) { this.net.lastRollN = old.lastRollN; }
    }
    if (m.t === 'priv') this.priv = m.d;
    if (m.t === 'end') { this.result = m.result; }
  }
  tick(dt) {
    const n = this.net;
    if (!n || !n.latest) return;
    const h = n.latest.head;
    if (h.ph === 'wave') {
      // Ausweichen: weg vom nächsten Gegner, sonst Kreis
      const me = n.pred;
      let fx = 0, fy = 0;
      for (const e of n.latest.enemies) { const dx = me.x - e.x, dy = me.y - e.y, d2 = dx * dx + dy * dy + 1; if (d2 < 250 * 250) { fx += dx / d2 * 900; fy += dy / d2 * 900; } }
      // Gefallene wiederbeleben
      for (const r of h.pl) if (r[0] !== this.id && (r[5] & 4) && !(r[5] & 8)) { const dx = r[1] - me.x, dy = r[2] - me.y, d = Math.hypot(dx, dy) + 1; fx += dx / d * 3; fy += dy / d * 3; }
      fx += Math.cos(Date.now() / 1500 + this.i) * 0.6 - me.x / 800; fy += Math.sin(Date.now() / 1500 + this.i) * 0.6 - me.y / 800;
      const l = Math.hypot(fx, fy) || 1;
      if (Math.random() < 0.01) this.rollN++;
      if (Math.random() < 0.004) this.artN[0]++;
      n.input({ mx: fx / l, my: fy / l, rollN: this.rollN, artN: this.artN }, dt, true);
      n.view(dt); // Interpolation + Ereignisse durchlaufen lassen
    } else if (h.ph === 'camp' && this.priv) {
      const P = this.priv;
      if (P.levelChoices) this.send({ t: 'cmd', c: { t: 'card', i: 0 } });
      else if (P.gear) this.send({ t: 'cmd', c: { t: 'gear', take: true } });
      else if (this.campDone !== h.w) {
        this.campDone = h.w;
        const i = P.shop.findIndex((o) => !o.sold && o.price <= P.knollen);
        if (i >= 0) this.send({ t: 'cmd', c: { t: 'buy', i } });
        setTimeout(() => this.send({ t: 'cmd', c: { t: 'ready', v: true } }), 300 + this.i * 150);
      }
    }
  }
}

const bots = Array.from({ length: N }, (_, i) => new Bot(i));
await bots[0].connect();
bots[0].send({ t: 'create', name: bots[0].name, charId: CHARS[0], artifact: 'knollenbombe', cfg: { biome: 'keller', diff: 0, waves: 10 } });
await new Promise((r) => setTimeout(r, 300));
const code = bots[0].code;
log('Raum', code);
for (let i = 1; i < N; i++) {
  await bots[i].connect();
  bots[i].send({ t: 'join', code, name: bots[i].name, charId: CHARS[i % CHARS.length], artifact: ['heiltotem', 'feuerwerk', 'knollenbombe'][i % 3] });
}
await new Promise((r) => setTimeout(r, 500));
for (let i = 1; i < N; i++) bots[i].send({ t: 'lobby', ready: true });
await new Promise((r) => setTimeout(r, 300));
log('Lobby:', bots[0].room.players.map((p) => `${p.name}${p.ready ? '✔' : ''}`).join(' '));
bots[0].send({ t: 'start' });

let last = Date.now();
const iv = setInterval(() => { const now = Date.now(); const dt = (now - last) / 1000; last = now; for (const b of bots) b.tick(dt); }, 1000 / 60);

// Verbindungsabriss-Test: Bot 3 verliert in Welle 1 die Verbindung und kommt zurück
let dropped = false;
const maxMs = 240000;
let lastWave = 0;
while (Date.now() - T0 < maxMs) {
  await new Promise((r) => setTimeout(r, 500));
  const h = bots[0].net && bots[0].net.latest && bots[0].net.latest.head;
  if (!h) continue;
  if (h.w !== lastWave) { lastWave = h.w; log(`Welle ${h.w} läuft (${h.pl.length} Spieler, Phase ${h.ph})`); }
  if (!dropped && h.ph === 'wave' && h.w === 1 && Date.now() - T0 > 8000 && N > 2) {
    dropped = true;
    const b = bots[2];
    log(`${b.name}: Verbindung wird gekappt`);
    b.ws.terminate();
    await new Promise((r) => setTimeout(r, 2500));
    await b.connect();
    b.send({ t: 'join', code, token: b.token });
  }
  if (bots[0].result || h.w > WAVES) break;
}
clearInterval(iv);
await new Promise((r) => setTimeout(r, 400));

// Auswertung
const h = bots[0].net.latest.head;
const sum = bots.map((b) => {
  const pe = b.predErr.filter((x) => x > 0.01).sort((a, c) => a - c);
  return {
    bot: b.name, id: b.id, snaps: b.snaps, kbPerSec: +(b.bytes / 1024 / ((Date.now() - T0) / 1000)).toFixed(1), avgSnapB: Math.round(b.bytes / Math.max(1, b.snaps)),
    reconnects: b.reconnects, corrections: b.net ? b.net.stats.corrections : 0, bigCorr: b.net ? b.net.stats.bigCorr : 0,
    predErrP50: pe.length ? +pe[Math.floor(pe.length * 0.5)].toFixed(1) : 0, predErrP95: pe.length ? +pe[Math.floor(pe.length * 0.95)].toFixed(1) : 0,
    level: b.priv ? b.priv.level : null, kills: b.priv ? b.priv.kills : null,
  };
});
console.table(sum);
// Konsistenz: sehen alle Bots dieselben Spieler an derselben Stelle (gleicher Server-Tick)?
const ticks = bots.map((b) => b.net.latest.head.k);
log('letzter Tick je Bot:', ticks.join(','));
let maxPosDiff = 0;
const ref = new Map(bots[0].net.latest.head.pl.map((r) => [r[0], r]));
for (const b of bots) {
  if (b.net.latest.head.k !== bots[0].net.latest.head.k) continue;
  for (const r of b.net.latest.head.pl) { const o = ref.get(r[0]); if (o) maxPosDiff = Math.max(maxPosDiff, Math.hypot(o[1] - r[1], o[2] - r[2])); }
}
const ok = errors.length === 0 && (h.w > WAVES || bots[0].result) && bots[2].reconnects >= 1;
console.log(JSON.stringify({ wavesReached: h.w, phase: h.ph, result: bots[0].result ? (bots[0].result.won ? 'Sieg' : 'Niederlage') : null, sameTickMaxPosDiff: maxPosDiff, errors: errors.slice(0, 10), ok }, null, 1));
for (const b of bots) b.ws.close();
process.exit(ok ? 0 : 1);
