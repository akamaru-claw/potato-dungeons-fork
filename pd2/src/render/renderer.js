// Zentraler 3D-Renderer. Bekommt pro Bild eine "Sicht" (Solo: direkt die
// Simulation; Mehrspieler: interpolierte Schnappschüsse) und die Ereignisse
// der Simulation, und macht daraus das Bild.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { BIOME_LOOK, loadHDRI } from './textures.js';
import { PotatoHero } from './heroes.js';
import { CreatureRenderer, enemyPal, CREATURES } from './creatures.js';
import { HERO_LOOK } from './heroes.js';
import { WEAPONS } from '../data/weapons.js';
import { Boss3D } from './bosses.js';
import { FX } from './fx.js';
import { Arena3D } from './arena3d.js';
import { ELITES, BOSSES } from '../data/enemies.js';

const S = 1 / 40;
const ELITE_LIST = Object.keys(ELITES);
const tmpV = new THREE.Vector3();
const C = new THREE.Color();

export class Renderer3D {
  constructor(canvas, q, overlay) {
    this.canvas = canvas;
    this.q = q;
    this.overlay = overlay;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: q.antialias, powerPreference: 'high-performance', alpha: false, stencil: false });
    const r = this.renderer;
    r.setClearColor(0x0e1424, 1);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1;
    r.shadowMap.enabled = q.shadows;
    r.shadowMap.type = q.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.lost = false;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; }, false);
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.restore(); }, false);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x0d0906, 0.03);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.5, 120);
    this.camPos = new THREE.Vector3(0, 14, 10);
    this.camTarget = new THREE.Vector3();
    this.shake = 0; this.shakeT = 0;

    // Licht
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.castShadow = q.shadows;
    if (q.shadows) {
      this.sun.shadow.mapSize.set(q.shadowSize, q.shadowSize);
      const c = this.sun.shadow.camera;
      c.left = -15; c.right = 15; c.top = 15; c.bottom = -15; c.near = 1; c.far = 50;
      this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.03;
      if (q.softShadows) this.sun.shadow.radius = 3;
    }
    this.scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0x8090a0, 0x201810, 0.25);
    this.scene.add(this.hemi);
    this.torchLights = [];
    for (let i = 0; i < q.torchLights; i++) { const l = new THREE.PointLight(0xff9c4a, 0, 10, 2); this.scene.add(l); this.torchLights.push(l); }
    this.lantern = new THREE.PointLight(0xffd0a0, 0, 9, 2);
    this.lantern.position.y = 2.2;
    this.scene.add(this.lantern);

    this.arena = new Arena3D(this.scene, q);
    this.creatures = new CreatureRenderer(this.scene, q.shadows);
    this.fx = new FX(this.scene, q, overlay.dmg);

    // Geschosse
    this.projMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), 600);
    this.projMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.projMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(600 * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.projMesh.frustumCulled = false;
    this.scene.add(this.projMesh);
    this.orbMesh = new THREE.InstancedMesh(new THREE.TorusGeometry(0.5, 0.1, 6, 18), new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.9, roughness: 0.3, emissive: 0x222222 }), 64);
    this.orbMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(64 * 3), 3);
    this.orbMesh.frustumCulled = false; this.orbMesh.castShadow = q.shadows;
    this.scene.add(this.orbMesh);

    this.heroes = new Map();
    this.bosses = new Map();
    this.estate = new Map();   // Animationszustand je Gegner-ID
    this.corpses = [];
    this.tells = [];
    this.frameNo = 0;
    this.t = 0;
    this.selfId = 0;
    this.labels = new Map();

    if (q.bloom) this.setupComposer();
    this.resize();
  }

  /**
   * Alle Shader-Varianten einmal kompilieren, bevor gespielt wird — sonst
   * ruckelt es beim ersten Auftauchen jedes neuen Gegners/Effekts.
   */
  async warmup(onStep) {
    const tmp = new THREE.Group();
    this.scene.add(tmp);
    const heroes = Object.keys(HERO_LOOK).map((c, i) => { const h = new PotatoHero(c); h.setWeapons(Object.keys(WEAPONS).filter((_, k) => k % 10 === i).slice(0, 6)); h.root.position.set(i * 1.5 - 7, 0, -3); tmp.add(h.root); return h; });
    const bosses = Object.keys(BOSSES).map((b, i) => { const B = new Boss3D(b); B.root.position.set(i * 3 - 6, 0, 3); tmp.add(B.root); return B; });
    // Gefahrenflächen (eigene Shader) einmal bauen
    const fakeArena = { seed: 1, halfW: 400, halfH: 400, obstacles: [{ id: 1, kind: 'pillar', x: 0, y: 0, r: 30, alive: true }, { id: 2, kind: 'fass', x: 80, y: 0, r: 22, alive: true, breakable: true }, { id: 3, kind: 'kiste', x: -80, y: 0, r: 22, alive: true, breakable: true }],
      hazards: [{ kind: 'lava', x: 0, y: 150, r: 60 }, { kind: 'oil', x: 150, y: 150, r: 60 }, { kind: 'poison', x: -150, y: 150, r: 60 }, { kind: 'saw', moving: true, ax: -100, ay: -150, bx: 100, by: -150, x: 0, y: -150, r: 30, period: 5 }], torches: [{ x: 0, y: -400, side: 0 }], chest: { x: 0, y: 200, r: 26, rot: 0 } };
    await this.setArena(fakeArena, 'keller');
    this.A = null; this.envName = 'monkstown_castle';
    this.creatures.begin();
    let i = 0;
    for (const type of Object.keys(CREATURES)) this.creatures.draw(type, this.creatures.palette(type, enemyPal(type)), { x: (i++ % 8) - 4, z: Math.floor(i / 8), yaw: 0, size: 0.4, t: 0, sq: 0, flash: 0.5 });
    this.creatures.end();
    this.fx.explosion(0, 0, 2, '#ff8a3d');
    this.fx.arcs.spawn(0, 0, 0, 2, 1.5, '#ffffff', false, null);
    this.fx.bolts.spawn(0, 0, 2, 2, '#9ef0ff');
    this.fx.streaks.spawn(0, 0, 0, 2, 0.4, '#ffd93d');
    this.fx.ring(0, 0, 0.2, 2, '#ffffff');
    this.fx.splat(0, 0, 1, '#884422');
    this.fx.puff(0, 0, 4, '#555555');
    this.fx.discs.push(0, 0, 2, 2, 0, C.set('#ffffff'), 0.5); this.fx.discs.end();
    this.fx.shadows.push(0, 0, 1, 1, 0, C.set('#ffffff'), 0.5); this.fx.shadows.end();
    this.projMesh.count = 1; this.orbMesh.count = 1;
    this.camera.position.set(0, 14, 10); this.camera.lookAt(0, 0, 0);
    if (onStep) onStep('Shader werden vorbereitet …');
    try { if (this.renderer.compileAsync) await this.renderer.compileAsync(this.scene, this.camera); else this.renderer.compile(this.scene, this.camera); } catch { /* egal */ }
    // ein echtes Bild, damit auch Texturen hochgeladen sind
    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
    this.scene.remove(tmp);
    for (const h of heroes) h.dispose();
    for (const b of bosses) b.dispose();
    this.arena.clear();
    this.fx.clear();
    this.creatures.begin(); this.creatures.end();
    this.fx.discs.begin(); this.fx.discs.end(); this.fx.discs.begin();
    this.fx.shadows.begin(); this.fx.shadows.end(); this.fx.shadows.begin();
    this.projMesh.count = 0; this.orbMesh.count = 0;
  }

  setupComposer() {
    const w = this.canvas.clientWidth || 800, h = this.canvas.clientHeight || 600;
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w * this.q.bloomScale, h * this.q.bloomScale), 0.55, 0.45, 0.82);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  setPixelRatio(pr) {
    this.pr = pr;
    this.renderer.setPixelRatio(pr);
    if (this.composer) this.composer.setPixelRatio(pr);
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.w = w; this.h = h;
    this.renderer.setSize(w, h, false);
    if (this.composer) {
      this.composer.setSize(w, h);
      if (this.bloom) this.bloom.resolution.set(w * this.q.bloomScale, h * this.q.bloomScale);
    }
    this.camera.aspect = w / h;
    // Kürzere Bildschirmseite zeigt ~13 m Boden
    const span = this.camera.aspect < 1 ? 8.2 : 10.5;
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const tanV = Math.tan(vfov / 2), tanH = tanV * this.camera.aspect;
    const tanMin = Math.min(tanV, tanH);
    this.camDist = (span / 2) / tanMin * (this.camera.aspect < 1 ? 1.0 : 0.92);
    this.camera.updateProjectionMatrix();
  }

  async setArena(A, biomeId) {
    this.biomeId = biomeId;
    this.A = A;
    const look = BIOME_LOOK[biomeId] || BIOME_LOOK.keller;
    this.look = look;
    this.arena.build(A, biomeId);
    this.scene.fog.color.set(look.fog);
    this.scene.fog.density = look.fogD;
    this.renderer.setClearColor(look.fog, 1);
    this.renderer.toneMappingExposure = look.exposure;
    this.sun.color.set(look.sun); this.sun.intensity = look.sunI;
    this.hemi.color.set(look.sun); this.hemi.groundColor.set(look.ground); this.hemi.intensity = 0.18 + look.env * 0.2;
    for (const l of this.torchLights) l.color.set(look.torch);
    this.lantern.color.set(biomeId === 'wueste' ? 0xfff0d8 : 0xffe0bc);
    this.fx.clear();
    this.corpses.length = 0; this.tells.length = 0;
    for (const b of this.bosses.values()) { this.scene.remove(b.root); b.dispose(); }
    this.bosses.clear();
    this.estate.clear();
    if (this.envName !== look.hdri) {
      this.envName = look.hdri;
      const env = await loadHDRI(this.renderer, look.hdri);
      if (env && this.envName === look.hdri) { if (this.scene.environment) this.scene.environment.dispose(); this.scene.environment = env; }
    }
    this.scene.environmentIntensity = look.env;
  }

  restore() {
    // Nach Kontextverlust: alle Texturen/Materialien neu hochladen
    this.scene.traverse((o) => {
      if (o.material) for (const m of [].concat(o.material)) { m.needsUpdate = true; for (const k in m) { const v = m[k]; if (v && v.isTexture) v.needsUpdate = true; } }
      if (o.geometry) for (const k in o.geometry.attributes) o.geometry.attributes[k].needsUpdate = true;
    });
    const name = this.envName; this.envName = null;
    if (this.A) this.setArena(this.A, this.biomeId);
    this.envName = this.envName || name;
  }

  hero(p) {
    let h = this.heroes.get(p.id);
    if (!h || h.charId !== p.charId) {
      if (h) { this.scene.remove(h.root); h.dispose(); }
      h = new PotatoHero(p.charId);
      this.scene.add(h.root);
      this.heroes.set(p.id, h);
    }
    return h;
  }

  posOf(pid) {
    const h = this.heroes.get(pid);
    return h ? h.root.position : null;
  }

  addShake(a) { this.shake = Math.min(1.2, this.shake + a * (this.shakeMul ?? 1)); }

  // --- Ereignisse ---------------------------------------------------------
  handleEvents(evs, view) {
    const fx = this.fx;
    const self = this.selfId;
    for (const e of evs) {
      switch (e[0]) {
        case 'hit': {
          const [, x, y, dmg, crit, pid, eid, dir] = e;
          const st = this.estate.get(eid);
          if (st) { st.flash = 1; st.sqV += 3; }
          const b = this.bosses.get(eid);
          if (b) b.hit();
          const X = x * S, Z = y * S;
          const pal = st ? st.pal : null;
          fx.sparks(X, 0.6, Z, dir, crit ? 9 : 4, crit ? '#ffe79a' : '#ffffff', crit ? 8 : 5);
          if (pal) fx.sparks(X, 0.5, Z, dir, 3, pal.main.getStyle ? '#' + pal.main.getHexString() : '#c98f4e', 4);
          if (pid === self || crit || dmg >= 30) fx.nums.spawn(X, 1.4, Z, String(dmg), crit ? 'crit' : pid === self ? 'own' : 'other', crit ? 1.25 : Math.min(1.25, 0.85 + dmg / 120));
          if (crit && pid === self) { this.addShake(0.14); this.hitstop = Math.max(this.hitstop || 0, 0.045); }
          break;
        }
        case 'dot': { const st = this.estate.get(e[1]); if (st && Math.random() < 0.5) fx.nums.spawn(st.x, 1.3, st.z, String(e[2]), e[3] ? 'burn' : 'poison', 0.75); break; }
        case 'kill': this.onKill(e); break;
        case 'poof': { const st = this.estate.get(e[1]); if (st) fx.puff(st.x, st.z, 5, '#6a6a6a', 0.5, 0.7); break; }
        case 'atk': { const h = this.heroes.get(e[1]); if (h) h.attack(e[2], e[3]); break; }
        case 'sw': { const p = this.posOf(e[1]); if (p) fx.arcs.spawn(p.x, p.z, e[2], e[3] * S, e[4], e[5], e[6], e[1]); break; }
        case 'th': { const p = this.posOf(e[1]); if (p) fx.streaks.spawn(p.x, p.z, e[2], e[3] * S, e[4] * S * 1.4, e[5], 0.14, 0.6); break; }
        case 'slam': {
          const X = e[1] * S, Z = e[2] * S, R = e[3] * S;
          fx.ring(X, Z, R * 0.2, R, e[4], 0.45, 8);
          fx.puff(X, Z, 6 + R * 3, '#7a6a5a', R * 0.6, 0.9, 0.1);
          fx.burst(X, Z, 10 + R * 4, e[4], 3 + R * 2, 0.5, 0.2, 6);
          if (e[5] === self || e[5] === -1) this.addShake(e[5] === -1 ? 0.35 : 0.12);
          for (let i = 0; i < 4; i++) fx.debris.emit(X, 0.2, Z, (Math.random() - 0.5) * 6, 3 + Math.random() * 3, (Math.random() - 0.5) * 6, 0.05 + Math.random() * 0.06, '#3a3028');
          break;
        }
        case 'beam': {
          const x1 = e[1] * S, z1 = e[2] * S, x2 = e[3] * S, z2 = e[4] * S;
          const a = Math.atan2(z2 - z1, x2 - x1), len = Math.hypot(x2 - x1, z2 - z1);
          fx.streaks.spawn(x1, z1, a, len, e[5] * S * 2.2, e[6], 0.22, 0.7, 2.2);
          for (let i = 0; i < 8; i++) { const t = Math.random(); fx.burst(x1 + (x2 - x1) * t, z1 + (z2 - z1) * t, 2, e[6], 2, 0.4, 0.7); }
          fx.lights.flash(x1 + Math.cos(a) * 1.5, 1, z1 + Math.sin(a) * 1.5, e[6], 25, 6, 0.2);
          break;
        }
        case 'zap': fx.bolts.spawn(e[1] * S, e[2] * S, e[3] * S, e[4] * S, e[5]); fx.burst(e[3] * S, e[4] * S, 5, e[5], 3, 0.3, 0.9); break;
        case 'cone': {
          const p = this.posOf(e[1]); if (!p) break;
          const a = e[2], R = e[3] * S, arc = e[4];
          C.set(e[5]);
          const n = Math.round(6 * this.q.fxMul) + 2;
          for (let i = 0; i < n; i++) {
            const aa = a + (Math.random() - 0.5) * arc, s = R * (2 + Math.random() * 2.2);
            fx.add.emit(p.x + Math.cos(a) * 0.4, 0.6, p.z + Math.sin(a) * 0.4, Math.cos(aa) * s, Math.random() * 1.2, Math.sin(aa) * s, C.r, C.g * (0.6 + Math.random() * 0.5), C.b, 0.35, 0.35, 0.9, -1.5, 2.2);
          }
          if (Math.random() < 0.3) fx.lights.flash(p.x + Math.cos(a), 0.8, p.z + Math.sin(a), e[5], 12, 5, 0.15);
          break;
        }
        case 'aura': {
          let x, z;
          if (e[1] < 0) { const st = this.estate.get(-e[1]); if (!st) break; x = st.x; z = st.z; } else { const p = this.posOf(e[1]); if (!p) break; x = p.x; z = p.z; }
          fx.ring(x, z, e[2] * S * 0.4, e[2] * S, e[3], 0.4, 4);
          break;
        }
        case 'boom': {
          const X = e[1] * S, Z = e[2] * S, R = e[3] * S;
          fx.explosion(X, Z, R, e[4]);
          const p = this.posOf(self);
          if (p) { const d = Math.hypot(p.x - X, p.z - Z); this.addShake(Math.max(0, 0.4 - d * 0.04) * Math.min(2, R)); }
          break;
        }
        case 'ring': fx.ring(e[1] * S, e[2] * S, e[3] * S, e[4] * S, e[5], e[6], e[7]); break;
        case 'burst': fx.burst(e[1] * S, e[2] * S, e[3], e[4], e[5] * S * 1.5, e[6], 0.6); break;
        case 'spark': fx.sparks(e[1] * S, 0.6, e[2] * S, Math.random() * 6.3, 4, e[3], 3); break;
        case 'rocket': this.rockets = (this.rockets || []).concat([{ x1: e[1] * S, z1: e[2] * S, x2: e[3] * S, z2: e[4] * S, t: 0, dur: e[5], c: e[6] }]); break;
        case 'phit': {
          const h = this.heroes.get(e[1]);
          if (h) { h.hit(); const p = h.root.position; fx.burst(p.x, p.z, 10, '#e04a5a', 3, 0.4, 0.7); fx.nums.spawn(p.x, 1.8, p.z, String(e[2]), 'hurt', 1.1); }
          if (e[1] === self) { this.addShake(0.3 + Math.min(0.5, e[2] * 0.02)); this.overlay.hurt && this.overlay.hurt(); }
          break;
        }
        case 'heal': { const h = this.heroes.get(e[1]); if (h) { const p = h.root.position; fx.burst(p.x, p.z, 8, '#7bd44f', 1.5, 0.8, 0.8, -2); if (e[2] >= 3) fx.nums.spawn(p.x, 1.8, p.z, '+' + e[2], 'heal', 0.9); } break; }
        case 'dodge': { const h = this.heroes.get(e[1]); if (h) fx.nums.spawn(h.root.position.x, 1.8, h.root.position.z, 'Ausgewichen', 'info', 0.8); break; }
        case 'note': { const h = this.heroes.get(e[1]); if (h) fx.nums.spawn(h.root.position.x, 2.2, h.root.position.z, e[2], 'note', 1); break; }
        case 'roll': { const h = this.heroes.get(e[1]); if (h) { h.kick(-0.1); fx.puff(h.root.position.x, h.root.position.z, 5, '#8a7a6a', 0.35, 0.6, 0.05); } break; }
        case 'down': { const h = this.heroes.get(e[1]); if (h) { fx.burst(h.root.position.x, h.root.position.z, 20, '#ff6b4a', 4, 0.7, 0.8); } if (e[1] === self) this.addShake(0.6); break; }
        case 'rev': { const h = this.heroes.get(e[1]); if (h) { fx.ring(h.root.position.x, h.root.position.z, 0.3, 2.5, '#7bd44f', 0.7, 8); fx.burst(h.root.position.x, h.root.position.z, 24, '#b8ff9a', 3, 0.9, 0.8, -2); } break; }
        case 'pick': { if (e[2] !== 'knolle') { const h = this.heroes.get(e[1]); if (h) fx.burst(h.root.position.x, h.root.position.z, 10, e[2] === 'heal' ? '#ff6b7a' : '#c06ff0', 2, 0.5, 0.8); } break; }
        case 'prop': {
          this.arena.breakProp(e[1]);
          const X = e[2] * S, Z = e[3] * S;
          for (let i = 0; i < Math.round(10 * this.q.fxMul) + 3; i++) fx.debris.emit(X, 0.4, Z, (Math.random() - 0.5) * 7, 2 + Math.random() * 5, (Math.random() - 0.5) * 7, 0.06 + Math.random() * 0.12, e[4] === 'fass' ? '#6a4224' : '#7a5230');
          fx.puff(X, Z, 6, '#7a6a5a', 0.5, 0.8);
          break;
        }
        case 'chest': { const c = this.A && this.A.chest; if (c) { fx.burst(c.x * S, c.y * S, 30, '#ffd36b', 4, 0.9, 0.6, -1); fx.lights.flash(c.x * S, 1, c.y * S, '#ffd36b', 40, 7, 0.6); } break; }
        case 'tell': {
          // [tell, eid, x, y, r, windup, color, shape, angle, move]
          this.tells.push({ eid: e[1], x: e[2] * S, z: e[3] * S, r: e[4] * S, t: 0, dur: e[5], c: new THREE.Color(e[6]), shape: e[7], a: e[8], follow: e[4] === 0 || e[9] === 'slam' || e[9] === 'stomp' || e[9] === 'burst' || e[9] === 'overheat' });
          const b = this.bosses.get(e[1]); if (b) b.telegraph(e[5]);
          break;
        }
        case 'bphase': { const b = this.bosses.get(e[1]); if (b) { b.phase(); const p = b.root.position; fx.ring(p.x, p.z, 1, 9, '#ff6b4a', 0.8, 12); fx.burst(p.x, p.z, 40, '#ff8a3d', 6, 0.8, 1.5); } this.addShake(0.6); break; }
        case 'eatk': { const st = this.estate.get(e[1]); if (st) { st.atk = 1; st.sqV -= 2; } break; }
        case 'ehop': { const st = this.estate.get(e[1]); if (st) { st.hop = 1; st.sqV -= 4; } break; }
        case 'echarge': { const st = this.estate.get(e[1]); if (st) st.charge = 0.8; break; }
        case 'blink': fx.burst(e[2] * S, e[3] * S, 14, '#9ef0ff', 3, 0.5, 0.9); fx.ring(e[2] * S, e[3] * S, 0.2, 1.4, '#9ef0ff', 0.35, 5); break;
        case 'burrow': { const st = this.estate.get(e[1]); if (st) fx.puff(st.x, st.z, 8, '#5a4a3a', 0.5, 0.8, 0.05); break; }
        case 'vine': { const st = this.estate.get(e[1]); const p = this.posOf(e[2]); if (st && p) fx.bolts.spawn(st.x, st.z, p.x, p.z, '#6cbf4a'); break; }
        case 'shake': if (e[2] === -1 || e[2] === self) this.addShake(e[1] * 0.025); break;
        case 'flash': if (e[3] === self && this.overlay.flash) this.overlay.flash(e[1], e[2]); break;
        case 'tshot': { const t = view.turrets && view.turrets.find((x) => x.id === e[1]); if (t) fx.lights.flash(t.x * S, 1, t.y * S, '#6fe0c0', 6, 3, 0.08); break; }
        case 'boss': break;
      }
    }
  }

  onKill(e) {
    const [, eid, x, y, dir, force] = e;
    const st = this.estate.get(eid);
    const X = x * S, Z = y * S;
    if (!st) { this.fx.burst(X, Z, 10, '#c98f4e', 3, 0.5); return; }
    const boss = this.bosses.get(eid);
    const pal = st.pal;
    const mc = '#' + pal.main.getHexString();
    this.fx.splat(X, Z, st.size * 2.6, mc);
    this.fx.burst(X, Z, 12 + st.size * 10, mc, 3.5, 0.6, 0.6, 6);
    this.fx.puff(X, Z, 3, '#5a5048', st.size, 0.8);
    const chunks = Math.round((4 + st.size * 4) * this.q.fxMul);
    for (let i = 0; i < chunks; i++) {
      const a = dir + (Math.random() - 0.5) * 2.2, s = 2 + Math.random() * 4;
      this.fx.debris.emit(X, 0.5, Z, Math.cos(a) * s, 2.5 + Math.random() * 4, Math.sin(a) * s, 0.05 + Math.random() * 0.08 * st.size * 2, Math.random() < 0.6 ? mc : '#' + pal.accent.getHexString());
    }
    if (boss) {
      this.fx.explosion(X, Z, 4, '#ffd36b');
      this.addShake(1.2);
      this.hitstop = 0.25;
      this.scene.remove(boss.root); boss.dispose(); this.bosses.delete(eid);
      return;
    }
    // Wegschleudern: ragdoll-artiger Flug mit Drehung und Aufprall
    const f = Math.min(9, 3 + (force || 0) / 60 + Math.random() * 2);
    this.corpses.push({
      type: st.type, pal, size: st.size, x: X, z: Z, y: 0,
      vx: Math.cos(dir) * f, vz: Math.sin(dir) * f, vy: 3 + Math.random() * 3 + (force || 0) / 120,
      yaw: st.yaw, tx: 0, tz: 0, sx: (Math.random() - 0.5) * 14, sz: (Math.random() - 0.5) * 14 + Math.sign(Math.cos(dir)) * 6,
      t: 0, tint: st.tint, bounced: 0,
    });
    if (this.corpses.length > 40) this.corpses.shift();
    if (st.size > 0.6) this.addShake(0.15);
  }

  // --- Bild --------------------------------------------------------------
  /**
   * view: { players, enemies, projs, hprojs, pickups, fields, allies, turrets, mines, bombs, arena }
   */
  frame(view, dt, focus) {
    if (this.lost) return;
    this.t += dt;
    const t = this.t;
    this.frameNo++;
    const fno = this.frameNo;
    const fx = this.fx;

    // Kamera folgt dem eigenen Spieler (sanft, mit Blick voraus)
    if (focus) {
      const fxp = focus.x * S, fzp = focus.y * S;
      const ahead = focus.lookX != null ? 0.6 : 0;
      const tx = fxp + (focus.lookX || 0) * ahead, tz = fzp + (focus.lookY || 0) * ahead;
      const k = 1 - Math.exp(-dt * 6);
      this.camTarget.x += (tx - this.camTarget.x) * k;
      this.camTarget.z += (tz - this.camTarget.z) * k;
      if (focus.snap) this.camTarget.set(tx, 0, tz);
    }
    const tilt = THREE.MathUtils.degToRad(this.camera.aspect < 1 ? 56 : 50);
    const d = this.camDist;
    let cx = this.camTarget.x, cz = this.camTarget.z + Math.cos(tilt) * d, cy = Math.sin(tilt) * d;
    // Wackeln (Trauma²)
    if (this.shake > 0) {
      this.shakeT += dt * 38;
      const s = this.shake * this.shake * 0.45;
      cx += Math.sin(this.shakeT * 1.3) * s; cy += Math.sin(this.shakeT * 1.7 + 1) * s * 0.6; cz += Math.cos(this.shakeT * 1.1 + 2) * s;
      this.shake = Math.max(0, this.shake - dt * 2.2);
    }
    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(this.camTarget.x, 0.4, this.camTarget.z);

    // Sonne + Schattenkamera folgen
    this.sun.position.set(this.camTarget.x - 7, 16, this.camTarget.z + 5);
    this.sun.target.position.set(this.camTarget.x, 0, this.camTarget.z);

    // Fackellichter: die nächsten Fackeln bekommen echte Lichter
    if (fno % 10 === 1 || !this.torchSel) {
      const list = this.arena.torches.slice().sort((a, b) => a.pos.distanceToSquared(this.camTarget) - b.pos.distanceToSquared(this.camTarget));
      this.torchSel = list.slice(0, this.torchLights.length);
    }
    this.torchLights.forEach((l, i) => {
      const tc = this.torchSel[i];
      if (!tc) { l.intensity = 0; return; }
      l.position.set(tc.pos.x, tc.pos.y + 0.2, tc.pos.z);
      // ein Stück in den Raum ziehen, damit die Wand nicht nur Fleck ist
      l.position.x -= Math.sign(tc.pos.x) * (Math.abs(tc.pos.x) > Math.abs(tc.pos.z) ? 0.5 : 0);
      l.position.z -= Math.sign(tc.pos.z) * (Math.abs(tc.pos.z) >= Math.abs(tc.pos.x) ? 0.5 : 0);
      l.intensity = this.look.torchI * (tc.flicker || 1);
    });
    this.arena.update(t, dt, view.arena || this.A);

    // Spieler
    const seen = new Set();
    for (const p of view.players) {
      seen.add(p.id);
      const h = this.hero(p);
      h.setWeapons(p.weapons || []);
      h.update(p, dt, t);
      fx.shadows.push(h.root.position.x, h.root.position.z, 1.0, 1.0, 0, C.setRGB(1, 1, 1), p.downed ? 0.5 : 0.8, 0.02);
      if (p.downed && !p.out) {
        const pr = p.reviveProg || 0;
        fx.ring(h.root.position.x, h.root.position.z, 1.1, 1.15, pr > 0 ? '#7bd44f' : '#ff6b4a', 0.05, 4);
      }
      if (p.id === this.selfId && this.q.lantern) {
        this.lantern.position.set(h.root.position.x, 2.4, h.root.position.z + 0.6);
        this.lantern.intensity = this.biomeId === 'wueste' ? 3 : 7;
      }
      // Orbitwaffen (kreisende Klingen)
      this.label(p, h);
    }
    for (const [id, h] of this.heroes) if (!seen.has(id)) { this.scene.remove(h.root); h.dispose(); this.heroes.delete(id); this.dropLabel(id); }

    // Gegner
    this.creatures.begin();
    for (const e of view.enemies) {
      if (e.boss) { this.drawBoss(e, dt); continue; }
      let st = this.estate.get(e.id);
      if (!st) {
        st = { born: t, walk: Math.random() * 6, sq: 0, sqV: 0, flash: 0, yaw: -e.facing + Math.PI / 2, atk: 0, hop: 0, lx: e.x, ly: e.y, type: e.type, pal: null, size: 0, x: 0, z: 0, charge: 0 };
        const ec = e.elite ? (ELITES[typeof e.elite === 'number' ? ELITE_LIST[e.elite - 1] : e.elite] || {}).color : null;
        st.pal = this.creatures.palette(e.type, enemyPal(e.type), ec);
        this.estate.set(e.id, st);
        fx.puff(e.x * S, e.y * S, 4, '#4a4038', 0.5, 0.8, 0.02);
      }
      st.seen = fno;
      const X = e.x * S, Z = e.y * S;
      const sp = Math.hypot(e.x - st.lx, e.y - st.ly) * S / Math.max(dt, 1e-4);
      st.lx = e.x; st.ly = e.y;
      st.walk += dt * (4 + Math.min(12, sp * 3));
      const want = -e.facing + Math.PI / 2;
      let dd = want - st.yaw; dd = Math.atan2(Math.sin(dd), Math.cos(dd));
      st.yaw += dd * Math.min(1, dt * 10);
      st.sqV += (-200 * st.sq - 14 * st.sqV) * dt; st.sq += st.sqV * dt;
      st.flash = Math.max(0, st.flash - dt * 7);
      st.atk = Math.max(0, st.atk - dt * 3);
      st.hop = Math.max(0, st.hop - dt * 2.5);
      st.charge = Math.max(0, st.charge - dt);
      st.size = e.r * S;
      st.x = X; st.z = Z; st.type = e.type;
      // Auftauchen aus dem Boden
      const age = t - st.born;
      let lift = 0;
      if (age < 0.8) { lift = -(1 - age / 0.8) * st.size * 2.2; if (fno % 3 === 0) fx.puff(X, Z, 1, '#4a4038', 0.35, 0.6, 0.02); }
      if (e.burrowed) { lift = -st.size * 2.1; if (fno % 4 === 0) fx.puff(X, Z, 1, '#5a4a3a', 0.3, 0.5, 0.02); }
      let tint = null, tintK = 0;
      if (e.frozT > 0) { tint = FROZEN; tintK = 0.65; }
      else if (e.burnT > 0) { tint = BURN; tintK = 0.25 + Math.sin(t * 20) * 0.1; if (fno % 3 === 0) fx.add.emit(X + (Math.random() - 0.5) * 0.3, 0.4 + Math.random() * st.size, Z + (Math.random() - 0.5) * 0.3, 0, 1.6, 0, 1, 0.5, 0.15, 0.45, 0.25, 0.05, -1, 1); }
      else if (e.poisT > 0) { tint = POISON; tintK = 0.35; if (fno % 5 === 0) fx.add.emit(X, 0.3 + Math.random() * st.size, Z, 0, 0.6, 0, 0.4, 0.9, 0.3, 0.6, 0.2, 0.05, -0.5, 1); }
      else if (e.slowT > 0) { tint = FROZEN; tintK = 0.25; }
      const fuse = e.ai === 'exploder' && e.st === 1 ? 1 : 0;
      if (fuse && fno % 2 === 0) fx.sparks(X, 0.8, Z, Math.random() * 6, 1, '#c0f06a', 2);
      const chargeLean = e.ai === 'charger' && e.st === 2 ? 0.35 : 0;
      this.creatures.draw(e.type, st.pal, {
        x: X, z: Z, yaw: st.yaw, size: st.size, walk: st.walk, t: t + e.id, sq: st.sq * 0.08 + (e.leader ? 0 : 0),
        flash: st.flash * 0.9, atk: st.atk, fuse, hop: st.hop, lift, tint, tintK, tiltX: chargeLean,
      });
      if (!e.burrowed) fx.shadows.push(X, Z, st.size * 2.4, st.size * 2.4, 0, C.setRGB(1, 1, 1), 0.75, 0.02);
      if (e.elite) fx.discs.push(X, Z, st.size * 3, st.size * 3, 0, C.set(st.pal.accent), 0.25 + Math.sin(t * 4) * 0.08, 0.035);
    }
    for (const [id, st] of this.estate) if (st.seen !== fno && !this.bosses.has(id)) this.estate.delete(id);
    for (const [id, b] of this.bosses) if (!view.enemies.some((e) => e.id === id)) { this.scene.remove(b.root); b.dispose(); this.bosses.delete(id); }

    // Leichen (fliegen, prallen auf, versinken)
    this.corpses = this.corpses.filter((c) => (c.t += dt) < 1.6);
    for (const c of this.corpses) {
      c.vy -= 22 * dt;
      c.x += c.vx * dt; c.z += c.vz * dt; c.y += c.vy * dt;
      c.tx += c.sx * dt; c.tz += c.sz * dt;
      if (c.y < 0) { c.y = 0; if (c.vy < -2) { c.vy *= -0.32; c.bounced++; fx.puff(c.x, c.z, 2, '#5a5048', c.size * 0.8, 0.5, 0.05); } else c.vy = 0; c.vx *= 0.55; c.vz *= 0.55; c.sx *= 0.5; c.sz *= 0.5; }
      const sink = c.t > 1.1 ? (c.t - 1.1) / 0.5 : 0;
      const lim = this.A ? this.A.halfW * S - 0.3 : 99;
      if (Math.abs(c.x) > lim) { c.x = Math.sign(c.x) * lim; c.vx *= -0.4; }
      if (Math.abs(c.z) > lim) { c.z = Math.sign(c.z) * lim; c.vz *= -0.4; }
      this.creatures.draw(c.type, c.pal, { x: c.x, z: c.z, yaw: c.yaw, size: c.size * (1 - sink * 0.4), walk: 0, t, sq: 0, flash: Math.max(0, 0.6 - c.t * 3), lift: c.y - sink * c.size * 2, tiltX: c.tx, tiltZ: c.tz, tint: DEAD, tintK: Math.min(0.6, c.t) });
    }

    // Verbündete, Türme, Minen, Bomben, Beute
    for (const a of view.allies || []) this.creatures.draw('ally', ALLY_PAL, { x: a.x * S, z: a.y * S, yaw: -a.facing + Math.PI / 2, size: 0.34, walk: t * 10, t: t + a.id, sq: 0 });
    for (const tr of view.turrets || []) this.creatures.draw('turret', this.creatures.palette('turret' + tr.color, { main: tr.color || '#6fe0c0', accent: '#4a5560', eye: tr.color || '#6fe0c0' }), { x: tr.x * S, z: tr.y * S, yaw: -tr.facing + Math.PI / 2, size: 0.36, t, sq: 0 });
    for (const m of view.mines || []) this.creatures.draw('mine', ALLY_PAL, { x: m.x * S, z: m.y * S, yaw: 0, size: 0.28, t: t * (m.arm > 0 ? 0.3 : 1), sq: 0 });
    for (const b of view.bombs || []) {
      const k = 1 - b.fuse / (b.max || 1);
      this.creatures.draw('bomb', ALLY_PAL, { x: b.x * S, z: b.y * S, yaw: 0, size: 0.32 * (1 + k * 0.2), t: t * (1 + k * 3), sq: Math.sin(t * 20 * (1 + k)) * 0.05 * k, flash: k > 0.7 ? (Math.sin(t * 40) > 0 ? 0.8 : 0) : 0 });
      fx.discs.push(b.x * S, b.y * S, 140 * S * 2, 140 * S * 2, 0, C.set('#ff6b4a'), 0.12 + k * 0.2, 0.03);
    }
    for (const it of view.pickups || []) {
      const X = it.x * S, Z = it.y * S;
      const type = it.kind;
      const size = type === 'knolle' ? (it.value >= 5 ? 0.24 : 0.16) : 0.3;
      this.creatures.draw(type, PICK_PAL, { x: X, z: Z, yaw: 0, size, t: t + it.id * 0.37, sq: 0 });
      if (type !== 'knolle' || ((it.id + fno) % 9 === 0)) fx.add.emit(X + (Math.random() - 0.5) * 0.2, 0.3, Z + (Math.random() - 0.5) * 0.2, 0, 0.8, 0, type === 'knolle' ? 1 : type === 'heal' ? 1 : 0.75, type === 'knolle' ? 0.8 : type === 'heal' ? 0.4 : 0.45, type === 'knolle' ? 0.3 : type === 'heal' ? 0.5 : 0.95, 0.5, 0.12, 0.02, -0.5, 1);
    }
    this.creatures.end();

    // Geschosse
    let n = 0;
    const pm = this.projMesh;
    const M4 = M4tmp;
    const drawProj = (p, hostile) => {
      if (n >= 600) return;
      const X = p.x * S, Z = p.y * S;
      const r = Math.max(0.06, p.r * S * (hostile ? 1.0 : 0.8));
      M4.makeScale(r, r, r); M4.setPosition(X, hostile ? 0.7 : 0.65, Z);
      pm.setMatrixAt(n, M4);
      C.set(p.color || '#ffffff');
      pm.instanceColor.setXYZ(n, C.r * 2, C.g * 2, C.b * 2);
      n++;
      // Leuchtspur
      if ((fno + p.id) % (this.q.fxMul < 0.6 ? 3 : 1) === 0) fx.add.emit(X, hostile ? 0.7 : 0.65, Z, 0, 0, 0, C.r, C.g, C.b, 0.22, r * 3.2, r * 0.8, 0, 0);
    };
    for (const p of view.projs || []) drawProj(p, false);
    for (const p of view.hprojs || []) drawProj(p, true);
    pm.count = n;
    pm.instanceMatrix.needsUpdate = true; pm.instanceColor.needsUpdate = true;

    // Kreisende Waffen (orbit) — Sicht liefert orbiters [{x,y,color}]
    let on = 0;
    for (const o of view.orbiters || []) {
      if (on >= 64) break;
      M4.makeRotationY(t * 12); M4tmp2.makeScale(0.22, 0.22, 0.22); M4.multiply(M4tmp2); M4.setPosition(o.x * S, 0.6, o.y * S);
      this.orbMesh.setMatrixAt(on, M4); C.set(o.color); this.orbMesh.instanceColor.setXYZ(on, C.r, C.g, C.b); on++;
    }
    this.orbMesh.count = on; this.orbMesh.instanceMatrix.needsUpdate = true; if (this.orbMesh.instanceColor) this.orbMesh.instanceColor.needsUpdate = true;

    // Felder und Warnungen am Boden
    for (const f of view.fields || []) {
      const X = f.x * S, Z = f.y * S, R = f.r * S;
      const k = Math.min(1, f.t / 0.4, (f.max - (f.max - f.t)) / 0.4);
      C.set(f.color || '#ffffff');
      if (f.kind === 'fire' || f.kind === 'spore' || f.kind === 'poison') fx.glows.push(X, Z, R * 2.6, R * 2.6, 0, C, (f.kind === 'fire' ? 0.55 : 0.4) * Math.min(1, k), 0.03);
      else fx.discs.push(X, Z, R * 2, R * 2, t * 0.3, C, (f.hostile ? 0.45 : 0.32) * Math.min(1, k), 0.035);
      const rate = f.kind === 'fire' ? 2 : 1;
      if ((fno + f.id) % Math.max(1, Math.round(3 / (this.q.fxMul * rate))) === 0) {
        const a = Math.random() * 6.28, rr = Math.sqrt(Math.random()) * R;
        if (f.kind === 'fire') fx.add.emit(X + Math.cos(a) * rr, 0.1, Z + Math.sin(a) * rr, 0, 1.4 + Math.random(), 0, 1, 0.45, 0.12, 0.5, 0.35, 0.05, -1, 1);
        else if (f.kind === 'spore' || f.kind === 'poison') fx.smoke.emit(X + Math.cos(a) * rr, 0.2, Z + Math.sin(a) * rr, 0, 0.5, 0, C.r, C.g, C.b, 1.2, R * 0.4, R * 0.9, -0.2, 1);
        else fx.add.emit(X + Math.cos(a) * rr, 0.1, Z + Math.sin(a) * rr, 0, 1, 0, C.r, C.g, C.b, 0.8, 0.18, 0.02, -1, 1);
      }
    }
    this.tells = this.tells.filter((tl) => (tl.t += dt) < tl.dur);
    for (const tl of this.tells) {
      const k = tl.t / tl.dur;
      let X = tl.x, Z = tl.z;
      const st = this.estate.get(tl.eid), b = this.bosses.get(tl.eid);
      if (tl.follow && (st || b)) { const p = b ? b.root.position : st; X = p.x; Z = p.z; }
      if (tl.shape === 'line') {
        const len = 8, w = (st ? st.size : 1) * 2.2;
        fx.streaks.spawn(X, Z, tl.a, len * k, w, '#' + tl.c.getHexString(), 0.05, 0.05, 0.6);
      } else if (tl.r > 0) {
        fx.discs.push(X, Z, tl.r * 2 * k, tl.r * 2 * k, 0, tl.c, 0.35 + k * 0.25, 0.04);
        fx.rings.push(X, Z, tl.r * 2, tl.r * 2, 0, tl.c, 0.6 + Math.sin(t * 30) * 0.2, 0.05);
      }
    }

    // Raketen (Feuerwerk-Artefakt)
    if (this.rockets) {
      this.rockets = this.rockets.filter((r) => (r.t += dt) < r.dur);
      for (const r of this.rockets) {
        const k = r.t / r.dur, X = r.x1 + (r.x2 - r.x1) * k, Z = r.z1 + (r.z2 - r.z1) * k, Y = 0.6 + Math.sin(k * Math.PI) * 3;
        C.set(r.c); fx.add.emit(X, Y, Z, 0, 0, 0, C.r, C.g, C.b, 0.4, 0.5, 0.05, 0, 0);
      }
    }

    fx.shadows.end(); fx.shadows.begin();
    fx.discs.end(); fx.discs.begin();
    fx.glows.end(); fx.glows.begin();
    fx.update(dt, this.camera, this.w, this.h, (pid) => this.posOf(pid));

    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
  }

  drawBoss(e, dt) {
    let b = this.bosses.get(e.id);
    if (!b) {
      b = new Boss3D(e.type);
      b.root.traverse((o) => { if (o.isMesh) o.castShadow = this.q.shadows; });
      this.scene.add(b.root);
      this.bosses.set(e.id, b);
      this.estate.set(e.id, { born: this.t, pal: this.creatures.palette('boss' + e.type, (BOSSES[e.type] || {}).pal || { main: '#c98f4e', accent: '#f0c93a', eye: '#ffd36b' }), size: e.r * S, x: 0, z: 0, yaw: 0, type: e.type, sq: 0, sqV: 0, flash: 0, seen: this.frameNo });
      this.fx.explosion(e.x * S, e.y * S, 3, '#ff6b4a');
      this.addShake(0.8);
    }
    const st = this.estate.get(e.id);
    st.seen = this.frameNo; st.x = e.x * S; st.z = e.y * S; st.size = e.r * S;
    b.update(e, dt);
    // Auftritt: aus dem Boden steigen
    const age = this.t - st.born;
    if (age < 1.6) { b.root.position.y = -(1 - age / 1.6) * 3; if (this.frameNo % 2 === 0) this.fx.puff(st.x, st.z, 2, '#4a4038', 1.2, 1, 0.05); }
    this.fx.shadows.push(st.x, st.z, st.size * 2.6, st.size * 2.6, 0, C.setRGB(1, 1, 1), 0.85, 0.02);
  }

  label(p, h) {
    if (p.id === this.selfId) { if (this.labels.has(p.id)) this.dropLabel(p.id); return; }
    if (!this.overlay.labels || !p.name) return;
    let el = this.labels.get(p.id);
    if (!el) {
      el = document.createElement('div'); el.className = 'plabel';
      el.innerHTML = '<span class="pn"></span><span class="pb"><i></i></span>';
      this.overlay.labels.appendChild(el);
      this.labels.set(p.id, el);
    }
    el.querySelector('.pn').textContent = p.name || '';
    el.querySelector('i').style.width = Math.round(100 * Math.max(0, p.hp) / Math.max(1, p.maxHp)) + '%';
    el.classList.toggle('down', !!p.downed);
    tmpV.set(h.root.position.x, 1.75, h.root.position.z).project(this.camera);
    el.style.transform = `translate3d(${((tmpV.x * 0.5 + 0.5) * this.w).toFixed(0)}px,${((-tmpV.y * 0.5 + 0.5) * this.h).toFixed(0)}px,0) translate(-50%,-100%)`;
  }
  dropLabel(id) { const el = this.labels.get(id); if (el) { el.remove(); this.labels.delete(id); } }

  /** Weltposition (px) → Bildschirm, z. B. für Hinweise. */
  project(x, y, h = 0) {
    tmpV.set(x * S, h, y * S).project(this.camera);
    return { x: (tmpV.x * 0.5 + 0.5) * this.w, y: (-tmpV.y * 0.5 + 0.5) * this.h };
  }

  dispose() {
    for (const h of this.heroes.values()) h.dispose();
    this.renderer.dispose();
  }
}

const M4tmp = new THREE.Matrix4(), M4tmp2 = new THREE.Matrix4();
const FROZEN = new THREE.Color('#9fd8ff'), BURN = new THREE.Color('#ff7a2a'), POISON = new THREE.Color('#8fd14f'), DEAD = new THREE.Color('#2a2420');
const ALLY_PAL = { main: new THREE.Color('#c98f4e'), accent: new THREE.Color('#8a949e'), eye: new THREE.Color('#ffe79a'), dark: new THREE.Color('#3a2a1a') };
const PICK_PAL = { main: new THREE.Color('#d9a84a'), accent: new THREE.Color('#c06ff0'), eye: new THREE.Color('#ff4a5a'), dark: new THREE.Color('#3a2a1a') };
