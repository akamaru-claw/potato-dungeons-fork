// Lager zwischen den Wellen: Stufenaufstieg, Fundstücke, Laden,
// Ausrüstung (Verschmelzen, Verkaufen, Verzaubern) und Werte.
// Funktioniert gleich für Solo und Mehrspieler über ctrl.cmd()/ctrl.priv().

import { el, clear, btn, showLayer, hideLayer } from './dom.js';
import { offerCard, weaponCard, armorCard, artifactCard, itemCard, enchSlot, weaponIcon, artIcon, upgradeOf } from './cards.js';
import { WEAPONS, CLASSES, TIER_COLORS } from '../data/weapons.js';
import { ITEMS, STAT_LABELS, FLAT_STATS, INVERTED_STATS } from '../data/items.js';
import { ARTIFACTS } from '../data/artifacts.js';
import { LEVEL_CARDS } from '../data/characters.js';
import { sfx } from '../core/audio.js';

const CARDS = Object.fromEntries(LEVEL_CARDS.map((c) => [c.id, c]));
let tab = 'shop';
let lastPv = -1;
let sel = null; // ausgewählte Waffe (uid)

export function renderCamp(ctrl, force = false) {
  const P = ctrl.priv();
  if (!P) return;
  if (!force && P.priv === lastPv && !ctrl.dirty) return;
  lastPv = P.priv; ctrl.dirty = false;
  const root = el('div.camp');

  // Kopf
  const head = el('div.camp-head', null, [
    el('div', null, [el('h2', { text: `Lager · nach Welle ${ctrl.wave()}` }), el('small', { text: `Nächste: Welle ${ctrl.wave() + 1} von ${ctrl.maxWaves()}${ctrl.wave() + 1 >= ctrl.maxWaves() ? ' — BOSS' : (ctrl.wave() + 1) % 5 === 0 ? ' — Anführer' : ''}` })]),
    el('div.wallet', null, [el('span.kn', { text: `🥔 ${P.knollen}` }), el('span.ep', { text: `✦ ${P.enchPoints}`, title: 'Verzauberungspunkte' }), ctrl.mp ? el('span.timer', { id: 'campTimer', text: '' }) : null]),
  ]);
  root.appendChild(head);

  const tabs = el('div.tabs', null, [['shop', 'Laden'], ['gear', 'Ausrüstung'], ['stats', 'Werte']].map(([id, label]) =>
    el('button.tab' + (tab === id ? '.on' : ''), { type: 'button', onClick: () => { tab = id; renderCamp(ctrl, true); } }, label)));
  root.appendChild(tabs);
  const body = el('div.camp-body');
  root.appendChild(body);
  if (tab === 'shop') shopTab(body, P, ctrl);
  else if (tab === 'gear') gearTab(body, P, ctrl);
  else statsTab(body, P);

  // Fuß: Bereit
  const others = ctrl.others ? ctrl.others() : [];
  const readyN = others.filter((o) => o.ready).length;
  const foot = el('div.camp-foot', null, [
    ctrl.mp ? el('div.ready-list', null, others.map((o) => el('span.rp' + (o.ready ? '.ok' : ''), { text: (o.ready ? '✔ ' : '… ') + o.name }))) : null,
    btn(P.ready ? (ctrl.mp ? `Warte auf andere (${readyN}/${others.length})` : 'Los!') : `Weiter zu Welle ${ctrl.wave() + 1} ▶`, () => ctrl.cmd({ t: 'ready', v: !P.ready }), 'big go' + (P.ready ? ' waiting' : '')),
  ]);
  root.appendChild(foot);
  showLayer('camp', root);

  // Modale Fenster: Stufenaufstieg zuerst, dann Fundstücke
  if (P.levelChoices) levelModal(P, ctrl);
  else if (P.gear) gearModal(P, ctrl);
  else hideLayer('modal');
}

function shopTab(body, P, ctrl) {
  const grid = el('div.grid.shop');
  P.shop.forEach((o, i) => {
    const afford = P.knollen >= o.price;
    let note = null;
    if (o.kind === 'weapon') {
      const full = P.weapons.length >= P.weaponSlots;
      const twin = P.weapons.some((w) => w.id === o.id) && upgradeOf(WEAPONS[o.id]);
      if (full && !twin) note = 'Alle Waffenplätze belegt';
      else if (twin) note = 'Verschmilzt beim Kauf mit deiner gleichen Waffe';
    }
    const foot = el('div.offer-foot', null, [
      el('button.lock' + (o.locked ? '.on' : ''), { type: 'button', title: 'Für die nächste Runde festhalten', onClick: () => ctrl.cmd({ t: 'lock', i }) }, o.locked ? '🔒' : '🔓'),
      o.sold ? el('span.sold', { text: 'Gekauft' }) : el('button.btn.buy' + (afford ? '' : '.disabled'), { type: 'button', onClick: () => { if (!afford) { sfx('error'); return; } ctrl.cmd({ t: 'buy', i }); } }, `🥔 ${o.price}`),
    ]);
    const card = offerCard(o, { foot: el('div', null, [note ? el('small.note', { text: note }) : null, foot]) });
    if (o.sold) card.classList.add('sold');
    grid.appendChild(card);
  });
  body.appendChild(grid);
  body.appendChild(el('div.row.center', null, [btn(`🎲 Neu würfeln (🥔 ${P.rerollCost})`, () => ctrl.cmd({ t: 'reroll' }), P.knollen >= P.rerollCost ? '' : 'disabled')]));
  // Kurzüberblick Waffen
  body.appendChild(el('h3', { text: `Deine Waffen (${P.weapons.length}/${P.weaponSlots})` }));
  body.appendChild(el('div.mini-row', null, P.weapons.map((w) => { const d = WEAPONS[w.id]; return el('span.mini', { style: { '--tc': TIER_COLORS[d.tier] }, title: d.name }, [weaponIcon(d), el('small', { text: d.name })]); })));
}

function gearTab(body, P, ctrl) {
  // Waffen
  body.appendChild(el('h3', { text: `Waffen (${P.weapons.length}/${P.weaponSlots})` }));
  const wl = el('div.grid.weapons');
  for (const w of P.weapons) {
    const d = WEAPONS[w.id];
    const twins = P.weapons.filter((x) => x.id === w.id && x.uid !== w.uid);
    const up = upgradeOf(d);
    const actions = el('div.offer-foot', null, [
      twins.length && up ? btn(`⬆ Verschmelzen → ${up.name}`, () => ctrl.cmd({ t: 'merge', a: w.uid, b: twins[0].uid }), 'small gold') : null,
      P.weapons.length > 1 ? btn('Verkaufen', () => { if (confirm(`${d.name} verkaufen?`)) ctrl.cmd({ t: 'sellw', uid: w.uid }); }, 'small ghost') : null,
    ]);
    const card = weaponCard(d, { compact: true, foot: el('div', null, [
      el('div.ench-list', null, w.slots.map((s, i) => enchSlot(s, i, { cmd: ctrl.cmd, target: 'w', uid: w.uid, points: P.enchPoints }))),
      el('small.note', { text: `${w.kills} Abschüsse · ${w.damage} Schaden` }),
      actions,
    ]) });
    wl.appendChild(card);
  }
  body.appendChild(wl);
  // Rüstung
  body.appendChild(el('h3', { text: 'Rüstung' }));
  if (P.armor) {
    body.appendChild(armorCard(P.armor, { foot: el('div.ench-list', null, P.armor.slots.map((s, i) => enchSlot(s, i, { cmd: ctrl.cmd, target: 'a', uid: P.armor.uid, points: P.enchPoints }))) }));
  } else body.appendChild(el('p.muted', { text: 'Noch keine Rüstung. Elite-Gegner, Bosse und Truhen lassen welche fallen.' }));
  // Artefakte
  body.appendChild(el('h3', { text: `Artefakte (${P.artifacts.length}/${P.artifactSlots})` }));
  body.appendChild(el('div.grid', null, P.artifacts.map((a) => artifactCard(ARTIFACTS[a.id]))));
  // Gegenstände
  if (P.items.length) {
    body.appendChild(el('h3', { text: 'Gegenstände' }));
    body.appendChild(el('div.mini-row', null, P.items.map((it) => { const d = ITEMS[it.id]; return el('span.mini', { style: { '--tc': TIER_COLORS[d.tier] }, title: d.desc }, [d.icon, el('small', { text: `${d.name}${it.count > 1 ? ' ×' + it.count : ''}` })]); })));
  }
}

function fmtStat(k, v) {
  if (FLAT_STATS.has(k)) return (Math.round(v * 10) / 10).toString();
  return `${Math.round(v * 100)}%`;
}

function statsTab(body, P) {
  const s = P.stats;
  const keys = ['maxHp', 'hpRegen', 'lifesteal', 'armor', 'dodge', 'speed', 'dmgAll', 'dmgMelee', 'dmgRanged', 'dmgElem', 'attackSpeed', 'crit', 'critDmg', 'range', 'luck', 'harvesting', 'pickupRange', 'knockback', 'explosionSize', 'engineering', 'dotDuration', 'rollCd', 'artifactCd', 'xpGain', 'thorns'];
  body.appendChild(el('div.statgrid', null, keys.map((k) => {
    const v = k === 'maxHp' ? P.maxHp : s[k] || 0;
    const good = INVERTED_STATS.has(k) ? v < 0 : v > 0;
    return el('div.st' + (v === 0 ? '.zero' : good ? '.good' : '.bad'), null, [el('span', { text: STAT_LABELS[k] || k }), el('b', { text: fmtStat(k, v) })]);
  })));
  body.appendChild(el('h3', { text: 'Klassen-Boni' }));
  body.appendChild(el('div.classes', null, (P.classSteps || []).map((c) => {
    const def = CLASSES[c.cls];
    return el('div.cls', { style: { '--cc': def.color } }, [el('b', { text: `${def.icon} ${def.name} ×${c.count}` }), el('span', { text: c.text || (c.next ? `ab ${c.next.at}: ${c.next.text}` : '') })]);
  })));
  body.appendChild(el('p.muted', { text: `Stufe ${P.level} · ${P.kills} Abschüsse · ${P.dmgDealt} Schaden · Rettungen: ${P.revivesLeft}` }));
}

function levelModal(P, ctrl) {
  const box = el('div.modal-box', null, [
    el('h2', { text: `Stufe ${P.level - P.pendingLevels + 1}!` }),
    el('p.muted', { text: P.pendingLevels > 1 ? `Noch ${P.pendingLevels} Aufstiege zu wählen` : 'Wähle eine Verbesserung' }),
    el('div.grid.cards3', null, P.levelChoices.map((id, i) => {
      const c = CARDS[id];
      return el('button.lvlcard' + (c.tier ? '.t' + c.tier : ''), { type: 'button', onClick: () => { sfx('levelup'); ctrl.cmd({ t: 'card', i }); } }, [
        el('div.icon', { text: c.icon }), el('b', { text: c.name }),
        el('ul.lines', null, Object.entries(c.stats).map(([k, v]) => el('li', { class: (INVERTED_STATS.has(k) ? v < 0 : v > 0) ? 'good' : 'bad', text: `${v > 0 ? '+' : '−'}${fmtStat(k, Math.abs(v))} ${STAT_LABELS[k] || k}` }))),
      ]);
    })),
  ]);
  showLayer('modal', box);
}

function gearModal(P, ctrl) {
  const g = P.gear;
  const box = el('div.modal-box', null, [
    el('h2', { text: 'Rüstung gefunden!' }),
    el('div.compare', null, [
      el('div', null, [el('small', { text: 'Gefunden' }), armorCard(g)]),
      P.armor ? el('div', null, [el('small', { text: 'Getragen' }), armorCard(P.armor)]) : null,
    ]),
    el('div.row.center', null, [btn('Anlegen', () => ctrl.cmd({ t: 'gear', take: true }), 'go'), btn(`Zerlegen (+${4 + g.tier * 8} 🥔)`, () => ctrl.cmd({ t: 'gear', take: false }), 'ghost')]),
  ]);
  showLayer('modal', box);
}

export function campTimer(sec) {
  const n = document.getElementById('campTimer');
  if (n) n.textContent = `⏱ ${Math.max(0, Math.ceil(sec))}s`;
}
export function resetCamp() { lastPv = -1; tab = 'shop'; }
