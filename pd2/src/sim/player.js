// Spielerzustand, Werte, Wirtschaft und alle Lager-Befehle.
//
// Jeder Spieler hat seinen eigenen Laden, seine eigenen Knollen und seine
// eigene Ausrüstung. recomputeStats() ist die einzige Stelle, die p.stats schreibt.

import { clamp } from '../core/math.js';
import {
  BASE_STATS, BASE_SPEED, BASE_WEAPON_SLOTS, BASE_ARTIFACT_SLOTS, CHARACTERS, LEVEL_CARDS, ENCH_POINT_EVERY,
} from '../data/characters.js';
import { CLASSES, WEAPONS, WEAPON_LIST, weaponsOfTier, upgradeOf } from '../data/weapons.js';
import { collectEnchants, enchantStats, enchValue, enchCost, WEAPON_ENCHANTS, ARMOR_ENCHANTS } from '../data/enchants.js';
import { ITEMS, ITEM_LIST, itemsOfTier } from '../data/items.js';
import { ARTIFACTS, ARTIFACT_LIST, STARTER_ARTIFACTS } from '../data/artifacts.js';

export const PLAYER_R = 17;
export const ROLL_TIME = 0.26;
export const ROLL_SPEED = 720;
export const ROLL_CD = 1.6;

export const xpForLevel = (lvl) => Math.round(8 + lvl * 4 + lvl * lvl * 0.9);

export function makePlayer(W, { id, name, charId, artifact, slot = 0 }) {
  const ch = CHARACTERS[charId] ? charId : 'knolle';
  const p = {
    id, name: String(name || 'Knolle').slice(0, 16), charId: ch, char: CHARACTERS[ch], slot,
    x: 0, y: 0, vx: 0, vy: 0, kx: 0, ky: 0, r: PLAYER_R,
    facing: -Math.PI / 2, aim: -Math.PI / 2, moving: false,
    hp: 70, maxHp: 70, invuln: 1, rolling: 0, rollCd: 0, rollDx: 1, rollDy: 0,
    hitFlash: 0, regenAcc: 0, strikeCounter: 0, ambush: false,
    revivesLeft: 0, lastKnolleUsed: 0, buffs: Object.create(null),
    killsSinceGrow: 0, permanentHp: 0,
    downed: false, downT: 0, reviveProg: 0, out: false,
    weapons: [], items: [], artifacts: [], armor: null, levelStats: Object.create(null), cardsTaken: [],
    level: 1, xp: 0, xpNext: xpForLevel(1), enchPoints: 2, pendingLevels: 0, levelChoices: null,
    knollen: 0, knollenEarned: 0, kills: 0, dmgDealt: 0, dmgTaken: 0, waveDmgTaken: 0, revivesGiven: 0,
    shop: [], rerolls: 0, ready: false, gearQueue: [],
    input: { mx: 0, my: 0, roll: 0, art: [0, 0, 0, 0] }, seen: { roll: 0, art: [0, 0, 0, 0] },
    inputQ: [], ack: 0, connected: true, priv: 1, stats: { ...BASE_STATS }, enchMap: Object.create(null),
    classCounts: {}, classSteps: [],
  };
  addWeapon(W, p, WEAPONS[p.char.weapon] || WEAPONS.messer_1);
  const art = ARTIFACTS[artifact] && STARTER_ARTIFACTS.includes(artifact) ? artifact : STARTER_ARTIFACTS[slot % STARTER_ARTIFACTS.length];
  addArtifact(W, p, ARTIFACTS[art], art);
  recomputeStats(p);
  p.hp = p.maxHp;
  p.revivesLeft = p.stats.revives | 0;
  return p;
}

const dirty = (p) => { p.priv++; };

// --- Waffen / Gegenstände / Artefakte -----------------------------------

export function makeWeaponInstance(W, def) {
  const n = 1 + Math.min(2, def.tier);
  const slots = [];
  for (let i = 0; i < n; i++) slots.push({ options: null, chosen: null, level: 0 });
  return { uid: W.uid++, def, slots, cd: 0.3 + W.rng.next() * 0.4, anim: 0, orbA: W.rng.angle(), kills: 0, damage: 0, echoT: 0 };
}

export const weaponSlotCount = (p) => BASE_WEAPON_SLOTS + (p.stats.weaponSlots | 0);
export const artifactSlotCount = (p) => Math.min(4, BASE_ARTIFACT_SLOTS + (p.stats.artifactSlots | 0));

export function addWeapon(W, p, def) {
  if (p.weapons.length >= weaponSlotCount(p)) return null;
  const inst = makeWeaponInstance(W, def);
  p.weapons.push(inst);
  recomputeStats(p);
  dirty(p);
  return inst;
}

export function addItem(p, def) {
  const ex = p.items.find((i) => i.def.id === def.id);
  if (ex) ex.count++; else p.items.push({ def, count: 1 });
  recomputeStats(p);
  if (def.stats && def.stats.revives) p.revivesLeft += def.stats.revives;
  if (def.stats && def.stats.maxHp > 0) p.hp = Math.min(p.maxHp, p.hp + def.stats.maxHp);
  dirty(p);
}

export function addArtifact(W, p, def, id) {
  if (!def || p.artifacts.length >= artifactSlotCount(p)) return null;
  const aid = id || Object.keys(ARTIFACTS).find((k) => ARTIFACTS[k] === def);
  const inst = { uid: W.uid++, id: aid, def, cd: 0, uses: 0 };
  p.artifacts.push(inst);
  dirty(p);
  return inst;
}

// --- Werte --------------------------------------------------------------

function addStats(t, src, mul = 1) {
  if (!src) return;
  for (const k in src) t[k] = (t[k] || 0) + src[k] * mul;
}

export function recomputeStats(p) {
  const s = { ...BASE_STATS };
  addStats(s, p.char.stats);
  for (const it of p.items) addStats(s, it.def.stats, it.count);
  addStats(s, p.levelStats);

  const counts = Object.create(null);
  const all = p.char.trait === 'allesklasse';
  for (const w of p.weapons) {
    if (all) for (const c in CLASSES) counts[c] = (counts[c] || 0) + 1;
    else counts[w.def.cls] = (counts[w.def.cls] || 0) + 1;
  }
  const steps = [];
  for (const cls in counts) {
    const def = CLASSES[cls];
    if (!def) continue;
    let active = null;
    for (const st of def.steps) if (counts[cls] >= st.at) active = st;
    if (active) addStats(s, active.stats);
    steps.push({ cls, count: counts[cls], text: active ? active.text : null, next: def.steps.find((x) => x.at > counts[cls]) || null });
  }
  p.classCounts = counts;
  p.classSteps = steps;

  if (p.armor) { s.armor += p.armor.armor; s.maxHp += p.armor.hp; }
  const em = Object.create(null);
  if (p.armor) collectEnchants([p.armor], em);
  p.enchMap = em;
  addStats(s, enchantStats(em));
  for (const w of p.weapons) if (w.def.engBonus) s.engineering += w.def.engBonus;
  if (p.char.trait === 'pakt') s.dmgAll += 0.06 * p.weapons.length;
  s.maxHp += p.permanentHp || 0;

  s.dodge = clamp(s.dodge, 0, 0.6);
  s.crit = clamp(s.crit, 0, 1);
  s.maxHp = Math.max(1, Math.round(s.maxHp));
  s.armor = Math.max(0, s.armor);
  s.speed = Math.max(-0.7, s.speed);
  s.rollCd = clamp(s.rollCd, -0.8, 2);
  s.artifactCd = clamp(s.artifactCd, -0.8, 2);
  s.attackSpeed = Math.max(-0.7, s.attackSpeed);
  p.stats = s;
  p.maxHp = s.maxHp;
  if (p.hp > p.maxHp) p.hp = p.maxHp;
  return s;
}

export function playerSpeed(p) {
  let mul = 1 + p.stats.speed;
  if (p.buffs.hast) mul += p.buffs.hast.v;
  if (p.buffs.chill) mul *= 1 - p.buffs.chill.v;
  if (p.buffs.slowed) mul *= 1 - p.buffs.slowed.v;
  return BASE_SPEED * Math.max(0.25, mul);
}

export function damageMul(p, type) {
  const s = p.stats;
  let m = 1 + s.dmgAll;
  if (type === 'melee') m += s.dmgMelee;
  else if (type === 'ranged') m += s.dmgRanged;
  else if (type === 'elem') m += s.dmgElem;
  if (p.buffs.rage) m += p.buffs.rage.v;
  return Math.max(0.05, m);
}

export function attackSpeedMul(p) {
  let m = 1 + p.stats.attackSpeed;
  if (p.buffs.frenzy) m += p.buffs.frenzy.v;
  return clamp(m, 0.3, 6);
}

export function weaponEnch(w, id) {
  if (!w) return 0;
  let lvl = 0;
  for (const s of w.slots) if (s.chosen === id) lvl += s.level;
  return lvl ? enchValue(id, Math.min(3, lvl)) : 0;
}
export const armorEnch = (p, id) => (p.enchMap[id] ? enchValue(id, p.enchMap[id]) : 0);

export function addBuff(p, name, dur, v = 1) {
  const b = p.buffs[name];
  if (b) { b.t = Math.max(b.t, dur); b.v = Math.max(b.v, v); } else p.buffs[name] = { t: dur, v };
}
export function tickBuffs(p, dt) {
  for (const k in p.buffs) { p.buffs[k].t -= dt; if (p.buffs[k].t <= 0) delete p.buffs[k]; }
}

export function gainXp(p, amount) {
  amount *= 1 + p.stats.xpGain;
  p.xp += amount;
  let n = 0;
  while (p.xp >= p.xpNext) {
    p.xp -= p.xpNext; p.level++; p.xpNext = xpForLevel(p.level); n++;
    if (p.level % ENCH_POINT_EVERY === 0) p.enchPoints++;
  }
  if (n) { p.pendingLevels += n; dirty(p); }
  return n;
}

export function gainKnollen(p, n) {
  n = Math.max(0, n);
  p.knollen += n; p.knollenEarned += n;
  return n;
}

// --- Laden --------------------------------------------------------------

export const priceWith = (base, wave) => Math.round(base * (1 + wave * 0.09));
export const rerollCost = (p, wave) => Math.round(6 + p.rerolls * p.rerolls * 2.2 + wave * 1.3);

function rollTier(rng, wave, luck) {
  const w = [
    Math.max(2, 100 - wave * 6), Math.max(4, 12 + wave * 4),
    Math.max(0, -14 + wave * 3.2 + luck * 18), Math.max(0, -34 + wave * 1.9 + luck * 22),
  ];
  let r = rng.next() * (w[0] + w[1] + w[2] + w[3]);
  for (let i = 0; i < 4; i++) { r -= w[i]; if (r <= 0) return i; }
  return 0;
}

export function rollShop(W, p, slots = 4) {
  const rng = W.rng, wave = W.wave, luck = p.stats.luck;
  const keep = (p.shop || []).filter((o) => o.locked && !o.sold);
  const offers = keep.slice();
  const used = new Set(offers.filter((o) => o.kind === 'weapon').map((o) => o.id));
  while (offers.length < slots) {
    const tier = rollTier(rng, wave, luck);
    const k = rng.next();
    let kind = k < 0.42 ? 'weapon' : k < 0.9 ? 'item' : 'artifact';
    if (kind === 'artifact' && p.artifacts.length >= artifactSlotCount(p)) kind = 'item';
    if (kind === 'weapon') {
      const pool = weaponsOfTier(tier).filter((w) => !used.has(w.id));
      const def = pool.length ? rng.pick(pool) : rng.pick(WEAPON_LIST);
      used.add(def.id);
      offers.push({ kind, id: def.id, price: priceWith(def.price, wave), locked: false, sold: false });
    } else if (kind === 'item') {
      const pool = itemsOfTier(tier);
      const def = rng.pick(pool.length ? pool : ITEM_LIST);
      offers.push({ kind, id: def.id, price: priceWith(def.price, wave), locked: false, sold: false });
    } else {
      const owned = new Set(p.artifacts.map((a) => a.id));
      const pool = ARTIFACT_LIST.filter((a) => !owned.has(a.id));
      if (!pool.length) {
        const def = rng.pick(ITEM_LIST);
        offers.push({ kind: 'item', id: def.id, price: priceWith(def.price, wave), locked: false, sold: false });
      } else {
        const def = rng.pick(pool);
        offers.push({ kind, id: def.id, price: priceWith(def.price, wave), locked: false, sold: false });
      }
    }
  }
  p.shop = offers;
  dirty(p);
}

// --- Rüstung ------------------------------------------------------------

const ARMOR_BASES = [
  { id: 'schale', name: 'Kartoffelschale', color: '#c98f4e', armor: 5, hp: 8 },
  { id: 'kittel', name: 'Küchenkittel', color: '#dfe6ec', armor: 3, hp: 14 },
  { id: 'rinde', name: 'Rindenharnisch', color: '#8a5a2a', armor: 8, hp: 6 },
  { id: 'chitin', name: 'Chitinpanzer', color: '#6b5a8a', armor: 7, hp: 10 },
  { id: 'blech', name: 'Ofenblech', color: '#8a949e', armor: 12, hp: 4 },
  { id: 'frost', name: 'Frostmantel', color: '#8fc4d8', armor: 6, hp: 12 },
  { id: 'kraut', name: 'Krautgeflecht', color: '#6cbf4a', armor: 4, hp: 16 },
  { id: 'gold', name: 'Goldharnisch', color: '#f0c93a', armor: 10, hp: 10 },
];
const ARMOR_PREFIX = ['', '', '', 'Robuste', 'Leichte', 'Geflickte', 'Verstärkte', 'Alte', 'Gegerbte', 'Schwere', 'Gehärtete'];
const UNIQUE_ARMORS = [
  { id: 'u_koenigsschale', name: 'Schale des Königs', color: '#f0c93a', armor: 16, hp: 30, fixed: [{ id: 'leben', level: 2 }], flavor: 'Trug er, als der Keller noch ihm gehörte.' },
  { id: 'u_schattenhaut', name: 'Schattenhaut', color: '#5a4a6b', armor: 8, hp: 12, fixed: [{ id: 'ausweichen', level: 2 }, { id: 'eile', level: 1 }], flavor: 'Man sieht sie erst, wenn es zu spät ist.' },
  { id: 'u_ofenherz', name: 'Ofenherz', color: '#e8503a', armor: 20, hp: 16, fixed: [{ id: 'stachelhaut', level: 2 }], flavor: 'Immer noch warm.' },
  { id: 'u_lebensgeflecht', name: 'Lebensgeflecht', color: '#7bd44f', armor: 6, hp: 34, fixed: [{ id: 'regeneration', level: 2 }], flavor: 'Wächst nach, solange du atmest.' },
  { id: 'u_letztehaut', name: 'Die letzte Haut', color: '#ffd93d', armor: 10, hp: 18, fixed: [{ id: 'letzteknolle', level: 1 }], flavor: 'Eine Kartoffel gibt nie ganz auf.' },
  { id: 'u_totemkleid', name: 'Totemkleid', color: '#b06ef0', armor: 9, hp: 20, fixed: [{ id: 'totemgespuer', level: 2 }], flavor: 'Die Totems hören besser zu, wenn man es trägt.' },
];

export function makeSlot(rng, kind) {
  return { options: rng.sample(kind === 'armor' ? ARMOR_ENCHANTS : WEAPON_ENCHANTS, 3), chosen: null, level: 0 };
}

export function makeArmor(W, tier = 0, power = 1) {
  const rng = W.rng;
  tier = clamp(tier, 0, 3);
  if (tier === 3 && rng.chance(0.75)) {
    const u = rng.pick(UNIQUE_ARMORS);
    const slots = u.fixed.map((f) => ({ options: [f.id], chosen: f.id, level: f.level, fixed: true }));
    while (slots.length < 3) slots.push(makeSlot(rng, 'armor'));
    return { uid: W.uid++, kind: 'armor', tier: 3, unique: true, id: u.id, name: u.name, color: u.color, flavor: u.flavor, armor: Math.round(u.armor * power), hp: Math.round(u.hp * power), slots };
  }
  const base = rng.pick(ARMOR_BASES);
  const prefix = tier > 0 ? rng.pick(ARMOR_PREFIX) : '';
  const mul = (1 + tier * 0.55) * power;
  const slots = [];
  for (let i = 0; i < (tier === 0 ? 1 : tier === 1 ? 2 : 3); i++) slots.push(makeSlot(rng, 'armor'));
  return {
    uid: W.uid++, kind: 'armor', tier, id: base.id, name: (prefix ? prefix + ' ' : '') + base.name, color: base.color,
    armor: Math.max(1, Math.round(base.armor * mul)), hp: Math.max(0, Math.round(base.hp * mul)), slots,
  };
}

// --- Lager-Befehle ------------------------------------------------------
// Alle Befehle prüfen selbst, ob sie gerade erlaubt sind — der Server
// vertraut dem Client nicht.

export function campCommand(W, p, cmd) {
  if (!cmd || typeof cmd.t !== 'string') return false;
  const inCamp = W.phase === 'camp';
  switch (cmd.t) {
    case 'card': {
      if (!p.levelChoices) return false;
      const card = p.levelChoices[cmd.i | 0];
      if (!card) return false;
      const def = LEVEL_CARDS.find((c) => c.id === card);
      for (const k in def.stats) p.levelStats[k] = (p.levelStats[k] || 0) + def.stats[k];
      p.cardsTaken.push(def.id);
      recomputeStats(p);
      if (def.stats.maxHp > 0) p.hp = Math.min(p.maxHp, p.hp + def.stats.maxHp);
      p.pendingLevels = Math.max(0, p.pendingLevels - 1);
      p.levelChoices = null;
      if (p.pendingLevels > 0) rollLevelCards(W, p);
      dirty(p);
      return true;
    }
    case 'buy': {
      if (!inCamp) return false;
      const o = p.shop[cmd.i | 0];
      if (!o || o.sold || p.knollen < o.price) return false;
      if (o.kind === 'weapon') {
        const def = WEAPONS[o.id];
        if (p.weapons.length >= weaponSlotCount(p)) {
          // Automatisch verschmelzen, wenn eine gleiche Waffe da ist
          const twin = p.weapons.find((w) => w.def.id === def.id && upgradeOf(def));
          if (!twin) return false;
          p.knollen -= o.price; o.sold = true;
          const inst = makeWeaponInstance(W, upgradeOf(def));
          for (let i = 0; i < Math.min(inst.slots.length, twin.slots.length); i++) inst.slots[i] = { ...twin.slots[i] };
          p.weapons.splice(p.weapons.indexOf(twin), 1, inst);
          recomputeStats(p);
          W.ev.push(['note', p.id, 'Verschmolzen!', '#ffb13d']);
          dirty(p);
          return true;
        }
        p.knollen -= o.price; o.sold = true;
        addWeapon(W, p, def);
      } else if (o.kind === 'item') {
        p.knollen -= o.price; o.sold = true;
        addItem(p, ITEMS[o.id]);
      } else if (o.kind === 'artifact') {
        if (p.artifacts.length >= artifactSlotCount(p)) return false;
        p.knollen -= o.price; o.sold = true;
        addArtifact(W, p, ARTIFACTS[o.id], o.id);
      }
      W.ev.push(['sfx', 'buy', 1, 1, p.x, p.y, p.id]);
      dirty(p);
      return true;
    }
    case 'lock': {
      const o = p.shop[cmd.i | 0];
      if (!o || o.sold) return false;
      o.locked = !o.locked; dirty(p); return true;
    }
    case 'reroll': {
      if (!inCamp) return false;
      const c = rerollCost(p, W.wave);
      if (p.knollen < c) return false;
      p.knollen -= c; p.rerolls++;
      rollShop(W, p);
      return true;
    }
    case 'sellw': {
      if (!inCamp || p.weapons.length <= 1) return false;
      const i = p.weapons.findIndex((w) => w.uid === cmd.uid);
      if (i < 0) return false;
      const w = p.weapons[i];
      p.weapons.splice(i, 1);
      gainKnollen(p, Math.round(priceWith(w.def.sell, W.wave) * 0.8));
      recomputeStats(p); dirty(p); return true;
    }
    case 'merge': {
      if (!inCamp) return false;
      const a = p.weapons.find((w) => w.uid === cmd.a), b = p.weapons.find((w) => w.uid === cmd.b);
      if (!a || !b || a === b || a.def.id !== b.def.id) return false;
      const up = upgradeOf(a.def);
      if (!up) return false;
      const cnt = (w) => w.slots.reduce((n, s) => n + (s.chosen ? s.level : 0), 0);
      const keep = cnt(a) >= cnt(b) ? a : b, drop = keep === a ? b : a;
      const inst = makeWeaponInstance(W, up);
      for (let i = 0; i < Math.min(inst.slots.length, keep.slots.length); i++) inst.slots[i] = { ...keep.slots[i] };
      p.weapons.splice(p.weapons.indexOf(keep), 1, inst);
      p.weapons.splice(p.weapons.indexOf(drop), 1);
      recomputeStats(p);
      W.ev.push(['sfx', 'legendary', 1.2, 0.6, p.x, p.y, p.id]);
      dirty(p); return true;
    }
    case 'ench': {
      // {target:'w'|'a', uid, slot, pick}
      const item = cmd.target === 'a' ? p.armor : p.weapons.find((w) => w.uid === cmd.uid);
      if (!item) return false;
      const s = item.slots[cmd.slot | 0];
      if (!s || s.fixed) return false;
      if (!s.options) s.options = makeSlot(W.rng, cmd.target === 'a' ? 'armor' : 'weapon').options;
      if (!s.chosen) {
        const pick = s.options[cmd.pick | 0];
        if (!pick) return false;
        if (p.enchPoints < enchCost(0)) return false;
        p.enchPoints -= enchCost(0);
        s.chosen = pick; s.level = 1;
      } else {
        if (s.level >= 3) return false;
        const c = enchCost(s.level);
        if (p.enchPoints < c) return false;
        p.enchPoints -= c; s.level++;
      }
      recomputeStats(p); dirty(p); return true;
    }
    case 'opts': {
      // Kandidaten für eine Fassung würfeln (beim Öffnen im UI)
      const item = cmd.target === 'a' ? p.armor : p.weapons.find((w) => w.uid === cmd.uid);
      if (!item) return false;
      const s = item.slots[cmd.slot | 0];
      if (!s || s.options) return false;
      s.options = makeSlot(W.rng, cmd.target === 'a' ? 'armor' : 'weapon').options;
      dirty(p); return true;
    }
    case 'gear': {
      // Rüstung aus der Fundkiste anlegen oder verwerfen
      const g = p.gearQueue[0];
      if (!g) return false;
      p.gearQueue.shift();
      if (cmd.take) {
        const old = p.armor;
        p.armor = g;
        recomputeStats(p);
        p.hp = clamp(p.hp + (g.hp - (old ? old.hp : 0)), 1, p.maxHp);
      } else {
        gainKnollen(p, 4 + g.tier * 8);
      }
      dirty(p); return true;
    }
    case 'ready': {
      if (!inCamp) return false;
      p.ready = !!cmd.v; dirty(p); return true;
    }
    default: return false;
  }
}

export function rollLevelCards(W, p) {
  const pool = LEVEL_CARDS.filter((c) => !c.tier || c.tier <= 1 + Math.floor(p.level / 6));
  const picks = [];
  for (let i = 0; i < 3 && pool.length; i++) {
    const c = W.rng.weighted(pool, (x) => x.weight);
    picks.push(c.id);
    pool.splice(pool.indexOf(c), 1);
  }
  p.levelChoices = picks;
  dirty(p);
}

/** Alles, was nur der Spieler selbst fürs Lager-UI braucht. */
export function privateView(W, p) {
  return {
    id: p.id, priv: p.priv, charId: p.charId, level: p.level, xp: p.xp, xpNext: p.xpNext,
    knollen: Math.floor(p.knollen), enchPoints: p.enchPoints, pendingLevels: p.pendingLevels,
    levelChoices: p.levelChoices, ready: p.ready, rerollCost: rerollCost(p, W.wave),
    shop: p.shop, stats: p.stats, maxHp: p.maxHp, hp: Math.round(p.hp), revivesLeft: p.revivesLeft,
    weapons: p.weapons.map((w) => ({ uid: w.uid, id: w.def.id, slots: w.slots, kills: w.kills, damage: Math.round(w.damage) })),
    items: p.items.map((i) => ({ id: i.def.id, count: i.count })),
    artifacts: p.artifacts.map((a) => ({ uid: a.uid, id: a.id })),
    armor: p.armor, gear: p.gearQueue[0] || null, gearCount: p.gearQueue.length,
    classSteps: p.classSteps, weaponSlots: weaponSlotCount(p), artifactSlots: artifactSlotCount(p),
    kills: p.kills, dmgDealt: Math.round(p.dmgDealt),
  };
}
