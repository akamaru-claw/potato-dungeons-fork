// Gegnerverhalten und Bosse.
//
// Jeder Gegner sucht sich den nächsten sichtbaren Spieler (alle 0,5 s neu).
// Werte skalieren mit Welle, Schwierigkeit und Spielerzahl an einer Stelle.

import { clamp, angleTo, angleDiff } from '../core/math.js';
import { ENEMIES, ELITES, BOSSES } from '../data/enemies.js';
import { HAZARDS } from '../data/biomes.js';
import { collideCircle, hazardAt, pickSpawnPoint } from './arena.js';
import {
  ev, damagePlayer, spawnHostile, spawnField, dealDamage, killEnemy, nearestPlayer,
  tickEnemyStatus, explodeEnemy, delay, applyStatus,
} from './combat.js';
import { addBuff } from './player.js';

export const ENEMY_TYPES = Object.keys(ENEMIES);
export const BOSS_TYPES = Object.keys(BOSSES);

export const hpScale = (W, wave) => (1 + wave * 0.26 + Math.pow(wave, 1.7) * 0.014) * W.diff.hpMul * W.mpHp;
export const dmgScale = (W, wave) => (1 + wave * 0.11 + Math.pow(wave, 1.4) * 0.004) * W.diff.dmgMul;
const speedScale = (wave) => 1 + Math.min(0.3, wave * 0.012);
const rewardScale = (wave) => 1 + wave * 0.1;

function baseEnemy(W, x, y) {
  return {
    id: W.uid++, alive: true, x, y, vx: 0, vy: 0, facing: W.rng.angle(), spawnT: 0.8,
    burnT: 0, burnV: 0, poisT: 0, poisV: 0, slowT: 0, slowV: 0, stunT: 0, frozT: 0, markT: 0, rootT: 0, dotAcc: 0,
    hitFlash: 0, contactCd: 0, retargetT: 0, target: null, st: 0, stT: 0, cd: 0, ohit: null,
    burrowed: false, elite: null, boss: false, exploded: false, trailT: 0, healT: 0, lastHitBy: -1,
  };
}

export function spawnEnemy(W, type, x, y, opts = {}) {
  const def = ENEMIES[type];
  if (!def) return null;
  const wave = opts.wave != null ? opts.wave : (W.scaleWave || W.wave);
  const e = baseEnemy(W, x, y);
  Object.assign(e, {
    type, ti: ENEMY_TYPES.indexOf(type), def, ai: def.ai, r: def.size, size: def.size,
    maxHp: def.hp * hpScale(W, wave), dmg: def.dmg * dmgScale(W, wave), speed: def.speed * speedScale(wave),
    armor: (def.armor || 0) * (1 + wave * 0.05), knockRes: def.knockRes || 0, critWeak: def.critWeak || 1,
    xp: def.xp * rewardScale(wave), knollen: def.knollen * rewardScale(wave), flying: !!def.flying,
    dodgeChance: def.dodgeChance || 0, cd: W.rng.range(0.3, def.attackCd || 1.5), blastRadius: def.blastRadius || 0,
    trailDmg: (def.trailDmg || 0) * dmgScale(W, wave),
  });
  if (opts.elite && ELITES[opts.elite]) {
    const el = ELITES[opts.elite];
    e.elite = opts.elite; e.ei = Object.keys(ELITES).indexOf(opts.elite) + 1;
    const m = el.mul || {};
    if (m.hp) e.maxHp *= m.hp;
    if (m.dmg) e.dmg *= m.dmg;
    if (m.speed) e.speed *= m.speed;
    if (m.size) { e.size *= m.size; e.r = e.size; }
    if (m.xp) e.xp *= m.xp;
    if (m.knollen) e.knollen *= m.knollen;
    if (el.add) { if (el.add.armor) e.armor += el.add.armor; if (el.add.knockRes) e.knockRes = Math.min(0.98, e.knockRes + el.add.knockRes); }
    e.flags = { ...(el.flags || {}) };
    if (e.flags.trailDmg) e.trailDmg = e.flags.trailDmg * dmgScale(W, wave);
  }
  e.hp = e.maxHp;
  e.baseSpeed = e.speed;
  W.enemies.push(e);
  return e;
}

export function spawnBoss(W, type, x, y) {
  const def = BOSSES[type];
  const e = baseEnemy(W, x, y);
  const n = W.players.length;
  Object.assign(e, {
    type, ti: 100 + BOSS_TYPES.indexOf(type), def, bdef: def, boss: true, ai: 'boss', r: def.size, size: def.size,
    maxHp: def.hp * W.diff.hpMul * (1 + 0.8 * (n - 1)) * (1 + W.diffBossBonus), dmg: def.dmg * W.diff.dmgMul, speed: def.speed, baseSpeed: def.speed,
    armor: def.armor || 0, knockRes: def.knockRes || 0.9, critWeak: 1, xp: def.xp, knollen: def.knollen,
    phase: 0, windup: 0, move: null, moveT: 0, nextMove: 1.6, spawnT: 1.6, ohT: 0,
  });
  e.hp = e.maxHp;
  W.enemies.push(e);
  W.bossId = e.id;
  ev(W, 'boss', e.id, type);
  return e;
}

function moveToward(W, e, tx, ty, mul, dt) {
  const a = angleTo(e.x, e.y, tx, ty);
  let sp = e.speed * mul * (1 - (e.slowT > 0 ? e.slowV : 0)) * W.enemyTimeScale;
  e.x += Math.cos(a) * sp * dt; e.y += Math.sin(a) * sp * dt;
  e.facing = turn(e.facing, a, 8 * dt);
}
const turn = (f, a, m) => f + clamp(angleDiff(f, a), -m, m);

export function updateEnemies(W, dt) {
  const es = W.enemies;
  const A = W.arena;
  for (let i = 0; i < es.length; i++) {
    const e = es[i];
    if (!e.alive) continue;
    if (e.spawnT > 0) { e.spawnT -= dt; continue; }
    tickEnemyStatus(W, e, dt);
    if (!e.alive) continue;

    // Rückstoß abbauen
    e.x += e.vx * dt; e.y += e.vy * dt;
    const damp = Math.exp(-7 * dt);
    e.vx *= damp; e.vy *= damp;

    e.retargetT -= dt;
    if (e.retargetT <= 0 || !e.target || e.target.downed || e.target.out || e.target.buffs.invis) {
      e.target = nearestPlayer(W, e.x, e.y);
      e.retargetT = 0.5 + W.rng.next() * 0.3;
    }
    const t = e.target;
    const frozen = e.stunT > 0 || e.frozT > 0;
    if (!frozen && e.rootT <= 0) {
      if (e.boss) updateBoss(W, e, t, dt);
      else if (t) think(W, e, t, dt);
      else { e.vx *= 0.9; }
    } else if (e.boss && e.move === 'charge') { e.move = null; e.moveT = 0; }

    // Gefahren treffen auch Gegner
    const hz = A.hazards.length ? hazardAt(A, e.x, e.y, e.r) : null;
    if (hz && HAZARDS[hz.kind].damagesEnemies && !e.flying) {
      e.hzT = (e.hzT || 0) + dt;
      if (e.hzT > 0.5) { e.hzT = 0; dealDamage(W, e, HAZARDS[hz.kind].dmgPerSec * 0.5, { silent: true, noEffects: true }); if (!e.alive) continue; }
    }

    if (!e.burrowed) collideCircle(A, e, e.r, e.flying);

    // Berührungsschaden
    e.contactCd -= dt;
    if (!e.burrowed && e.contactCd <= 0 && e.ai !== 'exploder') {
      for (const p of W.players) {
        if (p.downed || p.out) continue;
        const rr = e.r + p.r - 4;
        if ((p.x - e.x) ** 2 + (p.y - e.y) ** 2 < rr * rr) {
          const d = damagePlayer(W, p, e.boss && e.move === 'charge' ? e.bdef.moveDefs.charge.dmg : e.dmg, { from: e, poison: e.flags && e.flags.poisonOnHit, burn: e.flags && e.flags.burnOnHit });
          if (d > 0) { e.contactCd = 0.6; ev(W, 'ebite', e.id); }
        }
      }
    }

    // Elite-Effekte
    if (e.flags) {
      if (e.flags.trailCd) { e.trailT -= dt; if (e.trailT <= 0) { e.trailT = e.flags.trailCd; spawnField(W, e.x, e.y, { kind: 'fire', radius: 34, duration: e.flags.trailTime || 2.5, dmgPerSec: e.trailDmg, hostile: true, color: '#ff8a3d' }); } }
      if (e.flags.healsAllies) {
        e.healT -= dt;
        if (e.healT <= 0) {
          e.healT = 1;
          for (const o of es) if (o.alive && o !== e && !o.boss && (o.x - e.x) ** 2 + (o.y - e.y) ** 2 < e.flags.auraRadius ** 2) o.hp = Math.min(o.maxHp, o.hp + e.flags.healsAllies);
          ev(W, 'eheal', e.id);
        }
      }
    }
  }

  // Abstoßung untereinander (grob, aber billig)
  const n = es.length;
  for (let i = 0; i < n; i++) {
    const a = es[i];
    if (!a.alive || a.burrowed || a.spawnT > 0) continue;
    for (let j = i + 1; j < n; j++) {
      const b = es[j];
      if (!b.alive || b.burrowed || b.spawnT > 0 || a.flying !== b.flying) continue;
      const dx = b.x - a.x, dy = b.y - a.y, rr = (a.r + b.r) * 0.85;
      if (dx > rr || dx < -rr || dy > rr || dy < -rr) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 < rr * rr && d2 > 0.01) {
        const d = Math.sqrt(d2), push = (rr - d) * 0.5;
        const wa = a.boss ? 0.05 : b.boss ? 0.95 : 0.5;
        const nx = dx / d, ny = dy / d;
        a.x -= nx * push * 2 * wa; a.y -= ny * push * 2 * wa;
        b.x += nx * push * 2 * (1 - wa); b.y += ny * push * 2 * (1 - wa);
      }
    }
  }
}

function shootAt(W, e, t, count = 1, spread = 0.3) {
  const pr = e.def.projectile;
  if (!pr) return;
  const base = angleTo(e.x, e.y, t.x, t.y);
  for (let k = 0; k < count; k++) {
    const a = base + (count > 1 ? ((k / (count - 1)) - 0.5) * spread : 0);
    spawnHostile(W, e.x + Math.cos(a) * e.r, e.y + Math.sin(a) * e.r, a, { dmg: e.dmg * 0.85, speed: pr.speed, size: pr.size, color: pr.color, life: pr.life, from: e, kind: e.type === 'wespe' ? 1 : 0 });
  }
  ev(W, 'eatk', e.id, +base.toFixed(2));
  ev(W, 'sfx', 'eshoot', 0.85, 0.5, Math.round(e.x), Math.round(e.y), -1);
}

function think(W, e, t, dt) {
  const def = e.def;
  const d = Math.hypot(t.x - e.x, t.y - e.y);
  const toT = angleTo(e.x, e.y, t.x, t.y);
  switch (e.ai) {
    case 'chase': case 'tank': case 'firetrail': case 'aura':
      moveToward(W, e, t.x, t.y, 1, dt);
      if (e.ai === 'firetrail') {
        e.trailT -= dt;
        if (e.trailT <= 0) { e.trailT = def.trailCd || 0.4; spawnField(W, e.x, e.y, { kind: 'fire', radius: 30, duration: def.trailTime || 3, dmgPerSec: e.trailDmg, hostile: true, color: '#ff8a3d' }); }
      }
      if (e.ai === 'aura') {
        for (const p of W.players) if (!p.downed && (p.x - e.x) ** 2 + (p.y - e.y) ** 2 < (def.auraRadius || 130) ** 2) addBuff(p, 'chill', 0.3, def.auraSlow || 0.4);
      }
      break;
    case 'hop': {
      e.stT -= dt;
      if (e.st === 0) { e.facing = turn(e.facing, toT, 6 * dt); if (e.stT <= 0) { e.st = 1; e.stT = def.hopTime || 0.5; e.hopA = toT + W.rng.range(-0.5, 0.5); ev(W, 'ehop', e.id); } }
      else {
        const sp = (def.hopDist || 100) / (def.hopTime || 0.5) * (1 - (e.slowT > 0 ? e.slowV : 0)) * W.enemyTimeScale;
        e.x += Math.cos(e.hopA) * sp * dt; e.y += Math.sin(e.hopA) * sp * dt; e.facing = e.hopA;
        if (e.stT <= 0) { e.st = 0; e.stT = W.rng.range(0.25, 0.6); }
      }
      break;
    }
    case 'shooter': case 'summoner': {
      const keep = def.keepDist || 250;
      if (d > keep + 40) moveToward(W, e, t.x, t.y, 1, dt);
      else if (d < keep - 60) moveToward(W, e, e.x * 2 - t.x, e.y * 2 - t.y, 0.8, dt);
      else e.facing = turn(e.facing, toT, 6 * dt);
      e.cd -= dt * W.enemyTimeScale;
      if (e.cd <= 0 && d < (def.range || 330)) {
        e.cd = def.attackCd || 2;
        if (e.ai === 'shooter') shootAt(W, e, t);
        else {
          const alive = W.enemies.filter((o) => o.alive && o.summoner === e.id).length;
          if (alive < 6) {
            for (let k = 0; k < (def.summonCount || 2); k++) {
              const a = W.rng.angle();
              const s = spawnEnemy(W, def.summons || 'kaefer', e.x + Math.cos(a) * 40, e.y + Math.sin(a) * 40, {});
              if (s) { s.summoner = e.id; s.knollen *= 0.3; s.xp *= 0.4; }
            }
            ev(W, 'eatk', e.id, +toT.toFixed(2));
            ev(W, 'sfx', 'summon', 1.2, 0.5, Math.round(e.x), Math.round(e.y), -1);
          }
        }
      }
      break;
    }
    case 'orbiter': {
      const od = def.orbitDist || 170;
      e.orbA = (e.orbA == null ? toT + Math.PI : e.orbA) + dt * 1.2;
      const gx = t.x + Math.cos(e.orbA) * od, gy = t.y + Math.sin(e.orbA) * od;
      moveToward(W, e, gx, gy, 1, dt);
      e.facing = toT;
      e.cd -= dt * W.enemyTimeScale;
      if (e.cd <= 0 && d < (def.range || 220) + 60) { e.cd = def.attackCd || 1.5; shootAt(W, e, t); }
      break;
    }
    case 'charger': {
      e.stT -= dt;
      if (e.st === 0) {
        moveToward(W, e, t.x, t.y, 1, dt);
        e.cd -= dt;
        if (e.cd <= 0 && d < 330) { e.st = 1; e.stT = def.chargeWindup || 0.7; e.chA = toT; ev(W, 'tell', e.id, Math.round(e.x), Math.round(e.y), 0, e.stT, '#ff6b4a', 'line', +toT.toFixed(2)); }
      } else if (e.st === 1) {
        e.facing = e.chA = turn(e.chA, toT, 1.2 * dt);
        if (e.stT <= 0) { e.st = 2; e.stT = def.chargeTime || 0.75; ev(W, 'echarge', e.id); }
      } else {
        const sp = (def.chargeSpeed || 420) * (1 - (e.slowT > 0 ? e.slowV : 0)) * W.enemyTimeScale;
        e.x += Math.cos(e.chA) * sp * dt; e.y += Math.sin(e.chA) * sp * dt;
        if (e.stT <= 0 || collideCircle(W.arena, e, e.r)) { e.st = 0; e.cd = def.chargeCd || 2.6; }
      }
      break;
    }
    case 'exploder': {
      if (e.st === 0) {
        moveToward(W, e, t.x, t.y, 1, dt);
        if (d < e.r + t.r + 30) { e.st = 1; e.stT = def.fuse || 0.75; ev(W, 'tell', e.id, Math.round(e.x), Math.round(e.y), e.blastRadius, e.stT, '#c0f06a', 'circle', 0); }
      } else {
        e.stT -= dt;
        moveToward(W, e, t.x, t.y, 0.25, dt);
        if (e.stT <= 0) { explodeEnemy(W, e); killEnemy(W, e, { pl: null }); }
      }
      break;
    }
    case 'teleporter': {
      moveToward(W, e, t.x, t.y, 1, dt);
      e.cd -= dt;
      if (e.cd <= 0) {
        e.cd = def.teleportCd || 3.2;
        const a = W.rng.angle(), r = W.rng.range(90, 170);
        ev(W, 'blink', e.id, Math.round(e.x), Math.round(e.y));
        e.x = clamp(t.x + Math.cos(a) * r, -W.arena.halfW + 40, W.arena.halfW - 40);
        e.y = clamp(t.y + Math.sin(a) * r, -W.arena.halfH + 40, W.arena.halfH - 40);
        ev(W, 'blink', e.id, Math.round(e.x), Math.round(e.y));
      }
      break;
    }
    case 'burrow': {
      e.stT -= dt;
      if (!e.burrowed) {
        moveToward(W, e, t.x, t.y, 1, dt);
        e.cd -= dt;
        if (e.cd <= 0) { e.burrowed = true; e.stT = def.burrowTime || 1.3; ev(W, 'burrow', e.id, 1); }
      } else {
        moveToward(W, e, t.x, t.y, 1.7, dt);
        if (e.stT <= 0) {
          e.burrowed = false; e.cd = def.burrowCd || 4.2; ev(W, 'burrow', e.id, 0);
          if ((t.x - e.x) ** 2 + (t.y - e.y) ** 2 < (e.r + t.r + 26) ** 2) damagePlayer(W, t, e.dmg * 1.2, { from: e });
        }
      }
      break;
    }
    case 'puller': {
      if (d > 220) moveToward(W, e, t.x, t.y, 1, dt); else e.facing = turn(e.facing, toT, 5 * dt);
      e.cd -= dt * W.enemyTimeScale;
      if (e.cd <= 0 && d < (def.range || 280)) {
        e.cd = def.attackCd || 3.4;
        ev(W, 'vine', e.id, t.id);
        if (!t.rolling && !t.moving) {
          const a = angleTo(t.x, t.y, e.x, e.y);
          t.kx += Math.cos(a) * (def.pullForce || 340);
          t.ky += Math.sin(a) * (def.pullForce || 340);
          damagePlayer(W, t, e.dmg, { from: e });
        } else damagePlayer(W, t, e.dmg * 0.5, { from: e });
      }
      break;
    }
    default: moveToward(W, e, t.x, t.y, 1, dt);
  }
}

// --- Bosse -------------------------------------------------------------

function updateBoss(W, e, t, dt) {
  const def = e.bdef;
  const frac = e.hp / e.maxHp;
  let phase = 0;
  for (let i = 0; i < def.phases.length; i++) if (frac <= def.phases[i].at) phase = i;
  if (phase !== e.phase) {
    e.phase = phase; e.nextMove = 0.8; e.windup = 0; e.move = null; e.moveT = 0; e.speed = e.baseSpeed;
    ev(W, 'bphase', e.id, phase);
    ev(W, 'shake', 16, -1);
  }
  const ph = def.phases[e.phase];
  if (!t) return;
  if (e.moveT > 0) {
    e.moveT -= dt;
    bossMoveTick(W, e, t, dt);
    if (e.moveT <= 0) { if (e.move === 'rage') e.speed = e.baseSpeed; e.move = null; e.nextMove = W.rng.range(0.5, 1.1); }
    return;
  }
  if (e.windup > 0) {
    e.windup -= dt;
    e.vx *= Math.exp(-6 * dt); e.vy *= Math.exp(-6 * dt);
    if (e.windup <= 0) bossExecute(W, e, e.wMove, t);
    return;
  }
  moveToward(W, e, t.x, t.y, (ph.speedMul || 1) * 0.85, dt);
  e.nextMove -= dt;
  if (e.nextMove <= 0) {
    const name = W.rng.pick(ph.moves);
    const md = def.moveDefs[name];
    if (!md) { e.nextMove = 1; return; }
    e.wMove = name; e.windup = md.windup || 0.6; e.nextMove = (md.cd || 4) * (W.players.length > 2 ? 0.85 : 1);
    let tx = e.x, ty = e.y, r = md.radius || 0, shape = 'circle';
    if (name === 'curse') { tx = t.x; ty = t.y; }
    if (name === 'charge') { shape = 'line'; e.chA = angleTo(e.x, e.y, t.x, t.y); }
    if (name === 'quake' || name === 'flames') r = 360;
    ev(W, 'tell', e.id, Math.round(tx), Math.round(ty), r, e.windup, md.tell || '#ff6b4a', shape, +(e.chA || 0).toFixed(2), name);
    if (name === 'curse') { e.cx = tx; e.cy = ty; }
  }
}

function hitPlayersInRadius(W, x, y, r, dmg, o = {}) {
  for (const p of W.players) {
    if (p.downed || p.out) continue;
    if ((p.x - x) ** 2 + (p.y - y) ** 2 < (r + p.r) ** 2) {
      damagePlayer(W, p, dmg, o);
      if (o.slow) addBuff(p, 'slowed', 2, o.slow);
    }
  }
}

function bossExecute(W, e, name, t) {
  const md = e.bdef.moveDefs[name];
  e.move = name; e.moveT = 0.01;
  const ex = Math.round(e.x), ey = Math.round(e.y);
  switch (name) {
    case 'slam': case 'stomp': case 'burst': {
      const r = md.radius || 200;
      ev(W, 'slam', ex, ey, r, md.tell, -1);
      ev(W, 'shake', 12, -1);
      hitPlayersInRadius(W, e.x, e.y, r, md.dmg, { from: e });
      break;
    }
    case 'curse': {
      const r = md.radius || 240;
      ev(W, 'slam', Math.round(e.cx), Math.round(e.cy), r, md.tell, -1);
      hitPlayersInRadius(W, e.cx, e.cy, r, md.dmg, { slow: md.slow || 0.5 });
      break;
    }
    case 'sweep': case 'oilspray': case 'boulder': case 'hex': {
      const n = md.count || 8;
      const base = angleTo(e.x, e.y, t.x, t.y);
      for (let k = 0; k < n; k++) {
        let a;
        if (name === 'sweep') a = (k / n) * Math.PI * 2 + W.t;
        else if (name === 'hex') a = base + ((k / Math.max(1, n - 1)) - 0.5) * 1.6;
        else if (name === 'boulder') a = base + W.rng.range(-0.9, 0.9);
        else a = base + ((k / Math.max(1, n - 1)) - 0.5) * 1.3;
        const o = { dmg: md.dmg, speed: md.projSpeed || 260, size: name === 'boulder' ? 16 : 10, color: md.tell, life: name === 'boulder' ? W.rng.range(0.9, 1.6) : 3, homing: md.homing || 0, burn: md.burn || 0, from: e, kind: name === 'boulder' ? 2 : name === 'hex' ? 3 : name === 'oilspray' ? 4 : 0 };
        if (name === 'boulder') o.area = md.radius || 80;
        spawnHostile(W, e.x + Math.cos(a) * e.r * 0.8, e.y + Math.sin(a) * e.r * 0.8, a, o);
      }
      ev(W, 'eatk', e.id, +base.toFixed(2));
      ev(W, 'sfx', 'bossShoot', 1, 0.8, ex, ey, -1);
      break;
    }
    case 'summon': case 'split': case 'swarm': {
      for (let k = 0; k < (md.count || 3) + Math.floor((W.players.length - 1) / 2); k++) {
        const a = (k / md.count) * Math.PI * 2;
        const s = spawnEnemy(W, md.enemy || 'kaefer', e.x + Math.cos(a) * (e.r + 30), e.y + Math.sin(a) * (e.r + 30), {});
        if (s) { s.knollen *= 0.3; s.xp *= 0.3; s.spawnT = 0.4; }
      }
      ev(W, 'sfx', 'summon', 0.8, 0.8, ex, ey, -1);
      break;
    }
    case 'spores': {
      for (let k = 0; k < (md.count || 6); k++) {
        const p = W.players[k % W.players.length];
        const x = (p && !p.out ? p.x : e.x) + W.rng.range(-220, 220), y = (p && !p.out ? p.y : e.y) + W.rng.range(-220, 220);
        delay(W, k * 0.12, () => {
          spawnField(W, x, y, { kind: 'spore', radius: md.radius || 90, duration: 4, dmgPerSec: md.dmg * 0.4, hostile: true, color: md.tell });
          ev(W, 'boom', Math.round(x), Math.round(y), md.radius || 90, md.tell);
        });
      }
      break;
    }
    case 'flames': case 'quake': {
      const rings = md.rings || 3;
      for (let k = 0; k < rings; k++) {
        delay(W, k * 0.45, () => {
          if (!e.alive) return;
          const n = 18;
          for (let j = 0; j < n; j++) {
            const a = (j / n) * Math.PI * 2 + k * 0.17;
            spawnHostile(W, e.x, e.y, a, { dmg: md.dmg, speed: 230, size: 13, color: md.tell, life: 2.2, burn: md.burn || 0, from: e, kind: name === 'quake' ? 5 : 6 });
          }
          ev(W, 'slam', Math.round(e.x), Math.round(e.y), e.r + 40, md.tell, -1);
        });
      }
      break;
    }
    case 'charge': {
      e.moveT = md.duration || 1.3;
      ev(W, 'echarge', e.id);
      break;
    }
    case 'rage': {
      e.moveT = md.duration || 4;
      e.speed = e.baseSpeed * (md.speedMul || 2);
      ev(W, 'brage', e.id);
      break;
    }
    case 'overheat': {
      e.moveT = md.duration || 5; e.ohT = 0;
      break;
    }
    case 'blink': {
      const a = W.rng.angle(), r = md.dist || 300;
      ev(W, 'blink', e.id, ex, ey);
      e.x = clamp(t.x + Math.cos(a) * r * 0.6, -W.arena.halfW + e.r + 20, W.arena.halfW - e.r - 20);
      e.y = clamp(t.y + Math.sin(a) * r * 0.6, -W.arena.halfH + e.r + 20, W.arena.halfH - e.r - 20);
      ev(W, 'blink', e.id, Math.round(e.x), Math.round(e.y));
      break;
    }
  }
}

function bossMoveTick(W, e, t, dt) {
  const md = e.bdef.moveDefs[e.move];
  if (e.move === 'charge') {
    const sp = (md.speed || 460) * W.enemyTimeScale;
    e.x += Math.cos(e.chA) * sp * dt; e.y += Math.sin(e.chA) * sp * dt;
    e.facing = e.chA;
    if (collideCircle(W.arena, e, e.r)) { e.moveT = 0; ev(W, 'shake', 10, -1); ev(W, 'slam', Math.round(e.x), Math.round(e.y), e.r + 30, '#ffffff', -1); }
  } else if (e.move === 'rage') {
    moveToward(W, e, t.x, t.y, 1.2, dt);
  } else if (e.move === 'overheat') {
    e.ohT += dt;
    if (e.ohT >= 0.35) {
      e.ohT = 0;
      const r = md.radius || 300;
      ev(W, 'aura', -e.id, r, md.tell);
      hitPlayersInRadius(W, e.x, e.y, r, md.dmg, { undodgeable: true });
    }
    moveToward(W, e, t.x, t.y, 0.5, dt);
  }
}

export function despawnAll(W) {
  for (const e of W.enemies) if (e.alive) { e.alive = false; ev(W, 'poof', e.id); }
}

export { pickSpawnPoint };
