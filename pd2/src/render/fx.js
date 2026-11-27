// Effekte: GPU-Partikel, Bodenabziehbilder, Hiebbögen, Strahlen, Blitze,
// Explosionen, Trümmer mit Physik, Effektlichter und Schadenszahlen.
// Alles aus festen Pools — im Spiel wird nichts mehr allokiert.

import * as THREE from 'three';
import { softDot, ringTex, discTex, splatTex, arcTex, shadowTex } from './textures.js';

const S = 1 / 40;
const col = new THREE.Color();

// --- Partikel ---------------------------------------------------------------
const PVERT = `
attribute vec3 aColor; attribute float aSize; attribute float aAlpha;
varying vec3 vColor; varying float vAlpha;
uniform float uScale;
void main() {
  vColor = aColor; vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(0.5, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const PFRAG = `
uniform sampler2D uTex;
varying vec3 vColor; varying float vAlpha;
void main() {
  vec4 t = texture2D(uTex, gl_PointCoord);
  gl_FragColor = vec4(vColor * t.rgb, t.a * vAlpha);
  if (gl_FragColor.a < 0.004) discard;
}`;

class Particles {
  constructor(scene, cap, additive) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    this.colr = new Float32Array(cap * 3);
    this.size = new Float32Array(cap);
    this.alpha = new Float32Array(cap);
    this.life = new Float32Array(cap);
    this.max = new Float32Array(cap);
    this.s0 = new Float32Array(cap); this.s1 = new Float32Array(cap);
    this.grav = new Float32Array(cap); this.drag = new Float32Array(cap);
    this.n = 0;
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.colr, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aColor', this.aCol); g.setAttribute('aSize', this.aSize); g.setAttribute('aAlpha', this.aAlpha);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: softDot() }, uScale: { value: 300 } },
      vertexShader: PVERT, fragmentShader: PFRAG, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 5 : 4;
    scene.add(this.points);
    this.geo = g;
  }
  emit(x, y, z, vx, vy, vz, r, g, b, life, s0, s1, grav = 0, drag = 1.5) {
    let i;
    if (this.n < this.cap) i = this.n++;
    else i = (Math.random() * this.cap) | 0; // voll: zufällig überschreiben
    const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.colr[k] = r; this.colr[k + 1] = g; this.colr[k + 2] = b;
    this.life[i] = this.max[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.grav[i] = grav; this.drag[i] = drag;
  }
  update(dt) {
    let n = this.n;
    for (let i = 0; i < n; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        // mit dem letzten tauschen
        n--;
        if (i !== n) {
          const a = i * 3, b = n * 3;
          for (let c = 0; c < 3; c++) { this.pos[a + c] = this.pos[b + c]; this.vel[a + c] = this.vel[b + c]; this.colr[a + c] = this.colr[b + c]; }
          this.life[i] = this.life[n]; this.max[i] = this.max[n]; this.s0[i] = this.s0[n]; this.s1[i] = this.s1[n]; this.grav[i] = this.grav[n]; this.drag[i] = this.drag[n];
          i--;
        }
        continue;
      }
      const k = i * 3, d = Math.exp(-this.drag[i] * dt);
      this.vel[k] *= d; this.vel[k + 1] = this.vel[k + 1] * d - this.grav[i] * dt; this.vel[k + 2] *= d;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      if (this.pos[k + 1] < 0.02) { this.pos[k + 1] = 0.02; this.vel[k + 1] *= -0.3; }
      const t = 1 - this.life[i] / this.max[i];
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      this.alpha[i] = t < 0.1 ? t * 10 : 1 - (t - 0.1) / 0.9;
    }
    this.n = n;
    this.geo.setDrawRange(0, n);
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aSize.needsUpdate = this.aAlpha.needsUpdate = true;
  }
  clear() { this.n = 0; this.geo.setDrawRange(0, 0); }
}

// --- Abziehbilder am Boden (immediate mode, jedes Bild neu) ---------------------
const DVERT = `
attribute float aAlpha; varying float vAlpha; varying vec2 vUv; varying vec3 vCol;
void main() {
  vUv = uv; vAlpha = aAlpha;
  #ifdef USE_INSTANCING_COLOR
  vCol = instanceColor;
  #else
  vCol = vec3(1.0);
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const DFRAG = `
uniform sampler2D uTex; uniform float uMul;
varying float vAlpha; varying vec2 vUv; varying vec3 vCol;
void main() {
  vec4 t = texture2D(uTex, vUv);
  gl_FragColor = vec4(vCol * t.rgb * uMul, t.a * vAlpha);
  if (gl_FragColor.a < 0.004) discard;
}`;

class Decals {
  constructor(scene, tex, cap, additive, order = 2, mul = 1) {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    this.alphaA = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aAlpha', this.alphaA);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: tex }, uMul: { value: mul } }, vertexShader: DVERT, fragmentShader: DFRAG,
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.InstancedMesh(g, this.mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.cap = cap; this.n = 0;
    scene.add(this.mesh);
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.v = new THREE.Vector3(); this.s = new THREE.Vector3(); this.up = new THREE.Vector3(0, 1, 0);
  }
  begin() { this.n = 0; }
  push(x, z, sx, sz, rot, color, alpha, y = 0.03) {
    if (this.n >= this.cap) return;
    this.q.setFromAxisAngle(this.up, rot);
    this.m.compose(this.v.set(x, y, z), this.q, this.s.set(sx, 1, sz));
    this.mesh.setMatrixAt(this.n, this.m);
    this.mesh.instanceColor.setXYZ(this.n, color.r, color.g, color.b);
    this.alphaA.array[this.n] = alpha;
    this.n++;
  }
  end() {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true; this.alphaA.needsUpdate = true;
  }
}

// --- Hiebbogen (Shader biegt einen Streifen zum Kreisbogen) -----------------------
const AVERT = `
uniform float uStart; uniform float uArc; uniform float uR0; uniform float uR1; uniform float uH;
varying vec2 vUv;
void main() {
  vUv = uv;
  float a = uStart + uv.x * uArc;
  float r = mix(uR0, uR1, uv.y);
  vec3 p = vec3(cos(a) * r, uH + uv.y * 0.12, sin(a) * r);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const AFRAG = `
uniform sampler2D uTex; uniform vec3 uColor; uniform float uFade; uniform float uHead;
varying vec2 vUv;
void main() {
  float u = vUv.x - (1.0 - uHead);
  vec4 t = texture2D(uTex, vec2(clamp(u / max(uHead, 0.001), 0.0, 1.0), vUv.y));
  float a = t.a * uFade * step(0.0, u);
  gl_FragColor = vec4(uColor * (1.0 + t.a * 1.5), a);
  if (a < 0.004) discard;
}`;

class Arcs {
  constructor(scene, cap) {
    const g = new THREE.PlaneGeometry(1, 1, 24, 1);
    g.translate(0.5, 0.5, 0);
    this.pool = [];
    for (let i = 0; i < cap; i++) {
      const m = new THREE.ShaderMaterial({
        uniforms: { uStart: { value: 0 }, uArc: { value: 1 }, uR0: { value: 0.3 }, uR1: { value: 1 }, uH: { value: 0.6 }, uTex: { value: arcTex() }, uColor: { value: new THREE.Color() }, uFade: { value: 0 }, uHead: { value: 1 } },
        vertexShader: AVERT, fragmentShader: AFRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 6;
      scene.add(mesh);
      this.pool.push({ mesh, t: 0, life: 0, dir: 1, follow: null });
    }
    this.i = 0;
  }
  spawn(x, z, angle, range, arc, color, heavy, follow) {
    const a = this.pool[this.i++ % this.pool.length];
    const u = a.mesh.material.uniforms;
    // Sim-Winkel → three: x=cos, z=sin — passt direkt zur xz-Ebene
    a.dir = Math.random() < 0.5 ? 1 : -1;
    u.uStart.value = angle - (arc / 2) * a.dir; u.uArc.value = arc * a.dir;
    u.uR0.value = range * 0.35; u.uR1.value = range; u.uH.value = heavy ? 0.35 : 0.55;
    u.uColor.value.set(color).multiplyScalar(heavy ? 0.9 : 1.2);
    a.mesh.position.set(x, 0, z);
    a.t = 0; a.life = heavy ? 0.26 : 0.2; a.follow = follow; a.mesh.visible = true;
  }
  update(dt, followPos) {
    for (const a of this.pool) {
      if (!a.mesh.visible) continue;
      a.t += dt;
      const k = a.t / a.life;
      if (k >= 1) { a.mesh.visible = false; continue; }
      const u = a.mesh.material.uniforms;
      u.uHead.value = Math.min(1, k * 3.2);
      u.uFade.value = k < 0.35 ? 1 : 1 - (k - 0.35) / 0.65;
      if (a.follow != null && followPos) { const p = followPos(a.follow); if (p) a.mesh.position.set(p.x, 0, p.z); }
    }
  }
  clear() { for (const a of this.pool) a.mesh.visible = false; }
}

// --- Strahlen/Stöße als leuchtende Bänder ---------------------------------------
class Streaks {
  constructor(scene, cap) {
    this.pool = [];
    const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); g.translate(0.5, 0, 0);
    for (let i = 0; i < cap; i++) {
      const m = new THREE.MeshBasicMaterial({ map: softDot(), color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const mesh = new THREE.Mesh(g, m); mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 6;
      scene.add(mesh);
      this.pool.push({ mesh, t: 0, life: 0, w: 0 });
    }
    this.i = 0;
  }
  spawn(x, z, angle, len, width, color, life = 0.16, h = 0.6, boost = 1.6) {
    const s = this.pool[this.i++ % this.pool.length];
    s.mesh.position.set(x, h, z);
    s.mesh.rotation.set(0, -angle, 0);
    s.mesh.scale.set(len, 1, width);
    s.mesh.material.color.set(color).multiplyScalar(boost);
    s.t = 0; s.life = life; s.w = width; s.mesh.visible = true;
  }
  update(dt) {
    for (const s of this.pool) {
      if (!s.mesh.visible) continue;
      s.t += dt;
      const k = s.t / s.life;
      if (k >= 1) { s.mesh.visible = false; continue; }
      s.mesh.material.opacity = 1 - k;
      s.mesh.scale.z = s.w * (1 + k * 0.6);
    }
  }
  clear() { for (const s of this.pool) s.mesh.visible = false; }
}

// --- Blitze ---------------------------------------------------------------------
class Bolts {
  constructor(scene, cap) {
    this.pool = [];
    const SEG = 10;
    for (let i = 0; i < cap; i++) {
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array((SEG + 1) * 2 * 3);
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      const idx = [];
      for (let k = 0; k < SEG; k++) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      g.setIndex(idx);
      const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const mesh = new THREE.Mesh(g, m); mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 7;
      scene.add(mesh);
      this.pool.push({ mesh, pos, t: 0, life: 0, a: [0, 0, 0, 0], j: 0 });
    }
    this.SEG = SEG; this.i = 0;
  }
  spawn(x1, z1, x2, z2, color) {
    const b = this.pool[this.i++ % this.pool.length];
    b.a = [x1, z1, x2, z2]; b.t = 0; b.life = 0.18; b.j = 0;
    b.mesh.material.color.set(color).multiplyScalar(2.2);
    b.mesh.visible = true;
    this.jitter(b);
  }
  jitter(b) {
    const [x1, z1, x2, z2] = b.a, SEG = this.SEG;
    const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz) || 1, nx = -dz / len, nz = dx / len;
    for (let k = 0; k <= SEG; k++) {
      const t = k / SEG, off = (k === 0 || k === SEG) ? 0 : (Math.random() - 0.5) * 0.5;
      const cx = x1 + dx * t + nx * off, cz = z1 + dz * t + nz * off, cy = 0.9 + Math.sin(t * Math.PI) * 0.3;
      const w = 0.07;
      const i = k * 6;
      b.pos[i] = cx + nx * w; b.pos[i + 1] = cy; b.pos[i + 2] = cz + nz * w;
      b.pos[i + 3] = cx - nx * w; b.pos[i + 4] = cy; b.pos[i + 5] = cz - nz * w;
    }
    b.mesh.geometry.attributes.position.needsUpdate = true;
  }
  update(dt) {
    for (const b of this.pool) {
      if (!b.mesh.visible) continue;
      b.t += dt; b.j += dt;
      if (b.t >= b.life) { b.mesh.visible = false; continue; }
      if (b.j > 0.04) { b.j = 0; this.jitter(b); }
      b.mesh.material.opacity = 1 - b.t / b.life;
    }
  }
  clear() { for (const b of this.pool) b.mesh.visible = false; }
}

// --- Trümmer (kleine Würfel mit Physik) -----------------------------------------
class Debris {
  constructor(scene, cap, shadows) {
    this.cap = cap;
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.7 }), cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.mesh.castShadow = shadows;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.list = [];
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.e = new THREE.Euler(); this.v = new THREE.Vector3(); this.s = new THREE.Vector3();
  }
  emit(x, y, z, vx, vy, vz, size, color) {
    if (this.list.length >= this.cap) this.list.shift();
    this.list.push({ x, y, z, vx, vy, vz, rx: Math.random() * 6, ry: Math.random() * 6, sx: (Math.random() - 0.5) * 18, sy: (Math.random() - 0.5) * 18, size, c: new THREE.Color(color), t: 0, life: 1.6 + Math.random() });
  }
  update(dt) {
    let n = 0;
    this.list = this.list.filter((d) => (d.t += dt) < d.life);
    for (const d of this.list) {
      d.vy -= 18 * dt;
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      if (d.y < d.size * 0.5) { d.y = d.size * 0.5; d.vy *= -0.35; d.vx *= 0.6; d.vz *= 0.6; d.sx *= 0.6; d.sy *= 0.6; }
      d.rx += d.sx * dt; d.ry += d.sy * dt;
      const fade = d.t > d.life - 0.4 ? (d.life - d.t) / 0.4 : 1;
      this.e.set(d.rx, d.ry, 0);
      this.m.compose(this.v.set(d.x, d.y - (1 - fade) * d.size, d.z), this.q.setFromEuler(this.e), this.s.setScalar(d.size * fade));
      this.mesh.setMatrixAt(n, this.m);
      this.mesh.instanceColor.setXYZ(n, d.c.r, d.c.g, d.c.b);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true;
  }
  clear() { this.list.length = 0; this.mesh.count = 0; }
}

// --- Schadenszahlen (DOM, gepoolt) -------------------------------------------
class Numbers {
  constructor(container, cap = 48) {
    this.el = container;
    this.pool = [];
    for (let i = 0; i < cap; i++) {
      const d = document.createElement('div');
      d.className = 'dmg';
      d.style.display = 'none';
      container.appendChild(d);
      this.pool.push({ d, t: 0, life: 0, x: 0, y: 0, z: 0, vx: 0 });
    }
    this.i = 0;
    this.v = new THREE.Vector3();
  }
  spawn(x, y, z, text, cls, scale = 1) {
    const n = this.pool[this.i++ % this.pool.length];
    n.x = x; n.y = y; n.z = z; n.t = 0; n.life = cls.includes('crit') ? 0.95 : 0.7; n.vx = (Math.random() - 0.5) * 0.8; n.scale = scale;
    n.d.textContent = text;
    n.d.className = 'dmg ' + cls;
    n.d.style.display = 'block';
  }
  update(dt, camera, w, h) {
    for (const n of this.pool) {
      if (n.d.style.display === 'none') continue;
      n.t += dt;
      if (n.t >= n.life) { n.d.style.display = 'none'; continue; }
      const k = n.t / n.life;
      this.v.set(n.x + n.vx * k, n.y + k * 0.9, n.z).project(camera);
      const sx = (this.v.x * 0.5 + 0.5) * w, sy = (-this.v.y * 0.5 + 0.5) * h;
      const pop = k < 0.15 ? 0.6 + k / 0.15 * 0.7 : 1.3 - Math.min(0.3, (k - 0.15) * 1.2);
      n.d.style.transform = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) translate(-50%,-50%) scale(${(pop * n.scale).toFixed(2)})`;
      n.d.style.opacity = k > 0.7 ? ((1 - k) / 0.3).toFixed(2) : '1';
    }
  }
  clear() { for (const n of this.pool) n.d.style.display = 'none'; }
}

// --- Effektlichter ----------------------------------------------------------------
class FxLights {
  constructor(scene, count) {
    this.pool = [];
    for (let i = 0; i < count; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 6, 2);
      l.castShadow = false;
      scene.add(l);
      this.pool.push({ l, t: 0, life: 0, i0: 0 });
    }
  }
  flash(x, y, z, color, intensity, dist, life) {
    if (!this.pool.length) return;
    // schwächstes Licht übernehmen
    let best = this.pool[0];
    for (const p of this.pool) if (p.l.intensity < best.l.intensity) best = p;
    best.l.position.set(x, y, z); best.l.color.set(color); best.l.distance = dist;
    best.i0 = intensity; best.l.intensity = intensity; best.t = 0; best.life = life;
  }
  update(dt) {
    for (const p of this.pool) {
      if (p.l.intensity <= 0) continue;
      p.t += dt;
      p.l.intensity = p.t >= p.life ? 0 : p.i0 * (1 - p.t / p.life) ** 2;
    }
  }
  clear() { for (const p of this.pool) p.l.intensity = 0; }
}

// --- Expandierende Kugeln für Explosionen --------------------------------------------
class Blasts {
  constructor(scene, cap) {
    this.pool = [];
    const g = new THREE.SphereGeometry(1, 20, 14);
    for (let i = 0; i < cap; i++) {
      const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const mesh = new THREE.Mesh(g, m); mesh.visible = false; mesh.renderOrder = 6;
      scene.add(mesh);
      this.pool.push({ mesh, t: 0, life: 0, r: 1 });
    }
    this.i = 0;
  }
  spawn(x, z, r, color) {
    const b = this.pool[this.i++ % this.pool.length];
    b.mesh.position.set(x, 0.2, z); b.r = r; b.t = 0; b.life = 0.32;
    b.mesh.material.color.set(color).multiplyScalar(1.5);
    b.mesh.visible = true;
  }
  update(dt) {
    for (const b of this.pool) {
      if (!b.mesh.visible) continue;
      b.t += dt;
      const k = b.t / b.life;
      if (k >= 1) { b.mesh.visible = false; continue; }
      const e = 1 - (1 - k) ** 3;
      b.mesh.scale.set(b.r * e, b.r * e * 0.55, b.r * e);
      b.mesh.material.opacity = (1 - k) * 0.55;
    }
  }
  clear() { for (const b of this.pool) b.mesh.visible = false; }
}

/** Fassade über alle Effekt-Pools. */
export class FX {
  constructor(scene, q, dmgContainer) {
    this.q = q;
    this.add = new Particles(scene, q.particles, true);
    this.smoke = new Particles(scene, Math.round(q.particles * 0.5), false);
    this.smoke.mat.uniforms.uScale.value = 300;
    this.rings = new Decals(scene, ringTex(), 96, true, 3, 1.6);
    this.discs = new Decals(scene, discTex(), 96, true, 2, 1.0);
    this.glows = new Decals(scene, softDot(), 220, true, 2, 1.0);
    this.splats = new Decals(scene, splatTex(), 160, false, 1, 0.75);
    this.shadows = new Decals(scene, shadowTex(), 260, false, 1, 1);
    this.arcs = new Arcs(scene, 28);
    this.streaks = new Streaks(scene, 24);
    this.bolts = new Bolts(scene, 16);
    this.debris = new Debris(scene, q.debris, q.shadows);
    this.blasts = new Blasts(scene, 12);
    this.lights = new FxLights(scene, q.fxLights);
    this.nums = new Numbers(dmgContainer);
    this.ringList = []; this.splatList = [];
  }
  hex(c) { col.set(c); return col; }

  burst(x, z, n, color, speed, life, y = 0.6, grav = 0) {
    col.set(color);
    n = Math.round(n * this.q.fxMul);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.3 + Math.random() * 0.7);
      this.add.emit(x, y, z, Math.cos(a) * s, (Math.random() * 0.8 + 0.2) * s * 0.6, Math.sin(a) * s, col.r, col.g, col.b, life * (0.6 + Math.random() * 0.6), 0.22, 0.02, grav, 2.2);
    }
  }
  sparks(x, y, z, dirA, n, color, speed = 6) {
    col.set(color);
    n = Math.round(n * this.q.fxMul);
    for (let i = 0; i < n; i++) {
      const a = dirA + (Math.random() - 0.5) * 1.4, s = speed * (0.4 + Math.random() * 0.8);
      this.add.emit(x, y, z, Math.cos(a) * s, Math.random() * 3, Math.sin(a) * s, col.r, col.g, col.b, 0.25 + Math.random() * 0.25, 0.12, 0.01, 9, 3);
    }
  }
  puff(x, z, n, color, size = 0.6, life = 0.9, y = 0.2) {
    col.set(color);
    n = Math.max(1, Math.round(n * this.q.fxMul));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 0.6 + Math.random() * 1.4;
      this.smoke.emit(x + Math.cos(a) * 0.2, y + Math.random() * 0.2, z + Math.sin(a) * 0.2, Math.cos(a) * s, 0.4 + Math.random() * 0.8, Math.sin(a) * s, col.r, col.g, col.b, life * (0.7 + Math.random() * 0.5), size * 0.5, size * 1.6, -0.4, 1.8);
    }
  }
  ring(x, z, r0, r1, color, life = 0.5, width = 6) {
    this.ringList.push({ x, z, r0, r1, c: new THREE.Color(color), t: 0, life, w: width });
    if (this.ringList.length > 60) this.ringList.shift();
  }
  splat(x, z, size, color) {
    this.splatList.push({ x, z, s: size * (0.8 + Math.random() * 0.6), rot: Math.random() * 6.3, c: new THREE.Color(color).multiplyScalar(0.7), t: 0, life: 9 });
    if (this.splatList.length > 150) this.splatList.shift();
  }
  explosion(x, z, r, color) {
    this.blasts.spawn(x, z, r, color);
    this.ring(x, z, r * 0.2, r * 1.1, color, 0.45, 10);
    this.burst(x, z, 26 + r * 6, color, 4 + r * 2.5, 0.6, 0.5, 2);
    this.burst(x, z, 10, '#ffffff', 3 + r * 2, 0.25, 0.5);
    this.puff(x, z, 6 + r * 2, '#3a3a3a', r * 0.9, 1.4, 0.3);
    this.lights.flash(x, 1.2, z, color, 40 * Math.min(3, r), 4 + r * 3, 0.35);
    for (let i = 0; i < Math.round(6 * this.q.fxMul); i++) {
      const a = Math.random() * 6.28, s = 3 + Math.random() * 4;
      this.debris.emit(x, 0.4, z, Math.cos(a) * s, 4 + Math.random() * 4, Math.sin(a) * s, 0.06 + Math.random() * 0.08, '#2a2420');
    }
  }
  update(dt, camera, w, h, followPos) {
    this.add.update(dt); this.smoke.update(dt);
    this.arcs.update(dt, followPos); this.streaks.update(dt); this.bolts.update(dt);
    this.debris.update(dt); this.blasts.update(dt); this.lights.update(dt);
    this.nums.update(dt, camera, w, h);
    // Ringe (direkt gepushte Einträge dieses Bildes bleiben erhalten)
    this.ringList = this.ringList.filter((r) => (r.t += dt) < r.life);
    for (const r of this.ringList) {
      const k = r.t / r.life, e = 1 - (1 - k) ** 2;
      const rad = r.r0 + (r.r1 - r.r0) * e;
      this.rings.push(r.x, r.z, rad * 2, rad * 2, 0, r.c, (1 - k) * 0.9, 0.05);
    }
    this.rings.end(); this.rings.begin();
    this.splatList = this.splatList.filter((s) => (s.t += dt) < s.life);
    for (const s of this.splatList) this.splats.push(s.x, s.z, s.s, s.s, s.rot, s.c, Math.min(0.85, (s.life - s.t) / 2), 0.025);
    this.splats.end(); this.splats.begin();
  }
  clear() {
    this.add.clear(); this.smoke.clear(); this.arcs.clear(); this.streaks.clear(); this.bolts.clear();
    this.debris.clear(); this.blasts.clear(); this.lights.clear(); this.nums.clear();
    this.ringList.length = 0; this.splatList.length = 0;
  }
}
