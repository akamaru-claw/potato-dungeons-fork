// Kleine DOM-Helfer statt Framework.

import { sfx, unlockAudio, buzz } from '../core/audio.js';

export function el(spec, props = null, children = null) {
  const parts = String(spec).split('.');
  const node = document.createElement(parts[0] || 'div');
  for (let i = 1; i < parts.length; i++) if (parts[i]) node.classList.add(parts[i]);
  if (props) for (const k in props) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'class') node.className += ' ' + v;
    else if (k === 'style') { for (const s in v) { if (s.startsWith('--')) node.style.setProperty(s, v[s]); else node.style[s] = v[s]; } }
    else if (k === 'onClick') tap(node, v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'disabled' || k === 'hidden' || k === 'checked' || k === 'value') node[k] = v;
    else node.setAttribute(k, v);
  }
  if (children) for (const c of [].concat(children)) {
    if (c == null || c === false) continue;
    node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return node;
}

export function tap(node, fn, { sound = 'ui' } = {}) {
  node.addEventListener('click', (e) => {
    if (node.disabled || node.classList.contains('disabled')) { sfx('error'); return; }
    unlockAudio();
    if (sound) sfx(sound, { gain: 0.5 });
    buzz(8);
    fn(e);
  });
  return node;
}

export const $ = (s) => document.querySelector(s);
export const clear = (n) => { while (n.firstChild) n.removeChild(n.firstChild); return n; };
export const pct = (v) => `${Math.round(v * 100)}%`;
export const signed = (n, suf = '') => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n) + suf;

export function btn(text, onClick, cls = '') {
  return el('button.btn' + (cls ? '.' + cls.split(' ').join('.') : ''), { onClick, type: 'button' }, text);
}

/** Vollbild-Ebene (Menü, Lager, Pause …). */
export function layer(id) {
  let n = document.getElementById(id);
  if (!n) { n = el('div.layer', { id }); document.getElementById('ui').appendChild(n); }
  return n;
}
export function showLayer(id, content) {
  const n = layer(id);
  clear(n);
  if (content) n.appendChild(content);
  n.classList.add('show');
  return n;
}
export function hideLayer(id) { const n = document.getElementById(id); if (n) { n.classList.remove('show'); } }
export function hideAll() { for (const n of document.querySelectorAll('#ui > .layer')) n.classList.remove('show'); }

export function toast(text, ms = 2200, cls = '') {
  const t = el('div.toast' + (cls ? '.' + cls : ''), { text });
  document.getElementById('toasts').appendChild(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 400); }, ms);
}
