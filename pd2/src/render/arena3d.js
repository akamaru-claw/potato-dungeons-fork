// Die Arena in 3D: Boden und Wände mit echten PBR-Texturen, Säulen,
// Kisten/Fässer, Wandfackeln mit Flammen, Gefahrenflächen (Lava mit
// eigenem Shader, Öl, Gift, Sägen), Truhe, Deko-Streuung und Nebelschwaden.

import * as THREE from 'three';
import { makeRng } from '../core/rng.js';
import { BIOME_LOOK, pbrMaterial, scaleUV, flameTex, fogTex, noiseTex, softDot } from './textures.js';

const S = 1 / 40;

const LAVA_VERT = `
varying vec2 vUv; varying vec3 vW;
void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const LAVA_FRAG = `
uniform sampler2D uNoise; uniform float uTime; uniform vec3 uHot; uniform vec3 uCold; uniform float uFlow;
varying vec2 vUv; varying vec3 vW;
void main() {
  vec2 p = vW.xz * 0.35;
  float n1 = texture2D(uNoise, p + vec2(uTime * 0.03, uTime * 0.02) * uFlow).r;
  float n2 = texture2D(uNoise, p * 2.1 - vec2(uTime * 0.05, -uTime * 0.04) * uFlow).r;
  float n = n1 * 0.6 + n2 * 0.4;
  float d = length(vUv - 0.5) * 2.0;
  float edge = smoothstep(1.0, 0.82, d);
  float crust = smoothstep(0.42, 0.62, n);
  vec3 c = mix(uHot * (1.6 + n2 * 1.4), uCold, crust);
  gl_FragColor = vec4(c, edge);
  if (gl_FragColor.a < 0.01) discard;
}`;

export class Arena3D {
  constructor(scene, q) {
    this.scene = scene;
    this.q = q;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.anim = [];
    this.torches = [];
    this.props = new Map();
    this.chest = null;
  }

  clear() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
      if (o.material) for (const m of [].concat(o.material)) if (!m.userData.shared) m.dispose();
    });
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.anim = []; this.torches = []; this.props.clear(); this.chest = null;
  }

  build(A, biomeId) {
    this.clear();
    const look = BIOME_LOOK[biomeId] || BIOME_LOOK.keller;
    const res = this.q.texRes, an = this.q.aniso;
    const hw = A.halfW * S, hh = A.halfH * S;
    const rng = makeRng(A.seed ^ 0x77);
    this.look = look;
    const shadow = this.q.shadows;

    // Boden: Arena + dunkles Umland
    const floorMat = pbrMaterial(look.floor, res, an);
    const floor = new THREE.Mesh(scaleUV(new THREE.PlaneGeometry(hw * 2, hh * 2), (hw * 2) / look.floorRep, (hh * 2) / look.floorRep), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = shadow;
    this.group.add(floor);
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: look.ground, roughness: 1 }));
    outer.rotation.x = -Math.PI / 2; outer.position.y = -0.02;
    this.group.add(outer);

    // Wände (vorne niedrig, damit die Kamera hineinschaut)
    const wallH = 2.6, wallT = 1.1;
    const wall = (x, z, w, d, h) => {
      const m = pbrMaterial(look.wall, res, an);
      const g = new THREE.BoxGeometry(w, h, d);
      // Box-UVs je Seite 0..1 → auf Weltmaß bringen (gröbere Näherung reicht, Seitenflächen sind schmal)
      scaleUV(g, Math.max(w, d) / look.wallRep, h / look.wallRep);
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, h / 2, z);
      mesh.castShadow = shadow; mesh.receiveShadow = shadow;
      this.group.add(mesh);
      // Sockel/Kante
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.12, 0.16, d + 0.12), new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.8 }));
      cap.position.set(x, h + 0.08, z); this.group.add(cap);
    };
    wall(0, -hh - wallT / 2, hw * 2 + wallT * 2, wallT, wallH);
    wall(-hw - wallT / 2, 0, wallT, hh * 2, wallH);
    wall(hw + wallT / 2, 0, wallT, hh * 2, wallH);
    wall(0, hh + wallT / 2, hw * 2 + wallT * 2, wallT, 0.55);

    // Säulen und Kisten
    const pillarMat = pbrMaterial(look.pillar, res, an);
    const woodMat = pbrMaterial('brown_planks_09', res, an, 1);
    const metalMat = pbrMaterial('rusty_metal_02', res, an, 1);
    for (const o of A.obstacles) {
      const r = o.r * S;
      let mesh;
      if (o.kind === 'pillar') {
        mesh = new THREE.Group();
        if (biomeId === 'sumpf') {
          const trunk = new THREE.Mesh(scaleUV(new THREE.CylinderGeometry(r * 0.75, r * 1.05, 3.4, 14), 2, 2), pillarMat);
          trunk.position.y = 1.7; trunk.castShadow = shadow; trunk.receiveShadow = shadow; mesh.add(trunk);
          for (let i = 0; i < 4; i++) {
            const root = new THREE.Mesh(new THREE.ConeGeometry(r * 0.35, r * 1.6, 6), pillarMat);
            const a = i / 4 * Math.PI * 2 + rng.next();
            root.position.set(Math.cos(a) * r * 0.9, 0.2, Math.sin(a) * r * 0.9); root.rotation.set(Math.sin(a) * 1.2, 0, -Math.cos(a) * 1.2);
            mesh.add(root);
          }
          const crown = new THREE.Mesh(new THREE.SphereGeometry(r * 2.2, 10, 8), new THREE.MeshStandardMaterial({ color: 0x2a4a22, roughness: 0.9 }));
          crown.position.y = 3.6; crown.scale.y = 0.5; crown.castShadow = shadow; mesh.add(crown);
        } else {
          const h = biomeId === 'fabrik' ? 3.2 : 2.9;
          const geo = biomeId === 'ofen' ? new THREE.CylinderGeometry(r * 0.9, r, h, 6) : new THREE.CylinderGeometry(r * 0.82, r * 0.88, h, 18);
          const col = new THREE.Mesh(scaleUV(geo, 2, 1.5), pillarMat);
          col.position.y = h / 2; col.castShadow = shadow; col.receiveShadow = shadow; mesh.add(col);
          const base = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.05, r * 1.12, 0.35, 18), pillarMat);
          base.position.y = 0.17; base.castShadow = shadow; mesh.add(base);
          const top = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.08, r * 0.95, 0.3, 18), pillarMat);
          top.position.y = h - 0.15; mesh.add(top);
          if (biomeId === 'ofen') {
            const glow = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.92, r * 1.0, 0.08, 6), new THREE.MeshBasicMaterial({ color: 0xff5a1a, toneMapped: false }));
            glow.position.y = 0.4; mesh.add(glow);
          }
        }
      } else if (o.kind === 'fass') {
        mesh = new THREE.Group();
        const b = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.95, r * 0.95, r * 2.6, 16), woodMat);
        b.position.y = r * 1.3; b.castShadow = shadow; b.receiveShadow = shadow; mesh.add(b);
        for (const y of [0.35, 1.3, 2.25]) {
          const hoop = new THREE.Mesh(new THREE.TorusGeometry(r * 0.97, 0.025, 6, 20), metalMat);
          hoop.rotation.x = Math.PI / 2; hoop.position.y = r * y; mesh.add(hoop);
        }
      } else {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(r * 1.8, r * 1.8, r * 1.8), woodMat);
        mesh.position.y = r * 0.9; mesh.castShadow = shadow; mesh.receiveShadow = shadow;
        mesh.rotation.y = o.rot || 0;
        const g = new THREE.Group(); g.add(mesh); mesh = g;
      }
      mesh.position.x = o.x * S; mesh.position.z = o.y * S;
      this.group.add(mesh);
      if (o.breakable) this.props.set(o.id, mesh);
    }

    // Fackeln an den Wänden
    const flameMat = new THREE.SpriteMaterial({ map: flameTex(), color: look.torch, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const bracketMat = new THREE.MeshStandardMaterial({ color: 0x2a2420, metalness: 0.8, roughness: 0.5 });
    for (const t of A.torches) {
      const g = new THREE.Group();
      const inset = 0.15;
      let x = t.x * S, z = t.y * S, rot = 0;
      if (t.side === 0) { z = -hh + inset; rot = 0; }
      if (t.side === 1) { x = hw - inset; rot = -Math.PI / 2; }
      if (t.side === 2) { z = hh - inset; rot = Math.PI; }
      if (t.side === 3) { x = -hw + inset; rot = Math.PI / 2; }
      g.position.set(x, t.side === 2 ? 0.55 : 1.8, z);
      g.rotation.y = rot;
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.5, 8), bracketMat);
      stick.rotation.x = 0.5; stick.position.z = 0.15; g.add(stick);
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.06, 0.12, 10), bracketMat);
      bowl.position.set(0, 0.22, 0.28); g.add(bowl);
      const fl = new THREE.Sprite(flameMat);
      fl.scale.set(0.42, 0.8, 1); fl.position.set(0, 0.55, 0.28);
      g.add(fl);
      const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDot(), color: look.torch, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0.5 }));
      core.scale.set(1.6, 1.6, 1); core.position.copy(fl.position);
      g.add(core);
      this.group.add(g);
      const wp = new THREE.Vector3(); fl.getWorldPosition(wp);
      this.torches.push({ pos: wp, flame: fl, core, ph: rng.next() * 10 });
    }

    // Gefahren
    this.hazards = [];
    for (const h of A.hazards) {
      if (h.kind === 'saw') {
        const g = new THREE.Group();
        const disc = new THREE.Mesh(new THREE.CylinderGeometry(h.r * S, h.r * S, 0.06, 28), new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 1, roughness: 0.25 }));
        disc.rotation.x = Math.PI / 2; disc.castShadow = shadow; g.add(disc);
        for (let i = 0; i < 12; i++) {
          const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.2, 4), disc.material);
          const a = i / 12 * Math.PI * 2;
          tooth.position.set(Math.cos(a) * h.r * S, Math.sin(a) * h.r * S, 0); tooth.rotation.z = a - Math.PI / 2;
          g.add(tooth);
        }
        g.position.y = h.r * S * 0.6;
        const track = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(h.bx - h.ax) * S + 0.3, 0.04, Math.abs(h.by - h.ay) * S + 0.3), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.6, metalness: 0.6 }));
        track.position.set((h.ax + h.bx) / 2 * S, 0.02, (h.ay + h.by) / 2 * S);
        this.group.add(track);
        this.group.add(g);
        this.hazards.push({ h, mesh: g, spin: disc, vertical: h.ax === h.bx });
        continue;
      }
      const r = h.r * S;
      let mat;
      if (h.kind === 'lava') {
        mat = new THREE.ShaderMaterial({ uniforms: { uNoise: { value: noiseTex() }, uTime: { value: 0 }, uHot: { value: new THREE.Color(0xff4a10).multiplyScalar(0.8) }, uCold: { value: new THREE.Color(0x1a0a06) }, uFlow: { value: 1 } }, vertexShader: LAVA_VERT, fragmentShader: LAVA_FRAG, transparent: true, toneMapped: false });
      } else if (h.kind === 'oil') {
        mat = new THREE.MeshPhysicalMaterial({ color: 0x8a5a10, roughness: 0.05, metalness: 0.2, clearcoat: 1, transparent: true, opacity: 0.88, emissive: 0x3a2000 });
      } else {
        mat = new THREE.ShaderMaterial({ uniforms: { uNoise: { value: noiseTex() }, uTime: { value: 0 }, uHot: { value: new THREE.Color(0x2c6a1c).multiplyScalar(0.55) }, uCold: { value: new THREE.Color(0x0c1e08) }, uFlow: { value: 0.5 } }, vertexShader: LAVA_VERT, fragmentShader: LAVA_FRAG, transparent: true, toneMapped: false });
      }
      const pool = new THREE.Mesh(new THREE.CircleGeometry(r, 40), mat);
      pool.rotation.x = -Math.PI / 2; pool.position.set(h.x * S, 0.02, h.y * S);
      this.group.add(pool);
      // Rand aus Steinen
      const rim = new THREE.Mesh(new THREE.TorusGeometry(r * 0.98, 0.08, 6, 40), new THREE.MeshStandardMaterial({ color: h.kind === 'lava' ? 0x1a0e0a : 0x2a2a22, roughness: 0.9 }));
      rim.rotation.x = Math.PI / 2; rim.position.set(h.x * S, 0.02, h.y * S); rim.scale.z = 0.5;
      this.group.add(rim);
      this.hazards.push({ h, mesh: pool, mat, glowColor: h.kind === 'lava' ? 0xff5a1a : h.kind === 'poison' ? 0x6cbf4a : 0xd9a03a });
    }

    // Truhe
    if (A.chest) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.6), woodMat); body.position.y = 0.25; body.castShadow = shadow; g.add(body);
      const lid = new THREE.Group(); lid.position.set(0, 0.5, -0.3); g.add(lid);
      const lm = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 12, 1, false, 0, Math.PI), woodMat); lm.rotation.z = Math.PI / 2; lm.position.z = 0.3; lm.castShadow = shadow; lid.add(lm);
      const gold = new THREE.MeshStandardMaterial({ color: 0xffcf4a, metalness: 1, roughness: 0.25 });
      for (const x of [-0.42, 0.42]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.52, 0.62), gold); b.position.set(x, 0.26, 0); g.add(b); }
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.5), new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      glow.rotation.x = -Math.PI / 2; glow.position.y = 0.52; g.add(glow);
      g.position.set(A.chest.x * S, 0, A.chest.y * S); g.rotation.y = A.chest.rot;
      this.group.add(g);
      this.chest = { g, lid, glow, open: 0 };
    }

    // Deko: Steine, Pilze, Knochen, Gras — instanziert
    const area = hw * hh * 4;
    const decoN = Math.round(area * 0.12 * this.q.decor);
    const rockMat = pbrMaterial(look.pillar, '512', 1);
    const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), rockMat, decoN);
    const m = new THREE.Matrix4(), qq = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
    let ri = 0;
    for (let i = 0; i < decoN; i++) {
      // Hälfte an den Wänden, Rest verstreut
      let x, z;
      if (i % 2) { const side = rng.int(0, 3); const t = rng.range(-1, 1); const off = rng.range(0.2, 1.0); x = side < 2 ? t * hw : (side === 2 ? -hw + off : hw - off); z = side < 2 ? (side === 0 ? -hh + off : hh - off) : t * hh; }
      else { x = rng.range(-hw, hw); z = rng.range(-hh, hh); }
      if (Math.hypot(x, z) < 2) continue;
      const sc = rng.range(0.06, i % 2 ? 0.32 : 0.14);
      e.set(rng.angle(), rng.angle(), rng.angle());
      m.compose(v.set(x, sc * 0.3, z), qq.setFromEuler(e), s.set(sc * rng.range(0.8, 1.6), sc * rng.range(0.5, 1), sc));
      rocks.setMatrixAt(ri++, m);
    }
    rocks.count = ri; rocks.castShadow = false; rocks.receiveShadow = shadow;
    this.group.add(rocks);

    const special = { keller: 'pilz', sumpf: 'gras', wueste: 'knochen', fabrik: 'rohr', ofen: 'glut' }[biomeId];
    const spN = Math.round(area * 0.05 * this.q.decor);
    let spGeo, spMat;
    if (special === 'pilz') { spGeo = new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2); spMat = new THREE.MeshStandardMaterial({ color: 0xd8c8a0, emissive: 0x5a4a20, emissiveIntensity: 0.6, roughness: 0.6 }); }
    else if (special === 'gras') { spGeo = new THREE.ConeGeometry(0.3, 1, 3); spMat = new THREE.MeshStandardMaterial({ color: 0x3a6a2a, roughness: 0.8 }); }
    else if (special === 'knochen') { spGeo = new THREE.CapsuleGeometry(0.2, 1.4, 2, 6); spMat = new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.7 }); }
    else if (special === 'rohr') { spGeo = new THREE.CylinderGeometry(0.4, 0.4, 1, 10); spMat = new THREE.MeshStandardMaterial({ color: 0x5a3a2a, metalness: 0.8, roughness: 0.5 }); }
    else { spGeo = new THREE.DodecahedronGeometry(1, 0); spMat = new THREE.MeshStandardMaterial({ color: 0x1a0a06, emissive: 0xff4a10, emissiveIntensity: 1.4, roughness: 0.9 }); }
    const sp = new THREE.InstancedMesh(spGeo, spMat, spN);
    let si = 0;
    for (let i = 0; i < spN; i++) {
      const x = rng.range(-hw + 0.3, hw - 0.3), z = rng.range(-hh + 0.3, hh - 0.3);
      if (Math.hypot(x, z) < 2) continue;
      const sc = special === 'knochen' ? rng.range(0.08, 0.14) : special === 'rohr' ? rng.range(0.1, 0.18) : rng.range(0.06, 0.16);
      e.set(special === 'knochen' || special === 'rohr' ? Math.PI / 2 : 0, rng.angle(), special === 'gras' ? rng.range(-0.3, 0.3) : 0);
      m.compose(v.set(x, special === 'gras' ? sc * 0.5 : special === 'rohr' ? sc * 0.4 : 0.01, z), qq.setFromEuler(e), s.set(sc, special === 'gras' ? sc * 2.5 : sc, sc));
      sp.setMatrixAt(si++, m);
    }
    sp.count = si;
    this.group.add(sp);

    // Nebelschwaden über dem Boden (nicht auf Niedrig)
    this.fogs = [];
    if (this.q.fogSheets) {
      const fm = new THREE.MeshBasicMaterial({ map: fogTex(), color: new THREE.Color(look.fog).lerp(new THREE.Color(look.torch), 0.18).multiplyScalar(1.6), transparent: true, opacity: biomeId === 'wueste' ? 0.05 : 0.09, depthWrite: false, fog: false });
      for (let i = 0; i < 2; i++) {
        const mat = fm.clone(); mat.map = fm.map.clone(); mat.map.needsUpdate = true; mat.map.repeat.set(2, 2);
        const p = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2.4, hh * 2.4), mat);
        p.rotation.x = -Math.PI / 2; p.position.y = 0.12 + i * 0.22; p.renderOrder = 1;
        this.group.add(p);
        this.fogs.push({ p, sx: (i + 1) * 0.004 * (i % 2 ? 1 : -1), sz: 0.003 * (i + 1) });
      }
    }
    return this;
  }

  breakProp(id) {
    const m = this.props.get(id);
    if (m) { m.visible = false; this.props.delete(id); }
  }

  update(t, dt, A) {
    for (const tc of this.torches) {
      const f = 1 + Math.sin(t * 13 + tc.ph) * 0.08 + Math.sin(t * 7.3 + tc.ph * 2) * 0.06;
      tc.flame.scale.set(0.42 * f, 0.8 * (2 - f) * 0.95, 1);
      tc.core.material.opacity = 0.35 + (f - 1) * 1.5;
      tc.flicker = f;
    }
    for (const hz of this.hazards || []) {
      if (hz.spin) {
        hz.mesh.position.x = hz.h.x * S; hz.mesh.position.z = hz.h.y * S;
        hz.mesh.rotation.set(0, hz.vertical ? Math.PI / 2 : 0, t * 25);
      } else if (hz.mat && hz.mat.uniforms) hz.mat.uniforms.uTime.value = t;
    }
    for (const f of this.fogs || []) { f.p.material.map.offset.x += f.sx * dt * 10; f.p.material.map.offset.y += f.sz * dt * 10; }
    if (this.chest && A && A.chest) {
      const target = A.chest.opened ? 1 : 0;
      this.chest.open += (target - this.chest.open) * Math.min(1, dt * 6);
      this.chest.lid.rotation.x = -this.chest.open * 1.9;
      this.chest.glow.material.opacity = A.chest.opened ? Math.max(0, 1 - this.chest.open) + 0.1 : 0.35 + Math.sin(t * 4) * 0.2;
    }
  }
}
