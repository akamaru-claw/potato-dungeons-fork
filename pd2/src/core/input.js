// Eingabe: dynamischer Touch-Stick (entsteht unter dem Daumen), Knöpfe im
// DOM, Tastatur (WASD/Pfeile, Leertaste, 1–4, Esc) und Gamepad.

import { settings } from './storage.js';

export const input = {
  mx: 0, my: 0, roll: false, art: [false, false, false, false], pause: false,
  rollN: 0, artN: [0, 0, 0, 0], // Zähler für den Mehrspieler (Flanken übers Netz)
  usingTouch: false, enabled: true,
};

const keys = new Set();
let stick = null;          // {id, ox, oy, x, y}
let stickEl, knobEl, zone;

export function initInput(root) {
  zone = root;
  stickEl = document.createElement('div'); stickEl.className = 'stick'; stickEl.hidden = true;
  knobEl = document.createElement('div'); knobEl.className = 'knob';
  stickEl.appendChild(knobEl);
  document.body.appendChild(stickEl);

  root.addEventListener('pointerdown', onDown, { passive: false });
  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    keys.add(e.code);
    if (e.code === 'Space' || e.code === 'ShiftLeft') { press('roll'); e.preventDefault(); }
    if (/^Digit[1-4]$/.test(e.code)) press('art', +e.code.slice(5) - 1);
    if (e.code === 'Escape' || e.code === 'KeyP') input.pause = true;
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => { keys.clear(); stick = null; stickEl.hidden = true; });
}

export function press(kind, i = 0) {
  if (!input.enabled) return;
  if (kind === 'roll') { input.roll = true; input.rollN++; }
  if (kind === 'art') { input.art[i] = true; input.artN[i]++; }
  if (settings().haptics && navigator.vibrate && input.usingTouch) try { navigator.vibrate(12); } catch { /* egal */ }
}

function stickSideOk(x) {
  const left = settings().stickSide !== 'right';
  // Im Hochformat darf der Stick überall entstehen, außer auf Knöpfen
  if (innerHeight > innerWidth) return true;
  return left ? x < innerWidth * 0.6 : x > innerWidth * 0.4;
}

function onDown(e) {
  if (!input.enabled) return;
  if (e.target.closest && e.target.closest('button, .btn, .hud-btn, .panel, .card')) return;
  if (e.pointerType === 'touch') input.usingTouch = true;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (stick || !stickSideOk(e.clientX)) return;
  if (e.pointerType === 'mouse' && !input.mouseStick) return;
  stick = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY };
  stickEl.hidden = false;
  stickEl.style.transform = `translate(${e.clientX}px,${e.clientY}px)`;
  knobEl.style.transform = 'translate(0px,0px)';
  e.preventDefault();
}
function onMove(e) {
  if (!stick || e.pointerId !== stick.id) return;
  stick.x = e.clientX; stick.y = e.clientY;
  const R = 56;
  let dx = stick.x - stick.ox, dy = stick.y - stick.oy;
  const d = Math.hypot(dx, dy);
  // Stick wandert mit, wenn der Daumen weit rauszieht
  if (d > R * 1.6) { const k = (d - R * 1.6) / d; stick.ox += dx * k; stick.oy += dy * k; dx = stick.x - stick.ox; dy = stick.y - stick.oy; stickEl.style.transform = `translate(${stick.ox}px,${stick.oy}px)`; }
  const dd = Math.min(R, Math.hypot(dx, dy));
  const a = Math.atan2(dy, dx);
  knobEl.style.transform = `translate(${(Math.cos(a) * dd).toFixed(1)}px,${(Math.sin(a) * dd).toFixed(1)}px)`;
  e.preventDefault();
}
function onUp(e) {
  if (!stick || e.pointerId !== stick.id) return;
  stick = null; stickEl.hidden = true;
}

let padRollPrev = false; const padArtPrev = [false, false, false, false];
export function pollInput() {
  let x = 0, y = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) y -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) y += 1;
  if (stick) {
    const R = 56, dx = stick.x - stick.ox, dy = stick.y - stick.oy, d = Math.hypot(dx, dy);
    if (d > 6) { const k = Math.min(1, (d - 6) / (R - 6)); x = dx / d * k; y = dy / d * k; }
  }
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const gp of pads) {
    if (!gp) continue;
    const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
    if (Math.hypot(ax, ay) > 0.18) { x = ax; y = ay; }
    const r = gp.buttons[0] && gp.buttons[0].pressed;
    if (r && !padRollPrev) press('roll');
    padRollPrev = r;
    [1, 2, 3, 4].forEach((b, i) => { const p = gp.buttons[b] && gp.buttons[b].pressed; if (p && !padArtPrev[i]) press('art', i); padArtPrev[i] = p; });
    if (gp.buttons[9] && gp.buttons[9].pressed) input.pause = true;
    break;
  }
  const l = Math.hypot(x, y);
  if (l > 1) { x /= l; y /= l; }
  input.mx = input.enabled ? x : 0; input.my = input.enabled ? y : 0;
  return input;
}
export function endInputFrame() { input.roll = false; input.art.fill(false); input.pause = false; }
export function releaseAll() { keys.clear(); stick = null; if (stickEl) stickEl.hidden = true; input.mx = input.my = 0; }
