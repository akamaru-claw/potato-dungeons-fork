// Arena-Erzeugung und Kollision.
//
// Die Arena entsteht deterministisch aus (seed, wave, biome, spieler, boss).
// Server und Clients erzeugen sie unabhängig voneinander und kommen auf
// exakt dieselben Hindernisse — so muss sie nie übers Netz.
//
// Koordinaten in "Pixel"-Einheiten wie in v3 (der Renderer rechnet 1 m = 40 px).

import { makeRng } from '../core/rng.js';
import { clamp } from '../core/math.js';
import { BIOMES } from '../data/biomes.js';

export function arenaSeed(seed, wave) {
  return (Math.imul(seed ^ 0x5bd1e995, 2654435761) + wave * 7919) >>> 0;
}

export function arenaHalf(wave, players, boss) {
  return Math.round(600 + Math.min(20, wave) * 7 + (players - 1) * 85 + (boss ? 140 : 0));
}

export function generateArena({ seed, wave, biomeId, players = 1, boss = false }) {
  const biome = BIOMES[biomeId] || BIOMES.keller;
  const rng = makeRng(arenaSeed(seed, wave));
  const half = arenaHalf(wave, players, boss);
  const A = {
    seed: arenaSeed(seed, wave), wave, biomeId, boss,
    halfW: half, halfH: half,
    obstacles: [],   // {id,kind,x,y,r,hp,maxHp,breakable,alive}
    hazards: [],     // {kind,x,y,r, moving?, ax,ay,bx,by,period}
    torches: [],     // {x,y,side}
    chest: null,
  };

  // Säulen: in lockeren Clustern, nie in der Mitte (Spielerstart).
  const pillarCount = boss ? 4 : rng.int(4, 7) + (players > 3 ? 2 : 0);
  let oid = 1;
  const free = (x, y, r) => {
    if (Math.hypot(x, y) < 190 + r) return false;
    if (Math.abs(x) > half - 70 - r || Math.abs(y) > half - 70 - r) return false;
    for (const o of A.obstacles) if (Math.hypot(o.x - x, o.y - y) < o.r + r + 70) return false;
    return true;
  };
  if (boss) {
    const d = half * 0.58;
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      A.obstacles.push({ id: oid++, kind: 'pillar', x: sx * d, y: sy * d, r: 46, breakable: false, alive: true, hp: 0, maxHp: 0 });
    }
  } else {
    for (let i = 0, tries = 0; i < pillarCount && tries < 200; tries++) {
      const x = rng.range(-half + 120, half - 120), y = rng.range(-half + 120, half - 120);
      const r = rng.range(32, 46);
      if (!free(x, y, r)) continue;
      A.obstacles.push({ id: oid++, kind: 'pillar', x, y, r, breakable: false, alive: true, hp: 0, maxHp: 0 });
      i++;
    }
  }

  // Zerbrechliche Kisten/Fässer — geben Beute.
  const crateCount = boss ? 2 : rng.int(3, 6);
  const crateKinds = biome.props.includes('fass') ? ['kiste', 'fass'] : ['kiste'];
  for (let i = 0, tries = 0; i < crateCount && tries < 200; tries++) {
    const x = rng.range(-half + 100, half - 100), y = rng.range(-half + 100, half - 100);
    const r = 22;
    if (!free(x, y, r)) continue;
    const kind = rng.pick(crateKinds);
    A.obstacles.push({ id: oid++, kind, x, y, r, breakable: true, alive: true, hp: 26 + wave * 3, maxHp: 26 + wave * 3, rot: rng.angle() });
    i++;
  }

  // Gefahren nach Biom
  const hz = biome.hazards || [];
  if (hz.length && !boss) {
    const n = clamp(1 + Math.floor(wave / 5), 1, 4);
    for (let i = 0, tries = 0; i < n && tries < 100; tries++) {
      const kind = rng.pick(hz);
      if (kind === 'saw') {
        const vertical = rng.chance(0.5);
        const c = rng.range(-half * 0.6, half * 0.6);
        const len = half * rng.range(0.5, 0.8);
        A.hazards.push(vertical
          ? { kind, moving: true, ax: c, ay: -len, bx: c, by: len, r: 30, period: rng.range(4, 6.5), x: c, y: 0 }
          : { kind, moving: true, ax: -len, ay: c, bx: len, by: c, r: 30, period: rng.range(4, 6.5), x: 0, y: c });
        i++;
        continue;
      }
      const x = rng.range(-half + 140, half - 140), y = rng.range(-half + 140, half - 140);
      const r = rng.range(60, 105);
      if (Math.hypot(x, y) < 220 + r) continue;
      A.hazards.push({ kind, x, y, r, moving: false });
      i++;
    }
  }

  // Fackeln an den Wänden — der Renderer setzt hier echte Lichter.
  const perSide = boss ? 3 : 2 + (half > 760 ? 1 : 0);
  for (let s = 0; s < 4; s++) {
    for (let i = 0; i < perSide; i++) {
      const t = (i + 0.5) / perSide * 2 - 1;
      const along = t * (half - 80) + rng.range(-40, 40);
      if (s === 0) A.torches.push({ x: along, y: -half, side: 0 });
      if (s === 1) A.torches.push({ x: half, y: along, side: 1 });
      if (s === 2) A.torches.push({ x: along, y: half, side: 2 });
      if (s === 3) A.torches.push({ x: -half, y: along, side: 3 });
    }
  }

  // Truhe: manchmal, nie im Bosskampf
  if (!boss && wave > 1 && rng.chance(0.4)) {
    for (let tries = 0; tries < 50; tries++) {
      const x = rng.range(-half + 120, half - 120), y = rng.range(-half + 120, half - 120);
      if (!free(x, y, 30)) continue;
      A.chest = { x, y, r: 26, opened: false, rot: rng.range(-0.6, 0.6) };
      break;
    }
  }
  return A;
}

/** Kreis aus Hindernissen und Wänden herausschieben. Gibt true zurück, wenn kollidiert. */
export function collideCircle(A, ent, r, flying = false) {
  let hit = false;
  const lim = A.halfW - r - 14;
  if (ent.x < -lim) { ent.x = -lim; hit = true; }
  if (ent.x > lim) { ent.x = lim; hit = true; }
  const limY = A.halfH - r - 14;
  if (ent.y < -limY) { ent.y = -limY; hit = true; }
  if (ent.y > limY) { ent.y = limY; hit = true; }
  if (flying) return hit;
  const obs = A.obstacles;
  for (let i = 0; i < obs.length; i++) {
    const o = obs[i];
    if (!o.alive) continue;
    const dx = ent.x - o.x, dy = ent.y - o.y;
    const rr = r + o.r;
    const d2 = dx * dx + dy * dy;
    if (d2 < rr * rr) {
      const d = Math.sqrt(d2) || 0.001;
      const push = rr - d;
      ent.x += (dx / d) * push;
      ent.y += (dy / d) * push;
      hit = true;
    }
  }
  if (A.chest && !A.chest.opened) {
    const c = A.chest;
    const dx = ent.x - c.x, dy = ent.y - c.y, rr = r + c.r;
    const d2 = dx * dx + dy * dy;
    if (d2 < rr * rr) {
      const d = Math.sqrt(d2) || 0.001;
      ent.x += (dx / d) * (rr - d); ent.y += (dy / d) * (rr - d);
    }
  }
  return hit;
}

/** Trifft ein Punkt ein festes Hindernis? (für Geschosse) */
export function obstacleAt(A, x, y, r = 0) {
  if (Math.abs(x) > A.halfW - 10 || Math.abs(y) > A.halfH - 10) return { wall: true };
  for (const o of A.obstacles) {
    if (!o.alive) continue;
    const dx = x - o.x, dy = y - o.y, rr = o.r + r;
    if (dx * dx + dy * dy < rr * rr) return o;
  }
  return null;
}

export function lineBlocked(A, x1, y1, x2, y2) {
  const steps = 8;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const o = obstacleAt(A, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 0);
    if (o && !o.wall && !o.breakable) return true;
  }
  return false;
}

export function hazardAt(A, x, y, r = 0) {
  for (const h of A.hazards) {
    const dx = x - h.x, dy = y - h.y, rr = h.r + r * 0.5;
    if (dx * dx + dy * dy < rr * rr) return h;
  }
  return null;
}

export function updateHazards(A, t) {
  for (const h of A.hazards) {
    if (!h.moving) continue;
    const k = 0.5 - 0.5 * Math.cos((t / h.period) * Math.PI * 2);
    h.x = h.ax + (h.bx - h.ax) * k;
    h.y = h.ay + (h.by - h.ay) * k;
  }
}

/** Spawnpunkt weit weg von allen Spielern. */
export function pickSpawnPoint(A, rng, players, minDist = 420) {
  let best = null, bestD = -1;
  for (let i = 0; i < 24; i++) {
    const x = rng.range(-A.halfW + 50, A.halfW - 50);
    const y = rng.range(-A.halfH + 50, A.halfH - 50);
    if (obstacleAt(A, x, y, 24)) continue;
    let dmin = 1e9;
    for (const p of players) {
      if (p.out) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < dmin) dmin = d;
    }
    if (dmin >= minDist) return { x, y };
    if (dmin > bestD) { bestD = dmin; best = { x, y }; }
  }
  return best || { x: A.halfW - 60, y: A.halfH - 60 };
}
