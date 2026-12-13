import * as THREE from 'three';

/**
 * Procedural canvas textures for the graybox house. These are stand-ins:
 * Phase 3 swaps them for scanned PBR sets baked in Blender.
 */

// ---------- noise ----------
function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Tileable value noise in [0,1]; `period` is the tile size in lattice cells. */
function vnoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = smooth(x - xi), yf = smooth(y - yi);
  const w = (v: number) => ((v % period) + period) % period;
  const a = hash(w(xi), w(yi), seed), b = hash(w(xi + 1), w(yi), seed);
  const c = hash(w(xi), w(yi + 1), seed), d = hash(w(xi + 1), w(yi + 1), seed);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}

function fbm(x: number, y: number, period: number, seed: number, oct = 4): number {
  let amp = 0.5, sum = 0, norm = 0, p = period, f = 1;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(x * f, y * f, p, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    f *= 2;
    p *= 2;
  }
  return sum / norm;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')!];
}

function toTexture(c: HTMLCanvasElement, repeatX = 1, repeatY = 1, color = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeatX, repeatY);
  t.anisotropy = 8;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function pixelFill(
  size: number,
  fn: (x: number, y: number) => [number, number, number],
): HTMLCanvasElement {
  const [c, g] = canvas(size);
  const img = g.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, gg, b] = fn(x, y);
      const i = (y * size + x) * 4;
      d[i] = r;
      d[i + 1] = gg;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

const clamp255 = (v: number) => Math.max(0, Math.min(255, v));

export interface TextureSet {
  map: THREE.Texture;
  bump?: THREE.Texture;
  rough?: THREE.Texture;
}

// ---------- wood floor ----------
export function woodFloor(): TextureSet {
  const size = 1024;
  const planks = 8; // planks across the tile
  const pw = size / planks;
  const rand = rng(11);
  const plankTone: number[] = [];
  const plankOffset: number[] = [];
  for (let i = 0; i < planks; i++) {
    plankTone.push(0.78 + rand() * 0.38);
    plankOffset.push(Math.floor(rand() * size));
  }
  const base = [118, 76, 46];
  const heights = new Float32Array(size * size);
  const color = pixelFill(size, (x, y) => {
    const p = Math.floor(x / pw);
    const lx = x - p * pw;
    // planks have end joints at staggered offsets
    const ly = (y + plankOffset[p]) % size;
    const joint = ly % (size / 2) < 2;
    const seam = lx < 2 || lx > pw - 2 || joint;
    const grain =
      fbm(lx / 40 + p * 7.3, ly / 160, 1e6, 3, 3) * 0.6 +
      Math.sin((lx + fbm(lx / 30, ly / 90, 1e6, 9, 3) * 60) * 0.35) * 0.08;
    const knot = fbm(x / 64, y / 64, size / 64, 21, 2);
    const t = plankTone[p] * (0.75 + grain * 0.55) * (knot > 0.72 ? 0.8 : 1);
    heights[y * size + x] = seam ? 0 : 0.6 + grain * 0.4;
    if (seam) return [38, 24, 15];
    return [clamp255(base[0] * t), clamp255(base[1] * t), clamp255(base[2] * t)];
  });
  const bump = pixelFill(size, (x, y) => {
    const v = heights[y * size + x] * 255;
    return [v, v, v];
  });
  return { map: toTexture(color, 3.5, 4), bump: toTexture(bump, 3.5, 4, false) };
}

// ---------- plaster / painted wall ----------
export function plaster(tint: [number, number, number] = [214, 208, 196], repeat = 3): TextureSet {
  const size = 512;
  const color = pixelFill(size, (x, y) => {
    const n = fbm(x / 24, y / 24, size / 24, 5, 5);
    const k = 0.92 + n * 0.12;
    return [clamp255(tint[0] * k), clamp255(tint[1] * k), clamp255(tint[2] * k)];
  });
  const bump = pixelFill(size, (x, y) => {
    const v = fbm(x / 6, y / 6, size / 6, 8, 3) * 255;
    return [v, v, v];
  });
  return { map: toTexture(color, repeat, repeat), bump: toTexture(bump, repeat * 2, repeat * 2, false) };
}

// ---------- woven fabric ----------
export function fabric(rgb: [number, number, number], repeat = 6, seed = 1): TextureSet {
  const size = 256;
  const color = pixelFill(size, (x, y) => {
    const warp = (Math.sin(x * 1.6) * 0.5 + 0.5) * (y % 4 < 2 ? 1 : 0.7);
    const weft = (Math.sin(y * 1.6) * 0.5 + 0.5) * (x % 4 < 2 ? 0.7 : 1);
    const n = fbm(x / 20, y / 20, size / 20, seed, 3);
    const k = 0.78 + (warp + weft) * 0.1 + n * 0.18;
    return [clamp255(rgb[0] * k), clamp255(rgb[1] * k), clamp255(rgb[2] * k)];
  });
  const bump = pixelFill(size, (x, y) => {
    const v = ((Math.sin(x * 1.6) + Math.sin(y * 1.6)) * 0.25 + 0.5) * 255;
    return [v, v, v];
  });
  return { map: toTexture(color, repeat, repeat), bump: toTexture(bump, repeat, repeat, false) };
}

// ---------- fine furniture wood ----------
export function furnitureWood(rgb: [number, number, number], seed = 4): TextureSet {
  const size = 512;
  const color = pixelFill(size, (x, y) => {
    const g = fbm(x / 90, y / 6, 1e6, seed, 4);
    const rings = Math.sin((y + g * 70) * 0.18) * 0.5 + 0.5;
    const k = 0.72 + g * 0.35 + rings * 0.12;
    return [clamp255(rgb[0] * k), clamp255(rgb[1] * k), clamp255(rgb[2] * k)];
  });
  return { map: toTexture(color, 1, 1), bump: toTexture(color, 1, 1, false) };
}

// ---------- rug ----------
export function rug(): TextureSet {
  const size = 1024;
  const [c, g] = canvas(size);
  g.fillStyle = '#5b2a26';
  g.fillRect(0, 0, size, size);
  const ring = (inset: number, color: string, w: number) => {
    g.strokeStyle = color;
    g.lineWidth = w;
    g.strokeRect(inset, inset, size - inset * 2, size - inset * 2);
  };
  ring(30, '#c9a56b', 26);
  ring(70, '#1f2b3d', 18);
  ring(100, '#c9a56b', 6);
  // central medallion
  g.save();
  g.translate(size / 2, size / 2);
  for (let i = 0; i < 16; i++) {
    g.rotate(Math.PI / 8);
    g.fillStyle = i % 2 ? '#c9a56b' : '#2c3e57';
    g.beginPath();
    g.ellipse(0, 150, 40, 120, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#8a3b30';
  g.beginPath();
  g.arc(0, 0, 90, 0, Math.PI * 2);
  g.fill();
  g.restore();
  // motifs
  const r = rng(77);
  for (let i = 0; i < 60; i++) {
    const x = 150 + r() * (size - 300), y = 150 + r() * (size - 300);
    if (Math.hypot(x - size / 2, y - size / 2) < 300) continue;
    g.fillStyle = r() > 0.5 ? '#2c3e57' : '#b08a52';
    g.save();
    g.translate(x, y);
    g.rotate(Math.PI / 4);
    g.fillRect(-12, -12, 24, 24);
    g.restore();
  }
  // wool fibre noise
  const img = g.getImageData(0, 0, size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const k = 0.8 + hash(x, y, 3) * 0.3 + fbm(x / 16, y / 16, size / 16, 4, 2) * 0.15;
      d[i] = clamp255(d[i] * k);
      d[i + 1] = clamp255(d[i + 1] * k);
      d[i + 2] = clamp255(d[i + 2] * k);
    }
  }
  g.putImageData(img, 0, 0);
  const bump = pixelFill(256, (x, y) => {
    const v = hash(x, y, 9) * 255;
    return [v, v, v];
  });
  const map = toTexture(c);
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  return { map, bump: toTexture(bump, 8, 8, false) };
}

// ---------- night sky seen through the window ----------
export function nightSky(): THREE.Texture {
  const w = 2048, h = 1024;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#02040b');
  grad.addColorStop(0.55, '#0b1630');
  grad.addColorStop(0.8, '#1d2a45');
  grad.addColorStop(1, '#2a2430');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  const r = rng(5);
  for (let i = 0; i < 700; i++) {
    const a = r();
    g.fillStyle = `rgba(255,255,255,${0.2 + a * 0.7})`;
    g.fillRect(r() * w, r() * h * 0.6, a > 0.95 ? 2 : 1, a > 0.95 ? 2 : 1);
  }
  // moon with halo
  const mx = w * 0.62, my = h * 0.22;
  const halo = g.createRadialGradient(mx, my, 10, mx, my, 220);
  halo.addColorStop(0, 'rgba(210,225,255,0.55)');
  halo.addColorStop(1, 'rgba(210,225,255,0)');
  g.fillStyle = halo;
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#eef2ff';
  g.beginPath();
  g.arc(mx, my, 34, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(160,170,200,0.35)';
  for (let i = 0; i < 6; i++) {
    g.beginPath();
    g.arc(mx - 14 + r() * 28, my - 14 + r() * 28, 4 + r() * 7, 0, Math.PI * 2);
    g.fill();
  }
  // city skyline
  let x = 0;
  while (x < w) {
    const bw = 60 + r() * 140, bh = 120 + r() * 360;
    g.fillStyle = '#05070d';
    g.fillRect(x, h - bh, bw, bh);
    for (let wy = h - bh + 14; wy < h - 10; wy += 22) {
      for (let wx = x + 8; wx < x + bw - 10; wx += 16) {
        if (r() < 0.22) {
          g.fillStyle = r() > 0.3 ? 'rgba(255,196,120,0.85)' : 'rgba(170,210,255,0.7)';
          g.fillRect(wx, wy, 7, 10);
        }
      }
    }
    x += bw + r() * 20;
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- mosquito abdomen banding (Aedes style) ----------
export function abdomenBands(dark: string, light: string, bands = 8): THREE.Texture {
  const [c, g] = canvas(256);
  g.fillStyle = dark;
  g.fillRect(0, 0, 256, 256);
  const seg = 256 / bands;
  for (let i = 1; i < bands; i++) {
    // pale band at the base of each tergite, only on the sides/underside
    g.fillStyle = light;
    g.fillRect(0, i * seg, 256, seg * 0.22);
  }
  // darken the dorsal stripe (u ≈ 0.25 sits on top once mapped)
  const grad = g.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(0.25, 'rgba(0,0,0,0.55)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Banded leg texture: dark with white rings along the length (v axis). */
export function legBands(dark: string, light: string, rings: number): THREE.Texture {
  const [c, g] = canvas(64);
  g.fillStyle = dark;
  g.fillRect(0, 0, 64, 64);
  if (rings > 0) {
    const seg = 64 / rings;
    g.fillStyle = light;
    for (let i = 0; i < rings; i++) g.fillRect(0, i * seg, 64, seg * 0.3);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Wing membrane with veins; alpha channel used for transparency. */
export function wingTexture(): THREE.Texture {
  const [c, g] = canvas(256);
  g.clearRect(0, 0, 256, 256);
  g.fillStyle = 'rgba(200,210,220,0.35)';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(40,35,30,0.85)';
  g.lineWidth = 2;
  // longitudinal veins (wing runs along y)
  for (let i = 0; i < 7; i++) {
    const x0 = 128 + (i - 3) * 6;
    const x1 = 20 + i * 36;
    g.beginPath();
    g.moveTo(x0, 0);
    g.bezierCurveTo(x0, 80, x1, 160, x1, 256);
    g.stroke();
  }
  // scaled fringe along the trailing edge
  g.strokeStyle = 'rgba(60,55,50,0.6)';
  g.lineWidth = 1;
  for (let y = 10; y < 256; y += 4) {
    g.beginPath();
    g.moveTo(250, y);
    g.lineTo(256, y + 3);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
