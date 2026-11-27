# Potato Dungeons 2.0

Wellen-Roguelike in 3D für Handy und Desktop — allein oder mit bis zu
6 Kartoffeln online. Live: **https://potato.einhornkönig.de**

Spielprinzip wie v3: Wellen mit Timer, Waffen feuern automatisch, zwischen
den Wellen Lager (Laden, Verschmelzen, Verzaubern, Rüstung), Artefakte als
aktive Fähigkeiten, 5 Biome mit Boss. Regeln/Werte in `src/data/` (aus v3).

## Steuerung

| Was | Handy | Tastatur / Gamepad |
|-----|-------|--------------------|
| Laufen | Daumen auflegen und ziehen (Stick entsteht unter dem Daumen) | WASD / Pfeile / linker Stick |
| Rollen | ↻ unten rechts | Leertaste / Shift / A |
| Artefakte | Knöpfe über dem Rollen-Knopf | 1–4 / B, X, Y |
| Pause | ❚❚ oben rechts | Esc / P / Start |

## Lokal starten

```bash
npm install
DEV=1 PORT=3177 node server/server.js     # http://localhost:3177
```
`DEV=1` liest HTML/Build-Stempel bei jedem Aufruf neu. Ohne Server geht Solo
auch von jedem statischen Webserver (dann ohne Mehrspieler).

## Aufbau

```
index.html, css/style.css, sw.js     Gerüst, Oberfläche, Offline-Cache je Build
server/server.js                     HTTP (statisch + Build-Stempel) + WebSocket-Räume, 30-Hz-Simulation
src/
  main.js                            Einstieg, Spielschleife Solo/Mehrspieler, Menüs, Lobby
  sim/        (läuft im Browser UND auf dem Server, kein DOM)
    world.js    Wellen, Lager-Phase, Spieler-Tick, Beute, Artefakte, Eingaben (movePlayer = Vorhersage-Grundlage)
    player.js   Werte (recomputeStats ist die einzige Stelle), Laden, Rüstung, Lager-Befehle
    combat.js   Schaden, Status, 14 Waffenmuster, Geschosse, Felder, Türme, Minen
    ai.js       13 Gegnerverhalten, Bosse mit Phasen, Skalierung nach Spielerzahl
    arena.js    deterministische Arena aus (Seed, Welle, Biom, Spielerzahl) – geht nie übers Netz
    bot.js      Bot für Tests und Menü-Hintergrund
  net/
    protocol.js Schnappschüsse: Kopf JSON, Gegner/Geschosse/Beute binär
    client.js   Verbindung + Wiederverbinden, Interpolation, Vorhersage + Abgleich
  render/
    renderer.js Kamera, Licht, Schatten, Bloom, Ereignisse → Effekte, Leichen-Physik, Vorwärmen
    heroes.js   prozedurale Kartoffel-Helden mit Feder-Animation
    creatures.js Gegner/Beute als geteilte InstancedMeshes
    bosses.js   5 Bossmodelle
    arena3d.js  Boden, Wände, Säulen, Fackeln, Gefahren, Deko, Nebel
    fx.js       Partikel, Abziehbilder, Bögen, Strahlen, Blitze, Trümmer, Zahlen
    textures.js PBR-Sätze, HDRI, prozedurale Texturen
    quality.js  Stufen, GPU-Erkennung, adaptive Auflösung
  ui/         HUD, Lager, Karten, DOM-Helfer
  data/       Waffen, Gegner, Biome, Figuren … (aus v3)
vendor/       three.js r170 + Addons, qrcode.js (lokal, kein CDN)
assets/       CC0-Texturen (1k/512) und HDRIs, siehe CREDITS.md
dev/          Testskripte (siehe unten)
tools/deploy.sh
```

**Wichtig beim Ändern:**
- Die Simulation (`src/sim/`) darf nichts aus `render/` oder `ui/` importieren,
  sonst läuft der Server nicht mehr.
- Ausgaben an Renderer/Clients gehen nur über `W.ev` (Ereignislisten, nur
  Zahlen/Strings – sie gehen als JSON übers Netz).
- Neue Materialvarianten tauchen in `Renderer3D.warmup()` auf, sonst ruckelt
  das erste Auftauchen.
- Texturen nie pro Fläche klonen: Wiederholung über `scaleUV()` an der Geometrie.

## Tests

```bash
node --expose-gc dev/soak.mjs 25 6                    # 25 Läufe ohne Oberfläche, 1–6 Bots, alle Biome
node dev/mp-bots.mjs ws://localhost:3177/ws 6 2       # 6 Bots, 2 Wellen, Verbindungsabriss
node dev/mp-browser.mjs http://localhost:3177/        # 2 Browser (Desktop + Handy) über Einladungslink
Q=low VIEW=phone GL=gl node dev/perf.mjs <url>        # Bildrate (GL=gl nutzt die echte GPU, sonst SwiftShader)
node dev/browser-soak.mjs <url> ofen                  # kompletter Lauf im Renderer, Speicher je Welle
node dev/ctxloss.mjs <url>                            # WebGL-Kontextverlust und Wiederherstellung
Q=high VIEWS=desk,phone,phoneL ACTION=12 node dev/shots.mjs <url> /tmp/shots solo,camp,boss
```

## Deploy

`bash tools/deploy.sh` (rsync nach `/opt/web/apps/potato`, `docker compose
build potato`, Neustart, nginx-Reload, Gesundheitscheck). Der Build-Stempel
ändert sich automatisch mit jeder Datei – kein manuelles Hochzählen nötig.
