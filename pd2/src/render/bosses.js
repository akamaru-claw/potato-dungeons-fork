// Bossmodelle: einzeln gebaut, detaillierter als normale Gegner, mit eigenen
// Animationen für Laufen, Ausholen (Tell), Phasenwechsel und Treffer.

import * as THREE from 'three';
import { skinAlbedo, skinNormal, organicNormal } from './textures.js';

const S = 1 / 40;

function std(o) { const m = new THREE.MeshStandardMaterial(o); m.userData.flash = true; return m; }
function phys(o) { const m = new THREE.MeshPhysicalMaterial(o); m.userData.flash = true; return m; }
const glowM = (c, i = 2.5) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: i });

function add(parent, geo, mat, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, name) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.scale.set(sx, sy, sz);
  m.castShadow = true;
  if (name) m.name = name;
  parent.add(m);
  return m;
}

function lumpy(r, seed, amt = 0.08) {
  const g = new THREE.SphereGeometry(r, 48, 32);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = Math.sin(v.x * 7 + seed) * Math.sin(v.y * 6 + seed * 2) * Math.sin(v.z * 8 + seed * 3);
    v.multiplyScalar(1 + n * amt);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function eyes(parent, y, z, x, r, color) {
  const out = [];
  const white = new THREE.MeshPhysicalMaterial({ color: 0xfaf6ee, roughness: 0.15, clearcoat: 1 });
  const pupil = color ? glowM(color, 3) : new THREE.MeshStandardMaterial({ color: 0x0a0808, roughness: 0.2 });
  for (let i = 0; i < 2; i++) {
    const g = new THREE.Group(); g.position.set((i ? 1 : -1) * x, y, z);
    add(g, new THREE.SphereGeometry(r, 20, 14), white);
    add(g, new THREE.SphereGeometry(r * 0.5, 14, 10), pupil, 0, 0, r * 0.7);
    parent.add(g); out.push(g);
  }
  return out;
}

const BUILD = {
  kartoffelkoenig(g) {
    const body = add(g, lumpy(1, 3, 0.06), std({ map: skinAlbedo('#c98f4e', '#5a3a1a', 17), normalMap: skinNormal(), roughness: 0.75 }), 0, 1.15, 0, 1.0, 1.15, 0.95, 'body');
    const cape = add(g, new THREE.CylinderGeometry(0.95, 1.25, 1.6, 24, 1, true, Math.PI * 0.55, Math.PI * 0.9), std({ color: 0x8a1a2a, roughness: 0.85, side: THREE.DoubleSide }), 0, 0.95, -0.05, 1, 1, 1, 'cape');
    cape.rotation.y = Math.PI;
    const gold = std({ color: 0xffcf4a, metalness: 1, roughness: 0.22 });
    const crown = new THREE.Group(); crown.position.y = 2.3; crown.name = 'crown'; g.add(crown);
    add(crown, new THREE.CylinderGeometry(0.5, 0.55, 0.28, 24, 1, true), gold);
    for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2; const s = add(crown, new THREE.ConeGeometry(0.09, 0.32, 6), gold, Math.cos(a) * 0.5, 0.28, Math.sin(a) * 0.5); s.rotation.z = 0; }
    for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2 + 0.3; add(crown, new THREE.OctahedronGeometry(0.07), glowM(0xff3050, 1.5), Math.cos(a) * 0.53, 0.05, Math.sin(a) * 0.53); }
    const arm = new THREE.Group(); arm.position.set(1.0, 1.3, 0.2); arm.name = 'arm'; g.add(arm);
    add(arm, new THREE.CylinderGeometry(0.05, 0.05, 1.8, 10), gold, 0, 0.3, 0);
    add(arm, new THREE.SphereGeometry(0.2, 16, 12), glowM(0xffd36b, 2), 0, 1.25, 0, 1, 1, 1, 'orb');
    g.userData.eyes = eyes(g, 1.55, 0.88, 0.3, 0.18);
    add(g, new THREE.TorusGeometry(0.22, 0.05, 8, 20, Math.PI), new THREE.MeshStandardMaterial({ color: 0x3a1410 }), 0, 1.15, 0.92).rotation.z = Math.PI;
    for (let i = 0; i < 2; i++) add(g, new THREE.SphereGeometry(0.28, 16, 10), body.material, (i ? 1 : -1) * 0.45, 0.14, 0.2, 1, 0.5, 1.4, 'foot' + i);
  },
  schimmelmoloch(g) {
    const m = std({ color: 0x6b7a4a, normalMap: organicNormal(), roughness: 0.85 });
    add(g, lumpy(1, 7, 0.14), m, 0, 1.0, 0, 1.3, 1.0, 1.25, 'body');
    const mold = std({ color: 0xa8c060, roughness: 0.9, normalMap: organicNormal() });
    for (let i = 0; i < 12; i++) { const a = i * 2.4, r = 0.9 + (i % 3) * 0.2; add(g, new THREE.SphereGeometry(0.3 + (i % 4) * 0.08, 14, 10), mold, Math.cos(a) * r * 0.9, 1.1 + Math.sin(i * 1.7) * 0.6, Math.sin(a) * r * 0.85, 1, 0.6, 1, 'blob'); }
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; add(g, new THREE.SphereGeometry(0.1, 10, 8), glowM(0xd0ff8a, 2), Math.cos(a) * 0.7, 2.0 + (i % 2) * 0.15, Math.sin(a) * 0.6, 1, 1, 1, 'spore'); }
    g.userData.eyes = eyes(g, 1.35, 1.1, 0.4, 0.2, '#d0ff8a');
  },
  grossefritteuse(g) {
    const steel = std({ color: 0x9aa4ae, metalness: 1, roughness: 0.32 });
    add(g, new THREE.BoxGeometry(2.2, 1.6, 1.8), steel, 0, 0.95, 0, 1, 1, 1, 'body');
    const oil = new THREE.MeshStandardMaterial({ color: 0xf0c24a, emissive: 0xc07a10, emissiveIntensity: 1.6, roughness: 0.05 });
    add(g, new THREE.BoxGeometry(2.0, 0.05, 1.6), oil, 0, 1.76, 0, 1, 1, 1, 'oil');
    const rim = std({ color: 0x4a5058, metalness: 0.9, roughness: 0.4 });
    add(g, new THREE.BoxGeometry(2.3, 0.12, 1.9), rim, 0, 1.8, 0);
    for (let i = 0; i < 2; i++) {
      const arm = new THREE.Group(); arm.position.set((i ? 1 : -1) * 1.25, 1.5, 0.2); arm.name = 'basket' + i; g.add(arm);
      add(arm, new THREE.CylinderGeometry(0.05, 0.05, 1.0), rim, 0, 0.3, 0.3).rotation.x = 0.8;
      const b = add(arm, new THREE.BoxGeometry(0.6, 0.35, 0.6), new THREE.MeshStandardMaterial({ color: 0xc0c6cc, metalness: 1, roughness: 0.4, wireframe: true }), 0, 0.7, 0.75);
      b.castShadow = false;
    }
    add(g, new THREE.BoxGeometry(1.4, 0.26, 0.06), glowM(0xff6b4a, 2.4), 0, 1.15, 0.91, 1, 1, 1, 'visor');
    for (let i = 0; i < 4; i++) add(g, new THREE.CylinderGeometry(0.1, 0.12, 0.3), rim, (i % 2 ? 0.85 : -0.85), 0.12, (i < 2 ? 0.7 : -0.7));
  },
  ruebenhexe(g) {
    const beet = phys({ color: 0x8a2a6a, roughness: 0.35, clearcoat: 0.6, normalMap: organicNormal() });
    add(g, lumpy(0.9, 11, 0.05), beet, 0, 1.0, 0, 1, 1.1, 1, 'body');
    add(g, new THREE.ConeGeometry(0.25, 0.8, 12), beet, 0, 0.05, 0, 1, 1, 1).rotation.x = Math.PI;
    const hat = std({ color: 0x2a1a3a, roughness: 0.8 });
    const hg = new THREE.Group(); hg.position.y = 1.95; hg.name = 'hat'; g.add(hg);
    add(hg, new THREE.CylinderGeometry(0.95, 0.95, 0.05, 28), hat);
    const tip = add(hg, new THREE.ConeGeometry(0.55, 1.4, 20), hat, 0, 0.7, -0.1); tip.rotation.x = -0.25;
    add(hg, new THREE.TorusGeometry(0.56, 0.05, 8, 24), glowM(0xd08aff, 1.5), 0, 0.12, 0).rotation.x = Math.PI / 2;
    const leaf = std({ color: 0x4f9a3a, roughness: 0.6, side: THREE.DoubleSide });
    for (let i = 0; i < 3; i++) add(g, new THREE.SphereGeometry(0.25, 12, 8), leaf, (i - 1) * 0.35, 2.05, -0.5, 0.5, 1.6, 0.15);
    const staff = new THREE.Group(); staff.position.set(1.0, 0.9, 0.3); staff.name = 'arm'; g.add(staff);
    add(staff, new THREE.CylinderGeometry(0.04, 0.05, 2.2, 8), std({ color: 0x4a2e18, roughness: 0.8 }), 0, 0.4, 0);
    add(staff, new THREE.SphereGeometry(0.2, 16, 12), glowM(0xd08aff, 3), 0, 1.55, 0, 1, 1, 1, 'orb');
    g.userData.eyes = eyes(g, 1.3, 0.8, 0.28, 0.16, '#d08aff');
  },
  knollenkoloss(g) {
    const rock = std({ map: skinAlbedo('#9a6b3a', '#3a2a1a', 41), normalMap: skinNormal(), normalScale: new THREE.Vector2(2, 2), roughness: 0.9 });
    add(g, lumpy(1, 13, 0.18), rock, 0, 1.4, 0, 1.25, 1.1, 1.1, 'body');
    for (let i = 0; i < 2; i++) {
      const arm = new THREE.Group(); arm.position.set((i ? 1 : -1) * 1.35, 1.6, 0); arm.name = 'fist' + i; g.add(arm);
      add(arm, lumpy(0.45, 20 + i, 0.2), rock, 0, -0.5, 0.2, 1, 1.2, 1);
      add(arm, lumpy(0.5, 30 + i, 0.2), rock, 0, -1.1, 0.4);
    }
    const lava = glowM(0xff8a3d, 2.2);
    for (let i = 0; i < 7; i++) { const a = i * 0.9; add(g, new THREE.BoxGeometry(0.06, 0.5, 0.06), lava, Math.cos(a) * 1.1, 1.3 + Math.sin(i) * 0.5, Math.sin(a) * 1.0 + 0.2, 1, 1, 1, 'crack').rotation.set(i, i * 2, i * 3); }
    g.userData.eyes = eyes(g, 1.75, 1.0, 0.35, 0.16, '#ff8a3d');
    for (let i = 0; i < 2; i++) add(g, lumpy(0.45, 50 + i), rock, (i ? 1 : -1) * 0.6, 0.25, 0, 1, 0.6, 1.2, 'foot' + i);
  },
};

export class Boss3D {
  constructor(type) {
    this.type = type;
    this.root = new THREE.Group();
    this.inner = new THREE.Group();
    this.root.add(this.inner);
    (BUILD[type] || BUILD.kartoffelkoenig)(this.inner);
    this.flashMats = [];
    this.inner.traverse((o) => { if (o.material && o.material.userData && o.material.userData.flash) { o.material = o.material.clone(); o.material.userData.flash = true; this.flashMats.push(o.material); } });
    // gleiche Materialien nur einmal
    this.flashMats = [...new Set(this.flashMats)];
    this.parts = {};
    this.inner.traverse((o) => { if (o.name) (this.parts[o.name] = this.parts[o.name] || []).push(o); });
    for (const k in this.parts) for (const o of this.parts[k]) o.userData.base = { p: o.position.clone(), r: o.rotation.clone(), s: o.scale.clone() };
    this.yaw = 0; this.walk = 0; this.sq = 0; this.sqV = 0; this.flash = 0; this.tell = 0; this.rage = 0; this.t = 0;
    this.lastX = 0; this.lastZ = 0;
  }
  hit() { this.flash = Math.min(1, this.flash + 0.5); this.sqV += 1.2; }
  telegraph(dur) { this.tell = dur; this.tellMax = dur; }
  phase() { this.rage = 1.2; this.sqV -= 5; }
  update(e, dt) {
    this.t += dt;
    const x = e.x * S, z = e.y * S;
    const sp = Math.hypot(x - this.lastX, z - this.lastZ) / Math.max(dt, 1e-4);
    this.lastX = x; this.lastZ = z;
    this.root.position.set(x, 0, z);
    const scale = (e.r || 58) * S / 1.05;
    this.root.scale.setScalar(scale);
    const want = -e.facing + Math.PI / 2;
    let d = want - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, dt * 5);
    this.root.rotation.y = this.yaw;
    if (sp > 0.3) this.walk += dt * (3 + sp);
    this.sqV += (-160 * this.sq - 12 * this.sqV) * dt; this.sq += this.sqV * dt;
    // Ausholen: zusammenziehen und zittern
    let tellK = 0;
    if (this.tell > 0) { this.tell -= dt; tellK = 1 - this.tell / this.tellMax; }
    const shake = tellK > 0 ? Math.sin(this.t * 60) * 0.03 * tellK : 0;
    const bob = Math.abs(Math.sin(this.walk)) * 0.06;
    this.inner.position.set(shake, bob, 0);
    const sy = 1 + this.sq * 0.1 - tellK * 0.12 + Math.sin(this.t * 1.8) * 0.015;
    this.inner.scale.set(1 / Math.sqrt(sy), sy, 1 / Math.sqrt(sy));
    this.inner.rotation.x = Math.min(0.15, sp * 0.02);
    this.inner.rotation.z = Math.sin(this.walk) * 0.04;
    // Teile
    const P = this.parts;
    const anim = (name, fn) => { if (P[name]) P[name].forEach((o, i) => fn(o, o.userData.base, i)); };
    anim('arm', (o, b) => { o.rotation.x = b.r.x - tellK * 1.2 + Math.sin(this.t * 2) * 0.1; });
    anim('orb', (o, b) => { const k = 1 + Math.sin(this.t * 5) * 0.1 + tellK * 0.6; o.scale.setScalar(k); });
    anim('crown', (o, b) => { o.rotation.y += dt * 0.3; o.position.y = b.p.y + bob * 0.5; });
    anim('cape', (o, b) => { o.rotation.x = -Math.min(0.4, sp * 0.06) + Math.sin(this.t * 3) * 0.03; });
    anim('blob', (o, b, i) => { const k = 1 + Math.sin(this.t * 2.5 + i) * 0.12; o.scale.set(b.s.x * k, b.s.y / k, b.s.z * k); });
    anim('spore', (o, b, i) => { o.position.y = b.p.y + Math.sin(this.t * 3 + i) * 0.12; });
    anim('basket0', (o, b) => { o.rotation.x = Math.sin(this.t * 2) * 0.2 - tellK * 0.9; });
    anim('basket1', (o, b) => { o.rotation.x = Math.sin(this.t * 2 + 1) * 0.2 - tellK * 0.9; });
    anim('oil', (o, b) => { o.position.y = b.p.y + Math.sin(this.t * 6) * 0.02; o.material.emissiveIntensity = 1.4 + Math.sin(this.t * 9) * 0.3 + tellK * 2; });
    anim('visor', (o) => { o.material.emissiveIntensity = 2 + tellK * 4 + this.rage * 3; });
    anim('hat', (o, b) => { o.rotation.z = Math.sin(this.t * 1.5) * 0.08; o.position.y = b.p.y + bob; });
    anim('fist0', (o, b) => { o.rotation.x = Math.sin(this.walk) * 0.4 - tellK * 1.5; });
    anim('fist1', (o, b) => { o.rotation.x = -Math.sin(this.walk) * 0.4 - tellK * 1.5; });
    anim('crack', (o) => { o.material.emissiveIntensity = 1.8 + Math.sin(this.t * 4) * 0.6 + tellK * 3; });
    anim('foot0', (o, b) => { o.position.z = b.p.z + Math.sin(this.walk) * 0.25; o.position.y = b.p.y + Math.max(0, Math.cos(this.walk)) * 0.12; });
    anim('foot1', (o, b) => { o.position.z = b.p.z - Math.sin(this.walk) * 0.25; o.position.y = b.p.y + Math.max(0, -Math.cos(this.walk)) * 0.12; });
    // Trefferblitz + Wut
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 6);
    if (this.rage > 0) this.rage = Math.max(0, this.rage - dt);
    for (const m of this.flashMats) m.emissive.setRGB(this.flash * 0.8 + tellK * 0.35 + this.rage * 0.5, this.flash * 0.7 + tellK * 0.08, this.flash * 0.6);
  }
  dispose() { this.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); }
}
