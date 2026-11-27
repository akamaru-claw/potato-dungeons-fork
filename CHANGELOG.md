# Changelog

## 2026-11-27 — Potato Dungeons 2.0: 3D und Mehrspieler

Komplette Neufassung in `pd2/`, live unter https://potato.einhornkönig.de .
v3 (2D) bleibt unverändert. Spielregeln, Werte und Namen stammen aus v3
(`pd2/src/data/` ist eine Kopie), alles andere ist neu.

### Darstellung (three.js r170, lokal mitgeliefert)
- Echte PBR-Materialien mit CC0-Texturen von Poly Haven (Albedo, Normal,
  AO/Rauheit/Metall) für Boden, Wände, Säulen, Kisten in allen 5 Biomen.
- HDRI-Umgebungslicht je Biom (CC0, auf 256×128 verkleinert), ACES-Tonemapping,
  Echtzeitschatten, Bloom, exponentieller Nebel plus Nebelschwaden,
  Wandfackeln mit echten Punktlichtern, Laternenlicht über dem eigenen Helden,
  Effektlichter bei Explosionen/Strahlen, Lava- und Giftpfützen mit eigenem Shader.
- Kartoffel-Helden prozedural modelliert (verformte Kugeln mit Kartoffelhaut
  aus Canvas-Rauschen), 10 Figuren mit eigenem Merkmal (Krone, Hörner, Helm …),
  prozedurale Animation: Squash & Stretch über Federn, Gangzyklus mit Füßen,
  Neigen, Blinzeln, Rolle, Treffer-Blitz, Umfallen. Waffen schweben im Kreis und
  stoßen/schwingen beim Angriff.
- 14 Gegnertypen + Verbündete/Türme/Beute über geteilte InstancedMeshes
  (~50 Draw Calls für 200 animierte Gegner), 5 eigene Bossmodelle mit
  Ausholen, Phasenwechsel und Wut.
- Trefferfeedback: Hitstop, Kamerawackeln (Trauma²), Schadenszahlen, Funken,
  Flecken am Boden, Trümmer mit Physik, Leichen fliegen ragdoll-artig weg.
- Qualitätsstufen Niedrig/Mittel/Hoch mit Automatik (GPU-Erkennung) und
  adaptiver Auflösung; Shader werden beim Laden vorkompiliert.
- Kontextverlust (Android-Tabwechsel) wird abgefangen und neu aufgebaut.

### Mehrspieler (1–6)
- Eigener Node-WebSocket-Server (ws), Server ist der autoritative Host:
  Raum mit 4-Buchstaben-Code, Einladungslink, QR-Code, Lobby mit Figur,
  Artefakt, Bereit-Status, Gastgeber wählt Biom/Schwierigkeit/Länge.
- Schnappschüsse 15 Hz (Kopf JSON, Massenobjekte binär), Interpolation,
  Eingabe-Vorhersage + Abgleich für den eigenen Spieler, Wiederverbinden mit
  Token nach Netzabriss, Gegnerzahl/LP skalieren mit Spielerzahl,
  Wiederbeleben gefallener Mitspieler, Einstieg im Lager.
- Solo läuft komplett ohne Server.

### Betrieb
- Ein Container `web-potato` (statische Dateien + WebSocket) auf akamaru-server,
  nginx-vHost `potato.conf`, Cloudflare-Tunnel-Route (Unicode + Punycode).
- Build-Stempel über alle Textdateien inkl. HTML: Code liegt unter
  `/v/<hash>/…` (unveränderlich), HTML `no-cache`, Service Worker je Build.

### Tests
- `dev/soak.mjs`: Läufe ohne Oberfläche in allen Biomen mit 1–6 Bots.
- `dev/mp-bots.mjs`: 6 Bots mit echtem Client-Code, 2 Wellen, Verbindungsabriss.
- `dev/mp-browser.mjs`, `dev/shots.mjs`, `dev/perf.mjs`, `dev/browser-soak.mjs`,
  `dev/ctxloss.mjs`: Browser-Tests (Screenshots, Bildrate, Speicher, Kontextverlust).

## 2026-10-11 — v3.0: komplette Neuentwicklung

Potato Dungeons wurde von Grund auf neu geschrieben. v3 liegt in `v3/` und
teilt keine Zeile Code mit v2. Die alte Fassung bleibt unter `/` bzw. `/v2/`
erreichbar, bis v3 sich im Alltag bewährt hat.

**Warum neu statt reparieren:** v2 hatte 12.644 Zeilen gewachsenen Code, zwei
parallel laufende und gegeneinander arbeitende Reward-Systeme, Reste
versionierter Dateien (`*.v10.js`) und keinerlei Trennung zwischen Daten,
Logik und Darstellung. Jede Änderung hätte drei andere Stellen gebrochen.

### Spielprinzip
- Brotato-Schleife: Wellen mit Timer, automatisch feuernde Waffen, Lager
  zwischen den Wellen, Knollen als Währung.
- Minecraft-Dungeons-Systeme: Rüstung mit Verzauberungs-Fassungen, Artefakte
  als aktive Fähigkeiten auf drei Daumenknöpfen, Biome mit eigenen Bossen.

### Inhalt
- 27 Waffenfamilien zu je 4 Stufen (108 Waffen), 14 Angriffsmuster
- 7 Waffenklassen mit Satz-Boni bei 2, 4 und 6 Waffen
- 30 Verzauberungen (20 für Waffen, 10 für Rüstung), je 3 Stufen
- 12 Artefakte, 54 Shop-Gegenstände, 31 Aufstiegskarten
- 14 Gegnertypen mit 13 Verhaltensmustern, 7 Elite-Varianten
- 5 Bosse mit je 3 Phasen und eigenen Angriffen
- 5 Biome, 6 Raumformen, 4 Bodengefahren, 5 Schwierigkeitsgrade
- 10 spielbare Figuren mit eigenen Eigenheiten
- 6 Einzigartige Rüstungen mit festen Verzauberungen

### Technik
- Reines ES-Modul-Projekt, kein Build, keine Abhängigkeiten
- Alle Grafiken prozedural gezeichnet und gecacht — keine Bilddateien
- Alle Geräusche und die Musik synthetisch über WebAudio — keine Audiodateien
- Feste Objekt-Pools: nach dem Start keine Allokation im Spielbetrieb
- Dunkelheit als halbaufgelöste Maske mit ausgestanzten Lichtquellen
- Arena-Größe folgt dem Bildschirmformat, damit im Hochformat nichts
  unsichtbar von der Seite kommt
- Spielerwerte werden ausschließlich in `recomputeStats()` berechnet
- Offline spielbar über Service Worker, als PWA installierbar
- Automatische Auflösungsabsenkung, wenn die Bildrate einbricht

### Tests
- `dev/soak.js`: 15 Korrektheitsprüfungen, Dauertest über 45.000 Frames,
  Bosstest über alle Phasen aller fünf Bosse. Beim Abschluss alle grün.
- `dev/serve.py`: mehrthreadiger Testserver

### Gefundene und behobene Fehler während der Entwicklung
- Spielschleife starb bei einem einzelnen Fehler in einem Frame
- Beute-Update lief im Menü, wo es noch keinen Spieler gibt
- Säulen-Raumform setzte einen Block genau auf den Startpunkt des Spielers
- Service Worker lieferte beim lokalen Entwickeln dauerhaft alten Code aus

## 2026-08-07 — v2.1
- Reward-Dialog konsolidiert, doppelter Menü-Start behoben
- SQL-Injection in `auth_api.php` geschlossen
- Null-sicheres Ausblenden im UI, Cache-Busting auf `?v=210`
