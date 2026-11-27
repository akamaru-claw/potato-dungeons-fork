// Karten für Waffen, Gegenstände, Artefakte, Rüstung und Verzauberungen.

import { el } from './dom.js';
import { WEAPONS, TIER_COLORS, TIER_NAMES, CLASSES, weaponStatLines, upgradeOf } from '../data/weapons.js';
import { ITEMS, itemStatLines } from '../data/items.js';
import { ARTIFACTS } from '../data/artifacts.js';
import { ENCHANTS, enchDesc, enchCost } from '../data/enchants.js';

export const ART_ICON = { totem: '🗿', rakete: '🎆', wolke: '❄️', blitz: '⚡', horn: '📯', schleier: '🌫️', guertel: '🔥', falle: '🌿', bombe: '💣', sand: '⏳', kristall: '💎' };
export const WEAPON_ICON = { messer: '🔪', sense: '🌙', kreisel: '💿', pfanne: '🍳', stampfer: '🥄', hammer: '🔨', gabel: '🍴', speer: '🔱', dreizack: '🔱', schleuder: '🪃', kanone: '💥', schrot: '🧨', mg: '🔫', armbrust: '🏹', boomerang: '🪃', chili: '🌶️', flammen: '🔥', frostbeutel: '🧊', gewitter: '⚡', gift: '🧪', sonne: '☀️', schluessel: '🔧', mine: '💣', turm: '🗼', rankenpeitsche: '🌿', dornen: '🌵', heilpilz: '🍄' };

export const weaponIcon = (def) => WEAPON_ICON[def.family] || '⚔️';
export const artIcon = (def) => ART_ICON[def.glyph] || '✨';

export function tierTag(tier) {
  return el('span.tier', { text: TIER_NAMES[tier], style: { color: TIER_COLORS[tier] } });
}

export function weaponCard(def, opts = {}) {
  const cls = CLASSES[def.cls];
  const lines = weaponStatLines(def).slice(0, opts.compact ? 3 : 7);
  return el('div.card.t' + def.tier, { style: { '--tc': TIER_COLORS[def.tier] } }, [
    el('div.card-top', null, [
      el('div.icon', { text: weaponIcon(def) }),
      el('div.card-title', null, [el('b', { text: def.name }), el('small', { text: `${cls ? cls.icon + ' ' + cls.name : ''} · ${TIER_NAMES[def.tier]}` })]),
    ]),
    el('p.desc', { text: def.desc }),
    el('dl.stats', null, lines.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])),
    opts.foot || null,
  ]);
}

export function itemCard(def, opts = {}) {
  return el('div.card.t' + def.tier, { style: { '--tc': TIER_COLORS[def.tier] } }, [
    el('div.card-top', null, [el('div.icon', { text: def.icon }), el('div.card-title', null, [el('b', { text: def.name }), el('small', { text: 'Gegenstand · ' + TIER_NAMES[def.tier] })])]),
    el('ul.lines', null, itemStatLines(def).map((l) => el('li', { text: `${l.text} ${l.label}`, class: l.good ? 'good' : 'bad' }))),
    el('p.desc', { text: def.desc }),
    opts.foot || null,
  ]);
}

export function artifactCard(def, opts = {}) {
  return el('div.card.art.t' + def.tier, { style: { '--tc': def.color } }, [
    el('div.card-top', null, [el('div.icon', { text: artIcon(def) }), el('div.card-title', null, [el('b', { text: def.name }), el('small', { text: `Artefakt · ${def.cd}s Abklingzeit` })])]),
    el('p.desc', { text: def.desc }),
    opts.foot || null,
  ]);
}

export function armorCard(g, opts = {}) {
  return el('div.card.t' + g.tier, { style: { '--tc': TIER_COLORS[g.tier] } }, [
    el('div.card-top', null, [el('div.icon', { text: '🛡️', style: { color: g.color } }), el('div.card-title', null, [el('b', { text: g.name }), el('small', { text: 'Rüstung · ' + (g.unique ? 'Einzigartig' : TIER_NAMES[g.tier]) })])]),
    el('ul.lines', null, [el('li.good', { text: `+${g.armor} Panzerung` }), g.hp ? el('li.good', { text: `+${g.hp} LP` }) : null, el('li', { text: `${g.slots.length} Verzauberungs-Fassung${g.slots.length > 1 ? 'en' : ''}` })]),
    g.slots.some((s) => s.fixed) ? el('ul.lines', null, g.slots.filter((s) => s.fixed).map((s) => el('li.ench', { text: `${ENCHANTS[s.chosen].name} ${'I'.repeat(s.level)}` }))) : null,
    g.flavor ? el('p.desc.flavor', { text: g.flavor }) : null,
    opts.foot || null,
  ]);
}

export function offerCard(o, opts) {
  if (o.kind === 'weapon') return weaponCard(WEAPONS[o.id], opts);
  if (o.kind === 'item') return itemCard(ITEMS[o.id], opts);
  return artifactCard(ARTIFACTS[o.id], opts);
}

/** Eine Verzauberungs-Fassung: Wahl aus drei oder Stufe erhöhen. */
export function enchSlot(slot, i, ctx) {
  if (!slot.chosen) {
    if (!slot.options) return el('button.ench-slot.empty', { type: 'button', onClick: () => ctx.cmd({ t: 'opts', target: ctx.target, uid: ctx.uid, slot: i }) }, [el('span', { text: '◇' }), el('small', { text: 'Fassung öffnen' })]);
    return el('div.ench-choose', null, [
      el('small', { text: `Wähle (kostet ${enchCost(0)} Punkt):` }),
      ...slot.options.map((id, k) => el('button.ench-opt', { type: 'button', style: { '--ec': ENCHANTS[id].color }, disabled: ctx.points < enchCost(0), onClick: () => ctx.cmd({ t: 'ench', target: ctx.target, uid: ctx.uid, slot: i, pick: k }) }, [
        el('b', { text: ENCHANTS[id].name }), el('span', { text: enchDesc(id, 1) }),
      ])),
    ]);
  }
  const e = ENCHANTS[slot.chosen];
  const max = slot.level >= 3 || slot.fixed;
  return el('div.ench-slot.set', { style: { '--ec': e.color } }, [
    el('div', null, [el('b', { text: `${e.name} ${'I'.repeat(slot.level)}` }), el('span', { text: enchDesc(slot.chosen, slot.level) })]),
    max ? el('small.max', { text: slot.fixed ? 'fest' : 'max.' }) : el('button.btn.small', { type: 'button', disabled: ctx.points < enchCost(slot.level), onClick: () => ctx.cmd({ t: 'ench', target: ctx.target, uid: ctx.uid, slot: i }) }, `+ (${enchCost(slot.level)})`),
  ]);
}

export { upgradeOf };
