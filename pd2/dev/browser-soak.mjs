// Browser-Dauertest: ein kompletter kurzer Lauf (10 Wellen inkl. Boss) im
// echten Renderer, Wellen werden beschleunigt. Prüft Speicher und Fehler.
//   node dev/browser-soak.mjs http://localhost:3177/ [biom]
import puppeteer from 'puppeteer-core';
const url = process.argv[2] || 'http://localhost:3177/';
const biome = process.argv[3] || 'ofen';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--use-angle=gl', '--use-gl=angle', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const p = await b.newPage();
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await p.setViewport({ width: 900, height: 600 });
await p.goto(url + '?q=mid', { waitUntil: 'load' });
await p.waitForFunction(() => window.PD && window.PD.mode === 'menu', { timeout: 90000 });
await p.evaluate((bi) => { const k = 'potatodungeons.pd2'; const d = JSON.parse(localStorage.getItem(k) || '{}'); d.solo = { biome: bi, diff: 0, waves: 10 }; localStorage.setItem(k, JSON.stringify(d)); }, biome);
await p.reload({ waitUntil: 'load' });
await p.waitForFunction(() => window.PD && window.PD.mode === 'menu', { timeout: 90000 });
await p.evaluate(() => window.PD.startSolo());
const rows = [];
const t0 = Date.now();
let lastWave = 0;
while (Date.now() - t0 < +(process.env.SOAK_MS || 420000)) {
  await new Promise((r) => setTimeout(r, 1500));
  const s = await p.evaluate(() => {
    const W = window.PD.W, R = window.PD.R;
    if (!W) return { done: true };
    const pl = W.players[0];
    pl.permanentHp = 3000; if (pl.hp < 1000) { pl.hp = 3000; } pl.levelStats.dmgAll = 4;
    if (W.phase === 'camp') { pl.levelChoices = null; pl.pendingLevels = 0; pl.gearQueue.length = 0; pl.ready = true; }
    if (W.phase === 'wave' && !W.isBoss && W.t - (W._st || 0) > 6 && W.waveTime > 0.5) W.waveTime = 0.4;
    if (W.phase === 'wave' && !W._st) W._st = W.t;
    return { wave: W.wave, phase: W.phase, enemies: W.enemies.length, geos: R.renderer.info.memory.geometries, texs: R.renderer.info.memory.textures, progs: R.renderer.info.programs.length, heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : 0, fps: Math.round(window.PD.adaptive.fps), mode: window.PD.mode };
  });
  if (s.done || s.mode !== 'solo') { rows.push({ ende: true, ...s }); break; }
  if (s.wave !== lastWave) { lastWave = s.wave; rows.push(s); await p.evaluate(() => { window.PD.W._st = 0; }); }
}
console.table(rows);
console.log(JSON.stringify({ errors: errs.slice(0, 10), secs: Math.round((Date.now() - t0) / 1000) }));
await b.close();
