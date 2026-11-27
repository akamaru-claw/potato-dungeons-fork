// Waffenmodelle — klein, aus Grundkörpern, PBR. Spitze zeigt entlang +x.
// Geometrien und Materialien werden je Familie einmal gebaut und geteilt.

import * as THREE from 'three';
import { WEAPONS, TIER_COLORS } from '../data/weapons.js';

const M = {};
const mat = (key, o) => M[key] || (M[key] = new THREE.MeshStandardMaterial(o));
const steel = () => mat('steel', { color: 0xd8dde2, metalness: 1, roughness: 0.28 });
const iron = () => mat('iron', { color: 0x4a5058, metalness: 0.9, roughness: 0.45 });
const wood = () => mat('wood', { color: 0x7a4e2a, roughness: 0.75 });
const darkwood = () => mat('dwood', { color: 0x4a2e18, roughness: 0.8 });
const leaf = () => mat('leaf', { color: 0x4f9a3a, roughness: 0.6 });
const glow = (c) => mat('glow' + c, { color: c, emissive: c, emissiveIntensity: 2.2, roughness: 0.3 });
const tint = (c, r = 0.5, m = 0) => mat('t' + c + r + m, { color: c, roughness: r, metalness: m });

const G = {};
const geo = (key, make) => G[key] || (G[key] = make());
const box = (x, y, z) => geo(`b${x},${y},${z}`, () => new THREE.BoxGeometry(x, y, z));
const cyl = (rt, rb, h, s = 10) => geo(`c${rt},${rb},${h},${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s));
const sph = (r, a = 12, b = 10) => geo(`s${r},${a}`, () => new THREE.SphereGeometry(r, a, b));
const tor = (r, t, arc = Math.PI * 2) => geo(`t${r},${t},${arc}`, () => new THREE.TorusGeometry(r, t, 6, 18, arc));
const cone = (r, h, s = 8) => geo(`k${r},${h},${s}`, () => new THREE.ConeGeometry(r, h, s));

function part(g, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, parent) {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z); o.rotation.set(rx, ry, rz);
  o.castShadow = true;
  parent.add(o);
  return o;
}

const H = Math.PI / 2;

function build(fam, color, g) {
  const c = new THREE.Color(color).getHex();
  switch (fam) {
    case 'messer': part(cyl(0.02, 0.025, 0.12), darkwood(), -0.08, 0, 0, 0, 0, H, g); part(box(0.26, 0.012, 0.06), steel(), 0.08, 0, 0, 0, 0, 0, g); break;
    case 'sense': part(cyl(0.015, 0.015, 0.4), wood(), 0, 0, 0, 0, 0, H, g); part(tor(0.16, 0.018, Math.PI * 0.8), steel(), 0.16, 0, 0.12, H, 0, 0, g); g.userData.swing = 1; break;
    case 'kreisel': { const d = part(cyl(0.13, 0.13, 0.015, 16), steel(), 0, 0, 0, 0, 0, 0, g); for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; part(cone(0.025, 0.06, 4), steel(), Math.cos(a) * 0.15, 0, Math.sin(a) * 0.15, H, 0, -a + H, g); } d.name = 'spin'; break; }
    case 'pfanne': part(cyl(0.014, 0.014, 0.2), darkwood(), -0.14, 0, 0, 0, 0, H, g); part(cyl(0.13, 0.11, 0.035, 18), iron(), 0.1, 0, 0, 0, 0, 0, g); g.userData.swing = 1; break;
    case 'stampfer': part(cyl(0.015, 0.015, 0.3), wood(), 0, 0, 0, 0, 0, H, g); part(cyl(0.08, 0.08, 0.03, 12), steel(), 0.16, 0, 0, 0, 0, H, g); break;
    case 'hammer': part(cyl(0.018, 0.018, 0.34), wood(), 0, 0, 0, 0, 0, H, g); part(box(0.1, 0.1, 0.2), iron(), 0.16, 0, 0, 0, 0, 0, g); g.userData.swing = 1; break;
    case 'gabel': part(cyl(0.012, 0.012, 0.22), steel(), -0.04, 0, 0, 0, 0, H, g); for (let i = -1; i <= 1; i++) part(box(0.12, 0.01, 0.01), steel(), 0.13, 0, i * 0.025, 0, 0, 0, g); break;
    case 'speer': part(cyl(0.012, 0.012, 0.5), wood(), 0, 0, 0, 0, 0, H, g); part(cone(0.03, 0.12, 6), steel(), 0.3, 0, 0, 0, 0, -H, g); break;
    case 'dreizack': part(cyl(0.012, 0.012, 0.44), steel(), 0, 0, 0, 0, 0, H, g); for (let i = -1; i <= 1; i++) part(cone(0.018, 0.1, 5), tint(c, 0.3, 0.8), 0.26, 0, i * 0.04, 0, 0, -H, g); break;
    case 'schleuder': part(cyl(0.015, 0.015, 0.14), wood(), -0.06, 0, 0, 0, 0, H, g); part(tor(0.06, 0.012, Math.PI), wood(), 0.05, 0, 0, H, 0, -H, g); break;
    case 'kanone': part(cyl(0.06, 0.07, 0.32, 14), iron(), 0.05, 0, 0, 0, 0, H, g); part(tor(0.065, 0.015), tint(0xb08a3a, 0.4, 0.8), 0.2, 0, 0, 0, H, 0, g); break;
    case 'schrot': for (let i = 0; i < 2; i++) part(cyl(0.025, 0.025, 0.3, 10), iron(), 0.06, 0, (i - 0.5) * 0.05, 0, 0, H, g); part(box(0.14, 0.05, 0.08), wood(), -0.12, -0.02, 0, 0, 0, 0, g); break;
    case 'mg': { const b = new THREE.Group(); for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; part(cyl(0.012, 0.012, 0.3, 6), iron(), 0.06, Math.cos(a) * 0.03, Math.sin(a) * 0.03, 0, 0, H, b); } b.name = 'spinx'; g.add(b); part(box(0.12, 0.07, 0.07), iron(), -0.12, 0, 0, 0, 0, 0, g); break; }
    case 'armbrust': part(box(0.3, 0.03, 0.04), wood(), 0, 0, 0, 0, 0, 0, g); part(tor(0.16, 0.012, Math.PI * 0.7), darkwood(), 0.08, 0, 0, H, 0, H + 0.95, g); break;
    case 'boomerang': part(box(0.18, 0.02, 0.05), tint(c, 0.6), 0.04, 0, 0.06, 0, 0.5, 0, g); part(box(0.18, 0.02, 0.05), tint(c, 0.6), 0.04, 0, -0.06, 0, -0.5, 0, g); break;
    case 'chili': part(cone(0.05, 0.22, 10), glow(0xe8402a), 0.04, 0, 0, 0, 0, -H, g); part(cyl(0.012, 0.012, 0.06), leaf(), -0.1, 0, 0, 0, 0, H, g); break;
    case 'flammen': part(cyl(0.035, 0.05, 0.3, 10), tint(0xb04a2a, 0.4, 0.7), 0.03, 0, 0, 0, 0, H, g); part(sph(0.03), glow(0xff8a3d), 0.2, 0, 0, 0, 0, 0, g); break;
    case 'frostbeutel': part(box(0.12, 0.12, 0.12), new THREE.MeshStandardMaterial({ color: 0xbfeaff, roughness: 0.06, transparent: true, opacity: 0.85, emissive: 0x2a5a70 }), 0.04, 0, 0, 0.5, 0.5, 0, g); break;
    case 'gewitter': part(cyl(0.014, 0.018, 0.4), darkwood(), 0, 0, 0, 0, 0, H, g); part(sph(0.05), glow(0x9ef0ff), 0.23, 0, 0, 0, 0, 0, g); break;
    case 'gift': part(cyl(0.045, 0.045, 0.16, 10), tint(0x6cbf4a, 0.2), 0, 0, 0, 0, 0, 0, g); part(cyl(0.012, 0.012, 0.1), iron(), 0.06, 0.07, 0, 0, 0, H, g); break;
    case 'sonne': part(cyl(0.012, 0.012, 0.34), tint(0xc0a050, 0.3, 1), 0, 0, 0, 0, 0, H, g); part(sph(0.07, 16, 12), glow(0xffd93d), 0.22, 0, 0, 0, 0, 0, g); break;
    case 'schluessel': part(box(0.26, 0.02, 0.04), steel(), 0, 0, 0, 0, 0, 0, g); part(tor(0.04, 0.015, Math.PI * 1.5), steel(), 0.15, 0, 0, H, 0, 0, g); g.userData.swing = 1; break;
    case 'mine': part(cyl(0.07, 0.08, 0.04, 12), iron(), 0, 0, 0, 0, 0, 0, g); part(sph(0.02), glow(0xff4030), 0, 0.03, 0, 0, 0, 0, g); break;
    case 'turm': part(cyl(0.05, 0.07, 0.08, 10), tint(0x6fe0c0, 0.4, 0.6), 0, 0, 0, 0, 0, 0, g); part(cyl(0.015, 0.015, 0.14), iron(), 0.07, 0.03, 0, 0, 0, H, g); break;
    case 'rankenpeitsche': part(tor(0.12, 0.014, Math.PI * 1.4), leaf(), 0.06, 0, 0, H, 0, 0, g); g.userData.swing = 1; break;
    case 'dornen': part(cyl(0.012, 0.012, 0.3), darkwood(), 0, 0, 0, 0, 0, H, g); for (let i = 0; i < 5; i++) part(cone(0.012, 0.05, 4), darkwood(), -0.1 + i * 0.05, 0, (i % 2 ? 1 : -1) * 0.02, i % 2 ? -H : H, 0, 0, g); break;
    case 'heilpilz': part(cyl(0.025, 0.03, 0.1), tint(0xf0e8d0, 0.8), 0, -0.04, 0, 0, 0, 0, g); part(sph(0.08, 14, 8), tint(0xc0453a, 0.5), 0, 0.02, 0, 0, 0, 0, g); break;
    default: part(box(0.22, 0.04, 0.04), steel(), 0, 0, 0, 0, 0, 0, g);
  }
}

const proto = {};
export function makeWeaponMesh(id) {
  const def = WEAPONS[id];
  const fam = def ? def.family : 'messer';
  const tier = def ? def.tier : 0;
  const key = fam + tier;
  if (!proto[key]) {
    const g = new THREE.Group();
    build(fam, def ? def.color : '#ffffff', g);
    if (tier > 0) {
      // Stufenschimmer: kleiner leuchtender Ring am Griff
      const c = new THREE.Color(TIER_COLORS[tier]).getHex();
      part(tor(0.035, 0.008), glow(c), -0.02, 0, 0, 0, H, 0, g);
    }
    g.scale.setScalar(1.7);
    proto[key] = g;
  }
  const o = proto[key].clone();
  o.userData = { ...proto[key].userData };
  return o;
}
