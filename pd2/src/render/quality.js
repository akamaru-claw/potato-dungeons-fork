// Qualitätsstufen, automatische Auswahl und adaptive Auflösung.

export const QUALITY = {
  low: {
    id: 'low', label: 'Niedrig', prMax: 1.0, prMin: 0.5, antialias: false, shadows: false, shadowSize: 0, softShadows: false,
    bloom: false, particles: 700, fxMul: 0.5, debris: 40, fxLights: 1, torchLights: 2, texRes: '512', aniso: 1, decor: 0.35, fogSheets: false, lantern: true,
  },
  mid: {
    id: 'mid', label: 'Mittel', prMax: 1.5, prMin: 0.6, antialias: false, shadows: true, shadowSize: 1024, softShadows: false,
    bloom: true, bloomScale: 0.5, particles: 1600, fxMul: 0.8, debris: 100, fxLights: 2, torchLights: 3, texRes: '512', aniso: 2, decor: 0.7, fogSheets: true, lantern: true,
  },
  high: {
    id: 'high', label: 'Hoch', prMax: 2.0, prMin: 0.75, antialias: true, shadows: true, shadowSize: 2048, softShadows: true,
    bloom: true, bloomScale: 0.5, particles: 3200, fxMul: 1, debris: 220, fxLights: 3, torchLights: 5, texRes: '1k', aniso: 4, decor: 1, fogSheets: true, lantern: true,
  },
};

export function gpuInfo() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return { renderer: 'none', webgl: false };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return { renderer: String(renderer || ''), webgl: true, webgl2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext };
  } catch { return { renderer: 'unknown', webgl: false }; }
}

export function isMobile() {
  return (navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 900) || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
}

/** Startstufe raten — wird danach von der Messung korrigiert. */
export function detectQuality() {
  const g = gpuInfo();
  const r = g.renderer;
  const mobile = isMobile();
  const mem = navigator.deviceMemory || 4;
  const cores = navigator.hardwareConcurrency || 4;
  if (!g.webgl) return { q: 'low', why: 'kein WebGL', gpu: r };
  if (/SwiftShader|llvmpipe|Software|Mali-(T|G3|G5[0-2]|G6[0-8])|Adreno \(TM\) [2-5]\d\d|PowerVR (SGX|Rogue G)|Mali-G71|Mali-G72/i.test(r)) return { q: 'low', why: 'schwache GPU', gpu: r };
  if (mobile) {
    if (mem <= 3 || cores <= 4) return { q: 'low', why: 'Handy, wenig Speicher', gpu: r };
    if (/Adreno \(TM\) (7[3-9]\d|8\d\d)|Apple GPU|Mali-G7[1-9]0|Immortalis|Xclipse/i.test(r)) return { q: 'mid', why: 'starkes Handy', gpu: r };
    return { q: 'mid', why: 'Handy', gpu: r };
  }
  if (/Intel.*(HD|UHD) Graphics [2-6]\d\d|Intel\(R\) HD/i.test(r)) return { q: 'mid', why: 'integrierte GPU', gpu: r };
  return { q: 'high', why: 'Desktop', gpu: r };
}

/** Passt die Pixeldichte an die gemessene Bildrate an. */
export class AdaptiveRes {
  constructor(q, onChange, onDowngrade) {
    this.q = q;
    this.dpr = Math.min(window.devicePixelRatio || 1, q.prMax);
    this.pr = this.dpr;
    this.onChange = onChange;
    this.onDowngrade = onDowngrade;
    this.acc = 0; this.frames = 0; this.lowFor = 0; this.fps = 60; this.enabled = true;
    this.warm = 1.5; // erste Sekunden ignorieren (Shader kompilieren)
  }
  setQuality(q) { this.q = q; this.dpr = Math.min(window.devicePixelRatio || 1, q.prMax); this.pr = Math.min(this.pr, this.dpr); this.onChange(this.pr); }
  tick(dt) {
    if (this.warm > 0) { this.warm -= dt; return; }
    this.acc += dt; this.frames++;
    if (this.acc < 1) return;
    this.fps = this.frames / this.acc;
    this.acc = 0; this.frames = 0;
    if (!this.enabled) return;
    const min = this.q.prMin * Math.min(1, this.dpr);
    let pr = this.pr;
    if (this.fps < 52) pr = Math.max(min, pr * (this.fps < 35 ? 0.8 : 0.9));
    else if (this.fps > 58.5 && pr < this.dpr) pr = Math.min(this.dpr, pr * 1.05);
    if (Math.abs(pr - this.pr) > 0.01) { this.pr = pr; this.onChange(pr); }
    if (this.pr <= min + 0.01 && this.fps < 40) this.lowFor++; else this.lowFor = 0;
    if (this.lowFor >= 4 && this.onDowngrade) { this.lowFor = 0; this.onDowngrade(); }
  }
}
