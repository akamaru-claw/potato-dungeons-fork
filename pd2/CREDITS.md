# Potato Dungeons 2.0 – Quellen und Lizenzen

Alle Figuren, Gegner, Bosse, Waffenmodelle und Animationen sind **eigene,
prozedural im Code gebaute Modelle** (Kugeln, Kegel, Zylinder, verformte
Geometrie) mit prozeduraler Animation. Es werden keine fremden Figuren-
oder Spielmodelle verwendet. Geräusche und Musik entstehen synthetisch im
Browser (WebAudio). Spielregeln, Namen und Werte stammen aus Potato
Dungeons v3 (eigene Entwicklung).

## Texturen (CC0 – gemeinfrei)

Alle von [Poly Haven](https://polyhaven.com), Lizenz **CC0 1.0**
(https://polyhaven.com/license). Verkleinert auf 1K/512 px und als JPG neu
komprimiert. Je Material: Albedo, Normal (OpenGL), ARM (AO/Rauheit/Metall).

| Textur | Verwendung | Quelle |
|---|---|---|
| cobblestone_floor_08 | Boden Kartoffelkeller | https://polyhaven.com/a/cobblestone_floor_08 |
| castle_brick_07 | Wände Keller | https://polyhaven.com/a/castle_brick_07 |
| rock_wall_08 | Säulen Keller, Wände/Säulen Vulkan-Ofen | https://polyhaven.com/a/rock_wall_08 |
| brown_planks_09 | Kisten, Fässer, Truhen | https://polyhaven.com/a/brown_planks_09 |
| aerial_beach_01 | Boden Pommes-Wüste | https://polyhaven.com/a/aerial_beach_01 |
| sandstone_blocks_08 | Wände/Säulen Wüste | https://polyhaven.com/a/sandstone_blocks_08 |
| brown_mud_leaves_01 | Boden Krautsumpf | https://polyhaven.com/a/brown_mud_leaves_01 |
| mossy_rock | Wände Sumpf | https://polyhaven.com/a/mossy_rock |
| bark_willow | Baumstämme Sumpf | https://polyhaven.com/a/bark_willow |
| metal_plate | Boden Chips-Fabrik | https://polyhaven.com/a/metal_plate |
| rusty_metal_02 | Wände/Säulen Fabrik, Fassreifen | https://polyhaven.com/a/rusty_metal_02 |
| burned_ground_01 | Boden Vulkan-Ofen | https://polyhaven.com/a/burned_ground_01 |

## HDRI-Umgebungslicht (CC0)

Von [Poly Haven](https://polyhaven.com), Lizenz **CC0 1.0**, auf 256×128 px
verkleinert (reicht für diffuses Umgebungslicht und Spiegelungen).

| HDRI | Biom | Quelle |
|---|---|---|
| monkstown_castle | Kartoffelkeller | https://polyhaven.com/a/monkstown_castle |
| goegap | Pommes-Wüste | https://polyhaven.com/a/goegap |
| misty_pines | Krautsumpf | https://polyhaven.com/a/misty_pines |
| abandoned_factory_canteen_01 | Chips-Fabrik | https://polyhaven.com/a/abandoned_factory_canteen_01 |
| boiler_room | Vulkan-Ofen | https://polyhaven.com/a/boiler_room |

## Software

| Paket | Lizenz | Verwendung |
|---|---|---|
| [three.js](https://threejs.org) r170 | MIT | 3D-Darstellung, Nachbearbeitung (Bloom), HDR-Lader – lokal mitgeliefert in `vendor/three/` |
| [QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator) (Kazuhiko Arase) | MIT | QR-Code für Einladungslinks – `vendor/qrcode.js` |
| [ws](https://github.com/websockets/ws) | MIT | WebSocket-Server |
| [puppeteer-core](https://pptr.dev) | Apache-2.0 | nur Entwicklung: automatische Tests |
