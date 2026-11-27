// Kampf: Schaden, Statuseffekte, Waffenmuster, Geschosse, Felder,
// Verbündete, Türme, Minen, Bomben.
//
// Alles bekommt die Welt W explizit übergeben — der Server betreibt viele
// Räume gleichzeitig, globale Zustände gibt es hier nicht.

import { clamp, angleTo, angleDiff, pointSeg2 } from '../core/math.js';
import { HAZARDS } from '../data/biomes.js';
import {
  damageMul, attackSpeedMul, weaponEnch, armorEnch, gainKnollen, gainXp, addBuff, recomputeStats,
} from './player.js';
import { collideCircle, obstacleAt } from './arena.js';

export const ev = (W, ...a) => { if (W.ev.length < 400) W.ev.push(a); };
const sfx = (W, key, x = 0, y = 0, pitch = 1, gain = 1, pid = -1) => ev(W, 'sfx', key, pitch, gain, x, y, pid);

// --- Abfragen -------------------------------------------------------------

export function nearestEnemy(W, x, y, maxDist = 99999, filter = null) {
  let best = null, bd = maxDist * maxDist;
  const es = W.enemies;
  for (let i = 0; i < es.length; i++) {
    const e = es[i];
    if (!e.alive || e.burrowed || e.spawnT > 0) continue;
    if (filter && !filter(e)) continue;
    const dx = e.x - x, dy = e.y - y, d = dx * dx + dy * dy - e.r * e.r;
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

export function enemiesInRadius(W, x, y, r, limit = 999) {
  const out = [];
  for (const e of W.enemies) {
    if (!e.alive || e.burrowed || e.spawnT > 0) continue;
    const rr = r + e.r;
    if ((e.x - x) ** 2 + (e.y - y) ** 2 < rr * rr) { out.push(e); if (out.length >= limit) break; }
  }
  return out;
}

export function forEnemiesInRadius(W, x, y, r, fn) {
  let n = 0;
  const es = W.enemies;
  for (let i = 0; i < es.length; i++) {
    const e = es[i];
    if (!e.alive || e.burrowed || e.spawnT > 0) continue;
    const rr = r + e.r;
    if ((e.x - x) ** 2 + (e.y - y) ** 2 < rr * rr) { fn(e); n++; }
  }
  return n;
}

export function nearestPlayer(W, x, y, { visibleOnly = true } = {}) {
  let best = null, bd = Infinity;
  for (const p of W.players) {
    if (p.downed || p.out) continue;
    if (visibleOnly && p.buffs.invis) continue;
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

export const dominantType = (def) => {
  const s = def.scale || {};
  let best = 'melee', v = -1;
  for (const k in s) if (s[k] > v) { v = s[k]; best = k; }
  return best;
};

// --- Schaden an Gegnern ----------------------------------------------------

export function dealDamage(W, e, raw, opts = {}) {
  if (!e || !e.alive || raw <= 0) return 0;
  const p = opts.pl || null;
  const type = opts.type || 'melee';
  const w = opts.weapon || null;
  const def = w ? w.def : null;
  let dmg = raw * (p ? damageMul(p, type) : 1) * (opts.mul || 1);

  let critChance = (p ? p.stats.crit : 0.03) + (def && def.crit ? def.crit : 0);
  if (w && p) {
    const sharp = weaponEnch(w, 'schaerfe'); if (sharp) dmg *= 1 + sharp;
    const resolve = weaponEnch(w, 'entschlossen'); if (resolve) dmg *= 1 + resolve * (1 - p.hp / Math.max(1, p.maxHp));
    const heavy = weaponEnch(w, 'wucht'); if (heavy) dmg *= 1 + heavy * 0.4;
    critChance += weaponEnch(w, 'kritisch');
  }
  let crit = opts.crit != null ? opts.crit : W.rng.chance(critChance);
  let critMul = 1 + (p ? p.stats.critDmg : 0.5);
  if (p && p.ambush && !opts.noEffects) { crit = true; critMul = 1 + p.stats.critDmg * 2; p.ambush = false; }
  if (crit) dmg *= critMul;

  let through = 100 / (100 + Math.max(0, e.armor));
  if (crit) through = Math.min(1, through * (e.critWeak || 1));
  dmg *= through;
  if (e.frozT > 0) dmg *= 1.3;
  if (e.markT > 0) dmg *= 1.25;
  dmg = Math.max(1, dmg);

  const before = e.hp;
  e.hp -= dmg;
  e.hitFlash = 0.14;
  e.lastHitBy = p ? p.id : -1;
  const dealt = Math.min(dmg, before);
  if (p) p.dmgDealt += dealt;
  if (w) w.damage += dealt;

  let dirA = opts.dir;
  if (dirA == null) dirA = p ? angleTo(p.x, p.y, e.x, e.y) : (opts.fromX != null ? angleTo(opts.fromX, opts.fromY, e.x, e.y) : 0);
  const knockBase = opts.knock != null ? opts.knock : (def ? def.knock || 0 : 0);
  if (knockBase > 0) {
    const kb = knockBase * (1 + (p ? p.stats.knockback : 0) + (w ? weaponEnch(w, 'wucht') : 0)) * (1 - clamp(e.knockRes, 0, 0.98));
    e.vx += Math.cos(dirA) * kb;
    e.vy += Math.sin(dirA) * kb;
  }

  if (w && p && !opts.noEffects) applyWeaponOnHit(W, e, w, p, dmg);

  if (!opts.silent) {
    ev(W, 'hit', Math.round(e.x), Math.round(e.y), Math.round(dmg), crit ? 1 : 0, p ? p.id : -1, e.id, +dirA.toFixed(2));
    if (crit && p && p.char.trait === 'splitter') {
      const r = 70 * (1 + p.stats.explosionSize);
      areaDamage(W, e.x, e.y, r, dmg * 0.4, { pl: p, type, noEffects: true, exclude: e });
      ev(W, 'boom', Math.round(e.x), Math.round(e.y), Math.round(r), '#ffd36b');
    }
    if (crit && p && p.char.trait === 'goldrausch' && W.rng.chance(0.5)) spawnPickup(W, e.x, e.y, 'knolle', 1);
  }

  if (p && !opts.noEffects) {
    let steal = p.stats.lifesteal;
    if (w) steal += weaponEnch(w, 'seelenraub');
    if (steal > 0) healPlayer(W, p, dmg * steal, true);
    if (def && def.heal) healPlayer(W, p, def.heal, true);
    if (w) {
      const rad = weaponEnch(w, 'strahlen');
      if (rad) { p.strikeCounter++; if (p.strikeCounter % 6 === 0) healPlayer(W, p, rad); }
    }
  }
  if (e.hp <= 0) killEnemy(W, e, { pl: p, weapon: w, dir: dirA, force: knockBase });
  return dmg;
}

function applyWeaponOnHit(W, e, w, p, dmg) {
  const def = w.def;
  const dotMul = 1 + p.stats.dotDuration;
  const em = damageMul(p, 'elem');
  if (def.burn) applyStatus(e, 'burn', (def.burnTime || 2) * dotMul, def.burn * em, p);
  if (def.poison) applyStatus(e, 'poison', (def.poisonTime || 3) * dotMul, def.poison * em, p);
  if (def.slow) applyStatus(e, 'slow', (def.slowTime || 2) * dotMul, def.slow);
  if (def.stun) applyStatus(e, 'stun', def.stun, 1);
  const fire = weaponEnch(w, 'feuerhauch'); if (fire) applyStatus(e, 'burn', 3 * dotMul, fire * em, p);
  const frost = weaponEnch(w, 'frostbiss'); if (frost) applyStatus(e, 'slow', 2 * dotMul, frost);
  const poison = weaponEnch(w, 'giftklinge'); if (poison) applyStatus(e, 'poison', 4 * dotMul, poison * em, p);
  const stun = weaponEnch(w, 'betaeubung'); if (stun && W.rng.chance(stun)) applyStatus(e, 'stun', 0.6, 1);
  const grav = weaponEnch(w, 'schwerkraft');
  if (grav) { const a = angleTo(e.x, e.y, p.x, p.y); e.vx += Math.cos(a) * grav; e.vy += Math.sin(a) * grav; }
  const chain = weaponEnch(w, 'kettenblitz');
  if (chain && W.rng.chance(chain)) {
    const n = nearestEnemy(W, e.x, e.y, 180, (o) => o !== e);
    if (n) {
      ev(W, 'zap', Math.round(e.x), Math.round(e.y), Math.round(n.x), Math.round(n.y), '#9ef0ff');
      dealDamage(W, n, dmg * 0.5, { pl: p, type: 'elem', noEffects: true });
      sfx(W, 'zap', e.x, e.y);
    }
  }
}

export function applyStatus(e, kind, dur, v, src = null) {
  if (!e.alive) return;
  const res = e.boss ? 0.5 : 1;
  switch (kind) {
    case 'burn': e.burnT = Math.max(e.burnT, dur); e.burnV = Math.max(e.burnV, v); e.burnSrc = src; break;
    case 'poison': e.poisT = Math.max(e.poisT, dur); e.poisV = Math.max(e.poisV, v); e.poisSrc = src; break;
    case 'slow': e.slowT = Math.max(e.slowT, dur * res); e.slowV = Math.max(e.slowV, clamp(v, 0, 0.85)); break;
    case 'stun': e.stunT = Math.max(e.stunT, dur * res); break;
    case 'frozen': e.frozT = Math.max(e.frozT, dur * res); break;
    case 'mark': e.markT = Math.max(e.markT, dur); break;
    case 'root': e.rootT = Math.max(e.rootT, dur * res); break;
  }
}

export function tickEnemyStatus(W, e, dt) {
  if (e.burnT > 0) {
    e.burnT -= dt; e.dotAcc += e.burnV * dt;
  }
  if (e.poisT > 0) {
    e.poisT -= dt; e.dotAcc += e.poisV * dt;
  }
  if (e.dotAcc >= 4 || (e.dotAcc > 0 && e.burnT <= 0 && e.poisT <= 0)) {
    const amt = e.dotAcc; e.dotAcc = 0;
    const src = e.burnT > 0 ? e.burnSrc : e.poisSrc;
    e.hp -= amt;
    if (src) src.dmgDealt += amt;
    ev(W, 'dot', e.id, Math.round(amt), e.burnT > 0 ? 1 : 0);
    if (e.hp <= 0) killEnemy(W, e, { pl: src, dir: 0, force: 0 });
  }
  if (e.slowT > 0) { e.slowT -= dt; if (e.slowT <= 0) e.slowV = 0; }
  if (e.stunT > 0) e.stunT -= dt;
  if (e.frozT > 0) e.frozT -= dt;
  if (e.markT > 0) e.markT -= dt;
  if (e.rootT > 0) e.rootT -= dt;
  if (e.hitFlash > 0) e.hitFlash -= dt;
}

export function areaDamage(W, x, y, r, amount, opts = {}) {
  let n = 0;
  const es = W.enemies;
  for (let i = 0; i < es.length; i++) {
    const e = es[i];
    if (!e.alive || e.burrowed || e === opts.exclude || e.spawnT > 0) continue;
    const rr = r + e.r;
    if ((e.x - x) ** 2 + (e.y - y) ** 2 < rr * rr) {
      dealDamage(W, e, amount, { ...opts, dir: angleTo(x, y, e.x, e.y) });
      n++;
    }
  }
  // Kisten gehen auch kaputt
  for (const o of W.arena.obstacles) {
    if (!o.alive || !o.breakable) continue;
    if ((o.x - x) ** 2 + (o.y - y) ** 2 < (r + o.r) ** 2) damageProp(W, o, amount);
  }
  return n;
}

export function damageProp(W, o, amount) {
  if (!o.alive || !o.breakable) return;
  o.hp -= amount;
  if (o.hp <= 0) {
    o.alive = false;
    ev(W, 'prop', o.id, Math.round(o.x), Math.round(o.y), o.kind);
    sfx(W, 'crate', o.x, o.y);
    const r = W.rng.next();
    if (r < 0.25) spawnPickup(W, o.x, o.y, 'heal', 1);
    else if (r < 0.32) spawnPickup(W, o.x, o.y, 'magnet', 1);
    else for (let i = 0; i < 3 + W.rng.int(0, 3); i++) spawnPickup(W, o.x + W.rng.range(-14, 14), o.y + W.rng.range(-14, 14), 'knolle', 1 + Math.floor(W.wave / 4));
  }
}

// --- Gegner töten -----------------------------------------------------------

export function killEnemy(W, e, opts = {}) {
  if (!e.alive) return;
  e.alive = false;
  e.hp = 0;
  const p = opts.pl || null;
  W.kills++;
  if (p) {
    p.kills++;
    if (opts.weapon) opts.weapon.kills++;
    if (p.char.trait === 'zuwachs' && ++p.killsSinceGrow >= 12) {
      p.killsSinceGrow = 0; p.permanentHp = (p.permanentHp || 0) + 1; recomputeStats(p); p.hp += 1; p.priv++;
    }
  }
  ev(W, 'kill', e.id, Math.round(e.x), Math.round(e.y), +(opts.dir || 0).toFixed(2), Math.round(opts.force || 0));

  // Erfahrung bekommt jeder (sonst stirbt Teamspiel am Neid)
  for (const pl of W.players) if (!pl.out) gainXp(pl, e.xp);

  // Knollen fallen als Beute
  let knollen = e.knollen * (1 + (p ? p.stats.harvesting : 0)) * W.diff.lootMul / W.lootDiv;
  if (opts.weapon) knollen *= 1 + weaponEnch(opts.weapon, 'gier');
  let n = Math.floor(knollen); if (W.rng.chance(knollen - n)) n++;
  const big = Math.floor(n / 5); n -= big * 5;
  for (let i = 0; i < big; i++) spawnPickup(W, e.x, e.y, 'knolle', 5);
  for (let i = 0; i < n; i++) spawnPickup(W, e.x, e.y, 'knolle', 1);
  const luck = p ? p.stats.luck : 0;
  if (W.rng.chance(0.018 + luck * 0.01)) spawnPickup(W, e.x, e.y, 'heal', 1);
  if (e.boss || (e.elite && W.rng.chance(e.elite === 'golden' ? 0.6 : 0.12)) || W.rng.chance(0.004 + luck * 0.004)) {
    spawnPickup(W, e.x, e.y, 'gear', e.boss ? 3 : e.elite ? 1 + (W.wave > 10 ? 1 : 0) : 0);
  }

  // Explosiv-Verzauberung
  if (opts.weapon && p) {
    const boom = weaponEnch(opts.weapon, 'explosiv');
    if (boom) {
      const r = 80 * (1 + p.stats.explosionSize);
      areaDamage(W, e.x, e.y, r, e.maxHp * 0.25 * boom + 8, { pl: p, type: 'elem', noEffects: true, exclude: e });
      ev(W, 'boom', Math.round(e.x), Math.round(e.y), Math.round(r), '#ff8a3d');
    }
  }
  if (e.ai === 'exploder' && !e.exploded) explodeEnemy(W, e);
  if (e.flags && e.flags.splitOnDeath) {/* reserviert */}
}

export function explodeEnemy(W, e) {
  e.exploded = true;
  const r = e.blastRadius || 96;
  ev(W, 'boom', Math.round(e.x), Math.round(e.y), r, '#c0f06a');
  sfx(W, 'bomb', e.x, e.y, 1.2, 0.7);
  for (const p of W.players) {
    if (p.downed || p.out) continue;
    if ((p.x - e.x) ** 2 + (p.y - e.y) ** 2 < (r + p.r) ** 2) damagePlayer(W, p, e.dmg, { from: e });
  }
}

// --- Spieler-Schaden -------------------------------------------------------

export function damagePlayer(W, p, raw, opts = {}) {
  if (p.downed || p.out || raw <= 0) return 0;
  if (p.invuln > 0 || p.rolling > 0) return 0;
  if (!opts.undodgeable && W.rng.chance(p.stats.dodge)) { ev(W, 'dodge', p.id); return 0; }
  let dmg = raw * W.diff.dmgMul;
  dmg *= 100 / (100 + p.stats.armor * 1.7);
  dmg = Math.max(1, dmg);
  p.hp -= dmg;
  p.hitFlash = 0.3;
  p.invuln = Math.max(p.invuln, 0.45);
  p.dmgTaken += dmg; p.waveDmgTaken += dmg;
  const a = opts.from ? angleTo(opts.from.x, opts.from.y, p.x, p.y) : 0;
  ev(W, 'phit', p.id, Math.round(dmg), +a.toFixed(2));
  if (opts.from && opts.from.alive) {
    if (p.stats.thorns > 0) dealDamage(W, opts.from, p.stats.thorns, { pl: p, type: 'melee', noEffects: true });
    const spiky = armorEnch(p, 'stachelhaut');
    if (spiky > 0 && opts.from.alive) dealDamage(W, opts.from, spiky, { pl: p, type: 'melee', noEffects: true });
  }
  if (opts.poison) addBuff(p, 'poisoned', 3, opts.poison);
  if (opts.burn) addBuff(p, 'burning', 2.5, opts.burn);
  if (opts.slow) addBuff(p, 'slowed', 1.6, opts.slow);

  if (p.hp <= 0) {
    const last = armorEnch(p, 'letzteknolle');
    if (last > 0 && p.lastKnolleUsed < last) {
      p.lastKnolleUsed++; p.hp = 1; p.invuln = 1.6;
      ev(W, 'note', p.id, 'LETZTE KNOLLE!', '#ffd93d');
      ev(W, 'ring', Math.round(p.x), Math.round(p.y), 10, 190, '#ffd93d', 0.7, 9);
      return dmg;
    }
    if (p.revivesLeft > 0) {
      p.revivesLeft--; p.hp = Math.round(p.maxHp * 0.5); p.invuln = 2.2;
      ev(W, 'note', p.id, 'WIEDERAUFERSTANDEN', '#ff8a3d');
      ev(W, 'boom', Math.round(p.x), Math.round(p.y), 220, '#ff8a3d');
      forEnemiesInRadius(W, p.x, p.y, 240, (e) => dealDamage(W, e, p.maxHp * 0.6, { pl: p, type: 'elem', knock: 500, noEffects: true }));
      p.priv++;
      return dmg;
    }
    p.hp = 0;
    p.downed = true;
    p.downT = W.players.length > 1 ? 30 : 0;
    p.reviveProg = 0;
    p.rolling = 0;
    p.buffs = Object.create(null);
    ev(W, 'down', p.id);
    sfx(W, 'death', p.x, p.y);
    p.priv++;
  }
  return dmg;
}

export function healPlayer(W, p, amount, silent = false) {
  if (p.downed || p.out || amount <= 0) return 0;
  const before = p.hp;
  p.hp = Math.min(p.maxHp, p.hp + amount);
  const got = p.hp - before;
  if (!silent && got >= 1) ev(W, 'heal', p.id, Math.round(got));
  return got;
}

// --- Beute ------------------------------------------------------------------

export function spawnPickup(W, x, y, kind, value = 1) {
  if (W.pickups.length > 420 && kind === 'knolle') {
    // Zu viele Knollen: in die nächstliegende einrechnen statt neue Objekte
    const last = W.pickups[W.pickups.length - 1];
    if (last && last.kind === 'knolle') { last.value += value; return last; }
  }
  const a = W.rng.angle(), s = W.rng.range(60, 190);
  const it = { id: W.uid++, kind, value, x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, t: 0, life: kind === 'heal' ? 22 : 999, magnet: null };
  W.pickups.push(it);
  return it;
}

// --- Geschosse --------------------------------------------------------------

export function spawnProjectile(W, p, x, y, angle, o) {
  const sp = o.speed || 500;
  const pr = {
    id: W.uid++, pl: p, weapon: o.weapon || null, x, y, sx: x, sy: y,
    vx: Math.cos(angle) * sp, vy: Math.sin(angle) * sp, r: o.size || 7,
    dmg: o.dmg, range: o.range || 300, travelled: 0, pierce: o.pierce || 0,
    hits: [], type: o.type || 'ranged', color: o.color || '#ffffff', kind: o.kind || 0,
    area: o.area || 0, knock: o.knock, bounce: o.bounce || 0, boomer: !!o.boomer, returning: false,
    cloud: o.cloud || 0, mul: o.mul || 1, homing: o.homing || 0, alive: true, life: 6,
  };
  W.projs.push(pr);
  return pr;
}

export function spawnHostile(W, x, y, angle, o) {
  const sp = o.speed || 260;
  const h = {
    id: W.uid++, x, y, vx: Math.cos(angle) * sp, vy: Math.sin(angle) * sp, r: o.size || 8,
    dmg: o.dmg, life: o.life || 2.6, color: o.color || '#ff6b4a', kind: o.kind || 0,
    homing: o.homing || 0, poison: o.poison || 0, burn: o.burn || 0, slow: o.slow || 0, area: o.area || 0, from: o.from || null, alive: true,
  };
  W.hprojs.push(h);
  return h;
}

function projHit(W, pr, e) {
  const dir = Math.atan2(pr.vy, pr.vx);
  if (pr.area > 0) {
    const r = pr.area * (pr.pl ? 1 + pr.pl.stats.explosionSize : 1);
    areaDamage(W, pr.x, pr.y, r, pr.dmg, { pl: pr.pl, weapon: pr.weapon, type: pr.type, mul: pr.mul, knock: pr.knock });
    ev(W, 'boom', Math.round(pr.x), Math.round(pr.y), Math.round(r), pr.color);
    if (pr.cloud) spawnField(W, pr.x, pr.y, { kind: 'poison', radius: r * 0.9, duration: pr.cloud, dmgPerSec: pr.dmg * 0.6, pl: pr.pl, weapon: pr.weapon, color: pr.color });
    pr.alive = false;
    return;
  }
  dealDamage(W, e, pr.dmg, { pl: pr.pl, weapon: pr.weapon, type: pr.type, mul: pr.mul, knock: pr.knock, dir });
  pr.hits.push(e.id);
  if (pr.bounce > 0) {
    const n = nearestEnemy(W, pr.x, pr.y, 260, (o) => !pr.hits.includes(o.id));
    if (n) {
      pr.bounce--;
      const a = angleTo(pr.x, pr.y, n.x, n.y), sp = Math.hypot(pr.vx, pr.vy);
      pr.vx = Math.cos(a) * sp; pr.vy = Math.sin(a) * sp;
      pr.travelled = Math.max(0, pr.travelled - 120);
      return;
    }
  }
  if (pr.pierce > 0) { pr.pierce--; return; }
  pr.alive = false;
}

export function updateProjectiles(W, dt) {
  const A = W.arena;
  for (const pr of W.projs) {
    if (!pr.alive) continue;
    pr.life -= dt;
    if (pr.boomer) {
      if (!pr.returning && pr.travelled >= pr.range) { pr.returning = true; pr.hits.length = 0; }
      if (pr.returning) {
        const o = pr.pl;
        const a = angleTo(pr.x, pr.y, o.x, o.y), sp = Math.hypot(pr.vx, pr.vy);
        pr.vx = Math.cos(a) * sp; pr.vy = Math.sin(a) * sp;
        if ((o.x - pr.x) ** 2 + (o.y - pr.y) ** 2 < 30 * 30) { pr.alive = false; continue; }
      }
    }
    const steps = Math.max(1, Math.ceil(Math.hypot(pr.vx, pr.vy) * dt / 14));
    const sdt = dt / steps;
    for (let s = 0; s < steps && pr.alive; s++) {
      pr.x += pr.vx * sdt; pr.y += pr.vy * sdt;
      pr.travelled += Math.hypot(pr.vx, pr.vy) * sdt;
      if (!pr.boomer && pr.travelled > pr.range) { if (pr.area) projHit(W, pr, null); pr.alive = false; break; }
      const ob = obstacleAt(A, pr.x, pr.y, pr.r * 0.5);
      if (ob && !pr.boomer) {
        if (ob.breakable) damageProp(W, ob, pr.dmg);
        if (pr.area) projHit(W, pr, null);
        else ev(W, 'spark', Math.round(pr.x), Math.round(pr.y), pr.color);
        pr.alive = false; break;
      }
      const es = W.enemies;
      for (let i = 0; i < es.length; i++) {
        const e = es[i];
        if (!e.alive || e.burrowed || e.spawnT > 0) continue;
        const rr = e.r + pr.r;
        if ((e.x - pr.x) ** 2 + (e.y - pr.y) ** 2 < rr * rr && !pr.hits.includes(e.id)) {
          if (e.dodgeChance && W.rng.chance(e.dodgeChance)) { pr.hits.push(e.id); continue; }
          projHit(W, pr, e);
          if (!pr.alive) break;
        }
      }
    }
    if (pr.life <= 0) pr.alive = false;
  }

  for (const h of W.hprojs) {
    if (!h.alive) continue;
    h.life -= dt;
    if (h.homing) {
      const t = nearestPlayer(W, h.x, h.y);
      if (t) {
        const a = Math.atan2(h.vy, h.vx), want = angleTo(h.x, h.y, t.x, t.y);
        const na = a + clamp(angleDiff(a, want), -h.homing * dt * 2, h.homing * dt * 2);
        const sp = Math.hypot(h.vx, h.vy);
        h.vx = Math.cos(na) * sp; h.vy = Math.sin(na) * sp;
      }
    }
    h.x += h.vx * dt * W.hostileTimeScale; h.y += h.vy * dt * W.hostileTimeScale;
    if (h.life <= 0) {
      if (h.area) hostileBlast(W, h);
      h.alive = false; continue;
    }
    const ob = obstacleAt(A, h.x, h.y, h.r * 0.5);
    if (ob) { if (h.area) hostileBlast(W, h); h.alive = false; continue; }
    for (const p of W.players) {
      if (p.downed || p.out) continue;
      const rr = p.r + h.r - 3;
      if ((p.x - h.x) ** 2 + (p.y - h.y) ** 2 < rr * rr) {
        if (h.area) hostileBlast(W, h);
        else damagePlayer(W, p, h.dmg, { from: h.from && h.from.alive ? h.from : null, poison: h.poison, burn: h.burn, slow: h.slow });
        h.alive = false; break;
      }
    }
    // Verbündete bekommen auch etwas ab
    if (h.alive) for (const al of W.allies) {
      if ((al.x - h.x) ** 2 + (al.y - h.y) ** 2 < (14 + h.r) ** 2) { al.hp -= h.dmg; h.alive = false; break; }
    }
  }
}

function hostileBlast(W, h) {
  ev(W, 'boom', Math.round(h.x), Math.round(h.y), h.area, h.color);
  for (const p of W.players) {
    if (p.downed || p.out) continue;
    if ((p.x - h.x) ** 2 + (p.y - h.y) ** 2 < (h.area + p.r) ** 2) damagePlayer(W, p, h.dmg, { poison: h.poison, burn: h.burn });
  }
}

// --- Felder (Heilung, Wurzeln, Feuerspur, Giftwolke) --------------------------

export function spawnField(W, x, y, o) {
  const f = {
    id: W.uid++, kind: o.kind, x, y, r: o.radius || 80, t: o.duration || 3, max: o.duration || 3,
    dps: o.dmgPerSec || 0, hps: o.healPerSec || 0, pl: o.pl || null, weapon: o.weapon || null,
    color: o.color || '#ffffff', hostile: !!o.hostile, slow: o.slow || 0, tick: 0, alive: true,
  };
  W.fields.push(f);
  return f;
}

export function updateFields(W, dt) {
  for (const f of W.fields) {
    if (!f.alive) continue;
    f.t -= dt;
    if (f.t <= 0) { f.alive = false; continue; }
    f.tick -= dt;
    if (f.tick > 0) continue;
    f.tick = 0.25;
    const step = 0.25;
    if (f.hostile) {
      for (const p of W.players) {
        if (p.downed || p.out) continue;
        if ((p.x - f.x) ** 2 + (p.y - f.y) ** 2 < (f.r + p.r * 0.5) ** 2) {
          if (f.dps) damagePlayer(W, p, f.dps * step * 4, { undodgeable: true, poison: f.kind === 'spore' ? 3 : 0 });
          if (f.slow) addBuff(p, 'slowed', 0.5, f.slow);
        }
      }
      continue;
    }
    if (f.kind === 'heal') {
      for (const p of W.players) {
        if ((p.x - f.x) ** 2 + (p.y - f.y) ** 2 < f.r * f.r) {
          if (p.downed) p.reviveProg += step * 0.5;
          else healPlayer(W, p, f.hps * step, true);
        }
      }
      continue;
    }
    forEnemiesInRadius(W, f.x, f.y, f.r, (e) => {
      if (f.dps) dealDamage(W, e, f.dps * step, { pl: f.pl, weapon: null, type: 'elem', silent: W.rng.chance(0.7), noEffects: true });
      if (f.kind === 'root') applyStatus(e, 'root', 0.4, 1);
      if (f.kind === 'poison') applyStatus(e, 'poison', 1.5, f.dps * 0.3, f.pl);
      if (f.kind === 'frost') applyStatus(e, 'slow', 0.6, 0.5);
    });
  }
}

// --- Verbündete, Türme, Minen, Bomben, Zeitgeber ------------------------------

export function spawnAlly(W, p, x, y, o) {
  const a = { id: W.uid++, pl: p, x, y, vx: 0, vy: 0, hp: o.hp, maxHp: o.hp, dmg: o.dmg * (1 + p.stats.allyDmg), life: o.life, cd: 0, facing: 0, alive: true };
  W.allies.push(a);
  ev(W, 'burst', Math.round(x), Math.round(y), 14, '#ffe79a', 180, 0.5);
  return a;
}

export function updateAllies(W, dt) {
  for (const a of W.allies) {
    if (!a.alive) continue;
    a.life -= dt;
    if (a.life <= 0 || a.hp <= 0) { a.alive = false; ev(W, 'burst', Math.round(a.x), Math.round(a.y), 12, '#ffe79a', 160, 0.5); continue; }
    const t = nearestEnemy(W, a.x, a.y, 600);
    let tx = a.pl.x + 40, ty = a.pl.y + 30;
    if (t) { tx = t.x; ty = t.y; }
    const d = Math.hypot(tx - a.x, ty - a.y);
    a.facing = Math.atan2(ty - a.y, tx - a.x);
    if (d > (t ? t.r + 18 : 60)) { a.x += Math.cos(a.facing) * 170 * dt; a.y += Math.sin(a.facing) * 170 * dt; }
    collideCircle(W.arena, a, 14);
    a.cd -= dt;
    if (t && d < t.r + 34 && a.cd <= 0) {
      a.cd = 0.7;
      dealDamage(W, t, a.dmg, { pl: a.pl, type: 'melee', knock: 120, noEffects: true });
      ev(W, 'asw', a.id, +a.facing.toFixed(2));
    }
  }
}

export function spawnTurret(W, p, w, x, y) {
  const def = w.def;
  const own = W.turrets.filter((t) => t.alive && t.weapon === w);
  if (own.length >= (def.maxActive || 1)) own.sort((a, b) => a.life - b.life)[0].alive = false;
  const eng = 1 + p.stats.engineering * 0.04, ws = p.char.trait === 'werkstatt';
  const t = {
    id: W.uid++, pl: p, weapon: w, x, y, facing: 0, dmg: def.dmg * eng * (ws ? 1.5 : 1),
    range: def.range * (1 + p.stats.range), rate: def.turretCd || 0.6, cd: 0.3,
    life: (def.turretLife || 14) * (ws ? 2 : 1), maxLife: (def.turretLife || 14) * (ws ? 2 : 1),
    speed: def.speed || 600, color: def.color, tier: def.tier, alive: true,
  };
  W.turrets.push(t);
  ev(W, 'burst', Math.round(x), Math.round(y), 16, '#6fe0c0', 200, 0.5);
  sfx(W, 'summon', x, y, 0.9);
}

export function updateTurrets(W, dt) {
  for (const t of W.turrets) {
    if (!t.alive) continue;
    t.life -= dt;
    if (t.life <= 0) { t.alive = false; continue; }
    const e = nearestEnemy(W, t.x, t.y, t.range);
    if (e) t.facing = angleTo(t.x, t.y, e.x, e.y);
    t.cd -= dt;
    if (e && t.cd <= 0) {
      t.cd = t.rate;
      spawnProjectile(W, t.pl, t.x + Math.cos(t.facing) * 18, t.y + Math.sin(t.facing) * 18, t.facing, {
        dmg: t.dmg, speed: t.speed, size: 6, range: t.range, color: t.color, type: 'ranged', weapon: t.weapon, pierce: t.tier >= 3 ? 2 : 0,
      });
      ev(W, 'tshot', t.id, +t.facing.toFixed(2));
    }
  }
}

export function spawnMine(W, p, w, x, y) {
  const def = w.def;
  const own = W.mines.filter((m) => m.alive && m.weapon === w);
  if (own.length >= (def.maxActive || 3)) own[0].alive = false;
  const eng = 1 + p.stats.engineering * 0.04, ws = p.char.trait === 'werkstatt';
  W.mines.push({
    id: W.uid++, pl: p, weapon: w, x, y, arm: def.armTime || 0.5, dmg: def.dmg * eng * (ws ? 1.5 : 1),
    area: (def.area || 100) * (1 + p.stats.explosionSize), life: ws ? 40 : 20, alive: true,
  });
}

export function updateMines(W, dt) {
  for (const m of W.mines) {
    if (!m.alive) continue;
    m.life -= dt;
    if (m.arm > 0) { m.arm -= dt; continue; }
    if (m.life <= 0 || nearestEnemy(W, m.x, m.y, 26)) {
      m.alive = false;
      areaDamage(W, m.x, m.y, m.area, m.dmg, { pl: m.pl, weapon: m.weapon, type: 'elem', knock: 240 });
      ev(W, 'boom', Math.round(m.x), Math.round(m.y), Math.round(m.area), '#e8a03a');
      sfx(W, 'bomb', m.x, m.y, 1.1, 0.7);
    }
  }
}

export function spawnBomb(W, x, y, fuse, onBoom) {
  W.bombs.push({ id: W.uid++, x, y, fuse, max: fuse, onBoom, alive: true });
}
export function updateBombs(W, dt) {
  for (const b of W.bombs) {
    if (!b.alive) continue;
    b.fuse -= dt;
    if (b.fuse <= 0) { b.alive = false; b.onBoom(); }
  }
}

export function delay(W, s, fn) { W.timers.push({ t: s, fn }); }
export function updateTimers(W, dt) {
  if (!W.timers.length) return;
  const due = [];
  W.timers = W.timers.filter((t) => { t.t -= dt; if (t.t <= 0) { due.push(t.fn); return false; } return true; });
  for (const fn of due) fn();
}

// --- Waffen ---------------------------------------------------------------

export const weaponRange = (p, w) => {
  const melee = w.def.scale && w.def.scale.melee >= 0.6 && w.def.range < 200;
  return w.def.range * (1 + p.stats.range * (melee ? 0.5 : 1));
};
const areaMul = (p, w) => (1 + p.stats.explosionSize) * (1 + weaponEnch(w, 'wirbel'));

export function updateWeapons(W, p, dt) {
  const asm = attackSpeedMul(p);
  for (let wi = 0; wi < p.weapons.length; wi++) {
    const w = p.weapons[wi];
    const def = w.def;
    if (def.pattern === 'orbit') { updateOrbit(W, p, w, dt, asm); continue; }
    w.cd -= dt * asm;
    if (w.cd > 0) continue;
    const range = weaponRange(p, w);
    const pat = def.pattern;
    let target = null;
    if (pat === 'aura' || pat === 'cone') { if (!nearestEnemy(W, p.x, p.y, range * 1.2)) continue; target = nearestEnemy(W, p.x, p.y, range * 1.2); }
    else if (pat === 'turret' || pat === 'mine') { if (!nearestEnemy(W, p.x, p.y, range * 2.5)) continue; target = nearestEnemy(W, p.x, p.y, range * 2.5); }
    else { target = nearestEnemy(W, p.x, p.y, range); if (!target) continue; }
    const angle = target ? angleTo(p.x, p.y, target.x, target.y) : p.facing;
    w.cd = def.cd;
    if (target) p.aim = angle;
    fireWeapon(W, p, w, wi, angle, target);
    const echo = weaponEnch(w, 'echo');
    if (echo && W.rng.chance(echo)) {
      delay(W, 0.1, () => {
        if (p.downed || p.out || !W.waveActive) return;
        const t2 = nearestEnemy(W, p.x, p.y, range);
        fireWeapon(W, p, w, wi, t2 ? angleTo(p.x, p.y, t2.x, t2.y) : angle, t2);
      });
    }
  }
}

function updateOrbit(W, p, w, dt, asm) {
  const def = w.def;
  const count = (def.count || 1) + weaponEnch(w, 'vielschuss');
  const r = weaponRange(p, w) * (1 + weaponEnch(w, 'wirbel') * 0.5);
  w.orbA += (def.orbitSpeed || 3) * dt * (0.6 + asm * 0.4);
  w.orbN = count; w.orbR = r;
  const type = dominantType(def);
  const hitCd = def.cd / asm;
  for (let k = 0; k < count; k++) {
    const a = w.orbA + (k / count) * Math.PI * 2;
    const ox = p.x + Math.cos(a) * r, oy = p.y + Math.sin(a) * r;
    for (const e of W.enemies) {
      if (!e.alive || e.burrowed || e.spawnT > 0) continue;
      const rr = e.r + 14;
      if ((e.x - ox) ** 2 + (e.y - oy) ** 2 > rr * rr) continue;
      const key = w.uid;
      if (!e.ohit) e.ohit = {};
      if ((e.ohit[key] || 0) > W.t) continue;
      e.ohit[key] = W.t + hitCd;
      dealDamage(W, e, def.dmg, { pl: p, weapon: w, type, knock: def.knock || 40, dir: a + Math.PI / 2, silent: false });
    }
  }
}

function fireWeapon(W, p, w, wi, angle, target) {
  const def = w.def;
  const type = dominantType(def);
  const extra = weaponEnch(w, 'vielschuss');
  const pierceB = weaponEnch(w, 'durchschlag');
  const bounce = weaponEnch(w, 'abprall');
  const swirl = 1 + weaponEnch(w, 'wirbel');
  const range = weaponRange(p, w);
  const am = areaMul(p, w);
  const px = p.x, py = p.y;
  ev(W, 'atk', p.id, wi, +angle.toFixed(2));

  switch (def.pattern) {
    case 'swing': {
      const R = range * Math.sqrt(swirl), arc = (def.arc || 1.4) * swirl;
      for (const e of W.enemies) {
        if (!e.alive || e.burrowed || e.spawnT > 0) continue;
        const dx = e.x - px, dy = e.y - py, d = Math.hypot(dx, dy);
        if (d > R + e.r) continue;
        if (d > e.r + 10 && Math.abs(angleDiff(angle, Math.atan2(dy, dx))) > arc / 2 + Math.atan2(e.r, d)) continue;
        dealDamage(W, e, def.dmg, { pl: p, weapon: w, type });
      }
      for (const o of W.arena.obstacles) if (o.alive && o.breakable && Math.hypot(o.x - px, o.y - py) < R + o.r) damageProp(W, o, def.dmg);
      ev(W, 'sw', p.id, +angle.toFixed(2), Math.round(R), +arc.toFixed(2), def.color, def.art === 'wucht' ? 1 : 0);
      sfx(W, def.cls === 'wucht' ? 'swingHeavy' : 'swing', px, py, 0.9 + W.rng.next() * 0.2, 0.8, p.id);
      break;
    }
    case 'thrust': {
      const n = def.count || 1;
      for (let k = 0; k < n; k++) {
        const a = angle + (n > 1 ? ((k / (n - 1)) - 0.5) * (def.spread || 0.4) : 0);
        const ex = px + Math.cos(a) * range, ey = py + Math.sin(a) * range;
        const wd = (def.width || 20) * swirl;
        const hits = [];
        for (const e of W.enemies) {
          if (!e.alive || e.burrowed || e.spawnT > 0) continue;
          const d2 = pointSeg2(e.x, e.y, px, py, ex, ey);
          if (d2 < (wd / 2 + e.r) ** 2) hits.push([e, (e.x - px) ** 2 + (e.y - py) ** 2]);
        }
        hits.sort((a2, b2) => a2[1] - b2[1]);
        const maxHits = (def.pierce || 0) + 1 + pierceB;
        for (let i = 0; i < Math.min(maxHits, hits.length); i++) dealDamage(W, hits[i][0], def.dmg, { pl: p, weapon: w, type, dir: a, knock: def.knock || 50 });
        ev(W, 'th', p.id, +a.toFixed(2), Math.round(range), Math.round(wd), def.color);
      }
      sfx(W, 'thrust', px, py, 1, 0.8, p.id);
      break;
    }
    case 'slam': {
      let tx = px + Math.cos(angle) * Math.min(range, 80), ty = py + Math.sin(angle) * Math.min(range, 80);
      if (target) { const d = Math.min(range, Math.hypot(target.x - px, target.y - py)); tx = px + Math.cos(angle) * d; ty = py + Math.sin(angle) * d; }
      const r = (def.area || 90) * am;
      areaDamage(W, tx, ty, r, def.dmg, { pl: p, weapon: w, type, knock: def.knock });
      ev(W, 'slam', Math.round(tx), Math.round(ty), Math.round(r), def.color, p.id);
      sfx(W, def.slow ? 'freeze' : 'slam', tx, ty, 1, 0.8, p.id);
      break;
    }
    case 'shoot': case 'shotgun': case 'pierce': {
      const n = (def.count || 1);
      const spread = def.spread || (n > 1 ? 0.5 : 0);
      const total = n + extra;
      for (let k = 0; k < total; k++) {
        let a = angle;
        if (total > 1) a += ((k / (total - 1)) - 0.5) * Math.max(spread, 0.22 * (total - 1) / total);
        if (def.pattern !== 'shotgun' && def.spread && n === 1 && total === 1) a += W.rng.range(-def.spread, def.spread);
        spawnProjectile(W, p, px + Math.cos(a) * 20, py + Math.sin(a) * 20, a, {
          dmg: def.dmg, mul: k >= n ? 0.5 : 1, speed: (def.speed || 500) * (def.pattern === 'shotgun' ? W.rng.range(0.85, 1.1) : 1),
          size: def.projSize || 7, range: range * (1 + pierceB * 0.15), pierce: (def.pierce || 0) + pierceB, bounce,
          area: def.area ? def.area * am : 0, knock: def.knock, cloud: def.cloud, color: def.color, type, weapon: w,
          kind: def.family === 'kanone' ? 1 : def.family === 'chili' ? 2 : def.family === 'gift' ? 3 : def.pattern === 'pierce' ? 4 : 0,
        });
      }
      sfx(W, def.family === 'kanone' ? 'cannon' : 'shoot', px, py, def.pattern === 'shotgun' ? 0.7 : 1 + W.rng.range(-0.08, 0.08), 0.6, p.id);
      break;
    }
    case 'boomerang': {
      for (let k = 0; k < 1 + extra; k++) {
        const a = angle + k * 0.35;
        spawnProjectile(W, p, px, py, a, { dmg: def.dmg, mul: k ? 0.5 : 1, speed: def.speed, size: (def.projSize || 11) * swirl, range, pierce: 99, boomer: true, color: def.color, type, weapon: w, kind: 5 });
      }
      sfx(W, 'swing', px, py, 1.3, 0.6, p.id);
      break;
    }
    case 'chain': {
      if (!target) break;
      let from = { x: px, y: py }, cur = target;
      const hit = [];
      const jumps = (def.chain || 3) + extra;
      for (let j = 0; j <= jumps && cur; j++) {
        ev(W, 'zap', Math.round(from.x), Math.round(from.y), Math.round(cur.x), Math.round(cur.y), def.color);
        dealDamage(W, cur, def.dmg * (j === 0 ? 1 : 0.85), { pl: p, weapon: w, type });
        hit.push(cur.id);
        from = cur;
        cur = nearestEnemy(W, cur.x, cur.y, (def.chainRange || 130) * swirl, (o) => !hit.includes(o.id));
      }
      sfx(W, 'zap', px, py, 1, 0.7, p.id);
      break;
    }
    case 'cone': {
      const R = range * Math.sqrt(swirl), arc = (def.arc || 0.7) * swirl;
      for (const e of W.enemies) {
        if (!e.alive || e.burrowed || e.spawnT > 0) continue;
        const dx = e.x - px, dy = e.y - py, d = Math.hypot(dx, dy);
        if (d > R + e.r) continue;
        if (Math.abs(angleDiff(angle, Math.atan2(dy, dx))) > arc / 2 + 0.15) continue;
        dealDamage(W, e, def.dmg, { pl: p, weapon: w, type, silent: W.rng.chance(0.6), knock: 20 });
      }
      ev(W, 'cone', p.id, +angle.toFixed(2), Math.round(R), +arc.toFixed(2), def.color);
      if (W.rng.chance(0.3)) sfx(W, 'flame', px, py, 1, 0.4, p.id);
      break;
    }
    case 'beam': {
      const ex = px + Math.cos(angle) * range, ey = py + Math.sin(angle) * range;
      const wd = (def.width || 24) * swirl;
      for (const e of W.enemies) {
        if (!e.alive || e.burrowed || e.spawnT > 0) continue;
        if (pointSeg2(e.x, e.y, px, py, ex, ey) < (wd / 2 + e.r) ** 2) dealDamage(W, e, def.dmg, { pl: p, weapon: w, type, dir: angle });
      }
      ev(W, 'beam', Math.round(px), Math.round(py), Math.round(ex), Math.round(ey), Math.round(wd), def.color, p.id);
      sfx(W, 'beam', px, py, 1, 0.7, p.id);
      break;
    }
    case 'turret': {
      const sx = px + Math.cos(angle) * 40, sy = py + Math.sin(angle) * 40;
      const spot = { x: sx, y: sy }; collideCircle(W.arena, spot, 16);
      spawnTurret(W, p, w, spot.x, spot.y);
      break;
    }
    case 'mine': {
      const a = angle + W.rng.range(-0.5, 0.5), d = W.rng.range(50, def.range || 120);
      const spot = { x: px + Math.cos(a) * d, y: py + Math.sin(a) * d }; collideCircle(W.arena, spot, 10);
      spawnMine(W, p, w, spot.x, spot.y);
      sfx(W, 'ui', spot.x, spot.y, 0.7, 0.5, p.id);
      break;
    }
    case 'aura': {
      const r = range * swirl;
      let hit = 0;
      forEnemiesInRadius(W, px, py, r, (e) => { dealDamage(W, e, def.dmg, { pl: p, weapon: w, type, silent: W.rng.chance(0.75) }); hit++; });
      if (hit && def.heal) healPlayer(W, p, def.heal, true);
      ev(W, 'aura', p.id, Math.round(r), def.color);
      break;
    }
  }
}
