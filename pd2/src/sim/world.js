// Die Welt: ein kompletter Lauf für 1–6 Spieler.
//
// step(W, dt) treibt alles an. Der Browser ruft das im Solo-Spiel direkt auf,
// der Server für jeden Mehrspieler-Raum. Ausgaben an Renderer/Clients gehen
// ausschließlich über W.ev (Ereignisliste) und den Zustand selbst.

import { makeRng } from '../core/rng.js';
import { clamp } from '../core/math.js';
import { BIOMES, DIFFICULTIES, HAZARDS, poolForWave } from '../data/biomes.js';
import { ELITES } from '../data/enemies.js';
import { ARTIFACTS } from '../data/artifacts.js';
import { generateArena, collideCircle, hazardAt, updateHazards, pickSpawnPoint } from './arena.js';
import {
  makePlayer, recomputeStats, playerSpeed, tickBuffs, addBuff, gainKnollen, rollShop, rollLevelCards,
  makeArmor, addArtifact, artifactSlotCount, campCommand, ROLL_TIME, ROLL_SPEED, ROLL_CD, PLAYER_R,
} from './player.js';
import {
  ev, updateProjectiles, updateFields, updateAllies, updateTurrets, updateMines, updateBombs, updateTimers,
  updateWeapons, damagePlayer, healPlayer, spawnPickup, nearestEnemy, enemiesInRadius, forEnemiesInRadius,
  areaDamage, applyStatus, spawnField, delay, spawnAlly, spawnBomb, spawnProjectile, dealDamage,
} from './combat.js';
import { updateEnemies, spawnEnemy, spawnBoss, despawnAll } from './ai.js';

const ELITE_IDS = Object.keys(ELITES);

export function createWorld({ seed, biomeId = 'keller', difficulty = 0, players, waves = 20 }) {
  const n = Math.max(1, players.length);
  const W = {
    seed: seed >>> 0, rng: makeRng(seed ^ 0xa5a5a5), uid: 1, t: 0, tick: 0,
    biomeId: BIOMES[biomeId] ? biomeId : 'keller', biome: BIOMES[biomeId] || BIOMES.keller,
    diff: DIFFICULTIES[clamp(difficulty | 0, 0, DIFFICULTIES.length - 1)],
    maxWaves: waves <= 10 ? 10 : 20,
    phase: 'camp', wave: 0, waveTime: 0, waveDuration: 0, waveActive: false, isBoss: false, isMini: false,
    spawnBudget: 0, spawnTimer: 0, campTime: 0, kills: 0,
    players: [], enemies: [], projs: [], hprojs: [], pickups: [], fields: [], allies: [], turrets: [], mines: [], bombs: [], timers: [],
    ev: [], arena: null, bossId: 0,
    mpHp: 1 + 0.35 * (n - 1), mpCount: 1 + 0.55 * (n - 1), lootDiv: 1, diffBossBonus: 0,
    enemyTimeScale: 1, hostileTimeScale: 1, globalSlowT: 0, globalSlowV: 0,
    mp: n > 1, result: null,
  };
  if (W.maxWaves === 10) W.diffBossBonus = -0.3;
  players.forEach((pd, i) => W.players.push(makePlayer(W, { ...pd, slot: i })));
  startWave(W, 1);
  return W;
}

export function isBossWave(W, n = W.wave) { return n >= W.maxWaves; }

/** Mitspieler steigt im Lager ein: bekommt Startkapital passend zur Welle. */
export function joinWorld(W, pd) {
  const p = makePlayer(W, { ...pd, slot: W.players.length });
  gainKnollen(p, 18 * W.wave);
  p.enchPoints += Math.floor(W.wave / 3);
  p.x = 0; p.y = 0;
  W.players.push(p);
  rollShop(W, p);
  return p;
}

export function startWave(W, n) {
  W.wave = n;
  W.isBoss = isBossWave(W, n);
  W.isMini = !W.isBoss && n % 5 === 0;
  const np = W.players.length;
  W.arena = generateArena({ seed: W.seed, wave: n, biomeId: W.biomeId, players: np, boss: W.isBoss });
  // Spieler im Kreis um die Mitte
  W.players.forEach((p, i) => {
    const a = (i / np) * Math.PI * 2 - Math.PI / 2;
    const r = np > 1 ? 70 : 0;
    p.x = Math.cos(a) * r; p.y = Math.sin(a) * r;
    p.vx = p.vy = p.kx = p.ky = 0;
    p.invuln = 1.2; p.rolling = 0; p.rollCd = 0; p.ready = false; p.waveDmgTaken = 0;
    p.inputQ.length = 0;
    for (const a2 of p.artifacts) a2.cd = Math.min(a2.cd, 2);
    p.priv++;
  });
  W.enemies.length = 0; W.projs.length = 0; W.hprojs.length = 0; W.pickups.length = 0;
  W.fields.length = 0; W.allies.length = 0; W.turrets.length = 0; W.mines.length = 0; W.bombs.length = 0; W.timers.length = 0;
  W.globalSlowT = 0; W.enemyTimeScale = 1; W.hostileTimeScale = 1; W.bossId = 0;
  W.waveActive = true;
  W.phase = 'wave';
  W.waveDuration = W.isBoss ? 0 : clamp(19 + n * 1.5, 19, 52) * (W.maxWaves === 10 ? 1.15 : 1);
  W.waveTime = W.waveDuration;
  const wv = W.maxWaves === 10 ? n * 2 : n; // kurzer Lauf: Wellen zählen doppelt
  W.scaleWave = wv;
  const budget = (7 + wv * 3.4 + Math.pow(wv, 1.55) * 0.5) * W.diff.countMul * W.mpCount;
  W.spawnBudget = W.isBoss ? 0 : Math.round(budget * (W.isMini ? 0.75 : 1));
  W.spawnTimer = 1.0;
  if (W.isBoss) {
    spawnBoss(W, W.biome.boss, 0, -W.arena.halfH * 0.45);
  } else if (W.isMini) {
    const id = W.rng.pick(W.biome.miniboss);
    const spot = pickSpawnPoint(W.arena, W.rng, W.players, 480);
    const e = spawnEnemy(W, id, spot.x, spot.y, { elite: W.rng.pick(['gross', 'gepanzert', 'rasend']), wave: wv + 2 });
    if (e) { e.maxHp *= 2.4; e.hp = e.maxHp; e.knollen *= 2; e.xp *= 2; e.leader = true; ev(W, 'leader', e.id); }
  }
  ev(W, 'wave', n, W.isBoss ? 1 : 0, W.isMini ? 1 : 0);
}

function spawnTick(W, dt) {
  if (W.isBoss || W.spawnBudget <= 0) return;
  W.spawnTimer -= dt;
  if (W.spawnTimer > 0) return;
  const wv = W.scaleWave;
  let alive = 0;
  for (const e of W.enemies) if (e.alive) alive++;
  const cap = Math.round((26 + wv * 2.6) * (1 + 0.4 * (W.players.length - 1)));
  if (alive >= cap) { W.spawnTimer = 0.5; return; }
  const pool = poolForWave(W.biome, wv);
  const group = clamp(2 + Math.floor(wv / 3), 2, 8) + Math.floor((W.players.length - 1) * 0.7);
  const n = Math.min(group, W.spawnBudget, cap - alive);
  const pick = () => (W.rng.weighted(pool, (o) => o.weight) || { id: 'kaefer' }).id;
  const anchor = pickSpawnPoint(W.arena, W.rng, W.players, 440);
  const gid = W.rng.chance(0.65) ? pick() : null;
  for (let i = 0; i < n; i++) {
    const a = W.rng.angle(), d = W.rng.range(0, 90);
    const x = clamp(anchor.x + Math.cos(a) * d, -W.arena.halfW + 40, W.arena.halfW - 40);
    const y = clamp(anchor.y + Math.sin(a) * d, -W.arena.halfH + 40, W.arena.halfH - 40);
    let elite = null;
    const ec = clamp((wv - 3) * 0.016, 0, 0.2) * (1 + W.diff.id * 0.2);
    if (wv >= 4 && W.rng.chance(ec)) elite = W.rng.pick(ELITE_IDS);
    spawnEnemy(W, gid || pick(), x, y, { elite, wave: wv });
    W.spawnBudget--;
  }
  W.spawnTimer = clamp(2.6 - wv * 0.07, 0.75, 2.6) * W.rng.range(0.75, 1.3);
}

function finishWave(W) {
  W.waveActive = false;
  despawnAll(W);
  W.hprojs.length = 0;
  W.fields.length = 0;
  W.timers.length = 0;
  // Restliche Beute geht an alle, die noch stehen (gleichmäßig)
  const alive = W.players.filter((p) => !p.out);
  const sharers = alive.length ? alive : W.players;
  let pot = 0;
  for (const it of W.pickups) {
    if (it.kind === 'knolle') pot += it.value;
    else if (it.kind === 'gear') { const p = W.rng.pick(sharers); p.gearQueue.push(makeArmor(W, it.value, 1 + W.wave * 0.04)); }
  }
  W.pickups.length = 0;
  for (const p of sharers) gainKnollen(p, pot / sharers.length);
  for (const p of W.players) {
    if (p.char.trait === 'pakt') { p.permanentHp = (p.permanentHp || 0) - 2; recomputeStats(p); }
    if (p.char.trait === 'goldrausch' && p.knollen > 0) gainKnollen(p, Math.floor(p.knollen * 0.1));
    if (p.waveDmgTaken <= 0 && !p.out) ev(W, 'note', p.id, 'Ohne Kratzer!', '#7bd44f');
    // Gefallene kommen zur nächsten Welle zurück
    if (p.downed || p.out) { p.downed = false; p.out = false; p.hp = Math.max(1, Math.round(p.maxHp * 0.5)); }
    p.buffs = Object.create(null);
    p.priv++;
  }
  ev(W, 'waveEnd', W.wave);
  if (W.wave >= W.maxWaves) {
    W.phase = 'win';
    W.result = summary(W, true);
    ev(W, 'win');
    return;
  }
  W.phase = 'camp';
  W.campTime = W.mp ? 100 : 0;
  for (const p of W.players) {
    p.rerolls = 0; p.ready = false;
    rollShop(W, p);
    if (p.pendingLevels > 0 && !p.levelChoices) rollLevelCards(W, p);
  }
}

export function summary(W, won) {
  return {
    won, wave: W.wave, maxWaves: W.maxWaves, biomeId: W.biomeId, difficulty: W.diff.id, kills: W.kills, time: Math.round(W.t),
    players: W.players.map((p) => ({ id: p.id, name: p.name, charId: p.charId, level: p.level, kills: p.kills, dmg: Math.round(p.dmgDealt), knollen: Math.round(p.knollenEarned), weapons: p.weapons.map((w) => w.def.id) })),
  };
}

// --- Eingaben -------------------------------------------------------------

export const rollCdMax = (p) => ROLL_CD * (1 + p.stats.rollCd) * (p.char.trait === 'flink' ? 0.5 : 1);

/**
 * Bewegung eines Spielers für einen Zeitschritt. Wird identisch vom Server
 * und von der Client-Vorhersage benutzt — nur so passt die Vorhersage.
 */
export function movePlayer(A, p, mx, my, wantRoll, dt, speed, rollMax) {
  const len = Math.hypot(mx, my);
  if (len > 1) { mx /= len; my /= len; }
  p.moving = len > 0.08;
  if (p.rollCd > 0) p.rollCd -= dt;
  if (wantRoll && p.rollCd <= 0 && !p.rolling) {
    p.rolling = ROLL_TIME;
    p.rollCd = rollMax;
    const l = Math.hypot(mx, my);
    if (l > 0.1) { p.rollDx = mx / l; p.rollDy = my / l; } else { p.rollDx = Math.cos(p.facing); p.rollDy = Math.sin(p.facing); }
  }
  if (p.rolling > 0) {
    p.rolling -= dt;
    p.x += p.rollDx * ROLL_SPEED * dt; p.y += p.rollDy * ROLL_SPEED * dt;
    p.facing = Math.atan2(p.rollDy, p.rollDx);
    if (p.rolling < 0) p.rolling = 0;
  } else {
    p.vx = mx * speed; p.vy = my * speed;
    p.x += p.vx * dt; p.y += p.vy * dt;
    if (p.moving) p.facing = Math.atan2(my, mx);
  }
  if (p.kx || p.ky) {
    p.x += p.kx * dt; p.y += p.ky * dt;
    const k = Math.exp(-8 * dt); p.kx *= k; p.ky *= k;
    if (Math.abs(p.kx) + Math.abs(p.ky) < 2) p.kx = p.ky = 0;
  }
  collideCircle(A, p, p.r);
}

/** Mehrspieler: Eingaben aus der Warteschlange verarbeiten. */
function consumeInputs(W, p, dt) {
  if (p.downed || p.out) { p.inputQ.length = 0; return; }
  const speed = playerSpeed(p), rm = rollCdMax(p);
  if (!p.inputQ.length) {
    // Kein Paket da (Funkloch): nicht bewegen, aber Rollen-Zeit weiterlaufen lassen
    movePlayer(W.arena, p, 0, 0, false, dt, speed, rm);
    return;
  }
  let budget = dt * 3;
  while (p.inputQ.length && budget > 0) {
    const inp = p.inputQ.shift();
    const idt = clamp(+inp.dt || 0, 0, 0.1);
    budget -= idt;
    const wantRoll = (inp.r | 0) !== p.seen.roll;
    if (wantRoll) p.seen.roll = inp.r | 0;
    const wasRolling = p.rolling;
    movePlayer(W.arena, p, clamp(+inp.x || 0, -1, 1), clamp(+inp.y || 0, -1, 1), wantRoll, idt, speed, rm);
    if (!wasRolling && p.rolling) onRoll(W, p);
    p.ack = inp.s | 0;
    if (Array.isArray(inp.a)) for (let i = 0; i < 4; i++) {
      const c = inp.a[i] | 0;
      if (c !== p.seen.art[i]) { p.seen.art[i] = c; useArtifact(W, p, i); }
    }
  }
  // Nicht verbrauchte Eingaben bleiben für den nächsten Tick liegen (max ~0,5 s)
  if (p.inputQ.length > 20) p.inputQ.splice(0, p.inputQ.length - 20);
}

function onRoll(W, p) {
  if (p.char.trait === 'flink') p.invuln = Math.max(p.invuln, ROLL_TIME + 0.4);
  if (p.char.trait === 'hinterhalt') p.ambush = true;
  ev(W, 'roll', p.id);
}

/** Solo: direkte Eingabe ohne Warteschlange. */
export function soloInput(W, p, inp, dt) {
  if (p.downed || p.out) return;
  const wasRolling = p.rolling;
  movePlayer(W.arena, p, inp.mx, inp.my, inp.roll, dt, playerSpeed(p), rollCdMax(p));
  if (!wasRolling && p.rolling) onRoll(W, p);
  for (let i = 0; i < 4; i++) if (inp.art[i]) useArtifact(W, p, i);
}

// --- Artefakte ------------------------------------------------------------

export function useArtifact(W, p, i) {
  const a = p.artifacts[i];
  if (!a || a.cd > 0 || W.phase !== 'wave' || p.downed || p.out) return false;
  const ctx = artifactCtx(W, p);
  const ok = a.def.use(ctx);
  if (ok) {
    a.cd = a.def.cd * (1 + p.stats.artifactCd);
    a.uses++;
    ev(W, 'art', p.id, i, a.id);
    p.priv++;
  }
  return ok;
}

function artifactCtx(W, p) {
  const R = Math.round;
  return {
    px: p.x, py: p.y, facing: p.aim != null && nearestEnemy(W, p.x, p.y, 600) ? p.aim : p.facing, level: W.scaleWave || W.wave, maxHp: p.maxHp,
    sfx: (key, o = {}) => ev(W, 'sfx', key, o.pitch || 1, o.gain || 1, R(p.x), R(p.y), p.id),
    ring: (x, y, r0, r1, o = {}) => ev(W, 'ring', R(x), R(y), R(r0), R(r1), o.color || '#ffffff', o.life || 0.5, o.width || 6),
    burst: (x, y, n, o = {}) => ev(W, 'burst', R(x), R(y), n, o.color || '#ffffff', o.speed || 200, o.life || 0.6),
    explosion: (x, y, r, o = {}) => ev(W, 'boom', R(x), R(y), R(r), o.color || '#ff8a3d'),
    lightning: (x1, y1, x2, y2, c) => ev(W, 'zap', R(x1), R(y1), R(x2), R(y2), c || '#9ef0ff'),
    flash: (c, a) => ev(W, 'flash', c, a, p.id),
    shake: (s) => ev(W, 'shake', s, p.id),
    spawnField: (x, y, o) => spawnField(W, x, y, { ...o, pl: p }),
    spawnDelayed: (t, fn) => delay(W, t, fn),
    areaDamage: (x, y, r, amt, o = {}) => areaDamage(W, x, y, r, amt, { ...o, pl: p, fromX: x, fromY: y }),
    nearestEnemy: (d) => nearestEnemy(W, p.x, p.y, d),
    enemiesInRadius: (x, y, r, lim) => enemiesInRadius(W, x, y, r, lim),
    forEnemiesInRadius: (x, y, r, fn) => forEnemiesInRadius(W, x, y, r, fn),
    applyStatus: (e, k, d, v) => applyStatus(e, k, d, v, p),
    buffPlayer: (name, d, v) => addBuff(p, name, d, v),
    healPlayer: (amt) => healPlayer(W, p, amt),
    globalSlow: (d, v) => { W.globalSlowT = Math.max(W.globalSlowT, d); W.globalSlowV = Math.max(W.globalSlowV, v); },
    spawnAlly: (x, y, o) => spawnAlly(W, p, x, y, o),
    spawnBomb: (x, y, fuse, fn) => spawnBomb(W, x, y, fuse, fn),
    spawnProjectile: (x, y, a, o) => spawnProjectile(W, p, x, y, a, { ...o, kind: 2 }),
    spawnRocket: (x1, y1, x2, y2, dur, c) => ev(W, 'rocket', R(x1), R(y1), R(x2), R(y2), dur, c),
  };
}

// --- Spieler-Tick -----------------------------------------------------------

function updatePlayer(W, p, dt) {
  if (p.out) return;
  if (p.downed) {
    if (W.players.length === 1) return;
    p.downT -= dt;
    let helpers = 0;
    for (const o of W.players) {
      if (o === p || o.downed || o.out) continue;
      if ((o.x - p.x) ** 2 + (o.y - p.y) ** 2 < 75 * 75) helpers++;
    }
    if (helpers) p.reviveProg += dt / 2.5 * (1 + (helpers - 1) * 0.5);
    else p.reviveProg = Math.max(0, p.reviveProg - dt * 0.15);
    if (p.reviveProg >= 1) {
      p.downed = false; p.hp = Math.round(p.maxHp * 0.4); p.invuln = 2; p.reviveProg = 0;
      for (const o of W.players) if (o !== p && !o.downed && (o.x - p.x) ** 2 + (o.y - p.y) ** 2 < 80 * 80) { o.revivesGiven++; break; }
      ev(W, 'rev', p.id);
      p.priv++;
    } else if (p.downT <= 0) { p.out = true; ev(W, 'out', p.id); p.priv++; }
    return;
  }
  if (p.invuln > 0) p.invuln -= dt;
  if (p.hitFlash > 0) p.hitFlash -= dt;
  tickBuffs(p, dt);
  for (const a of p.artifacts) if (a.cd > 0) a.cd -= dt;

  // Regeneration (negativ tötet nie)
  const regen = p.stats.hpRegen;
  if (regen) {
    p.regenAcc += regen * dt;
    if (p.regenAcc >= 1 || p.regenAcc <= -1) {
      const amt = Math.trunc(p.regenAcc);
      p.regenAcc -= amt;
      p.hp = clamp(p.hp + amt, 1, p.maxHp);
    }
  }
  // Statusschaden
  if (p.buffs.poisoned) { p.dotAcc = (p.dotAcc || 0) + p.buffs.poisoned.v * dt * 0.4; }
  if (p.buffs.burning) { p.dotAcc = (p.dotAcc || 0) + p.buffs.burning.v * dt * 0.4; }
  if (p.dotAcc >= 1) { const a = Math.floor(p.dotAcc); p.dotAcc -= a; p.hp -= a * W.diff.dmgMul; ev(W, 'pdot', p.id, a); if (p.hp <= 0) { p.hp = 1; damagePlayer(W, p, 1, { undodgeable: true }); } }

  // Gefahren am Boden
  const hz = W.arena.hazards.length ? hazardAt(W.arena, p.x, p.y, p.r) : null;
  if (hz && p.rolling <= 0) {
    const H = HAZARDS[hz.kind];
    p.hzT = (p.hzT || 0) - dt;
    if (p.hzT <= 0) { p.hzT = 0.5; damagePlayer(W, p, H.dmgPerSec * 0.5, { undodgeable: true }); if (H.burn) addBuff(p, 'burning', 2, H.burn); if (H.poison) addBuff(p, 'poisoned', 2.5, H.poison); }
    if (H.slow) addBuff(p, 'slowed', 0.3, H.slow);
  }

  // Kälteaura
  if (p.char.trait === 'kaelteaura') forEnemiesInRadius(W, p.x, p.y, 150, (e) => applyStatus(e, 'slow', 0.3, 0.3));

  if (W.phase === 'wave' && W.waveActive) updateWeapons(W, p, dt);

  // Truhe öffnen
  const c = W.arena.chest;
  if (c && !c.opened && (p.x - c.x) ** 2 + (p.y - c.y) ** 2 < (c.r + p.r + 10) ** 2) {
    c.opened = true;
    ev(W, 'chest', p.id);
    if (p.artifacts.length < artifactSlotCount(p) && W.rng.chance(0.45)) {
      const owned = new Set(p.artifacts.map((a) => a.id));
      const pool = Object.keys(ARTIFACTS).filter((k) => !owned.has(k));
      if (pool.length) { const id = W.rng.pick(pool); addArtifact(W, p, ARTIFACTS[id], id); ev(W, 'note', p.id, ARTIFACTS[id].name + '!', ARTIFACTS[id].color); }
    } else spawnPickup(W, c.x, c.y, 'gear', W.wave > 12 ? 2 : W.wave > 5 ? 1 : 0);
    for (let i = 0; i < 8; i++) spawnPickup(W, c.x, c.y, 'knolle', 1 + Math.floor(W.wave / 3));
  }
}

function updatePickups(W, dt) {
  for (const it of W.pickups) {
    if (it.dead) continue;
    it.t += dt;
    it.x += it.vx * dt; it.y += it.vy * dt;
    const k = Math.exp(-5 * dt); it.vx *= k; it.vy *= k;
    if (it.kind === 'heal') { it.life -= dt; if (it.life <= 0) { it.dead = true; continue; } }
    if (it.t < 0.35) continue;
    // nächster lebender Spieler zieht an
    let best = it.magnet, bd = Infinity;
    if (!best || best.downed || best.out) {
      best = null;
      for (const p of W.players) {
        if (p.downed || p.out) continue;
        const pr = 70 * (1 + p.stats.pickupRange);
        const d = (p.x - it.x) ** 2 + (p.y - it.y) ** 2;
        if (d < pr * pr && d < bd) { bd = d; best = p; }
      }
    }
    if (!best) continue;
    it.magnet = best;
    const dx = best.x - it.x, dy = best.y - it.y, d = Math.hypot(dx, dy) || 1;
    const sp = 520 + it.t * 60;
    it.x += (dx / d) * Math.min(d, sp * dt); it.y += (dy / d) * Math.min(d, sp * dt);
    if (d < best.r + 10) collect(W, best, it);
  }
  if (W.pickups.some((i) => i.dead)) W.pickups = W.pickups.filter((i) => !i.dead);
}

function collect(W, p, it) {
  it.dead = true;
  switch (it.kind) {
    case 'knolle': gainKnollen(p, it.value); break;
    case 'heal': healPlayer(W, p, 10 + p.maxHp * 0.12); break;
    case 'magnet': for (const o of W.pickups) if (o.kind === 'knolle' && !o.dead) { o.magnet = p; o.t = Math.max(o.t, 0.35); o.vx = o.vy = 0; } break;
    case 'gear': p.gearQueue.push(makeArmor(W, it.value, 1 + W.wave * 0.04)); ev(W, 'note', p.id, 'Rüstung gefunden!', '#c06ff0'); p.priv++; break;
  }
  ev(W, 'pick', p.id, it.kind, it.value);
}

// --- Haupttick ---------------------------------------------------------------

export function step(W, dt, soloInputs = null) {
  W.t += dt; W.tick++;
  if (W.phase === 'camp') {
    for (const p of W.players) if (!W.mp) { /* solo: wartet auf ready */ }
    if (W.mp) W.campTime -= dt;
    const active = W.players.filter((p) => p.connected);
    const allReady = active.length > 0 && active.every((p) => p.ready && !p.levelChoices);
    if (allReady || (W.mp && W.campTime <= 0)) {
      for (const p of W.players) { p.levelChoices = null; p.pendingLevels = 0; }
      startWave(W, W.wave + 1);
    }
    return;
  }
  if (W.phase !== 'wave') return;

  if (W.globalSlowT > 0) { W.globalSlowT -= dt; W.enemyTimeScale = 1 - W.globalSlowV; W.hostileTimeScale = W.enemyTimeScale; }
  else { W.enemyTimeScale = 1; W.hostileTimeScale = 1; W.globalSlowV = 0; }

  updateHazards(W.arena, W.t);
  for (const p of W.players) {
    if (soloInputs) soloInput(W, p, soloInputs, dt);
    else consumeInputs(W, p, dt);
    updatePlayer(W, p, dt);
  }
  spawnTick(W, dt);
  updateEnemies(W, dt);
  updateProjectiles(W, dt);
  updateFields(W, dt);
  updateAllies(W, dt);
  updateTurrets(W, dt);
  updateMines(W, dt);
  updateBombs(W, dt);
  updateTimers(W, dt);
  updatePickups(W, dt);

  // Aufräumen (nur hier wird verkleinert — während des Ticks bleiben Arrays stabil)
  W.enemies = W.enemies.filter((e) => e.alive);
  W.projs = W.projs.filter((p) => p.alive);
  W.hprojs = W.hprojs.filter((p) => p.alive);
  W.fields = W.fields.filter((p) => p.alive);
  W.allies = W.allies.filter((p) => p.alive);
  W.turrets = W.turrets.filter((p) => p.alive);
  W.mines = W.mines.filter((p) => p.alive);
  W.bombs = W.bombs.filter((p) => p.alive);

  // Niederlage: alle liegen
  if (W.players.every((p) => p.downed || p.out)) {
    W.phase = 'lose';
    W.waveActive = false;
    W.result = summary(W, false);
    ev(W, 'lose');
    return;
  }
  // Wellenende
  if (W.isBoss) {
    if (!W.enemies.some((e) => e.boss) && W.t > 3) {
      if (!W.bossDeadT) W.bossDeadT = W.t;
      if (W.t - W.bossDeadT > 2.2) { W.bossDeadT = 0; finishWave(W); }
    }
  } else {
    W.waveTime -= dt;
    if (W.waveTime <= 0) { W.waveTime = 0; finishWave(W); }
  }
}

export { campCommand };
