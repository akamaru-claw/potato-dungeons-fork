// Bildraten-Messung im Headless-Chrome mit Handy-Emulation.
//   Q=low VIEW=phone CPU=4 SECS=20 node dev/perf.mjs http://localhost:3177/
// Achtung: Headless rendert per SwiftShader auf der CPU — die Zahlen sind
// eine untere Schranke. Ein echtes Handy rendert auf der GPU.
import puppeteer from 'puppeteer-core';

const url = process.argv[2] || 'http://localhost:3177/';
const Q = process.env.Q || 'low';
const VIEW = process.env.VIEW || 'phone';
const CPU = +(process.env.CPU || 1);
const SECS = +(process.env.SECS || 15);
const GL = process.env.GL || 'swiftshader';
const views = {
  phone: { width: 393, height: 851, deviceScaleFactor: 2.75, isMobile: true, hasTouch: true },
  phoneL: { width: 851, height: 393, deviceScaleFactor: 2.75, isMobile: true, hasTouch: true },
  desk: { width: 1366, height: 768, deviceScaleFactor: 1 },
};
const args = ['--no-sandbox', '--ignore-gpu-blocklist'];
if (GL === 'swiftshader') args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
else args.push('--use-angle=' + GL, '--use-gl=angle', '--enable-gpu');
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await page.setViewport(views[VIEW]);
if (views[VIEW].isMobile) await page.setUserAgent('Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36');
const cdp = await page.target().createCDPSession();
if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
await page.goto(url + (url.includes('?') ? '&' : '?') + 'q=' + Q, { waitUntil: 'load', timeout: 90000 });
await page.waitForFunction(() => window.PD && window.PD.mode === 'menu', { timeout: 90000 });
const gpu = await page.evaluate(() => window.PD.det.gpu);
await page.evaluate(() => window.PD.startSolo());
await new Promise((r) => setTimeout(r, 3000));
// Volle Welle erzwingen: viele Gegner, damit es kein leerer Raum ist
await page.evaluate(() => { const W = window.PD.W; W.scaleWave = 12; W.spawnBudget = 300; W.spawnTimer = 0; W.waveTime = 999; const p = W.players[0]; p.permanentHp = 5000; p.hp = 5000; p.maxHp = 5000; });
await new Promise((r) => setTimeout(r, 4000));
await page.evaluate(() => { const F = window.PD.FS; F.n = 0; F.sum = 0; F.worst = 0; F.hist = []; window.PD.adaptive.enabled = false; });
const t0 = Date.now();
// Spieler läuft im Kreis (Tastatur)
const keys = ['KeyW', 'KeyD', 'KeyS', 'KeyA'];
let k = 0;
while (Date.now() - t0 < SECS * 1000) {
  await page.keyboard.down(keys[k % 4]); await new Promise((r) => setTimeout(r, 700)); await page.keyboard.up(keys[k % 4]); k++;
}
const res = await page.evaluate(() => {
  const F = window.PD.FS, W = window.PD.W, R = window.PD.R;
  const h = F.hist.slice().sort((a, b) => a - b);
  const p = (q) => h[Math.min(h.length - 1, Math.floor(h.length * q))] * 1000;
  return {
    frames: F.n, avgFps: +(F.n / F.sum).toFixed(1), p50ms: +p(0.5).toFixed(1), p95ms: +p(0.95).toFixed(1), worstMs: +(F.worst * 1000).toFixed(0),
    enemies: W.enemies.length, projs: W.projs.length + W.hprojs.length, pr: R.pr, size: [R.renderer.domElement.width, R.renderer.domElement.height],
    calls: R.renderer.info.render.calls, tris: R.renderer.info.render.triangles, geos: R.renderer.info.memory.geometries, texs: R.renderer.info.memory.textures,
    heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1e6).toFixed(1) : null,
  };
});
console.log(JSON.stringify({ Q, VIEW, CPU, GL, gpu, ...res, errors: errs.slice(0, 5) }, null, 1));
await browser.close();
