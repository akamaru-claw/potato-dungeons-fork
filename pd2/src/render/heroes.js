// Kartoffel-Helden: Körper aus verformter Kugel mit echter PBR-Haut,
// Augen mit Lidern, schwebende Hände, Füße und je Figur ein Erkennungsmerkmal.
// Animation komplett prozedural: Federn für Squash & Stretch, Gangzyklus,
// Neigen in die Laufrichtung, Blinzeln, Rolle, Treffer, Umfallen.

import * as THREE from 'three';
import { skinAlbedo, skinNormal } from './textures.js';
import { makeWeaponMesh } from './weapons3d.js';

export const S = 1 / 40; // Pixel → Meter

export const HERO_LOOK = {
  knolle: { base: '#cfa466', speck: '#6a4a24', scale: [1, 1.12, 0.92], rough: 0.78, acc: 'sprout' },
  pommes: { base: '#efd27a', speck: '#b08a3a', scale: [0.78, 1.36, 0.74], rough: 0.7, acc: 'band' },
  suess: { base: '#c4553a', speck: '#6a2010', scale: [0.88, 1.24, 0.86], rough: 0.72, acc: 'leaf' },
  chips: { base: '#f0cc62', speck: '#c08a3a', scale: [1.2, 0.72, 1.1], rough: 0.55, acc: 'salt' },
  golden: { base: '#f2c24a', speck: '#a06a10', scale: [1, 1.1, 0.94], rough: 0.28, metal: 0.95, acc: 'crown' },
  schatten: { base: '#3a2f4a', speck: '#120c1a', scale: [0.96, 1.14, 0.92], rough: 0.6, acc: 'hood', glowEyes: '#b89cff' },
  regenbogen: { base: '#e8d8f0', speck: '#a080c0', scale: [1, 1.1, 0.94], rough: 0.3, irid: true, acc: 'star' },
  teufel: { base: '#b8322a', speck: '#4a0a08', scale: [0.98, 1.14, 0.92], rough: 0.6, acc: 'horns' },
  frost: { base: '#a8d0e8', speck: '#5a8aa8', scale: [1, 1.1, 0.94], rough: 0.35, acc: 'ice', glowEyes: '#d8f6ff' },
  stahl: { base: '#8a949e', speck: '#3a424a', scale: [1.04, 1.08, 0.98], rough: 0.38, metal: 0.85, acc: 'helmet' },
};

// Eine verformte Grundform je Figur, damit jede Kartoffel ihre eigenen Beulen hat.
function potatoGeometry(seed, sc) {
  const g = new THREE.SphereGeometry(0.5, 40, 28);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  const r = (k) => Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453 % 1;
  const lumps = [];
  for (let i = 0; i < 7; i++) lumps.push([new THREE.Vector3(r(i) - 0.5, r(i + 9) - 0.5, r(i + 19) - 0.5).normalize(), 0.03 + Math.abs(r(i + 31)) * 0.05]);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = v.clone().normalize();
    let d = 0;
    for (const [dir, amt] of lumps) d += Math.max(0, n.dot(dir) - 0.55) * amt * 4;
    // leichtes Birnenprofil: unten breiter
    const pear = 1 + (0.5 - (v.y + 0.5)) * 0.12;
    v.multiplyScalar(1 + d);
    v.x *= sc[0] * pear; v.y *= sc[1]; v.z *= sc[2] * pear;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  g.translate(0, 0.5 * sc[1], 0);
  return g;
}

const eyeWhiteMat = new THREE.MeshPhysicalMaterial({ color: 0xfaf6ee, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.08 });
const pupilMat = new THREE.MeshStandardMaterial({ color: 0x0c0a0a, roughness: 0.2 });
const mouthMat = new THREE.MeshStandardMaterial({ color: 0x3a1410, roughness: 0.6 });
const handGeo = new THREE.SphereGeometry(0.1, 16, 12);
const footGeo = new THREE.SphereGeometry(0.12, 16, 10);
footGeo.scale(1, 0.55, 1.35);
const eyeGeo = new THREE.SphereGeometry(0.105, 20, 14);
const pupilGeo = new THREE.SphereGeometry(0.052, 12, 10);
const lidGeo = new THREE.SphereGeometry(0.112, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);

const matCache = {};
function bodyMaterial(charId) {
  if (matCache[charId]) return matCache[charId];
  const L = HERO_LOOK[charId] || HERO_LOOK.knolle;
  const opts = {
    map: skinAlbedo(L.base, L.speck, charId.length * 13 + 5), normalMap: skinNormal(), normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: L.rough, metalness: L.metal || 0,
  };
  let m;
  if (L.irid) m = new THREE.MeshPhysicalMaterial({ ...opts, iridescence: 1, iridescenceIOR: 1.6, iridescenceThicknessRange: [180, 620], clearcoat: 0.6 });
  else if (charId === 'chips' || charId === 'frost') m = new THREE.MeshPhysicalMaterial({ ...opts, clearcoat: 0.7, clearcoatRoughness: 0.3, sheen: 0.4, sheenColor: new THREE.Color(L.base) });
  else m = new THREE.MeshStandardMaterial(opts);
  m.emissive = new THREE.Color(0x000000);
  matCache[charId] = m.clone();
  return m;
}

function accessory(kind, L) {
  const g = new THREE.Group();
  const std = (c, r = 0.6, mt = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: mt });
  const top = L.scale[1];
  switch (kind) {
    case 'sprout': {
      const leaf = new THREE.SphereGeometry(0.09, 10, 8); leaf.scale(1.6, 0.25, 0.7);
      for (let i = 0; i < 2; i++) { const m = new THREE.Mesh(leaf, std('#5fa83a', 0.5)); m.position.set(i ? 0.07 : -0.07, top + 0.06, 0); m.rotation.z = i ? -0.6 : 0.6; g.add(m); }
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.1), std('#6fae42')); st.position.y = top + 0.02; g.add(st);
      break;
    }
    case 'band': {
      const t = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.035, 8, 32), std('#d8282a', 0.45)); t.rotation.x = Math.PI / 2; t.position.y = top * 0.78; t.scale.set(1.1, 1, 1.0); g.add(t);
      break;
    }
    case 'leaf': {
      const leaf = new THREE.SphereGeometry(0.12, 10, 8); leaf.scale(0.5, 1.7, 0.2);
      for (let i = -1; i <= 1; i++) { const m = new THREE.Mesh(leaf, std('#4f9a3a', 0.5)); m.position.set(i * 0.06, top + 0.12, 0); m.rotation.z = -i * 0.5; g.add(m); }
      break;
    }
    case 'salt': {
      const cg = new THREE.BoxGeometry(0.035, 0.035, 0.035);
      const mm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.15, transparent: true, opacity: 0.85 });
      for (let i = 0; i < 9; i++) { const m = new THREE.Mesh(cg, mm); const a = i * 2.4; m.position.set(Math.cos(a) * 0.22 * (i % 3 + 1) / 3, top - 0.02, Math.sin(a) * 0.2 * (i % 3 + 1) / 3); m.rotation.set(a, a * 2, 0); g.add(m); }
      break;
    }
    case 'crown': {
      const mat = std('#ffd34a', 0.25, 1);
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.1, 16, 1, true), mat); ring.position.y = top + 0.02; g.add(ring);
      for (let i = 0; i < 5; i++) { const s = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.12, 6), mat); const a = i / 5 * Math.PI * 2; s.position.set(Math.cos(a) * 0.2, top + 0.12, Math.sin(a) * 0.2); g.add(s); }
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.035), new THREE.MeshStandardMaterial({ color: 0xff3050, emissive: 0x801020, roughness: 0.1 })); gem.position.set(0, top + 0.03, 0.21); g.add(gem);
      break;
    }
    case 'hood': {
      const h = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.55, 20, 1, true), new THREE.MeshStandardMaterial({ color: 0x1a1424, roughness: 0.9, side: THREE.DoubleSide }));
      h.position.y = top * 0.92; h.rotation.x = -0.25; h.position.z = -0.04; g.add(h);
      break;
    }
    case 'star': {
      const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.1), new THREE.MeshStandardMaterial({ color: 0xfff0a0, emissive: 0xffc040, emissiveIntensity: 1.6 }));
      s.position.y = top + 0.25; s.name = 'float'; g.add(s);
      break;
    }
    case 'horns': {
      const mat = std('#2a1010', 0.4);
      for (let i = 0; i < 2; i++) { const c = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.2, 10), mat); c.position.set(i ? 0.14 : -0.14, top - 0.02, 0.02); c.rotation.z = i ? -0.45 : 0.45; g.add(c); }
      const tail = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.018, 6, 16, Math.PI * 1.3), mat); tail.position.set(0, 0.25, -0.42); tail.rotation.y = Math.PI / 2; g.add(tail);
      break;
    }
    case 'ice': {
      const mat = new THREE.MeshStandardMaterial({ color: 0xd8f6ff, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.8, emissive: 0x3a7090, emissiveIntensity: 0.8 });
      for (let i = 0; i < 5; i++) { const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.07), mat); const a = i / 5 * Math.PI * 2; c.scale.set(0.6, 1.8, 0.6); c.position.set(Math.cos(a) * 0.14, top + 0.06, Math.sin(a) * 0.14); c.rotation.z = Math.cos(a) * 0.4; g.add(c); }
      break;
    }
    case 'helmet': {
      const mat = std('#6a747e', 0.3, 1);
      const h = new THREE.Mesh(new THREE.SphereGeometry(0.4, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2.2), mat); h.position.y = top * 0.68; h.scale.set(1.05, 0.9, 1.05); g.add(h);
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.42), std('#c83a2a', 0.5)); fin.position.y = top + 0.05; g.add(fin);
      break;
    }
  }
  return g;
}

/** Ein animierbares Kartoffel-Modell. */
export class PotatoHero {
  constructor(charId, opts = {}) {
    this.charId = charId;
    const L = HERO_LOOK[charId] || HERO_LOOK.knolle;
    this.L = L;
    this.root = new THREE.Group();          // Position + Blickrichtung
    this.bodyPivot = new THREE.Group();     // Squash, Neigen, Rolle
    this.root.add(this.bodyPivot);
    this.body = new THREE.Mesh(potatoGeometry(charId.length + charId.charCodeAt(0), L.scale), bodyMaterial(charId).clone());
    this.body.castShadow = true;
    this.bodyPivot.add(this.body);
    this.mat = this.body.material;
    this.baseEmissive = L.glowEyes ? 0 : 0;
    // Gesicht (+z ist vorne)
    const face = new THREE.Group();
    const h = L.scale[1];
    const fz = 0.5 * L.scale[2] * 0.92;
    face.position.set(0, h * 0.62, fz);
    this.bodyPivot.add(face);
    this.eyes = []; this.lids = []; this.pupils = [];
    const pm = L.glowEyes ? new THREE.MeshStandardMaterial({ color: L.glowEyes, emissive: L.glowEyes, emissiveIntensity: 2.2 }) : pupilMat;
    for (let i = 0; i < 2; i++) {
      const eg = new THREE.Group();
      eg.position.set((i ? 1 : -1) * 0.14 * Math.min(1.1, L.scale[0]), 0, 0);
      const w = new THREE.Mesh(eyeGeo, eyeWhiteMat); eg.add(w);
      const pu = new THREE.Mesh(pupilGeo, pm); pu.position.z = 0.075; eg.add(pu);
      const lid = new THREE.Mesh(lidGeo, this.mat); lid.rotation.x = -Math.PI * 0.5; lid.scale.set(1, 1, 0.05); eg.add(lid);
      face.add(eg);
      this.eyes.push(eg); this.pupils.push(pu); this.lids.push(lid);
    }
    this.mouth = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.016, 6, 14, Math.PI), mouthMat);
    this.mouth.position.set(0, -0.15, 0.02); this.mouth.rotation.z = Math.PI;
    face.add(this.mouth);
    this.face = face;
    // Merkmal
    this.acc = accessory(L.acc, L);
    this.bodyPivot.add(this.acc);
    this.floaty = this.acc.getObjectByName('float');
    // Hände und Füße hängen am root, damit sie nicht mitgestaucht werden
    this.hands = [new THREE.Mesh(handGeo, this.mat), new THREE.Mesh(handGeo, this.mat)];
    this.feet = [new THREE.Mesh(footGeo, this.mat), new THREE.Mesh(footGeo, this.mat)];
    for (const m of [...this.hands, ...this.feet]) { m.castShadow = true; this.root.add(m); }
    // Waffen schweben im Kreis (wie ein Gefolge aus Werkzeug)
    this.weaponRing = new THREE.Group();
    this.root.add(this.weaponRing);
    this.weapons = [];
    this.weaponIds = '';
    // Zustand der Federn
    this.sq = 0; this.sqV = 0;           // Squash-Feder (y-Stauchung)
    this.lean = 0; this.leanSide = 0;
    this.walk = 0; this.blinkT = 1 + Math.random() * 3; this.blink = 0;
    this.yaw = 0; this.roll = 0; this.flash = 0; this.down = 0; this.alpha = 1;
    this.lastX = 0; this.lastZ = 0; this.t = Math.random() * 10;
    this.attackT = 0;
    this.scale = opts.scale || 1;
    this.root.scale.setScalar(this.scale);
  }

  setWeapons(ids) {
    const key = ids.join(',');
    if (key === this.weaponIds) return;
    this.weaponIds = key;
    for (const w of this.weapons) this.weaponRing.remove(w.obj);
    this.weapons = ids.map((id) => ({ id, obj: makeWeaponMesh(id), anim: 0, aim: 0, kind: 0 }));
    for (const w of this.weapons) this.weaponRing.add(w.obj);
  }

  /** Waffe i greift an (Ereignis aus der Simulation). */
  attack(i, angle) {
    const w = this.weapons[i];
    if (!w) return;
    w.anim = 1; w.aim = angle;
    this.attackT = 0.25;
    this.kick(-0.06);
  }

  kick(v) { this.sqV += v * 30; }
  hit() { this.flash = 1; this.kick(0.14); }

  /**
   * @param s  Sicht-Zustand {x,y,facing,aim,moving,rolling,downed,invis,hp,maxHp}
   */
  update(s, dt, t) {
    this.t += dt;
    const x = s.x * S, z = s.y * S;
    const vx = (x - this.lastX) / Math.max(dt, 1e-4), vz = (z - this.lastZ) / Math.max(dt, 1e-4);
    this.lastX = x; this.lastZ = z;
    const speed = Math.min(8, Math.hypot(vx, vz));
    this.root.position.set(x, 0, z);
    // Blickrichtung: beim Laufen in Laufrichtung, sonst zum Ziel
    const want = -(s.moving || s.rolling ? s.facing : (s.aim != null ? s.aim : s.facing)) + Math.PI / 2;
    let d = want - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, dt * 14);
    this.root.rotation.y = this.yaw;

    // Feder für Squash & Stretch (kritisch gedämpft ~)
    const k = 220, c = 16;
    this.sqV += (-k * this.sq - c * this.sqV) * dt;
    this.sq += this.sqV * dt;
    const moving = speed > 0.5 && !s.downed;
    if (moving) this.walk += dt * (5 + speed * 1.6);
    const bob = moving ? Math.abs(Math.sin(this.walk)) : 0;
    const breathe = Math.sin(this.t * 2.2) * 0.018;
    let sy = 1 + this.sq + breathe - bob * 0.05;
    const sxz = 1 / Math.sqrt(Math.max(0.5, sy));
    // Neigen in die Bewegung
    const targetLean = moving ? Math.min(0.22, speed * 0.04) : 0;
    this.lean += (targetLean - this.lean) * Math.min(1, dt * 10);

    // Rolle
    if (s.rolling > 0) this.roll += dt * 26; else this.roll *= Math.exp(-dt * 20);
    // Umfallen
    const downT = s.downed ? 1 : 0;
    this.down += (downT - this.down) * Math.min(1, dt * 6);

    this.bodyPivot.position.y = bob * 0.09 + (s.rolling > 0 ? 0.08 : 0);
    this.bodyPivot.scale.set(sxz, sy, sxz);
    this.bodyPivot.rotation.set(this.lean + (s.rolling > 0 ? this.roll : 0) + this.down * 1.45, 0, 0);
    if (this.down > 0.02) this.bodyPivot.position.y = 0.05 + (1 - this.down) * this.bodyPivot.position.y;

    // Blinzeln
    this.blinkT -= dt;
    if (this.blinkT <= 0) { this.blink = 1; this.blinkT = 1.5 + Math.random() * 3.5; }
    this.blink = Math.max(0, this.blink - dt * 7);
    const lidClose = s.downed ? 1 : this.flash > 0.3 ? 0.7 : Math.sin(this.blink * Math.PI);
    for (const lid of this.lids) lid.scale.z = 0.05 + lidClose * 1.0;
    // Pupillen schauen zum Ziel / wackeln
    const look = s.aim != null ? Math.atan2(Math.sin(-s.aim + Math.PI / 2 - this.yaw), Math.cos(-s.aim + Math.PI / 2 - this.yaw)) : 0;
    for (const pu of this.pupils) { pu.position.x = Math.max(-0.035, Math.min(0.035, look * 0.03)); pu.position.y = s.downed ? 0 : 0.01 + Math.sin(this.t * 0.7) * 0.008; }
    this.mouth.scale.set(1, this.attackT > 0 ? 1.8 : this.flash > 0.2 ? -1.2 : 1, 1);

    // Hände: schwingen beim Laufen, greifen beim Angriff nach vorn
    const hs = Math.sin(this.walk) * (moving ? 0.12 : 0.02);
    const hy = 0.38 * this.L.scale[1] + Math.sin(this.t * 3) * 0.02;
    const hx = 0.36 * Math.max(0.9, this.L.scale[0]);
    this.hands[0].position.set(-hx, hy - this.down * 0.3, hs + (this.attackT > 0 ? 0.12 : 0));
    this.hands[1].position.set(hx, hy - this.down * 0.3, -hs + (this.attackT > 0 ? 0.18 : 0));
    // Füße: Schrittzyklus
    for (let i = 0; i < 2; i++) {
      const ph = this.walk + i * Math.PI;
      const step = moving ? Math.sin(ph) : 0;
      this.feet[i].position.set((i ? 1 : -1) * 0.17, 0.05 + Math.max(0, Math.cos(ph)) * (moving ? 0.08 : 0), step * 0.14);
      this.feet[i].rotation.x = moving ? -step * 0.4 : 0;
      this.feet[i].visible = this.down < 0.6;
    }
    if (this.attackT > 0) this.attackT -= dt;

    // Treffer-Blitz
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 5);
    this.mat.emissive.setRGB(this.flash * 0.9, this.flash * 0.15, this.flash * 0.1);
    // Unsichtbar (Schattenschleier) oder Unverwundbarkeit blinkt
    const blinkInv = s.invuln > 0 && !s.downed && Math.sin(t * 40) > 0.3;
    this.root.visible = !(blinkInv && s.invuln < 1.1);
    if (this.floaty) { this.floaty.position.y = this.L.scale[1] + 0.25 + Math.sin(this.t * 2.4) * 0.05; this.floaty.rotation.y += dt * 2; }

    // Waffen im Kreis
    const n = this.weapons.length;
    this.weaponRing.rotation.y = -this.yaw; // Ring dreht nicht mit dem Körper
    for (let i = 0; i < n; i++) {
      const w = this.weapons[i];
      const base = (i / Math.max(1, n)) * Math.PI * 2 + this.t * 0.6;
      const r = 0.72 + (n > 4 ? 0.12 : 0);
      w.anim = Math.max(0, w.anim - dt * 4);
      const lunge = Math.sin(w.anim * Math.PI) * 0.35;
      const ax = Math.cos(w.aim), az = Math.sin(w.aim);
      const px = Math.cos(base) * r, pz = Math.sin(base) * r;
      w.obj.position.set(px + ax * lunge, 0.62 + Math.sin(this.t * 2 + i) * 0.05, pz + az * lunge);
      // Spitze zeigt zum Ziel (Welt), Hiebwaffen schwingen dabei durch
      const swing = w.obj.userData.swing ? (w.anim > 0 ? (w.anim - 0.5) * 2.4 : 0) : 0;
      w.obj.rotation.set(0, -w.aim + swing, 0);
      w.obj.visible = !s.downed;
    }
  }

  dispose() {
    this.root.traverse((o) => { if (o.geometry && o.geometry !== handGeo && o.geometry !== footGeo && o.geometry !== eyeGeo && o.geometry !== pupilGeo && o.geometry !== lidGeo) o.geometry.dispose(); });
    this.mat.dispose();
  }
}
