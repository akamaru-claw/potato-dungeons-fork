// Dauertest ohne Oberfläche: komplette Läufe in allen Biomen, mit 1–6 Bots.
// Prüft auf Ausnahmen, NaN-Positionen, wachsende Arrays und Speicher.
//   node dev/soak.mjs [läufe] [spieler]

import { createWorld, step, campCommand } from '../src/sim/world.js';
import { botInput, botCampCommands } from '../src/sim/bot.js';
import { BIOME_IDS } from '../src/data/biomes.js';
import { CHARACTER_IDS } from '../src/data/characters.js';

const runs = +(process.argv[2] || 5);
const maxPlayers = +(process.argv[3] || 6);
const DT = 1 / 30;
let errors = 0;
const t0 = Date.now();
const results = [];
let peakEnt = 0, ticks = 0;
const heap0 = process.memoryUsage().heapUsed;

for (let r = 0; r < runs; r++) {
  const biomeId = BIOME_IDS[r % BIOME_IDS.length];
  const n = 1 + (r % maxPlayers);
  const players = Array.from({ length: n }, (_, i) => ({ id: i + 1, name: 'Bot' + i, charId: CHARACTER_IDS[(r + i) % CHARACTER_IDS.length] }));
  const W = createWorld({ seed: 1000 + r * 77, biomeId, difficulty: r % 3, players, waves: r % 2 ? 10 : 20 });
  // Bots sind schwach — für den Test bekommen sie dickere Schalen, damit Bosse erreicht werden
  for (const p of W.players) { p.permanentHp = 400; p.levelStats.dmgAll = 1.5; }
  const inp = W.players.map(() => ({ mx: 0, my: 0, roll: false, art: [false, false, false, false] }));
  let guard = 0;
  try {
    while (W.phase !== 'win' && W.phase !== 'lose' && guard++ < 30 * 60 * 60) {
      if (W.phase === 'camp') {
        for (const p of W.players) for (const c of botCampCommands(W, p)) campCommand(W, p, c);
      } else {
        // Wie der Server: Eingaben als Warteschlange
        W.players.forEach((p, i) => {
          const b = botInput(W, p, inp[i]);
          p.inputQ.push({ s: W.tick, x: b.mx, y: b.my, dt: DT, r: p.seen.roll + (b.roll ? 1 : 0), a: p.seen.art.map((c, k) => c + (b.art[k] ? 1 : 0)) });
        });
      }
      step(W, DT);
      W.ev.length = 0;
      ticks++;
      const ent = W.enemies.length + W.projs.length + W.hprojs.length + W.pickups.length + W.fields.length;
      if (ent > peakEnt) peakEnt = ent;
      for (const p of W.players) if (!Number.isFinite(p.x) || !Number.isFinite(p.hp)) throw new Error('NaN Spieler ' + p.id);
      for (const e of W.enemies) if (!Number.isFinite(e.x) || !Number.isFinite(e.hp)) throw new Error('NaN Gegner ' + e.type);
    }
  } catch (err) {
    errors++;
    console.error('FEHLER in Lauf', r, biomeId, 'Welle', W.wave, err.stack);
  }
  results.push(`${biomeId.padEnd(7)} ${n}P ${W.maxWaves}W → ${W.phase} in Welle ${W.wave}, ${W.kills} Abschüsse, ${Math.round(W.t)}s Spielzeit`);
}
global.gc && global.gc();
const heap1 = process.memoryUsage().heapUsed;
console.log(results.join('\n'));
console.log(`\n${runs} Läufe, ${ticks} Ticks in ${((Date.now() - t0) / 1000).toFixed(1)}s (${(ticks / ((Date.now() - t0) / 1000)).toFixed(0)} Ticks/s), max. ${peakEnt} Entitäten, Fehler: ${errors}`);
console.log(`Heap: ${(heap0 / 1e6).toFixed(1)} MB → ${(heap1 / 1e6).toFixed(1)} MB`);
process.exit(errors ? 1 : 0);
