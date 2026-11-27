// Gegner, Verbündete, Türme, Beute — alles über geteilte InstancedMeshes.
//
// Jede Kreatur ist eine Liste von Teilen (Grundkörper + Materialklasse).
// Teile mit gleicher Geometrie und Materialklasse landen typübergreifend
// in EINEM InstancedMesh. Ergebnis: ~25 Draw Calls für 200 animierte Gegner.
// Farbe je Instanz (instanceColor), Trefferblitz über ein eigenes Attribut.

import * as THREE from 'three';
import { ENEMIES } from '../data/enemies.js';
import { organicNormal } from './textures.js';

const S = 1 / 40;

// --- Geometrien (Einheitsgrößen) ------------------------------------------
const GEOS = {
  sph: new THREE.SphereGeometry(0.5, 18, 12),
  sphL: new THREE.SphereGeometry(0.5, 10, 7),
  cone: new THREE.ConeGeometry(0.5, 1, 10),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  box: new THREE.BoxGeometry(1, 1, 1),
  tor: new THREE.TorusGeometry(0.5, 0.14, 6, 16),
  disc: new THREE.CylinderGeometry(0.5, 0.5, 0.12, 16),
  oct: new THREE.OctahedronGeometry(0.5),
};

// --- Materialklassen ------------------------------------------------------
function withFlash(m, key, eye = false) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFlash;\nvarying float vFlash;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlash = aFlash;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFlash;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(vFlash) * vec3(1.0, 0.92, 0.85);
        ${eye ? 'totalEmissiveRadiance += vColor.rgb * 2.6;' : ''}`);
  };
  m.customProgramCacheKey = () => 'pd2-' + key;
  return m;
}

let MATS = null;
function mats() {
  if (MATS) return MATS;
  const nor = organicNormal();
  MATS = {
    skin: withFlash(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, normalMap: nor, normalScale: new THREE.Vector2(0.7, 0.7) }), 'skin'),
    shell: withFlash(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.18 }), 'shell'),
    metal: withFlash(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.34, metalness: 0.92 }), 'metal'),
    eye: withFlash(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 }), 'eye', true),
    leaf: withFlash(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, side: THREE.DoubleSide }), 'leaf'),
    glass: withFlash(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.15, transparent: true, opacity: 0.62, depthWrite: false }), 'glass'),
  };
  return MATS;
}

// --- Kreaturen-Definitionen ----------------------------------------------
// p = Position, s = Skalierung (Vielfache des Radius), r = Rotation (Euler),
// c = 'main'|'accent'|'eye'|'dark'|Hex, a = Animation
const L = (side, z, ph) => ({ g: 'cyl', m: 'skin', c: 'dark', p: [side * 0.72, 0.28, z], s: [0.09, 0.62, 0.09], r: [0, 0, side * 1.05], a: 'leg', ph });
const EYES = (y, z, x = 0.26, s = 0.24) => [
  { g: 'sph', m: 'eye', c: 'eye', p: [-x, y, z], s: [s, s, s] },
  { g: 'sph', m: 'eye', c: 'eye', p: [x, y, z], s: [s, s, s] },
];

export const CREATURES = {
  kaefer: [
    { g: 'sph', m: 'shell', c: 'main', p: [0, 0.62, -0.05], s: [1.7, 1.05, 2.0], a: 'body' },
    { g: 'tor', m: 'shell', c: 'accent', p: [0, 0.66, -0.05], s: [1.25, 1.25, 0.9], r: [Math.PI / 2, 0, 0], a: 'body' },
    { g: 'sph', m: 'skin', c: 'dark', p: [0, 0.5, 0.95], s: [0.95, 0.72, 0.8], a: 'head' },
    ...EYES(0.66, 1.28),
    { g: 'cyl', m: 'skin', c: 'dark', p: [-0.2, 0.95, 1.25], s: [0.05, 0.55, 0.05], r: [-0.9, 0, 0.3] },
    { g: 'cyl', m: 'skin', c: 'dark', p: [0.2, 0.95, 1.25], s: [0.05, 0.55, 0.05], r: [-0.9, 0, -0.3] },
    L(-1, 0.45, 0), L(1, 0.45, Math.PI), L(-1, -0.05, Math.PI), L(1, -0.05, 0), L(-1, -0.55, 0), L(1, -0.55, Math.PI),
  ],
  floh: [
    { g: 'sph', m: 'shell', c: 'main', p: [0, 0.78, 0], s: [1.15, 1.25, 1.45], a: 'body' },
    { g: 'sph', m: 'skin', c: 'accent', p: [0, 0.82, 0.62], s: [0.7, 0.62, 0.62], a: 'head' },
    ...EYES(0.92, 0.88, 0.2, 0.2),
    { g: 'cyl', m: 'skin', c: 'accent', p: [-0.5, 0.5, -0.35], s: [0.13, 1.0, 0.13], r: [0.7, 0, 0.4], a: 'hop' },
    { g: 'cyl', m: 'skin', c: 'accent', p: [0.5, 0.5, -0.35], s: [0.13, 1.0, 0.13], r: [0.7, 0, -0.4], a: 'hop' },
    L(-1, 0.35, 0), L(1, 0.35, Math.PI),
  ],
  wespe: [
    { g: 'sph', m: 'shell', c: 'main', p: [0, 1.3, -0.35], s: [0.95, 0.9, 1.35], a: 'body' },
    { g: 'tor', m: 'shell', c: 'accent', p: [0, 1.3, -0.35], s: [0.8, 0.8, 0.9], r: [0, 0, 0], a: 'body' },
    { g: 'sph', m: 'shell', c: 'accent', p: [0, 1.35, 0.45], s: [0.7, 0.7, 0.7], a: 'head' },
    ...EYES(1.45, 0.72, 0.2, 0.22),
    { g: 'cone', m: 'shell', c: 'dark', p: [0, 1.2, -1.15], s: [0.18, 0.5, 0.18], r: [-Math.PI / 2, 0, 0] },
    { g: 'sph', m: 'glass', c: '#e8f4ff', p: [-0.6, 1.75, -0.1], s: [1.1, 0.05, 0.5], a: 'wingL' },
    { g: 'sph', m: 'glass', c: '#e8f4ff', p: [0.6, 1.75, -0.1], s: [1.1, 0.05, 0.5], a: 'wingR' },
  ],
  schimmel: [
    { g: 'sph', m: 'skin', c: 'main', p: [0, 0.8, 0], s: [2.0, 1.65, 2.0], a: 'pulse' },
    { g: 'sph', m: 'skin', c: 'accent', p: [0.55, 1.3, 0.3], s: [0.7, 0.45, 0.7], a: 'pulse' },
    { g: 'sph', m: 'skin', c: 'accent', p: [-0.6, 1.1, -0.4], s: [0.8, 0.5, 0.8], a: 'pulse' },
    { g: 'sph', m: 'skin', c: 'accent', p: [0.1, 1.55, -0.3], s: [0.6, 0.35, 0.6], a: 'pulse' },
    ...EYES(1.0, 0.9, 0.32, 0.26),
  ],
  schuetze: [
    { g: 'sph', m: 'skin', c: 'main', p: [0, 0.8, 0], s: [1.3, 1.55, 1.3], a: 'body' },
    { g: 'cyl', m: 'skin', c: 'main', p: [0, 0.85, 0.75], s: [0.42, 0.5, 0.42], r: [Math.PI / 2, 0, 0], a: 'snout' },
    { g: 'sph', m: 'leaf', c: 'accent', p: [-0.2, 1.75, 0], s: [0.3, 0.9, 0.12], r: [0, 0, 0.5], a: 'sway' },
    { g: 'sph', m: 'leaf', c: 'accent', p: [0.2, 1.75, 0], s: [0.3, 0.9, 0.12], r: [0, 0, -0.5], a: 'sway' },
    { g: 'sph', m: 'leaf', c: 'accent', p: [0, 1.8, -0.15], s: [0.12, 0.9, 0.3], r: [-0.5, 0, 0], a: 'sway' },
    ...EYES(1.15, 0.58, 0.28, 0.22),
    { g: 'cyl', m: 'skin', c: 'dark', p: [-0.3, 0.12, 0], s: [0.12, 0.3, 0.12], a: 'leg', ph: 0 },
    { g: 'cyl', m: 'skin', c: 'dark', p: [0.3, 0.12, 0], s: [0.12, 0.3, 0.12], a: 'leg', ph: Math.PI },
  ],
  stachel: [
    { g: 'sph', m: 'skin', c: 'main', p: [0, 0.9, 0], s: [1.55, 1.7, 1.55], a: 'body' },
    ...[0, 1, 2, 3, 4, 5].map((i) => { const a = i / 6 * Math.PI * 2; return { g: 'cone', m: 'shell', c: 'accent', p: [Math.cos(a) * 0.78, 0.95, Math.sin(a) * 0.78], s: [0.22, 0.6, 0.22], r: [Math.sin(a) * 1.5, 0, -Math.cos(a) * 1.5], a: 'body' }; }),
    { g: 'cone', m: 'shell', c: 'accent', p: [0, 0.95, 0.8], s: [0.25, 0.7, 0.25], r: [Math.PI / 2, 0, 0], a: 'body' },
    { g: 'sph', m: 'leaf', c: '#5fa83a', p: [0, 1.85, 0], s: [0.25, 0.7, 0.25], a: 'sway' },
    ...EYES(1.2, 0.68, 0.3, 0.22),
  ],
  faul: [
    { g: 'sph', m: 'skin', c: 'main', p: [0, 0.78, 0], s: [1.6, 1.45, 1.6], a: 'fuse' },
    { g: 'sph', m: 'glass', c: 'accent', p: [0.45, 1.2, 0.35], s: [0.5, 0.5, 0.5], a: 'fuse' },
    { g: 'sph', m: 'glass', c: 'accent', p: [-0.5, 1.0, -0.2], s: [0.42, 0.42, 0.42], a: 'fuse' },
    { g: 'sph', m: 'glass', c: 'accent', p: [0.0, 1.45, -0.3], s: [0.35, 0.35, 0.35], a: 'fuse' },
    ...EYES(0.95, 0.72, 0.26, 0.24),
    { g: 'cyl', m: 'skin', c: 'dark', p: [-0.35, 0.12, 0], s: [0.14, 0.28, 0.14], a: 'leg', ph: 0 },
    { g: 'cyl', m: 'skin', c: 'dark', p: [0.35, 0.12, 0], s: [0.14, 0.28, 0.14], a: 'leg', ph: Math.PI },
  ],
  geist: [
    { g: 'sph', m: 'glass', c: 'main', p: [0, 1.55, 0], s: [1.45, 1.6, 1.45], a: 'float' },
    { g: 'cone', m: 'glass', c: 'main', p: [0, 0.75, -0.1], s: [1.2, 1.1, 1.2], r: [Math.PI, 0, 0], a: 'float' },
    ...EYES(1.7, 0.6, 0.3, 0.26).map((e) => ({ ...e, a: 'float' })),
  ],
  maulwurf: [
    { g: 'sph', m: 'skin', c: 'main', p: [0, 0.65, 0], s: [1.6, 1.25, 2.0], a: 'body' },
    { g: 'sph', m: 'skin', c: 'accent', p: [0, 0.6, 1.0], s: [0.45, 0.4, 0.5], a: 'head' },
    { g: 'box', m: 'shell', c: 'accent', p: [-0.75, 0.3, 0.7], s: [0.35, 0.12, 0.4], r: [0, -0.4, 0], a: 'dig', ph: 0 },
    { g: 'box', m: 'shell', c: 'accent', p: [0.75, 0.3, 0.7], s: [0.35, 0.12, 0.4], r: [0, 0.4, 0], a: 'dig', ph: Math.PI },
    ...EYES(0.95, 0.82, 0.3, 0.14),
  ],
  ranke: [
    { g: 'cyl', m: 'skin', c: 'main', p: [0, 0.8, 0], s: [1.0, 1.6, 1.0], a: 'body' },
    { g: 'sph', m: 'skin', c: 'main', p: [0, 1.6, 0], s: [1.2, 0.9, 1.2], a: 'body' },
    { g: 'tor', m: 'leaf', c: 'accent', p: [0.7, 1.0, 0.3], s: [0.9, 0.9, 1.2], r: [0, 0.6, 0], a: 'whip' },
    { g: 'sph', m: 'leaf', c: 'accent', p: [-0.4, 2.1, 0], s: [0.4, 0.9, 0.12], r: [0, 0, 0.6], a: 'sway' },
    { g: 'sph', m: 'leaf', c: 'accent', p: [0.4, 2.1, 0], s: [0.4, 0.9, 0.12], r: [0, 0, -0.6], a: 'sway' },
    ...EYES(1.55, 0.56, 0.28, 0.22),
  ],
  magier: [
    { g: 'cone', m: 'skin', c: 'main', p: [0, 0.95, 0], s: [1.5, 1.9, 1.5], a: 'body' },
    { g: 'sph', m: 'skin', c: '#c98f4e', p: [0, 1.95, 0], s: [0.95, 0.9, 0.95], a: 'head' },
    { g: 'cone', m: 'skin', c: 'accent', p: [0, 2.75, -0.1], s: [1.0, 1.3, 1.0], r: [-0.2, 0, 0], a: 'head' },
    { g: 'cyl', m: 'skin', c: 'dark', p: [0.75, 1.2, 0.3], s: [0.07, 2.0, 0.07], a: 'staff' },
    { g: 'sph', m: 'eye', c: 'eye', p: [0.75, 2.3, 0.3], s: [0.35, 0.35, 0.35], a: 'staff' },
    ...EYES(2.0, 0.42, 0.2, 0.18),
  ],
  blech: [
    { g: 'cyl', m: 'metal', c: 'main', p: [0, 0.95, 0], s: [1.55, 1.6, 1.55], a: 'body' },
    { g: 'cyl', m: 'metal', c: 'accent', p: [0, 1.78, 0], s: [1.6, 0.1, 1.6], a: 'body' },
    { g: 'tor', m: 'metal', c: 'accent', p: [0, 0.55, 0], s: [1.55, 1.55, 0.5], r: [Math.PI / 2, 0, 0], a: 'body' },
    { g: 'box', m: 'eye', c: 'eye', p: [0, 1.25, 0.76], s: [0.9, 0.16, 0.08], a: 'body' },
    { g: 'box', m: 'metal', c: 'accent', p: [-0.4, 0.12, 0], s: [0.3, 0.3, 0.5], a: 'leg', ph: 0 },
    { g: 'box', m: 'metal', c: 'accent', p: [0.4, 0.12, 0], s: [0.3, 0.3, 0.5], a: 'leg', ph: Math.PI },
  ],
  zwiebel: [
    { g: 'sph', m: 'shell', c: 'main', p: [0, 0.85, 0], s: [1.6, 1.5, 1.6], a: 'body' },
    { g: 'sph', m: 'shell', c: 'accent', p: [0, 0.88, 0], s: [1.3, 1.62, 1.3], a: 'body' },
    { g: 'cone', m: 'eye', c: '#ff8a3d', p: [0, 1.9, 0], s: [0.45, 0.9, 0.45], a: 'flame' },
    ...EYES(1.0, 0.72, 0.26, 0.22),
    { g: 'cyl', m: 'skin', c: 'dark', p: [-0.35, 0.12, 0], s: [0.12, 0.3, 0.12], a: 'leg', ph: 0 },
    { g: 'cyl', m: 'skin', c: 'dark', p: [0.35, 0.12, 0], s: [0.12, 0.3, 0.12], a: 'leg', ph: Math.PI },
  ],
  frost: [
    { g: 'sph', m: 'shell', c: 'main', p: [0, 0.9, 0], s: [1.5, 1.6, 1.5], a: 'body' },
    ...[0, 1, 2, 3, 4].map((i) => { const a = i / 5 * Math.PI * 2; return { g: 'oct', m: 'glass', c: 'accent', p: [Math.cos(a) * 0.45, 1.7, Math.sin(a) * 0.45], s: [0.25, 0.8, 0.25], r: [Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4], a: 'body' }; }),
    ...EYES(1.1, 0.7, 0.28, 0.22),
  ],
  ally: [
    { g: 'sph', m: 'skin', c: '#c98f4e', p: [0, 0.7, 0], s: [1.3, 1.5, 1.2], a: 'body' },
    { g: 'sph', m: 'metal', c: '#8a949e', p: [0, 1.3, 0], s: [1.3, 0.7, 1.3], a: 'body' },
    { g: 'sph', m: 'eye', c: '#ffe79a', p: [-0.25, 0.95, 0.55], s: [0.2, 0.2, 0.2], a: 'body' },
    { g: 'sph', m: 'eye', c: '#ffe79a', p: [0.25, 0.95, 0.55], s: [0.2, 0.2, 0.2], a: 'body' },
    { g: 'box', m: 'metal', c: '#dfe6ec', p: [0.7, 0.8, 0.4], s: [0.12, 0.12, 1.2], a: 'staff' },
  ],
  turret: [
    { g: 'cyl', m: 'metal', c: '#4a5560', p: [0, 0.3, 0], s: [1.6, 0.6, 1.6] },
    { g: 'sph', m: 'metal', c: 'main', p: [0, 0.85, 0], s: [1.2, 0.9, 1.2], a: 'head' },
    { g: 'cyl', m: 'metal', c: '#2a3038', p: [0, 0.9, 0.8], s: [0.25, 1.0, 0.25], r: [Math.PI / 2, 0, 0], a: 'head' },
    { g: 'sph', m: 'eye', c: 'main', p: [0, 1.2, 0.3], s: [0.2, 0.2, 0.2], a: 'head' },
  ],
  mine: [
    { g: 'disc', m: 'metal', c: '#3a4048', p: [0, 0.06, 0], s: [1, 1, 1] },
    { g: 'sph', m: 'eye', c: '#ff4030', p: [0, 0.16, 0], s: [0.28, 0.28, 0.28], a: 'blink' },
  ],
  bomb: [
    { g: 'sph', m: 'metal', c: '#2a2a30', p: [0, 0.5, 0], s: [1, 1, 1], a: 'pulse' },
    { g: 'cyl', m: 'skin', c: '#c0a070', p: [0, 1.05, 0], s: [0.08, 0.3, 0.08] },
    { g: 'sph', m: 'eye', c: '#ffcf5a', p: [0, 1.22, 0], s: [0.2, 0.2, 0.2], a: 'blink' },
  ],
  knolle: [
    { g: 'sph', m: 'metal', c: '#d9a84a', p: [0, 0.4, 0], s: [1.0, 0.8, 0.75], a: 'spinbob' },
  ],
  heal: [
    { g: 'sph', m: 'eye', c: '#ff4a5a', p: [-0.25, 0.75, 0], s: [0.6, 0.6, 0.5], a: 'spinbob' },
    { g: 'sph', m: 'eye', c: '#ff4a5a', p: [0.25, 0.75, 0], s: [0.6, 0.6, 0.5], a: 'spinbob' },
    { g: 'cone', m: 'eye', c: '#ff4a5a', p: [0, 0.38, 0], s: [0.78, 0.55, 0.5], r: [Math.PI, 0, 0], a: 'spinbob' },
  ],
  gear: [
    { g: 'box', m: 'metal', c: '#7a4ab0', p: [0, 0.5, 0], s: [1.2, 0.8, 0.9], a: 'spinbob' },
    { g: 'box', m: 'eye', c: '#c06ff0', p: [0, 0.92, 0], s: [1.25, 0.1, 0.95], a: 'spinbob' },
  ],
  magnet: [
    { g: 'tor', m: 'metal', c: '#d83a3a', p: [0, 0.6, 0], s: [1, 1, 1.4], a: 'spinbob' },
  ],
};
for (const id of Object.keys(ENEMIES)) if (!CREATURES[id]) CREATURES[id] = CREATURES.kaefer;

// --- Batches ----------------------------------------------------------------
class Batch {
  constructor(scene, geo, mat, cap) {
    this.scene = scene; this.geo = geo; this.mat = mat;
    this.alloc(cap);
  }
  alloc(cap) {
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.dispose(); }
    this.cap = cap;
    const g = this.geo.clone();
    this.flash = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
    this.flash.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aFlash', this.flash);
    this.mesh = new THREE.InstancedMesh(g, this.mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = this.mat !== MATS.glass;
    this.mesh.receiveShadow = false;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.scene.add(this.mesh);
    this.n = 0;
  }
  begin() { this.n = 0; }
  push(m4, color, flash) {
    if (this.n >= this.cap) { this.grow = true; return; }
    this.mesh.setMatrixAt(this.n, m4);
    this.mesh.instanceColor.setXYZ(this.n, color.r, color.g, color.b);
    this.flash.array[this.n] = flash;
    this.n++;
  }
  end() {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
    this.flash.needsUpdate = true;
    if (this.grow) { this.grow = false; this.alloc(this.cap * 2); }
  }
}

const tmpM = new THREE.Matrix4(), baseM = new THREE.Matrix4(), partM = new THREE.Matrix4();
const tq = new THREE.Quaternion(), te = new THREE.Euler(), tv = new THREE.Vector3(), ts = new THREE.Vector3();
const C = new THREE.Color(), C2 = new THREE.Color();

/** Verwaltet alle instanzierten Figuren. */
export class CreatureRenderer {
  constructor(scene, shadows) {
    mats();
    this.scene = scene;
    this.batches = new Map();
    this.compiled = {};
    this.palCache = new Map();
    this.shadows = shadows;
  }
  batch(g, m) {
    const k = g + '|' + m;
    let b = this.batches.get(k);
    if (!b) { b = new Batch(this.scene, GEOS[g], MATS[m], 64); b.mesh.castShadow = this.shadows && m !== 'glass'; this.batches.set(k, b); }
    return b;
  }
  /** Teile vorkompilieren (Matrizen + Batch-Zuordnung). */
  parts(type) {
    if (this.compiled[type]) return this.compiled[type];
    const list = (CREATURES[type] || CREATURES.kaefer).map((p) => {
      const m = new THREE.Matrix4();
      te.set(...(p.r || [0, 0, 0]));
      m.compose(tv.set(...p.p), tq.setFromEuler(te), ts.set(...p.s));
      return { ...p, m, b: this.batch(p.g, p.m) };
    });
    this.compiled[type] = list;
    return list;
  }
  palette(key, pal, eliteColor) {
    const k = key + (eliteColor || '');
    let p = this.palCache.get(k);
    if (p) return p;
    const main = new THREE.Color(pal.main), acc = new THREE.Color(pal.accent), eye = new THREE.Color(pal.eye);
    if (eliteColor) { const ec = new THREE.Color(eliteColor); main.lerp(ec, 0.45); acc.lerp(ec, 0.6); }
    p = { main, accent: acc, eye, dark: main.clone().multiplyScalar(0.35) };
    this.palCache.set(k, p);
    return p;
  }
  begin() { for (const b of this.batches.values()) b.begin(); }
  end() { for (const b of this.batches.values()) b.end(); }

  /**
   * Eine Figur zeichnen.
   * st: {x,y(z),yaw,size(m),walk,t,sq,flash,atk,fuse,tint,alpha, tilt:{x,z}, lift}
   */
  draw(type, pal, st) {
    const list = this.parts(type);
    te.set(st.tiltX || 0, st.yaw, st.tiltZ || 0, 'YXZ');
    tq.setFromEuler(te);
    const sq = st.sq || 0;
    const sz = st.size;
    baseM.compose(tv.set(st.x, st.lift || 0, st.z), tq, ts.set(sz * (1 - sq * 0.5), sz * (1 + sq), sz * (1 - sq * 0.5)));
    const t = st.t, walk = st.walk || 0;
    for (const p of list) {
      let m = p.m;
      if (p.a) {
        partM.copy(p.m);
        switch (p.a) {
          case 'leg': { const sw = Math.sin(walk + (p.ph || 0)) * 0.55; te.set(sw, 0, 0); tmpM.makeRotationFromEuler(te); partM.premultiply(tmpM); break; }
          case 'body': { const b = Math.abs(Math.sin(walk)) * 0.06; tmpM.makeTranslation(0, b, 0); partM.premultiply(tmpM); break; }
          case 'head': { const b = Math.sin(walk * 0.5) * 0.05 + (st.atk || 0) * 0.15; tmpM.makeTranslation(0, Math.abs(b) * 0.5, b); partM.premultiply(tmpM); break; }
          case 'pulse': { const k = 1 + Math.sin(t * 3 + p.p[0] * 3) * 0.05; tmpM.makeScale(k, 1 / k, k); partM.multiply(tmpM); break; }
          case 'fuse': { const f = st.fuse || 0; const k = 1 + Math.sin(t * (8 + f * 30)) * (0.05 + f * 0.12) + f * 0.2; tmpM.makeScale(k, k, k); partM.multiply(tmpM); break; }
          case 'float': { tmpM.makeTranslation(0, Math.sin(t * 2.4) * 0.15, 0); partM.premultiply(tmpM); break; }
          case 'wingL': case 'wingR': { const f = Math.sin(t * 40) * 0.6 * (p.a === 'wingL' ? 1 : -1); te.set(0, 0, f); tmpM.makeRotationFromEuler(te); partM.premultiply(tmpM); break; }
          case 'sway': { te.set(Math.sin(t * 2 + p.p[0]) * 0.15, 0, Math.cos(t * 1.7) * 0.12); tmpM.makeRotationFromEuler(te); partM.multiply(tmpM); break; }
          case 'hop': { te.set((st.hop || 0) * -0.9, 0, 0); tmpM.makeRotationFromEuler(te); partM.multiply(tmpM); break; }
          case 'dig': { te.set(Math.sin(walk * 1.5 + (p.ph || 0)) * 0.6, 0, 0); tmpM.makeRotationFromEuler(te); partM.premultiply(tmpM); break; }
          case 'whip': { te.set(0, Math.sin(t * 3) * 0.3 + (st.atk || 0) * 1.2, 0); tmpM.makeRotationFromEuler(te); partM.premultiply(tmpM); break; }
          case 'staff': { tmpM.makeTranslation(0, Math.sin(t * 2) * 0.08 + (st.atk || 0) * 0.3, 0); partM.premultiply(tmpM); break; }
          case 'flame': { const k = 1 + Math.sin(t * 17) * 0.15; tmpM.makeScale(k, 1 + Math.sin(t * 11) * 0.25, k); partM.multiply(tmpM); break; }
          case 'snout': { const k = 1 + (st.atk || 0) * 0.5; tmpM.makeScale(k, 1, k); partM.multiply(tmpM); break; }
          case 'blink': { const k = Math.sin(t * 8) > 0 ? 1.3 : 0.6; tmpM.makeScale(k, k, k); partM.multiply(tmpM); break; }
          case 'spinbob': { te.set(0, t * 2.5, 0); tmpM.makeRotationFromEuler(te); partM.premultiply(tmpM); tmpM.makeTranslation(0, Math.sin(t * 3) * 0.12, 0); partM.premultiply(tmpM); break; }
        }
        m = partM;
      }
      tmpM.multiplyMatrices(baseM, m);
      let col;
      if (p.c === 'main') col = pal.main; else if (p.c === 'accent') col = pal.accent; else if (p.c === 'eye') col = pal.eye; else if (p.c === 'dark') col = pal.dark;
      else col = p.cc || (p.cc = new THREE.Color(p.c));
      if (st.tint) { C2.copy(col).lerp(st.tint, st.tintK || 0.5); col = C2; }
      p.b.push(tmpM, col, st.flash || 0);
    }
  }
}

export const enemyPal = (type) => (ENEMIES[type] ? ENEMIES[type].pal : { main: '#c98f4e', accent: '#d9a05a', eye: '#ffd36b' });
