// HUD im Spiel: Lebensbalken, Erfahrung, Knollen, Welle/Zeit, Boss,
// Team, Artefakt- und Rollen-Knöpfe mit Abklingzeit.

import { el, $ } from './dom.js';
import { ARTIFACTS } from '../data/artifacts.js';
import { BOSSES } from '../data/enemies.js';
import { artIcon } from './cards.js';
import { press } from '../core/input.js';

let built = false;
const N = {};

export function buildHud() {
  if (built) return;
  built = true;
  const hud = $('#hud');
  hud.innerHTML = `
    <div class="hud-top">
      <div class="bars">
        <div class="bar hp"><i></i><span></span></div>
        <div class="bar xp"><i></i><span></span></div>
        <div class="kn"><b>🥔</b> <span></span></div>
      </div>
      <div class="wave"><b></b><span></span></div>
      <button class="hud-btn pause" type="button" aria-label="Pause">❚❚</button>
    </div>
    <div class="bossbar" hidden><b></b><div class="bar"><i></i></div></div>
    <div class="team"></div>
    <div class="banner"></div>
    <div class="downmsg" hidden></div>
    <div class="hud-actions">
      <div class="arts"></div>
      <button class="hud-btn roll" type="button" aria-label="Rollen"><span>↻</span><i></i></button>
    </div>
    <div class="fps" hidden></div>`;
  N.hp = hud.querySelector('.hp i'); N.hpT = hud.querySelector('.hp span');
  N.xp = hud.querySelector('.xp i'); N.xpT = hud.querySelector('.xp span');
  N.kn = hud.querySelector('.kn span');
  N.wave = hud.querySelector('.wave b'); N.time = hud.querySelector('.wave span');
  N.boss = hud.querySelector('.bossbar'); N.bossName = N.boss.querySelector('b'); N.bossHp = N.boss.querySelector('i');
  N.team = hud.querySelector('.team');
  N.banner = hud.querySelector('.banner');
  N.down = hud.querySelector('.downmsg');
  N.arts = hud.querySelector('.arts');
  N.roll = hud.querySelector('.roll'); N.rollCd = N.roll.querySelector('i');
  N.pause = hud.querySelector('.pause');
  N.fps = hud.querySelector('.fps');
  const fire = (fn) => (e) => { e.preventDefault(); e.stopPropagation(); fn(); };
  N.roll.addEventListener('pointerdown', fire(() => press('roll')));
  N.artBtns = [];
  for (let i = 0; i < 4; i++) {
    const b = el('button.hud-btn.art', { type: 'button', hidden: true }, [el('span'), el('i')]);
    b.addEventListener('pointerdown', fire(() => press('art', i)));
    N.arts.appendChild(b);
    N.artBtns.push(b);
  }
}

export function onPause(fn) { N.pause.onclick = fn; }

let bannerT = 0;
export function banner(text, cls = '', ms = 1800) {
  N.banner.textContent = text;
  N.banner.className = 'banner show ' + cls;
  clearTimeout(bannerT);
  bannerT = setTimeout(() => { N.banner.className = 'banner'; }, ms);
}

const cache = {};
const set = (k, node, v, prop = 'textContent') => { if (cache[k] !== v) { cache[k] = v; node[prop] = v; } };
const setW = (k, node, f) => { const v = Math.round(Math.max(0, Math.min(1, f)) * 1000) / 10 + '%'; if (cache[k] !== v) { cache[k] = v; node.style.width = v; } };

/**
 * s = { hp, maxHp, xp, xpNext, level, knollen, wave, maxWaves, waveTime, phase, arts:[[id,cd,max]], rollCd, rollMax,
 *       boss: {type,hp,maxHp}|null, team:[{name,hp,maxHp,downed,out,connected}], downed, downT, fps }
 */
export function updateHud(s) {
  setW('hp', N.hp, s.hp / Math.max(1, s.maxHp));
  set('hpT', N.hpT, `${Math.max(0, Math.ceil(s.hp))} / ${s.maxHp}`);
  setW('xp', N.xp, s.xp / Math.max(1, s.xpNext));
  set('xpT', N.xpT, `Stufe ${s.level}`);
  set('kn', N.kn, String(s.knollen));
  set('wave', N.wave, s.boss ? 'BOSS' : `Welle ${s.wave}/${s.maxWaves}`);
  set('time', N.time, s.boss ? '' : `${Math.max(0, Math.ceil(s.waveTime))}s`);
  N.time.classList.toggle('hurry', !s.boss && s.waveTime < 6);
  if (s.boss) {
    N.boss.hidden = false;
    set('bn', N.bossName, (BOSSES[s.boss.type] || {}).name || 'Boss');
    setW('bh', N.bossHp, s.boss.hp / Math.max(1, s.boss.maxHp));
  } else N.boss.hidden = true;
  // Artefakte
  for (let i = 0; i < 4; i++) {
    const b = N.artBtns[i], a = s.arts[i];
    if (!a) { b.hidden = true; continue; }
    b.hidden = false;
    const def = ARTIFACTS[a[0]];
    if (b.dataset.id !== a[0]) { b.dataset.id = a[0]; b.querySelector('span').textContent = artIcon(def); b.style.setProperty('--ac', def.color); b.title = def.name; }
    const f = a[1] > 0 ? a[1] / Math.max(0.1, a[2]) : 0;
    b.querySelector('i').style.setProperty('--cd', (f * 360).toFixed(0) + 'deg');
    b.classList.toggle('cool', f > 0);
  }
  const rf = s.rollCd > 0 ? s.rollCd / Math.max(0.1, s.rollMax) : 0;
  N.rollCd.style.setProperty('--cd', (rf * 360).toFixed(0) + 'deg');
  N.roll.classList.toggle('cool', rf > 0);
  // Team
  const tk = s.team.map((t) => `${t.name}|${Math.round(t.hp)}|${t.downed}|${t.out}|${t.connected}`).join(';');
  if (cache.team !== tk) {
    cache.team = tk;
    N.team.innerHTML = '';
    for (const t of s.team) N.team.appendChild(el('div.tm' + (t.downed ? '.down' : '') + (t.out ? '.out' : '') + (t.connected === false ? '.off' : ''), null, [el('span', { text: t.name }), el('div.bar', null, [el('i', { style: { width: Math.round(100 * Math.max(0, t.hp) / Math.max(1, t.maxHp)) + '%' } })])]));
  }
  if (s.downed) { N.down.hidden = false; set('down', N.down, s.downText); } else N.down.hidden = true;
  if (s.fps != null) { N.fps.hidden = false; set('fps', N.fps, s.fps); } else N.fps.hidden = true;
}

export function showHud(v) { $('#hud').classList.toggle('show', v); }
