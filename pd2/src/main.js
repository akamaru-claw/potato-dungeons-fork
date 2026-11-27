// Potato Dungeons 2.0 — Einstieg. Verdrahtet Renderer, Simulation,
// Netzwerk und Oberfläche und betreibt die Hauptschleife.

import { loadSave, save, settings, progress, store, recordRun } from './core/storage.js';
import { initAudio, unlockAudio, sfx, startMusic, stopMusic, setMusicMood, applyAudioSettings, setAudioSuspended } from './core/audio.js';
import { initInput, pollInput, endInputFrame, input, releaseAll } from './core/input.js';
import { QUALITY, detectQuality, AdaptiveRes } from './render/quality.js';
import { Renderer3D } from './render/renderer.js';
import { HERO_LOOK } from './render/heroes.js';
import { createWorld, step, campCommand, rollCdMax } from './sim/world.js';
import { privateView, playerSpeed } from './sim/player.js';
import { updateHazards } from './sim/arena.js';
import { botInput, botCampCommands } from './sim/bot.js';
import { Conn, NetGame, wsUrl } from './net/client.js';
import { el, $, btn, showLayer, hideLayer, hideAll, toast, clear } from './ui/dom.js';
import { buildHud, updateHud, showHud, banner, onPause } from './ui/hud.js';
import { renderCamp, campTimer, resetCamp } from './ui/camp.js';
import { artifactCard, artIcon } from './ui/cards.js';
import { CHARACTERS, CHARACTER_LIST } from './data/characters.js';
import { BIOMES, BIOME_LIST, DIFFICULTIES } from './data/biomes.js';
import { ARTIFACTS, STARTER_ARTIFACTS } from './data/artifacts.js';
import { WEAPONS } from './data/weapons.js';
import { BOSSES } from './data/enemies.js';

const VERSION = '2.0.0';
loadSave();
initAudio();
const st = store();
if (!st.name) { st.name = 'Knolle ' + (100 + Math.floor(Math.random() * 900)); save(); }

// --- Qualität ------------------------------------------------------------------
const det = detectQuality();
let qid = settings().quality === 'auto' ? det.q : settings().quality;
if (!QUALITY[qid]) qid = 'mid';
const params = new URLSearchParams(location.search);
if (params.get('q') && QUALITY[params.get('q')]) qid = params.get('q');
const Q = { ...QUALITY[qid] };

const canvas = $('#view');
let R;
try {
  R = new Renderer3D(canvas, Q, { dmg: $('#dmg'), labels: $('#labels'), hurt: () => flashScreen('rgba(255,40,40,.35)'), flash: (c, a) => flashScreen(c, a) });
} catch (err) {
  $('#boot').innerHTML = '<div class="boot-err"><h2>3D geht hier leider nicht</h2><p>Dein Browser hat WebGL abgeschaltet oder kann es nicht. Probier es in einem aktuellen Chrome, Firefox oder Safari.</p></div>';
  throw err;
}
const adaptive = new AdaptiveRes(Q, (pr) => R.setPixelRatio(pr), () => degradeQuality());
adaptive.enabled = settings().adaptive !== false;
R.setPixelRatio(adaptive.pr);
window.addEventListener('resize', () => R.resize());
window.addEventListener('orientationchange', () => setTimeout(() => R.resize(), 200));
document.addEventListener('visibilitychange', () => { setAudioSuspended(document.hidden); if (document.hidden && mode === 'solo' && W && W.phase === 'wave') pauseGame(true); });

function degradeQuality() {
  if (qid === 'low' || settings().quality !== 'auto') return;
  qid = qid === 'high' ? 'mid' : 'low';
  settings().quality = 'auto';
  st.autoQ = qid; save();
  toast(`Grafik automatisch auf „${QUALITY[qid].label}“ gesenkt, damit es flüssig bleibt.`, 3500);
  // Ab dem nächsten Neuladen; jetzt schon: Bloom/Schatten aus
  if (R.composer) { R.composer = null; }
  if (qid === 'low') { R.renderer.shadowMap.enabled = false; R.sun.castShadow = false; R.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; }); }
}
if (settings().quality === 'auto' && st.autoQ && QUALITY[st.autoQ] && ['low', 'mid', 'high'].indexOf(st.autoQ) < ['low', 'mid', 'high'].indexOf(qid)) {
  // früher gemessene Abstufung beibehalten (wird oben nicht neu gebaut, nur beim nächsten Start)
}

initInput($('#stage'));
buildHud();
onPause(() => { if (mode === 'solo') pauseGame(true); else if (mode === 'mp') pauseMenu(); });

// --- Zustand -------------------------------------------------------------------
let mode = 'boot';     // boot | menu | solo | mp
let W = null;          // Solo-Welt (auch Menü-Hintergrund)
let paused = false;
let conn = null, net = null, room = null, privMP = null;
let lastPhase = '', lastArena = null;
let fpsShow = !!st.showFps;
let simAcc = 0;
const SIM_DT = 1 / 60;

function flashScreen(color, a = 0.35) {
  const f = $('#flash');
  f.style.background = color; f.style.opacity = String(a);
  requestAnimationFrame(() => { f.style.transition = 'opacity .35s'; f.style.opacity = '0'; setTimeout(() => { f.style.transition = ''; }, 380); });
}

// --- Ton für Ereignisse ------------------------------------------------------------
const SND = { swingHeavy: 'heavy', slam: 'heavy', cannon: 'bomb', flame: 'burn', beam: 'laser', crate: 'block', eshoot: 'shoot', bossShoot: 'shoot' };
function soundFor(e, me) {
  switch (e[0]) {
    case 'sfx': {
      const [, key, pitch, gain, x, y, pid] = e;
      if (pid !== -1 && pid !== me.id && Math.random() < 0.5) return; // fremde Waffen leiser/seltener
      const d = me ? Math.hypot(x - me.x, y - me.y) : 0;
      const g = gain * Math.max(0.15, 1 - d / 900) * (pid === me.id || pid === -1 ? 1 : 0.5);
      sfx(SND[key] || key, { pitch: pitch * (key === 'cannon' ? 1.4 : 1), gain: g, pan: me ? Math.max(-0.6, Math.min(0.6, (x - me.x) / 600)) : 0 });
      break;
    }
    case 'hit': if (e[5] === me.id || e[4]) sfx(e[4] ? 'crit' : 'hit', { gain: e[5] === me.id ? 0.7 : 0.3, pitch: 0.9 + Math.random() * 0.2 }); break;
    case 'kill': sfx('kill', { gain: 0.45, pitch: 0.85 + Math.random() * 0.3 }); break;
    case 'phit': if (e[1] === me.id) { sfx('hurt'); if (settings().haptics && navigator.vibrate) try { navigator.vibrate(35); } catch { /* egal */ } } break;
    case 'pick': if (e[1] === me.id) sfx(e[2] === 'knolle' ? 'coin' : e[2] === 'heal' ? 'heal' : 'loot', { gain: 0.5, pitch: 0.9 + Math.random() * 0.25 }); break;
    case 'dodge': if (e[1] === me.id) sfx('dodge'); break;
    case 'roll': if (e[1] === me.id) sfx('roll', { gain: 0.6 }); break;
    case 'boom': sfx('bomb', { gain: 0.7 }); break;
    case 'zap': sfx('zap', { gain: 0.35 }); break;
    case 'down': sfx('death'); break;
    case 'rev': sfx('levelup', { pitch: 1.2 }); break;
    case 'chest': sfx('chest'); break;
    case 'bphase': sfx('bossRoar', { pitch: 1.1 }); break;
    case 'boss': sfx('bossRoar'); break;
    case 'tell': if (e[9]) sfx('ui', { pitch: 0.5, gain: 0.6 }); break;
    case 'art': if (e[1] === me.id) sfx('enchant', { gain: 0.5 }); break;
  }
}

function bannerFor(e, me) {
  switch (e[0]) {
    case 'wave': {
      const n = e[1];
      banner(e[2] ? 'BOSS-KAMPF' : e[3] ? `Welle ${n} — Anführer!` : `Welle ${n}`, e[2] ? 'boss' : '', 2000);
      sfx('waveStart');
      setMusicMood(e[2] ? 'boss' : n >= (W ? W.maxWaves : 10) - 2 ? 'tense' : 'calm', Math.min(0.9, 0.1 + n * 0.05));
      break;
    }
    case 'waveEnd': banner('Welle geschafft!', 'good', 1400); sfx('waveEnd'); break;
    case 'boss': banner((BOSSES[e[2]] || {}).name || 'Boss', 'boss', 2600); break;
    case 'leader': banner('Ein Anführer ist aufgetaucht!', 'warn', 1500); break;
    case 'bphase': banner('Der Boss wird wütend!', 'warn', 1400); break;
    case 'down': if (e[1] === me.id) banner('Du bist umgefallen!', 'bad', 2200); break;
    case 'rev': if (e[1] === me.id) banner('Wiederbelebt!', 'good', 1500); break;
  }
}

// --- Sicht aus der Solo-Welt -------------------------------------------------------
const pviews = new Map();
function soloView(W) {
  const players = [];
  const orbiters = [];
  for (const p of W.players) {
    let v = pviews.get(p.id);
    if (!v) { v = {}; pviews.set(p.id, v); }
    v.id = p.id; v.name = p.name; v.charId = p.charId; v.x = p.x; v.y = p.y; v.facing = p.facing; v.aim = p.aim; v.moving = p.moving; v.rolling = p.rolling;
    v.downed = p.downed; v.out = p.out; v.invis = !!p.buffs.invis; v.invuln = p.invuln; v.hp = p.hp; v.maxHp = p.maxHp; v.reviveProg = p.reviveProg;
    const ids = p.weapons.map((w) => w.def.id).join(',');
    if (v.wk !== ids) { v.wk = ids; v.weapons = p.weapons.map((w) => w.def.id); }
    players.push(v);
    for (const w of p.weapons) if (w.def.pattern === 'orbit' && w.orbN) for (let j = 0; j < w.orbN; j++) { const a = w.orbA + (j / w.orbN) * Math.PI * 2; orbiters.push({ x: p.x + Math.cos(a) * w.orbR, y: p.y + Math.sin(a) * w.orbR, color: w.def.color }); }
  }
  return { players, enemies: W.enemies, projs: W.projs, hprojs: W.hprojs, pickups: W.pickups, fields: W.fields, allies: W.allies, turrets: W.turrets, mines: W.mines, bombs: W.bombs, orbiters, arena: W.arena };
}

function hudFromSolo(p) {
  const boss = W.enemies.find((e) => e.boss);
  return {
    hp: p.hp, maxHp: p.maxHp, xp: p.xp, xpNext: p.xpNext, level: p.level, knollen: Math.floor(p.knollen), wave: W.wave, maxWaves: W.maxWaves, waveTime: W.waveTime,
    arts: p.artifacts.map((a) => [a.id, a.cd, a.def.cd * (1 + p.stats.artifactCd)]), rollCd: p.rollCd, rollMax: rollCdMax(p),
    boss: boss ? { type: boss.type, hp: boss.hp, maxHp: boss.maxHp } : null,
    team: W.players.length > 1 ? W.players.filter((o) => o !== p).map((o) => ({ name: o.name, hp: o.hp, maxHp: o.maxHp, downed: o.downed, out: o.out })) : [],
    downed: p.downed, downText: 'Du bist umgefallen …', fps: fpsShow ? `${Math.round(adaptive.fps)} fps · ${QUALITY[qid].label} · ${(R.pr || 1).toFixed(2)}x` : null,
  };
}

// --- Menü mit lebendigem Hintergrund (Bots kämpfen) -----------------------------------
function startAttract() {
  const chars = ['knolle', 'pommes', 'suess'];
  W = createWorld({ seed: (Math.random() * 1e9) | 0, biomeId: 'keller', difficulty: 0, players: chars.map((c, i) => ({ id: i + 1, name: '', charId: c })), waves: 10 });
  for (const p of W.players) { p.permanentHp = 300; p.levelStats.dmgAll = 1; }
  lastArena = null; lastPhase = '';
  mode = 'menu';
}

function mainMenu() {
  if (mode !== 'menu') { cleanupGame(); startAttract(); }
  showHud(false);
  hideAll();
  const pr = progress();
  const box = el('div.menu', null, [
    el('div.logo', null, [el('h1', null, ['Potato', el('br'), 'Dungeons']), el('span.ver', { text: '2.0' })]),
    el('p.tag', { text: 'Wellen-Roguelike in 3D · allein oder mit bis zu 6 Kartoffeln' }),
    el('div.menu-btns', null, [
      btn('▶ Solo spielen', () => soloSetup(), 'big go'),
      btn('👥 Mehrspieler', () => mpMenu(), 'big'),
      el('div.row', null, [btn('⚙ Einstellungen', () => settingsScreen(mainMenu), 'ghost'), btn('🏆 Fortschritt', () => progressScreen(), 'ghost')]),
    ]),
    el('p.foot', null, [`Läufe ${pr.runs} · Siege ${pr.wins} · beste Welle ${pr.bestWave} · `, el('a', { href: './CREDITS.md', target: '_blank', text: 'Quellen' }), ` · v${VERSION}`]),
  ]);
  showLayer('menu', box);
  startMusic('calm', 110);
  setMusicMood('calm', 0.15);
}

// --- Figuren- und Laufwahl ---------------------------------------------------------------
function heroPicker(cur, onPick) {
  const pr = progress();
  return el('div.heroes', null, CHARACTER_LIST.map((c) => {
    const locked = !pr.unlockedChars.includes(c.id);
    const L = HERO_LOOK[c.id];
    const w = WEAPONS[c.weapon];
    return el('button.hero' + (cur === c.id ? '.on' : '') + (locked ? '.locked' : ''), { type: 'button', style: { '--hc': L.base }, onClick: () => { if (locked) { toast(c.unlock ? 'Freischalten: ' + c.unlock : 'Noch gesperrt'); return; } onPick(c.id); } }, [
      el('div.potato', { style: { '--sx': L.scale[0], '--sy': L.scale[1] } }, [el('i'), el('i')]),
      el('b', { text: c.name }),
      el('small', { text: locked ? '🔒 ' + (c.unlock || '') : c.tagline }),
      !locked ? el('span.hw', { text: w ? w.name : '' }) : null,
    ]);
  }));
}
function heroInfo(id) {
  const c = CHARACTERS[id];
  const stats = Object.entries(c.stats).map(([k, v]) => `${v > 0 ? '+' : '−'}${Math.abs(v) < 1 && k !== 'maxHp' && k !== 'hpRegen' && k !== 'armor' && k !== 'engineering' ? Math.round(Math.abs(v) * 100) + '%' : Math.abs(v)} ${({ maxHp: 'LP', hpRegen: 'Regen', speed: 'Tempo', attackSpeed: 'Angriffstempo', dodge: 'Ausweichen', dmgAll: 'Schaden', crit: 'Crit', critDmg: 'Crit-Schaden', harvesting: 'Ernte', luck: 'Glück', armor: 'Panzerung', lifesteal: 'Lebensraub', dmgElem: 'Elementar', engineering: 'Technik' })[k] || k}`);
  return el('div.hero-info', null, [el('b', { text: c.name }), el('p', { text: c.traitText }), el('small', { text: stats.join(' · ') || 'ausgeglichen' })]);
}
function artifactPicker(cur, onPick) {
  return el('div.artpick', null, STARTER_ARTIFACTS.map((id) => {
    const a = ARTIFACTS[id];
    return el('button.artbtn' + (cur === id ? '.on' : ''), { type: 'button', style: { '--ac': a.color }, onClick: () => onPick(id), title: a.desc }, [el('span', { text: artIcon(a) }), el('small', { text: a.name })]);
  }));
}
function biomePicker(cur, onPick, unlocked) {
  return el('div.biomes', null, BIOME_LIST.map((b) => {
    const locked = !unlocked.includes(b.id);
    return el('button.biome' + (cur === b.id ? '.on' : '') + (locked ? '.locked' : ''), { type: 'button', onClick: () => { if (locked) { toast('Erst das vorige Biom bezwingen.'); return; } onPick(b.id); } }, [el('span', { text: b.icon }), el('b', { text: b.name }), el('small', { text: locked ? '🔒 gesperrt' : b.subtitle })]);
  }));
}

function soloSetup() {
  const pr = progress();
  const s = st.solo || (st.solo = { biome: 'keller', diff: 0, waves: 10 });
  if (!pr.unlockedChars.includes(st.charId)) st.charId = 'knolle';
  const render = () => {
    const box = el('div.setup', null, [
      el('div.setup-head', null, [btn('←', mainMenu, 'ghost back'), el('h2', { text: 'Solo-Lauf' })]),
      el('h3', { text: 'Kartoffel' }), heroPicker(st.charId, (id) => { st.charId = id; save(); render(); }), heroInfo(st.charId),
      el('h3', { text: 'Start-Artefakt' }), artifactPicker(st.artifact, (id) => { st.artifact = id; save(); render(); }),
      el('h3', { text: 'Biom' }), biomePicker(s.biome, (id) => { s.biome = id; save(); render(); }, pr.unlockedBiomes),
      el('div.opts', null, [
        el('label', null, ['Schwierigkeit ', el('select', { onChange: (e) => { s.diff = +e.target.value; save(); } }, DIFFICULTIES.map((d) => el('option', { value: d.id, text: `${d.icon} ${d.name}`, selected: s.diff === d.id ? 'selected' : null })))]),
        el('label', null, ['Länge ', el('select', { onChange: (e) => { s.waves = +e.target.value; save(); } }, [el('option', { value: 10, text: 'Kurz · 10 Wellen', selected: s.waves === 10 ? 'selected' : null }), el('option', { value: 20, text: 'Lang · 20 Wellen', selected: s.waves === 20 ? 'selected' : null })])]),
      ]),
      btn('Los geht’s ▶', () => startSolo(), 'big go'),
    ]);
    showLayer('menu', box);
  };
  render();
}

// --- Solo-Spiel ------------------------------------------------------------------------
function startSolo() {
  unlockAudio();
  cleanupGame();
  const s = st.solo || (st.solo = { biome: 'keller', diff: 0, waves: 10 });
  W = createWorld({ seed: (Math.random() * 2 ** 31) | 0, biomeId: s.biome, difficulty: s.diff, players: [{ id: 1, name: st.name, charId: st.charId, artifact: st.artifact }], waves: s.waves });
  R.selfId = 1;
  mode = 'solo'; paused = false; lastPhase = ''; lastArena = null; resetCamp();
  hideAll(); showHud(true);
  startMusic('calm', 110);
}

function soloCtrl() {
  const p = W.players[0];
  return {
    mp: false, priv: () => privateView(W, p), cmd: (c) => { campCommand(W, p, c); renderCamp(soloCtrl()); },
    wave: () => W.wave, maxWaves: () => W.maxWaves, others: () => [],
  };
}

function pauseGame(v) {
  if (mode !== 'solo') return;
  paused = v;
  if (v) pauseMenu(); else hideLayer('pause');
}
function pauseMenu() {
  releaseAll();
  const box = el('div.panel.pause', null, [
    el('h2', { text: mode === 'mp' ? 'Menü' : 'Pause' }),
    mode === 'mp' ? el('p.muted', { text: `Raum ${conn && conn.room} · das Spiel läuft weiter` }) : null,
    btn('Weiter', () => { hideLayer('pause'); paused = false; }, 'big go'),
    btn('Einstellungen', () => settingsScreen(() => pauseMenu()), ''),
    btn(mode === 'mp' ? 'Raum verlassen' : 'Lauf aufgeben', () => { if (confirm(mode === 'mp' ? 'Den Raum wirklich verlassen?' : 'Lauf wirklich aufgeben?')) { hideLayer('pause'); if (mode === 'mp') leaveMP(); else { W.phase = 'lose'; W.result = { won: false, wave: W.wave, maxWaves: W.maxWaves, biomeId: W.biomeId, difficulty: W.diff.id, kills: W.kills, time: Math.round(W.t), players: [] }; } } }, 'ghost danger'),
  ]);
  showLayer('pause', box);
}

function endScreen(result, mp) {
  showHud(false);
  hideLayer('camp'); hideLayer('modal');
  stopMusic();
  const me = (result.players || []).find((p) => p.id === (mp ? conn.id : 1)) || {};
  const fresh = recordRun({ ...result, kills: me.kills || result.kills }, BIOMES);
  sfx(result.won ? 'legendary' : 'death');
  const box = el('div.panel.end' + (result.won ? '.won' : ''), null, [
    el('h2', { text: result.won ? 'Sieg!' : 'Erledigt …' }),
    el('p', { text: result.won ? `${BIOMES[result.biomeId].name} ist befreit.` : `Bis Welle ${result.wave} von ${result.maxWaves} geschafft.` }),
    el('table.sum', null, [el('tr', null, ['Kartoffel', 'Stufe', 'Abschüsse', 'Schaden'].map((h) => el('th', { text: h })))].concat((result.players || []).map((p) => el('tr', null, [el('td', { text: `${CHARACTERS[p.charId] ? CHARACTERS[p.charId].icon : '🥔'} ${p.name}` }), el('td', { text: p.level }), el('td', { text: p.kills }), el('td', { text: p.dmg })])))),
    fresh.length ? el('div.unlocks', null, fresh.map((f) => el('div.unlock', { text: f.kind === 'char' ? `Neue Kartoffel: ${CHARACTERS[f.id].name} ${CHARACTERS[f.id].icon}` : `Neues Biom: ${BIOMES[f.id].name} ${BIOMES[f.id].icon}` }))) : null,
    el('div.row.center', null, mp ? [btn('Zur Lobby', () => { hideLayer('end'); lobbyScreen(); }, 'go')] : [btn('Nochmal', () => { hideLayer('end'); startSolo(); }, 'go'), btn('Menü', () => { hideLayer('end'); mainMenu(); }, 'ghost')]),
  ]);
  showLayer('end', box);
}

// --- Mehrspieler ---------------------------------------------------------------------------
async function ensureConn() {
  if (conn && conn.ws && conn.ws.readyState === 1) return conn;
  conn = new Conn(wsUrl());
  conn.on('room', (m) => { room = m; if (mode !== 'mp' || !net) lobbyScreen(); else updateLobbyInfo(); });
  conn.on('err', (m) => toast(m.msg, 3000, 'bad'));
  conn.on('start', (m) => startMP(m));
  conn.on('snap', (ab) => { if (net) net.onSnap(ab); });
  conn.on('priv', (m) => { privMP = m.d; });
  conn.on('end', (m) => { if (net) { const res = m.result; net = null; mode = 'menu'; startAttract(); endScreen(res, true); } });
  conn.on('kicked', () => { toast('Du wurdest aus dem Raum entfernt.'); conn.closedByUser = true; mainMenu(); });
  conn.on('reconnecting', () => { $('#netwarn').hidden = false; });
  conn.on('welcome', (m) => { $('#netwarn').hidden = true; if (m.resumed) toast('Wieder verbunden ✔'); history.replaceState(null, '', '?r=' + m.code); });
  conn.on('lost', () => { $('#netwarn').hidden = true; toast('Verbindung verloren.', 3000, 'bad'); leaveMP(); });
  await conn.open();
  return conn;
}

function mpMenu(prefill = '') {
  const codeIn = el('input.code', { maxlength: 4, placeholder: 'CODE', value: prefill, autocapitalize: 'characters', autocomplete: 'off' });
  const nameIn = el('input', { maxlength: 16, value: st.name, onInput: (e) => { st.name = e.target.value; save(); } });
  const box = el('div.setup', null, [
    el('div.setup-head', null, [btn('←', mainMenu, 'ghost back'), el('h2', { text: 'Mehrspieler' })]),
    el('label.field', null, ['Dein Name', nameIn]),
    el('div.mp-choice', null, [
      el('div.panel', null, [el('h3', { text: 'Neuen Raum öffnen' }), el('p.muted', { text: 'Du bist der Gastgeber und lädst bis zu 5 Freunde per Link oder QR-Code ein.' }), btn('Raum erstellen', async () => {
        try { await ensureConn(); conn.send({ t: 'create', name: st.name, charId: st.charId, artifact: st.artifact, cfg: st.mpCfg || { biome: 'keller', diff: 0, waves: 10 } }); } catch (e) { toast('Mehrspieler-Server nicht erreichbar. Solo geht trotzdem.', 3500, 'bad'); }
      }, 'go big')]),
      el('div.panel', null, [el('h3', { text: 'Einem Raum beitreten' }), codeIn, btn('Beitreten', () => joinRoom(codeIn.value), 'big')]),
    ]),
  ]);
  showLayer('menu', box);
  if (prefill) setTimeout(() => joinRoom(prefill), 50);
}

async function joinRoom(code) {
  code = String(code || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  if (code.length !== 4) { toast('Der Code hat 4 Buchstaben.'); return; }
  try {
    await ensureConn();
    let token = null; try { token = sessionStorage.getItem('pd2.tok.' + code); } catch { /* egal */ }
    conn.send({ t: 'join', code, token, name: st.name, charId: st.charId, artifact: st.artifact });
  } catch { toast('Mehrspieler-Server nicht erreichbar.', 3500, 'bad'); }
}

function inviteLink() { return `${location.origin}/?r=${room.code}`; }

function lobbyScreen() {
  if (!room) return;
  if (mode === 'mp' && net) return;
  const meM = room.players.find((p) => p.id === conn.id) || {};
  const host = room.host === conn.id;
  const qr = el('div.qr');
  try { const q = window.qrcode(0, 'M'); q.addData(inviteLink()); q.make(); qr.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch { /* ohne QR */ }
  const pr = progress();
  const cfg = room.cfg;
  const box = el('div.setup.lobby', null, [
    el('div.setup-head', null, [btn('←', () => { if (confirm('Raum verlassen?')) leaveMP(); }, 'ghost back'), el('h2', { text: 'Lobby' })]),
    el('div.lobby-top', null, [
      el('div.codebox', null, [el('small', { text: 'Raum-Code' }), el('b.code', { text: room.code }),
        el('div.row', null, [btn('🔗 Link kopieren', () => { navigator.clipboard && navigator.clipboard.writeText(inviteLink()).then(() => toast('Link kopiert')); }, 'small'), navigator.share ? btn('📤 Teilen', () => navigator.share({ title: 'Potato Dungeons', text: `Komm in meinen Raum ${room.code}!`, url: inviteLink() }).catch(() => {}), 'small') : null])]),
      qr,
    ]),
    el('h3', { text: `Kartoffeln (${room.players.length}/6)` }),
    el('div.plist', null, room.players.map((p) => el('div.pl' + (p.ready ? '.ready' : '') + (p.connected ? '' : '.off'), { style: { '--hc': (HERO_LOOK[p.charId] || HERO_LOOK.knolle).base } }, [
      el('span.dot'), el('b', { text: p.name + (p.id === room.host ? ' 👑' : '') + (p.id === conn.id ? ' (du)' : '') }),
      el('small', { text: `${CHARACTERS[p.charId].name} · ${ARTIFACTS[p.artifact] ? ARTIFACTS[p.artifact].name : ''}` }),
      el('span.st', { text: p.id === room.host ? 'Gastgeber' : p.ready ? 'bereit' : 'wählt …' }),
      host && p.id !== conn.id ? btn('✕', () => conn.send({ t: 'kick', id: p.id }), 'small ghost') : null,
    ]))),
    el('h3', { text: 'Deine Kartoffel' }),
    heroPicker(meM.charId, (id) => { st.charId = id; save(); conn.send({ t: 'lobby', charId: id }); }),
    artifactPicker(meM.artifact, (id) => { st.artifact = id; save(); conn.send({ t: 'lobby', artifact: id }); }),
    el('h3', { text: 'Lauf' }),
    host ? el('div', null, [
      biomePicker(cfg.biome, (id) => conn.send({ t: 'cfg', cfg: { biome: id } }), pr.unlockedBiomes),
      el('div.opts', null, [
        el('label', null, ['Schwierigkeit ', el('select', { onChange: (e) => conn.send({ t: 'cfg', cfg: { diff: +e.target.value } }) }, DIFFICULTIES.map((d) => el('option', { value: d.id, text: `${d.icon} ${d.name}`, selected: cfg.diff === d.id ? 'selected' : null })))]),
        el('label', null, ['Länge ', el('select', { onChange: (e) => conn.send({ t: 'cfg', cfg: { waves: +e.target.value } }) }, [el('option', { value: 10, text: 'Kurz · 10 Wellen', selected: cfg.waves === 10 ? 'selected' : null }), el('option', { value: 20, text: 'Lang · 20 Wellen', selected: cfg.waves === 20 ? 'selected' : null })])]),
      ]),
    ]) : el('p.cfgline', { text: `${BIOMES[cfg.biome].icon} ${BIOMES[cfg.biome].name} · ${DIFFICULTIES[cfg.diff].name} · ${cfg.waves} Wellen` }),
    host
      ? btn(room.players.every((p) => p.ready || p.id === room.host) ? 'Lauf starten ▶' : 'Warte, bis alle bereit sind …', () => { st.mpCfg = cfg; save(); conn.send({ t: 'start' }); }, 'big go' + (room.players.every((p) => p.ready || p.id === room.host) ? '' : ' disabled'))
      : btn(meM.ready ? 'Bereit ✔ (zurücknehmen)' : 'Ich bin bereit', () => conn.send({ t: 'lobby', ready: !meM.ready }), 'big ' + (meM.ready ? 'waiting' : 'go')),
  ]);
  mode = mode === 'mp' ? 'mp' : mode;
  showLayer('menu', box);
}
function updateLobbyInfo() { /* im Spiel: Bereit-Status steckt im Schnappschuss */ }

function startMP(m) {
  unlockAudio();
  hideAll();
  if (mode === 'solo' || mode === 'menu') cleanupGame();
  net = new NetGame(conn, m);
  R.selfId = conn.id;
  mode = 'mp'; privMP = null; lastPhase = ''; lastArena = null; resetCamp();
  showHud(true);
  startMusic('calm', 110);
  if (!m.resumed) banner('Los geht’s!', 'good', 1200);
}

function leaveMP() {
  if (conn) { conn.close(); conn = null; }
  net = null; room = null;
  history.replaceState(null, '', location.pathname);
  mainMenu();
}

function mpCtrl() {
  return {
    mp: true, priv: () => privMP, cmd: (c) => conn.send({ t: 'cmd', c }),
    wave: () => (net && net.latest ? net.latest.head.w : 0), maxWaves: () => (net && net.latest ? net.latest.head.mw : 10),
    others: () => (net && net.latest ? net.latest.head.pl.filter((r) => r[5] & 64).map((r) => ({ name: (net.pw.get(r[0]) || {}).name || '?', ready: !!(r[5] & 128) })) : []),
  };
}

function cleanupGame() {
  W = null; paused = false;
  R.fx.clear();
  pviews.clear();
  showHud(false);
  hideLayer('camp'); hideLayer('modal'); hideLayer('pause');
}

// --- Einstellungen / Fortschritt -----------------------------------------------------------
function settingsScreen(back) {
  const s = settings();
  const range = (label, key, min, max, stepv) => el('label.field', null, [label, el('input', { type: 'range', min, max, step: stepv, value: s[key], onInput: (e) => { s[key] = +e.target.value; save(); applyAudioSettings(); } })]);
  const check = (label, key, fn) => el('label.check', null, [el('input', { type: 'checkbox', checked: !!s[key], onChange: (e) => { s[key] = e.target.checked; save(); fn && fn(); } }), label]);
  const box = el('div.setup', null, [
    el('div.setup-head', null, [btn('←', back, 'ghost back'), el('h2', { text: 'Einstellungen' })]),
    el('label.field', null, ['Grafik', el('select', { onChange: (e) => { s.quality = e.target.value; st.autoQ = null; save(); if (confirm('Die Grafik wird nach einem Neuladen umgestellt. Jetzt neu laden?')) location.reload(); } }, [
      ['auto', `Automatisch (erkannt: ${QUALITY[det.q].label})`], ['low', 'Niedrig – für ältere Handys'], ['mid', 'Mittel'], ['high', 'Hoch – Schatten, Bloom, 1K-Texturen'],
    ].map(([v, t]) => el('option', { value: v, text: t, selected: s.quality === v ? 'selected' : null })))]),
    el('p.muted', { text: `Jetzt aktiv: ${QUALITY[qid].label} · GPU: ${det.gpu || '?'}` }),
    check('Auflösung automatisch anpassen (empfohlen)', 'adaptive', () => { adaptive.enabled = s.adaptive; }),
    range('Effekte & Geräusche', 'sfx', 0, 1, 0.05),
    range('Musik', 'music', 0, 1, 0.05),
    range('Bildschirmwackeln', 'shake', 0, 1.5, 0.1),
    check('Vibration', 'haptics'),
    el('label.field', null, ['Stick-Seite (Querformat)', el('select', { onChange: (e) => { s.stickSide = e.target.value; save(); } }, [['left', 'Links'], ['right', 'Rechts']].map(([v, t]) => el('option', { value: v, text: t, selected: s.stickSide === v ? 'selected' : null })))]),
    el('label.check', null, [el('input', { type: 'checkbox', checked: fpsShow, onChange: (e) => { fpsShow = e.target.checked; st.showFps = fpsShow; save(); } }), 'Bildrate anzeigen']),
  ]);
  showLayer('menu', box);
}

function progressScreen() {
  const pr = progress();
  const box = el('div.setup', null, [
    el('div.setup-head', null, [btn('←', mainMenu, 'ghost back'), el('h2', { text: 'Fortschritt' })]),
    el('div.statgrid', null, [['Läufe', pr.runs], ['Siege', pr.wins], ['Mehrspieler-Läufe', pr.mpRuns], ['Abschüsse', pr.kills], ['Beste Welle', pr.bestWave], ['Spielzeit', Math.round(pr.playtime / 60) + ' min']].map(([k, v]) => el('div.st', null, [el('span', { text: k }), el('b', { text: String(v) })]))),
    el('h3', { text: 'Kartoffeln' }),
    el('div.unlist', null, CHARACTER_LIST.map((c) => el('div' + (pr.unlockedChars.includes(c.id) ? '.ok' : '.no'), null, [el('b', { text: `${c.icon} ${c.name}` }), el('small', { text: pr.unlockedChars.includes(c.id) ? c.traitText : '🔒 ' + (c.unlock || 'Schaffe 10 Wellen / 400 Abschüsse / 3 Läufe / einen Mehrspieler-Lauf') })]))),
    el('h3', { text: 'Biome' }),
    el('div.unlist', null, BIOME_LIST.map((b) => el('div' + (pr.unlockedBiomes.includes(b.id) ? '.ok' : '.no'), null, [el('b', { text: `${b.icon} ${b.name}` }), el('small', { text: pr.bossesKilled.includes(b.id) ? 'Boss besiegt ✔' : b.subtitle })]))),
  ]);
  showLayer('menu', box);
}

// --- Hauptschleife ---------------------------------------------------------------------
let lastT = performance.now();
let hitstop = 0;
const botIn = [];

function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = (now - lastT) / 1000;
  let dt = Math.min(0.1, rawDt);
  lastT = now;
  adaptive.tick(Math.min(1, rawDt));
  frameStats(rawDt);
  pollInput();
  if (input.pause) { if (mode === 'solo' && !paused && W && W.phase !== 'camp') pauseGame(true); else if (mode === 'mp') pauseMenu(); }
  if (R.hitstop) { hitstop = Math.max(hitstop, R.hitstop); R.hitstop = 0; }
  let simDt = dt;
  if (hitstop > 0) { hitstop -= dt; simDt = dt * 0.08; }
  R.shakeMul = settings().shake;

  try {
    if (mode === 'menu' || mode === 'solo') runSolo(dt, simDt);
    else if (mode === 'mp') runMP(dt, simDt);
  } catch (err) {
    console.error(err);
    if (!frame.errShown) { frame.errShown = true; toast('Fehler: ' + err.message, 5000, 'bad'); }
  }
  endInputFrame();
}

// Bildzeiten für Tests (FPS, Ausreißer)
const FS = { n: 0, sum: 0, worst: 0, hist: [] };
function frameStats(d) { FS.n++; FS.sum += d; if (d > FS.worst) FS.worst = d; FS.hist.push(d); if (FS.hist.length > 600) FS.hist.shift(); }

function runSolo(dt, simDt) {
  if (!W) return;
  const menu = mode === 'menu';
  const p = W.players[0];
  if (!paused) {
    if (W.phase === 'wave') {
      simAcc += simDt;
      let steps = 0;
      while (simAcc >= SIM_DT && steps < 6) {
        simAcc -= SIM_DT; steps++;
        if (menu) {
          // Bots spielen im Hintergrund
          W.players.forEach((pl, i) => {
            const b = botInput(W, pl, botIn[i] || (botIn[i] = { mx: 0, my: 0, roll: false, art: [false, false, false, false] }));
            pl.inputQ.push({ s: W.tick, x: b.mx, y: b.my, dt: SIM_DT, r: pl.seen.roll + (b.roll ? 1 : 0), a: pl.seen.art.map((c, k) => c + (b.art[k] ? 1 : 0)) });
          });
          step(W, SIM_DT);
        } else {
          step(W, SIM_DT, { mx: input.mx, my: input.my, roll: input.roll, art: input.art });
          input.roll = false; input.art.fill(false);
        }
      }
      if (steps === 6) simAcc = 0;
    } else if (W.phase === 'camp') {
      if (menu) { for (const pl of W.players) for (const c of botCampCommands(W, pl)) campCommand(W, pl, c); }
      step(W, SIM_DT);
    }
  }
  // Arena gewechselt?
  if (W.arena !== lastArena) { lastArena = W.arena; R.setArena(W.arena, W.biomeId); }
  const view = soloView(W);
  if (W.ev.length) {
    R.handleEvents(W.ev, view);
    if (!menu) for (const e of W.ev) { soundFor(e, p); bannerFor(e, p); }
    W.ev.length = 0;
  }
  const focus = menu ? W.players[0] : p;
  R.frame(view, hitstop > 0 ? dt * 0.15 : dt, { x: focus.x, y: focus.y, lookX: focus.moving ? Math.cos(focus.facing) : 0, lookY: focus.moving ? Math.sin(focus.facing) : 0 });
  if (menu) {
    if (W.phase === 'win' || W.phase === 'lose') startAttract();
    return;
  }
  // Phasen
  if (W.phase !== lastPhase) {
    const prev = lastPhase; lastPhase = W.phase;
    if (W.phase === 'camp') { releaseAll(); input.enabled = false; resetCamp(); renderCamp(soloCtrl(), true); }
    if (W.phase === 'wave') { input.enabled = true; hideLayer('camp'); hideLayer('modal'); }
    if ((W.phase === 'win' || W.phase === 'lose') && prev !== '') { input.enabled = true; const res = W.result; setTimeout(() => endScreen(res, false), W.phase === 'win' ? 1200 : 900); mode = 'menu'; startAttract(); return; }
  }
  if (W.phase === 'camp') renderCamp(soloCtrl());
  updateHud(hudFromSolo(p));
}

function runMP(dt, simDt) {
  if (!net) return;
  const me = net.me;
  const alive = me && net.latest && !(net.latest.head.pl.find((r) => r[0] === conn.id)?.[5] & 12);
  const phase = net.latest ? net.latest.head.ph : 'wave';
  input.enabled = phase === 'wave';
  net.input(input, dt, alive && phase === 'wave');
  const v = net.view(dt);
  if (!v) return;
  if (net.newArena) { net.newArena = false; R.setArena(net.arena, net.cfg.biome); }
  updateHazards(net.arena, v.simT);
  const selfP = v.view.players.find((p) => p.id === conn.id) || v.view.players[0];
  if (v.evs.length) {
    R.handleEvents(v.evs, v.view);
    const mePos = { id: conn.id, x: selfP ? selfP.x : 0, y: selfP ? selfP.y : 0 };
    for (const e of v.evs) { soundFor(e, mePos); bannerFor(e, mePos); }
  }
  // Fokus: eigener Spieler, wenn raus: ein lebender Mitspieler
  let focus = selfP;
  if (selfP && (selfP.out)) focus = v.view.players.find((p) => !p.downed && !p.out) || selfP;
  R.frame(v.view, hitstop > 0 ? dt * 0.15 : dt, focus ? { x: focus.x, y: focus.y, lookX: focus.moving ? Math.cos(focus.facing) : 0, lookY: focus.moving ? Math.sin(focus.facing) : 0 } : null);
  const h = v.head;
  if (h.ph !== lastPhase) {
    lastPhase = h.ph;
    if (h.ph === 'camp') { releaseAll(); resetCamp(); }
    if (h.ph === 'wave') { hideLayer('camp'); hideLayer('modal'); }
  }
  if (h.ph === 'camp' && privMP) { renderCamp(mpCtrl()); campTimer(h.ct); }
  if (me) {
    const sr = h.pl.find((r) => r[0] === conn.id);
    const downed = sr && (sr[5] & 4);
    updateHud({
      hp: me.hp, maxHp: me.mh, xp: me.xp, xpNext: me.xn, level: me.lv, knollen: me.kn, wave: h.w, maxWaves: h.mw, waveTime: h.wt,
      arts: me.ac, rollCd: net.pred.rollCd, rollMax: me.rm,
      boss: h.bh ? { type: h.bh[1], hp: h.bh[2], maxHp: h.bh[3] } : null,
      team: v.view.players.filter((p) => p.id !== conn.id).map((p) => ({ name: p.name, hp: p.hp, maxHp: p.maxHp, downed: p.downed, out: p.out, connected: p.connected })),
      downed: !!downed, downText: sr && (sr[5] & 8) ? 'Du bist raus bis zur nächsten Welle – feuere die anderen an!' : `Umgefallen! Ein Mitspieler muss dich ${sr ? Math.round(sr[8]) : 0}% wiederbeleben – stell dich zu ihm.`,
      fps: fpsShow ? `${Math.round(adaptive.fps)} fps · ${QUALITY[qid].label} · Ping ${Math.round(conn.rtt)} ms` : null,
    });
  }
}

// --- Start -----------------------------------------------------------------------------------
function boot() {
  const b = $('#boot');
  b.classList.add('done');
  setTimeout(() => b.remove(), 600);
  startAttract();
  const code = params.get('r') || (location.pathname.match(/^\/r\/([A-Z]{4})$/i) || [])[1];
  if (code) mpMenu(code.toUpperCase()); else mainMenu();
  window.addEventListener('pointerdown', () => unlockAudio(), { once: true });
}
// Erst alle Shader vorkompilieren (sonst Ruckler beim ersten Gegner), dann los
(async () => {
  const msg = $('#boot p');
  try { await R.warmup((t) => { if (msg) msg.textContent = t; }); } catch (err) { console.warn('warmup', err); }
  if (msg) msg.textContent = 'Fertig!';
  lastT = performance.now();
  requestAnimationFrame(frame);
  setTimeout(boot, 120);
})();

// Service Worker nur auf dem echten Host
if ('serviceWorker' in navigator && window.PD_BUILD && !params.has('nosw')) {
  navigator.serviceWorker.register('/sw.js?b=' + window.PD_BUILD).catch(() => {});
}

// Für Tests aus der Konsole / Puppeteer
window.PD = { FS, get W() { return W; }, get net() { return net; }, get conn() { return conn; }, R, adaptive, Q, qid, det, startSolo, mainMenu, joinRoom, mpMenu, input, get mode() { return mode; } };
