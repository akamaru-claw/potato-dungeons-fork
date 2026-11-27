// Spielstand in localStorage — ein Schlüssel, versioniert, defensiv gelesen.

const KEY = 'potatodungeons.pd2';
const DEFAULTS = () => ({
  version: 1,
  settings: { sfx: 0.7, music: 0.35, haptics: true, shake: 1, quality: 'auto', stickSide: 'left', showDamage: true, adaptive: true },
  progress: {
    runs: 0, wins: 0, kills: 0, bestWave: 0, playtime: 0, totalKnollen: 0,
    unlockedChars: ['knolle', 'pommes', 'suess'], unlockedBiomes: ['keller'], bossesKilled: [], difficultyBeaten: {}, mpRuns: 0,
  },
  name: '', charId: 'knolle', artifact: 'knollenbombe',
});

let data = DEFAULTS();
function merge(t, s) {
  for (const k in s) {
    const v = s[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) { if (!t[k] || typeof t[k] !== 'object') t[k] = {}; merge(t[k], v); }
    else if (v !== undefined) t[k] = v;
  }
  return t;
}
export function loadSave() {
  try { const raw = localStorage.getItem(KEY); if (raw) data = merge(DEFAULTS(), JSON.parse(raw)); } catch { data = DEFAULTS(); }
  return data;
}
export function save() { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* voll/privat */ } }
export const settings = () => data.settings;
export const progress = () => data.progress;
export const store = () => data;

/** So werden Figuren freigeschaltet (muss zu recordRun passen). */
export const UNLOCK_TEXT = {
  chips: 'Erreiche in einem Lauf Welle 10', golden: 'Spiele einen Mehrspieler-Lauf', regenbogen: 'Spiele 3 Läufe',
  frost: '400 Abschüsse insgesamt', schatten: 'Bezwinge den Krautsumpf', stahl: 'Bezwinge die Chips-Fabrik', teufel: 'Bezwinge den Vulkan-Ofen',
};

/** Fortschritt nach einem Lauf verbuchen; liefert neue Freischaltungen. */
export function recordRun(sum, biomes) {
  const pr = data.progress;
  const fresh = [];
  pr.runs++; pr.kills += sum.kills || 0; pr.playtime += sum.time || 0;
  if (sum.players && sum.players.length > 1) pr.mpRuns++;
  if (sum.wave > pr.bestWave) pr.bestWave = sum.wave;
  const unlockChar = (c) => { if (c && !pr.unlockedChars.includes(c)) { pr.unlockedChars.push(c); fresh.push({ kind: 'char', id: c }); } };
  const unlockBiome = (b) => { if (b && !pr.unlockedBiomes.includes(b)) { pr.unlockedBiomes.push(b); fresh.push({ kind: 'biome', id: b }); } };
  if (sum.wave >= 10) unlockChar('chips');
  if (pr.kills >= 400) unlockChar('frost');
  if (pr.runs >= 3) unlockChar('regenbogen');
  if (pr.mpRuns >= 1) unlockChar('golden');
  if (sum.won) {
    pr.wins++;
    const b = biomes[sum.biomeId];
    if (b && b.reward) { unlockBiome(b.reward.biome); unlockChar(b.reward.char); }
    if (!pr.bossesKilled.includes(sum.biomeId)) pr.bossesKilled.push(sum.biomeId);
    pr.difficultyBeaten[sum.biomeId] = Math.max(pr.difficultyBeaten[sum.biomeId] ?? -1, sum.difficulty);
  }
  save();
  return fresh;
}
