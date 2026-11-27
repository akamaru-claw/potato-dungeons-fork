// Mehrspieler im echten Browser: Tab A erstellt einen Raum, Tab B (Handy)
// tritt über den Einladungslink bei, beide spielen kurz. Screenshots + Fehler.
//   node dev/mp-browser.mjs http://localhost:3177/ /tmp/pd2-mp
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const url = (process.argv[2] || 'http://localhost:3177/').replace(/\/$/, '') + '/';
const out = process.argv[3] || '/tmp/pd2-mp';
fs.mkdirSync(out, { recursive: true });
const gl = process.env.GL === 'swiftshader' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=gl', '--use-gl=angle', '--enable-gpu'];
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--ignore-gpu-blocklist', ...gl] });
const errs = { A: [], B: [] };
async function open(tag, view) {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs[tag].push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs[tag].push(m.text()); });
  await p.setViewport(view);
  return p;
}
const clickText = (p, txt) => p.evaluate((t) => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(t)); if (!b) return false; b.click(); return true; }, txt);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const A = await open('A', { width: 1280, height: 760 });
await A.goto(url + '?q=mid', { waitUntil: 'load' });
await A.waitForFunction(() => window.PD && window.PD.mode === 'menu', { timeout: 90000 });
await clickText(A, 'Mehrspieler'); await sleep(400);
await clickText(A, 'Raum erstellen');
await A.waitForFunction(() => window.PD.conn && window.PD.conn.room, { timeout: 15000 });
const code = await A.evaluate(() => window.PD.conn.room);
console.log('Raum', code);
await sleep(800);
await A.screenshot({ path: `${out}/A-lobby.png` });

const B = await open('B', { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await B.goto(url + '?r=' + code + '&q=low', { waitUntil: 'load' });
await B.waitForFunction(() => window.PD && window.PD.conn && window.PD.conn.id, { timeout: 90000 });
await sleep(800);
await B.screenshot({ path: `${out}/B-lobby.png` });
await clickText(B, 'Ich bin bereit'); await sleep(600);
await clickText(A, 'Lauf starten');
await A.waitForFunction(() => window.PD.mode === 'mp', { timeout: 15000 });
await B.waitForFunction(() => window.PD.mode === 'mp', { timeout: 15000 });
// B läuft herum (Tastatur reicht auch auf dem Handy-Viewport)
for (const k of ['KeyD', 'KeyS', 'KeyA', 'KeyW', 'KeyD', 'KeyS']) { await B.keyboard.down(k); await sleep(900); await B.keyboard.up(k); }
await sleep(3000);
await A.screenshot({ path: `${out}/A-game.png` });
await B.screenshot({ path: `${out}/B-game.png` });
const st = async (p) => p.evaluate(() => { const n = window.PD.net; return { snaps: n.stats.snaps, corr: n.stats.corrections, big: n.stats.bigCorr, players: n.latest.head.pl.length, wave: n.latest.head.w, fps: Math.round(window.PD.adaptive.fps), rtt: Math.round(window.PD.conn.rtt) }; });
console.log(JSON.stringify({ A: await st(A), B: await st(B), errs }, null, 1));
await browser.close();
process.exit(errs.A.length + errs.B.length ? 1 : 0);
