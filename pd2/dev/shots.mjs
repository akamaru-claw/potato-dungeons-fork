// Screenshots + Konsolenfehler mit Headless-Chrome (SwiftShader-WebGL).
//   node dev/shots.mjs <url> <ausgabeordner> [szenario]
// Szenarien: menu, solo, camp, mp-lobby
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const url = process.argv[2] || 'http://localhost:3177/';
const out = process.argv[3] || '/tmp/pd2-shots';
const scen = (process.argv[4] || 'menu,solo').split(',');
fs.mkdirSync(out, { recursive: true });

const VIEWS = {
  phone: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  phoneL: { width: 844, height: 390, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desk: { width: 1366, height: 800, deviceScaleFactor: 1 },
};
const only = (process.env.VIEWS || 'phone,phoneL,desk').split(',');

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', ...(process.env.GL === 'swiftshader' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=gl', '--use-gl=angle', '--enable-gpu']), '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const report = {};
for (const vn of only) {
  const page = await browser.newPage();
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
  await page.setViewport(VIEWS[vn]);
  if (VIEWS[vn].isMobile) await page.setUserAgent('Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36');
  const q = process.env.Q ? (url.includes('?') ? '&' : '?') + 'q=' + process.env.Q : '';
  await page.goto(url + q, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => window.PD && window.PD.mode === 'menu', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 4000));
  const info = await page.evaluate(() => ({ q: window.PD.qid, det: window.PD.det, fps: window.PD.adaptive.fps, pr: window.PD.R.pr }));
  if (scen.includes('menu')) await page.screenshot({ path: `${out}/${vn}-menu.png` });
  if (scen.includes('solo')) {
    await page.evaluate((b) => { if (b) { const k = 'potatodungeons.pd2'; const d = JSON.parse(localStorage.getItem(k) || '{}'); d.solo = { biome: b, diff: 0, waves: 10 }; localStorage.setItem(k, JSON.stringify(d)); window.PD.startSolo.__b = b; } }, process.env.BIOME || '');
    if (process.env.BIOME) { await page.reload({ waitUntil: 'load' }); await page.waitForFunction(() => window.PD && window.PD.mode === 'menu', { timeout: 60000 }); await new Promise((r) => setTimeout(r, 1500)); }
    await page.evaluate(() => window.PD.startSolo());
    if (process.env.ACTION) {
      await new Promise((r) => setTimeout(r, 2500));
      await page.evaluate((w) => { const W = window.PD.W; W.scaleWave = +w; W.spawnBudget = 200; W.spawnTimer = 0; W.waveTime = 60; W.players[0].permanentHp = 500; W.players[0].hp = 9999; }, process.env.ACTION);
    }
    await new Promise((r) => setTimeout(r, +(process.env.WAIT || 9000)));
    // ein bisschen laufen
    await page.evaluate(() => { window.PD.input.mouseStick = false; });
    await page.screenshot({ path: `${out}/${vn}-solo.png` });
    info.solo = await page.evaluate(() => ({ wave: window.PD.W.wave, enemies: window.PD.W.enemies.length, fps: Math.round(window.PD.adaptive.fps), pr: window.PD.R.pr, calls: window.PD.R.renderer.info.render.calls, tris: window.PD.R.renderer.info.render.triangles }));
  }
  if (scen.includes('camp')) {
    await page.evaluate(() => { const W = window.PD.W; W.waveTime = 0.01; });
    await new Promise((r) => setTimeout(r, 2500));
    await page.screenshot({ path: `${out}/${vn}-camp.png` });
  }
  if (scen.includes('boss')) {
    await page.evaluate(() => { const W = window.PD.W; W.wave = W.maxWaves - 1; W.waveTime = 0.01; });
    await new Promise((r) => setTimeout(r, 1500));
    await page.evaluate(() => { const W = window.PD.W; for (const p of W.players) { p.ready = true; p.levelChoices = null; p.gearQueue.length = 0; } });
    await new Promise((r) => setTimeout(r, 6000));
    await page.screenshot({ path: `${out}/${vn}-boss.png` });
  }
  report[vn] = { info, errs: errs.slice(0, 20) };
  await page.close();
}
await browser.close();
console.log(JSON.stringify(report, null, 1));
