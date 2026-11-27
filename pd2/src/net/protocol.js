// Schnappschuss-Protokoll (Server ↔ Client).
//
// Kopf als JSON (Spieler, Phase, Ereignisse), Massenobjekte binär:
//   Gegner 14 B, Geschosse 12 B, Beute 10 B. 200 Gegner ≈ 2,8 KB statt ~8 KB JSON.

import { ENEMY_TYPES, BOSS_TYPES } from '../sim/ai.js';

export const TICK_HZ = 30;
export const SNAP_EVERY = 2;           // jeder 2. Tick → 15 Hz
export const INTERP_DELAY = 130;       // ms Rückstand für Interpolation

const PICK_KINDS = ['knolle', 'heal', 'gear', 'magnet'];
const ELITE_IDS = ['gross', 'rasend', 'gepanzert', 'giftig', 'golden', 'brennend', 'heilend'];

const rgb565 = (hex) => {
  const n = parseInt(String(hex || '#ffffff').slice(1, 7), 16) || 0xffffff;
  return (((n >> 19) & 31) << 11) | (((n >> 10) & 63) << 5) | ((n >> 3) & 31);
};
const hex565 = (v) => {
  const r = ((v >> 11) & 31) << 3, g = ((v >> 5) & 63) << 2, b = (v & 31) << 3;
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
};
const colCache = new Map();
const col565 = (hex) => { let v = colCache.get(hex); if (v == null) { v = rgb565(hex); colCache.set(hex, v); } return v; };
const hexCache = new Map();
const hexOf = (v) => { let h = hexCache.get(v); if (!h) { h = hex565(v); hexCache.set(v, h); } return h; };

const clampI16 = (v) => Math.max(-32768, Math.min(32767, Math.round(v)));
const ang8 = (a) => Math.round(((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / (Math.PI * 2) * 255) & 255;
const unang8 = (b) => b / 255 * Math.PI * 2;

const enc = new TextEncoder(), dec = new TextDecoder();

/** Gemeinsamer Teil eines Schnappschusses (für alle Clients gleich). */
export function buildShared(W, now, evs, fullWeapons) {
  const pl = W.players.map((p) => {
    const flags = (p.moving ? 1 : 0) | (p.rolling > 0 ? 2 : 0) | (p.downed ? 4 : 0) | (p.out ? 8 : 0) | (p.buffs.invis ? 16 : 0) | (p.invuln > 0 ? 32 : 0) | (p.connected ? 64 : 0) | (p.ready ? 128 : 0);
    const orb = [];
    for (const w of p.weapons) if (w.def.pattern === 'orbit' && w.orbN) orb.push(w.orbN, Math.round(w.orbR), +w.orbA.toFixed(2), w.def.color);
    const row = [p.id, Math.round(p.x), Math.round(p.y), +p.facing.toFixed(2), +(p.aim || 0).toFixed(2), flags, Math.round(p.hp), p.maxHp, Math.round((p.reviveProg || 0) * 100), +(p.invuln > 0 ? p.invuln : 0).toFixed(1)];
    if (orb.length) row.push(orb);
    return row;
  });
  const head = {
    t: now, k: W.tick, st: +W.t.toFixed(2), ph: W.phase, w: W.wave, wt: +W.waveTime.toFixed(1), ct: +(W.campTime || 0).toFixed(1),
    mw: W.maxWaves, bo: W.isBoss ? 1 : 0, pl, ev: evs,
    fi: W.fields.map((f) => [f.id, f.kind, Math.round(f.x), Math.round(f.y), Math.round(f.r), +f.t.toFixed(1), +f.max.toFixed(1), f.color, f.hostile ? 1 : 0]),
    al: W.allies.map((a) => [a.id, Math.round(a.x), Math.round(a.y), +a.facing.toFixed(2)]),
    tu: W.turrets.map((a) => [a.id, Math.round(a.x), Math.round(a.y), +a.facing.toFixed(2), a.color]),
    mi: W.mines.map((m) => [m.id, Math.round(m.x), Math.round(m.y), m.arm > 0 ? 1 : 0]),
    bm: W.bombs.map((b) => [b.id, Math.round(b.x), Math.round(b.y), +b.fuse.toFixed(2), b.max]),
    ch: W.arena && W.arena.chest ? (W.arena.chest.opened ? 1 : 0) : -1,
    ob: W.arena ? W.arena.obstacles.filter((o) => o.breakable && !o.alive).map((o) => o.id) : [],
    bh: 0,
  };
  const boss = W.enemies.find((e) => e.boss);
  if (boss) head.bh = [boss.id, boss.type, Math.round(boss.hp), Math.round(boss.maxHp), boss.phase];
  if (fullWeapons) head.pw = W.players.map((p) => [p.id, p.name, p.charId, p.weapons.map((w) => w.def.id)]);

  // Binärteil
  const es = W.enemies, pr = W.projs, hp = W.hprojs, pk = W.pickups;
  const size = 8 + es.length * 14 + pr.length * 12 + hp.length * 12 + pk.length * 10;
  const buf = new ArrayBuffer(size);
  const dv = new DataView(buf);
  let o = 0;
  dv.setUint16(o, es.length); o += 2;
  for (const e of es) {
    dv.setUint32(o, e.id); o += 4;
    dv.setUint8(o, e.ti & 255); o += 1;
    dv.setInt16(o, clampI16(e.x)); o += 2;
    dv.setInt16(o, clampI16(e.y)); o += 2;
    dv.setUint8(o, ang8(e.facing)); o += 1;
    dv.setUint8(o, Math.max(0, Math.min(255, Math.round(e.hp / e.maxHp * 255)))); o += 1;
    const f = (e.frozT > 0 ? 1 : 0) | (e.burnT > 0 ? 2 : 0) | (e.poisT > 0 ? 4 : 0) | (e.slowT > 0 ? 8 : 0) | (e.burrowed ? 16 : 0)
      | (e.ai === 'exploder' && e.st === 1 ? 32 : 0) | (e.ai === 'charger' && e.st === 2 ? 64 : 0) | (e.leader ? 128 : 0);
    dv.setUint8(o, f); o += 1;
    dv.setUint8(o, e.elite ? ELITE_IDS.indexOf(e.elite) + 1 : 0); o += 1;
    dv.setUint8(o, Math.min(255, Math.round(e.r))); o += 1;
  }
  const projs = (list) => {
    dv.setUint16(o, list.length); o += 2;
    for (const p of list) {
      dv.setUint32(o, p.id); o += 4;
      dv.setInt16(o, clampI16(p.x)); o += 2;
      dv.setInt16(o, clampI16(p.y)); o += 2;
      dv.setUint8(o, Math.min(255, Math.round(p.r))); o += 1;
      dv.setUint16(o, col565(p.color)); o += 2;
      dv.setUint8(o, p.kind | 0); o += 1;
    }
  };
  projs(pr); projs(hp);
  dv.setUint16(o, pk.length); o += 2;
  for (const it of pk) {
    dv.setUint32(o, it.id); o += 4;
    dv.setUint8(o, Math.max(0, PICK_KINDS.indexOf(it.kind))); o += 1;
    dv.setInt16(o, clampI16(it.x)); o += 2;
    dv.setInt16(o, clampI16(it.y)); o += 2;
    dv.setUint8(o, Math.min(255, it.value | 0)); o += 1;
  }
  return { head, bin: new Uint8Array(buf, 0, o) };
}

/** Pro Client: Kopf + eigene Felder → ein Binärpaket. */
export function packSnapshot(shared, self) {
  const head = JSON.stringify({ ...shared.head, me: self });
  const hb = enc.encode(head);
  const out = new Uint8Array(5 + hb.length + shared.bin.length);
  out[0] = 1;
  new DataView(out.buffer).setUint32(1, hb.length);
  out.set(hb, 5);
  out.set(shared.bin, 5 + hb.length);
  return out;
}

export function selfState(W, p) {
  return {
    id: p.id, ack: p.ack, x: +p.x.toFixed(1), y: +p.y.toFixed(1), rc: +Math.max(0, p.rollCd).toFixed(3), ro: +p.rolling.toFixed(3),
    kx: Math.round(p.kx), ky: Math.round(p.ky), sp: Math.round(playerSpeedOf(p)), rm: +rollMaxOf(p).toFixed(2),
    hp: Math.round(p.hp), mh: p.maxHp, xp: Math.round(p.xp), xn: p.xpNext, lv: p.level, kn: Math.floor(p.knollen),
    ac: p.artifacts.map((a) => [a.id, +Math.max(0, a.cd).toFixed(1), +(a.def.cd * (1 + p.stats.artifactCd)).toFixed(1)]),
    rv: p.revivesLeft, pv: p.priv, pl: p.pendingLevels,
  };
}
let playerSpeedOf = () => 196, rollMaxOf = () => 1.6;
export function bindSpeedFns(speed, rollMax) { playerSpeedOf = speed; rollMaxOf = rollMax; }

/** Client: Paket zerlegen. */
export function unpackSnapshot(ab) {
  const u8 = new Uint8Array(ab);
  const dv = new DataView(ab);
  const hl = dv.getUint32(1);
  const head = JSON.parse(dec.decode(u8.subarray(5, 5 + hl)));
  let o = 5 + hl;
  const ne = dv.getUint16(o); o += 2;
  const enemies = new Array(ne);
  for (let i = 0; i < ne; i++) {
    const id = dv.getUint32(o); o += 4;
    const ti = dv.getUint8(o); o += 1;
    const x = dv.getInt16(o); o += 2;
    const y = dv.getInt16(o); o += 2;
    const fa = unang8(dv.getUint8(o)); o += 1;
    const hp = dv.getUint8(o) / 255; o += 1;
    const f = dv.getUint8(o); o += 1;
    const el = dv.getUint8(o); o += 1;
    const r = dv.getUint8(o); o += 1;
    const boss = ti >= 100;
    enemies[i] = {
      id, type: boss ? BOSS_TYPES[ti - 100] : ENEMY_TYPES[ti], boss, x, y, facing: fa, hp, maxHp: 1, r,
      frozT: f & 1, burnT: f & 2, poisT: f & 4, slowT: f & 8, burrowed: !!(f & 16), ai: f & 32 ? 'exploder' : f & 64 ? 'charger' : '', st: f & 32 ? 1 : f & 64 ? 2 : 0, leader: !!(f & 128),
      elite: el ? ELITE_IDS[el - 1] : null,
    };
  }
  const readProjs = () => {
    const n = dv.getUint16(o); o += 2;
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      const id = dv.getUint32(o); o += 4;
      const x = dv.getInt16(o); o += 2;
      const y = dv.getInt16(o); o += 2;
      const r = dv.getUint8(o); o += 1;
      const c = dv.getUint16(o); o += 2;
      const kind = dv.getUint8(o); o += 1;
      out[i] = { id, x, y, r, color: hexOf(c), kind };
    }
    return out;
  };
  const projs = readProjs(), hprojs = readProjs();
  const np = dv.getUint16(o); o += 2;
  const pickups = new Array(np);
  for (let i = 0; i < np; i++) {
    const id = dv.getUint32(o); o += 4;
    const k = dv.getUint8(o); o += 1;
    const x = dv.getInt16(o); o += 2;
    const y = dv.getInt16(o); o += 2;
    const value = dv.getUint8(o); o += 1;
    pickups[i] = { id, kind: PICK_KINDS[k] || 'knolle', x, y, value };
  }
  return { head, enemies, projs, hprojs, pickups };
}
