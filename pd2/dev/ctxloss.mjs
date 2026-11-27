// WebGL-Kontextverlust simulieren (wie Android beim Tabwechsel) und prüfen,
// dass danach wieder gerendert wird.
import puppeteer from 'puppeteer-core';
const url = process.argv[2] || 'http://localhost:3177/';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--use-angle=gl', '--use-gl=angle', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage();
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await p.setViewport({ width: 800, height: 600 });
await p.goto(url + '?q=mid', { waitUntil: 'load' });
await p.waitForFunction(() => window.PD && window.PD.mode === 'menu', { timeout: 90000 });
await p.evaluate(() => window.PD.startSolo());
await new Promise((r) => setTimeout(r, 3000));
const frames = () => p.evaluate(() => window.PD.R.frameNo);
await p.evaluate(() => { window.__ext = window.PD.R.renderer.getContext().getExtension('WEBGL_lose_context'); window.__ext.loseContext(); });
await new Promise((r) => setTimeout(r, 1500));
const lost = await p.evaluate(() => window.PD.R.lost);
await p.evaluate(() => window.__ext.restoreContext());
await new Promise((r) => setTimeout(r, 3000));
const f1 = await frames(); await new Promise((r) => setTimeout(r, 1500)); const f2 = await frames();
await p.screenshot({ path: '/tmp/pd2-ctx.png' });
const px = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 64; c.height = 48; const g = c.getContext('2d'); g.drawImage(document.querySelector('#view'), 0, 0, 64, 48); const d = g.getImageData(0, 0, 64, 48).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return Math.round(s / (d.length / 4) / 3); });
console.log(JSON.stringify({ lostFlagged: lost, renderingAfterRestore: f2 > f1, framesInBetween: f2 - f1, avgBrightness: px, errors: errs.slice(0, 5) }));
await b.close();
