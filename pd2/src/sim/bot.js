// Einfacher Bot: weicht Gegnern aus, sammelt Beute, belebt Mitspieler,
// kauft im Lager. Für Dauertests, Mehrspieler-Tests und Bot-Mitspieler.

import { WEAPONS } from '../data/weapons.js';

export function botInput(W, p, out = { mx: 0, my: 0, roll: false, art: [false, false, false, false] }) {
  out.roll = false; out.art[0] = out.art[1] = out.art[2] = out.art[3] = false;
  let fx = 0, fy = 0;
  // Abstoßung von Gegnern und Geschossen
  for (const e of W.enemies) {
    if (!e.alive || e.spawnT > 0) continue;
    const dx = p.x - e.x, dy = p.y - e.y, d2 = dx * dx + dy * dy + 1;
    if (d2 > 260 * 260) continue;
    const w = (e.boss ? 3 : 1) * 9000 / d2;
    fx += dx * w / Math.sqrt(d2); fy += dy * w / Math.sqrt(d2);
  }
  for (const h of W.hprojs) {
    const dx = p.x - h.x, dy = p.y - h.y, d2 = dx * dx + dy * dy + 1;
    if (d2 > 140 * 140) continue;
    fx += dx * 4000 / d2 / Math.sqrt(d2) * 4; fy += dy * 4000 / d2 / Math.sqrt(d2) * 4;
  }
  // Beute anziehen
  let best = null, bd = 1e12;
  for (const it of W.pickups) { const d = (it.x - p.x) ** 2 + (it.y - p.y) ** 2; if (d < bd) { bd = d; best = it; } }
  if (best && bd < 400 * 400) { const d = Math.sqrt(bd) + 1; fx += (best.x - p.x) / d * 0.6; fy += (best.y - p.y) / d * 0.6; }
  // Gefallene Mitspieler wiederbeleben
  for (const o of W.players) {
    if (o === p || !o.downed) continue;
    const d = Math.hypot(o.x - p.x, o.y - p.y) + 1;
    fx += (o.x - p.x) / d * 2.2; fy += (o.y - p.y) / d * 2.2;
  }
  // Mitte bevorzugen, Wände meiden
  fx -= p.x / (W.arena.halfW * 2.2); fy -= p.y / (W.arena.halfH * 2.2);
  const l = Math.hypot(fx, fy);
  if (l > 0.05) { out.mx = fx / l; out.my = fy / l; } else { out.mx = Math.cos(W.t + p.slot); out.my = Math.sin(W.t + p.slot); }
  // In Not rollen
  let close = 0;
  for (const e of W.enemies) if (e.alive && (e.x - p.x) ** 2 + (e.y - p.y) ** 2 < 70 * 70) close++;
  if (close >= 2 && p.rollCd <= 0) out.roll = true;
  if (W.enemies.length > 4) for (let i = 0; i < p.artifacts.length; i++) if (p.artifacts[i].cd <= 0 && W.rng.next() < 0.02) out.art[i] = true;
  return out;
}

/** Liefert eine Liste Lager-Befehle, die ein vernünftiger Spieler geben würde. */
export function botCampCommands(W, p) {
  const cmds = [];
  if (p.levelChoices) cmds.push({ t: 'card', i: 0 });
  if (p.gearQueue.length) cmds.push({ t: 'gear', take: !p.armor || p.gearQueue[0].armor + p.gearQueue[0].hp > p.armor.armor + p.armor.hp });
  // Verzaubern: erste freie Fassung
  if (p.enchPoints > 0) {
    for (const w of p.weapons) {
      const s = w.slots.findIndex((x) => !x.chosen);
      if (s >= 0) { cmds.push({ t: 'opts', target: 'w', uid: w.uid, slot: s }); cmds.push({ t: 'ench', target: 'w', uid: w.uid, slot: s, pick: 0 }); break; }
    }
  }
  // Kaufen: das teuerste, das wir uns leisten können
  const offers = p.shop.map((o, i) => ({ o, i })).filter(({ o }) => !o.sold && o.price <= p.knollen);
  offers.sort((a, b) => b.o.price - a.o.price);
  for (const { o, i } of offers.slice(0, 2)) {
    if (o.kind === 'weapon' && p.weapons.length >= 6 && !p.weapons.some((w) => w.def.id === o.id)) continue;
    cmds.push({ t: 'buy', i });
  }
  // Gleiche Waffen verschmelzen
  for (let a = 0; a < p.weapons.length; a++) for (let b = a + 1; b < p.weapons.length; b++) {
    if (p.weapons[a].def.id === p.weapons[b].def.id && p.weapons[a].def.tier < 3) { cmds.push({ t: 'merge', a: p.weapons[a].uid, b: p.weapons[b].uid }); a = b = 99; }
  }
  cmds.push({ t: 'ready', v: true });
  return cmds;
}

export const weaponExists = (id) => !!WEAPONS[id];
