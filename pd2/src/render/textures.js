// Texturen: echte CC0-PBR-Sätze von Poly Haven (Albedo, Normal, ARM) plus
// prozedurale Texturen aus Canvas (Kartoffelhaut, Partikel, Abziehbilder).

import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

const BASE = (typeof window !== 'undefined' && window.PD_ASSETS) || new URL('../../assets/', import.meta.url).href;

export const BIOME_LOOK = {
  keller: { floor: 'cobblestone_floor_08', wall: 'castle_brick_07', pillar: 'rock_wall_08', hdri: 'monkstown_castle', env: 0.32, fog: 0x0d0906, fogD: 0.028, sun: 0xffc890, sunI: 0.55, torch: 0xff9c4a, torchI: 26, floorRep: 7, wallRep: 2.2, ground: 0x2a2018, exposure: 1.05 },
  wueste: { floor: 'aerial_beach_01', wall: 'sandstone_blocks_08', pillar: 'sandstone_blocks_08', hdri: 'goegap', env: 0.75, fog: 0x2a1c0c, fogD: 0.018, sun: 0xffe2b0, sunI: 2.6, torch: 0xffc26a, torchI: 14, floorRep: 5, wallRep: 2.5, ground: 0x6b5232, exposure: 0.9 },
  sumpf: { floor: 'brown_mud_leaves_01', wall: 'mossy_rock', pillar: 'bark_willow', hdri: 'misty_pines', env: 0.42, fog: 0x0b140b, fogD: 0.032, sun: 0xc8e8b0, sunI: 0.7, torch: 0x9ef08f, torchI: 20, floorRep: 6, wallRep: 1.6, ground: 0x1c2414, exposure: 1.05 },
  fabrik: { floor: 'metal_plate', wall: 'rusty_metal_02', pillar: 'rusty_metal_02', hdri: 'abandoned_factory_canteen_01', env: 0.5, fog: 0x0a0d12, fogD: 0.024, sun: 0xb8d8ff, sunI: 0.9, torch: 0x8fe8ff, torchI: 22, floorRep: 8, wallRep: 2.4, ground: 0x1a1d22, exposure: 1.0 },
  ofen: { floor: 'burned_ground_01', wall: 'rock_wall_08', pillar: 'rock_wall_08', hdri: 'boiler_room', env: 0.38, fog: 0x1a0805, fogD: 0.026, sun: 0xffa070, sunI: 0.8, torch: 0xff7a2a, torchI: 28, floorRep: 6, wallRep: 2, ground: 0x24120c, exposure: 1.0 },
};

const loader = new THREE.TextureLoader();
const cache = new Map();

function loadTex(url, srgb) {
  if (cache.has(url)) return cache.get(url);
  const t = loader.load(url);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  cache.set(url, t);
  return t;
}

/** PBR-Satz: map, normalMap, ARM (AO/Rauheit/Metall in R/G/B). */
export function pbrSet(name, res = '512', aniso = 1) {
  const dir = `${BASE}tex/${res}/`;
  const map = loadTex(`${dir}${name}_diff.jpg`, true);
  const nor = loadTex(`${dir}${name}_nor.jpg`, false);
  const arm = loadTex(`${dir}${name}_arm.jpg`, false);
  for (const t of [map, nor, arm]) t.anisotropy = aniso;
  return { map, normalMap: nor, aoMap: arm, roughnessMap: arm, metalnessMap: arm };
}

THREE.Cache.enabled = true; // gleiche Bild-URL nur einmal laden

/** Geteilte Texturen je Bild-URL; Wiederholung macht die Geometrie (scaleUV), nicht die Textur. */
function loadShared(url, srgb, aniso) {
  if (cache.has(url)) return cache.get(url);
  const t = loader.load(url);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  cache.set(url, t);
  return t;
}

/** UV-Koordinaten einer Geometrie skalieren (statt eigener Texturkopien je Fläche). */
export function scaleUV(geo, rx, ry = rx) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * rx, uv.getY(i) * ry);
  uv.needsUpdate = true;
  return geo;
}

const matCache = new Map();
export function pbrMaterial(name, res, aniso, _r = 1, extra = {}) {
  const key = name + res + JSON.stringify(extra);
  if (matCache.has(key)) return matCache.get(key);
  const dir = `${BASE}tex/${res}/`;
  const arm = loadShared(`${dir}${name}_arm.jpg`, false, aniso);
  const cl = {
    map: loadShared(`${dir}${name}_diff.jpg`, true, aniso),
    normalMap: loadShared(`${dir}${name}_nor.jpg`, false, aniso),
    aoMap: arm, roughnessMap: arm, metalnessMap: arm,
  };
  const m = new THREE.MeshStandardMaterial({
    map: cl.map, normalMap: cl.normalMap, aoMap: cl.aoMap, roughnessMap: cl.roughnessMap, metalnessMap: cl.metalnessMap,
    roughness: 1, metalness: 1, aoMapIntensity: 0.9, ...extra,
  });
  m.userData.shared = true;
  matCache.set(key, m);
  return m;
}
export function loadHDRI(renderer, name) {
  return new Promise((resolve) => {
    new RGBELoader().load(`${BASE}hdri/${name}.hdr`, (tex) => {
      const pm = new THREE.PMREMGenerator(renderer);
      const env = pm.fromEquirectangular(tex).texture;
      tex.dispose(); pm.dispose();
      resolve(env);
    }, undefined, () => resolve(null));
  });
}

// --- Prozedural -----------------------------------------------------------

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

/** Wertrauschen, kachelbar. */
function valueNoise(size, cells, seed = 1) {
  const g = [];
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < cells * cells; i++) g.push(rnd());
  const at = (x, y) => g[((y % cells + cells) % cells) * cells + ((x % cells + cells) % cells)];
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = x / size * cells, fy = y / size * cells;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const tx = fx - ix, ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), d = at(ix + 1, iy + 1);
    out[y * size + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }
  return out;
}

function fbm(size, seed, octaves = [[4, 0.5], [8, 0.25], [16, 0.15], [32, 0.1]]) {
  const out = new Float32Array(size * size);
  octaves.forEach(([cells, amp], i) => {
    const n = valueNoise(size, cells, seed + i * 101);
    for (let k = 0; k < out.length; k++) out[k] += n[k] * amp;
  });
  return out;
}

function heightToNormal(h, size, strength = 2) {
  const c = canvas(size);
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const l = h[y * size + ((x - 1 + size) % size)], r = h[y * size + ((x + 1) % size)];
    const u = h[((y - 1 + size) % size) * size + x], d = h[((y + 1) % size) * size + x];
    let nx = (l - r) * strength, ny = (u - d) * strength, nz = 1;
    const len = Math.hypot(nx, ny, nz);
    nx /= len; ny /= len; nz /= len;
    const i = (y * size + x) * 4;
    img.data[i] = (nx * 0.5 + 0.5) * 255; img.data[i + 1] = (ny * 0.5 + 0.5) * 255; img.data[i + 2] = (nz * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

let _skinNormal = null;
/** Knubbelige Kartoffelhaut als Normalmap (geteilt). */
export function skinNormal() {
  if (_skinNormal) return _skinNormal;
  const size = 256;
  const h = fbm(size, 7, [[6, 0.45], [14, 0.3], [40, 0.25]]);
  // kleine "Augen" (Keimstellen) als Mulden
  let s = 9;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let k = 0; k < 18; k++) {
    const cx = rnd() * size, cy = rnd() * size, r = 3 + rnd() * 5;
    for (let y = -10; y <= 10; y++) for (let x = -10; x <= 10; x++) {
      const d = Math.hypot(x, y) / r;
      if (d > 1.6) continue;
      const px = ((Math.round(cx + x) % size) + size) % size, py = ((Math.round(cy + y) % size) + size) % size;
      h[py * size + px] -= Math.max(0, 1 - d) * 0.5;
    }
  }
  _skinNormal = heightToNormal(h, size, 5);
  return _skinNormal;
}

/** Kartoffelhaut-Albedo in einer Grundfarbe mit Sprenkeln. */
export function skinAlbedo(base, speck, seed = 3) {
  const size = 256;
  const c = canvas(size);
  const g = c.getContext('2d');
  const n = fbm(size, seed);
  const img = g.createImageData(size, size);
  const b = new THREE.Color(base), sp = new THREE.Color(speck);
  for (let i = 0; i < size * size; i++) {
    const v = n[i];
    const k = Math.min(1, Math.max(0, (v - 0.35) * 1.6));
    const r = b.r * (0.82 + k * 0.3), gg = b.g * (0.82 + k * 0.3), bb = b.b * (0.82 + k * 0.3);
    img.data[i * 4] = Math.min(255, r * 255); img.data[i * 4 + 1] = Math.min(255, gg * 255); img.data[i * 4 + 2] = Math.min(255, bb * 255); img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  let s = seed * 31 + 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  g.fillStyle = `#${sp.getHexString()}`;
  for (let k = 0; k < 420; k++) {
    g.globalAlpha = 0.25 + rnd() * 0.5;
    g.beginPath(); g.arc(rnd() * size, rnd() * size, 0.5 + rnd() * 1.8, 0, Math.PI * 2); g.fill();
  }
  g.globalAlpha = 0.5;
  for (let k = 0; k < 14; k++) {
    g.beginPath(); g.ellipse(rnd() * size, rnd() * size, 2 + rnd() * 3, 1.5 + rnd() * 2, rnd() * 3, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

let _organic = null;
export function organicNormal() {
  if (_organic) return _organic;
  _organic = heightToNormal(fbm(128, 21, [[8, 0.5], [24, 0.5]]), 128, 3);
  return _organic;
}

const memo = {};
function memoTex(key, make) { return memo[key] || (memo[key] = make()); }

export const softDot = () => memoTex('dot', () => {
  const c = canvas(64), g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
});

export const ringTex = () => memoTex('ring', () => {
  const c = canvas(128), g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.72, 'rgba(255,255,255,0.08)');
  gr.addColorStop(0.9, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
});

export const discTex = () => memoTex('disc', () => {
  const c = canvas(128), g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.8, 'rgba(255,255,255,0.35)');
  gr.addColorStop(0.93, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
});

export const shadowTex = () => memoTex('shadow', () => {
  const c = canvas(64), g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(0,0,0,0.7)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.35)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
});

export const splatTex = () => memoTex('splat', () => {
  const c = canvas(128), g = c.getContext('2d');
  let s = 5; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  g.fillStyle = '#fff';
  g.beginPath(); g.arc(64, 64, 30, 0, Math.PI * 2); g.fill();
  for (let k = 0; k < 16; k++) {
    const a = rnd() * Math.PI * 2, d = 24 + rnd() * 34, r = 4 + rnd() * 10;
    g.beginPath(); g.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  return t;
});

export const arcTex = () => memoTex('arc', () => {
  // U = entlang des Bogens (0 alt → 1 neu), V = radial (innen → außen)
  const c = canvas(128, 32), g = c.getContext('2d');
  const img = g.createImageData(128, 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 128; x++) {
    const u = x / 127, v = y / 31;
    const radial = Math.pow(v, 2.2) * (v > 0.94 ? (1 - v) / 0.06 : 1);
    const a = Math.pow(u, 1.6) * radial;
    const i = (y * 128 + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = Math.min(255, a * 255);
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
});

export const fogTex = () => memoTex('fog', () => {
  const size = 256;
  const n = fbm(size, 41, [[3, 0.55], [6, 0.3], [12, 0.15]]);
  const c = canvas(size), g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(1, (n[i] - 0.38) * 2.2));
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255; img.data[i * 4 + 3] = v * 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
});

export const noiseTex = () => memoTex('noise', () => {
  const size = 128;
  const n = fbm(size, 77, [[4, 0.5], [8, 0.3], [16, 0.2]]);
  const c = canvas(size), g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) { const v = n[i] * 255; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
});

export const flameTex = () => memoTex('flame', () => {
  const c = canvas(64, 128), g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 92, 2, 32, 80, 60);
  gr.addColorStop(0, 'rgba(255,255,230,1)'); gr.addColorStop(0.25, 'rgba(255,200,90,0.9)');
  gr.addColorStop(0.6, 'rgba(255,110,30,0.45)'); gr.addColorStop(1, 'rgba(255,60,10,0)');
  g.fillStyle = gr;
  g.beginPath(); g.moveTo(32, 2); g.bezierCurveTo(64, 60, 60, 120, 32, 126); g.bezierCurveTo(4, 120, 0, 60, 32, 2); g.fill();
  return new THREE.CanvasTexture(c);
});
