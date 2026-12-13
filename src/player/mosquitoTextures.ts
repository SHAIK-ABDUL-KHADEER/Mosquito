import * as THREE from 'three';

/**
 * Species textures for the Blender mosquito, painted on canvases so every
 * skin is just a palette + pattern choice. UV layouts come from
 * blender/build_mosquito.py:
 * - lofted parts: u = around the body (0 = right side, 0.25 = top,
 *   0.5 = left side, 0.75 = belly), v = along the part (base → tip).
 * - wings: u = across the chord (0 = leading edge), v = base → tip.
 * glTF textures are not flipped, so canvas row 0 is v = 1 (the tip end).
 */
export type ThoraxPattern = 'lyre' | 'stripe' | 'plain' | 'metallic' | 'gold-lines' | 'shield' | 'speckled';
export type AbdomenPattern = 'aedes' | 'tiger' | 'banded' | 'plain' | 'metallic' | 'notched' | 'apical' | 'speckled';
export type LegPattern = 'aedes' | 'tiger' | 'none' | 'faint' | 'gold' | 'ringed' | 'shaggy' | 'speckle';

export interface SkinPaint {
  base: string;
  scale: string;
  belly: string;
  thorax: ThoraxPattern;
  abdomen: AbdomenPattern;
  legs: LegPattern;
  wingSpots: boolean;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function tex(c: HTMLCanvasElement, color = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 8;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let seed = 1;
const rand = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

/** Fine scattered scales: tiny lighter/darker flecks over the whole sheet. */
function scales(g: CanvasRenderingContext2D, w: number, h: number, color: string, n: number, alpha: number) {
  g.save();
  g.fillStyle = color;
  for (let i = 0; i < n; i++) {
    g.globalAlpha = alpha * (0.3 + rand() * 0.7);
    const x = rand() * w, y = rand() * h;
    g.beginPath();
    g.ellipse(x, y, 1.6, 0.9, rand() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/** v (0 = base, 1 = tip) → canvas y. */
const vy = (v: number, h: number) => (1 - v) * h;

export function thoraxTexture(p: SkinPaint): THREE.Texture {
  seed = 7;
  const W = 512, H = 512;
  const [c, g] = canvas(W, H);
  g.fillStyle = p.base;
  g.fillRect(0, 0, W, H);
  scales(g, W, H, p.scale, 2500, p.thorax === 'metallic' ? 0.35 : 0.12);
  g.strokeStyle = p.scale;
  g.fillStyle = p.scale;
  g.lineCap = 'round';
  const top = 0.25 * W; // dorsal midline
  if (p.thorax === 'lyre') {
    // Aedes aegypti: two curved "lyre" lines + a pair of fine median lines
    g.lineWidth = 7;
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(top + s * 0.05 * W, vy(0.92, H));
      g.bezierCurveTo(top + s * 0.14 * W, vy(0.72, H), top + s * 0.13 * W, vy(0.35, H), top + s * 0.06 * W, vy(0.2, H));
      g.stroke();
    }
    g.lineWidth = 3;
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(top + s * 0.012 * W, vy(0.85, H));
      g.lineTo(top + s * 0.012 * W, vy(0.3, H));
      g.stroke();
    }
  } else if (p.thorax === 'stripe') {
    // Aedes albopictus: one bold median stripe
    g.fillRect(top - 0.022 * W, vy(0.95, H), 0.044 * W, (0.95 - 0.35) * H);
  } else if (p.thorax === 'gold-lines') {
    // Aedes japonicus: five fine golden lines along the back
    g.lineWidth = 4;
    for (const o of [-0.075, -0.035, 0, 0.035, 0.075]) {
      g.beginPath();
      g.moveTo(top + o * W, vy(0.93, H));
      g.lineTo(top + o * W * 0.8, vy(0.25, H));
      g.stroke();
    }
  } else if (p.thorax === 'shield') {
    // Psorophora: a broad band of pale golden scales down the middle
    const grad = g.createLinearGradient(top - 0.1 * W, 0, top + 0.1 * W, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.25, p.scale);
    grad.addColorStop(0.75, p.scale);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(top - 0.1 * W, vy(0.95, H), 0.2 * W, 0.7 * H);
    g.fillStyle = p.scale;
  } else if (p.thorax === 'speckled') {
    // Mansonia: "salt and pepper" scales all over
    scales(g, W, H, p.scale, 7000, 0.6);
  } else if (p.thorax === 'plain') {
    g.globalAlpha = 0.25;
    g.fillRect(top - 0.01 * W, vy(0.9, H), 0.02 * W, 0.6 * H);
    g.globalAlpha = 1;
  }
  // silvery pleural patches low on each side
  if (p.thorax !== 'plain' && p.thorax !== 'speckled') {
    g.globalAlpha = 0.85;
    for (const u of [0.55, 0.62, 0.88, 0.95]) {
      g.beginPath();
      g.ellipse(u * W, vy(0.5 + (u % 0.1) * 2, H), 12, 26, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
  }
  return tex(c);
}

export function abdomenTexture(p: SkinPaint): THREE.Texture {
  seed = 13;
  const W = 512, H = 1024, segs = 8;
  const [c, g] = canvas(W, H);
  g.fillStyle = p.base;
  g.fillRect(0, 0, W, H);
  // pale underside
  g.fillStyle = p.belly;
  g.fillRect(0.6 * W, 0, 0.3 * W, H);
  scales(g, W, H, p.scale, p.abdomen === 'speckled' ? 14000 : 4000, p.abdomen === 'metallic' ? 0.3 : p.abdomen === 'speckled' ? 0.55 : 0.08);
  for (let k = 0; k < segs; k++) {
    const v0 = k / segs;
    const segH = H / segs;
    const yBase = vy(v0, H);
    // intersegmental membrane: a thin, slightly fleshy line (shows when engorged)
    g.fillStyle = 'rgba(120,70,70,0.55)';
    g.fillRect(0, yBase - 3, W, 3);
    g.fillStyle = p.scale;
    const band = segH * 0.22;
    switch (p.abdomen) {
      case 'aedes':
        // narrow dorsal basal band + big lateral silver spots
        g.fillRect(0.12 * W, yBase - band * 0.6, 0.26 * W, band * 0.6);
        for (const u of [0.0, 0.5, 1.0]) {
          g.beginPath();
          g.ellipse(u * W, yBase - band, 0.07 * W, band * 1.1, 0, 0, Math.PI * 2);
          g.fill();
        }
        break;
      case 'tiger':
        g.fillRect(0, yBase - band, W, band);
        break;
      case 'banded':
        g.globalAlpha = 0.8;
        g.fillRect(0, yBase - band * 1.2, W, band * 1.2);
        g.globalAlpha = 1;
        break;
      case 'metallic':
        for (const u of [0.0, 0.5, 1.0]) {
          g.beginPath();
          g.ellipse(u * W, yBase - segH * 0.5, 0.09 * W, segH * 0.35, 0, 0, Math.PI * 2);
          g.fill();
        }
        break;
      case 'notched': {
        // Aedes vexans: pale basal bands with a notch at the midline ("B" shape)
        g.fillRect(0, yBase - band, W, band);
        g.fillStyle = p.base;
        g.beginPath();
        g.ellipse(0.25 * W, yBase - band * 0.15, 0.035 * W, band * 0.7, 0, 0, Math.PI * 2);
        g.fill();
        break;
      }
      case 'apical':
        // pale bands at the far end of each segment
        g.fillRect(0, vy(v0 + 1 / segs, H), W, band * 0.85);
        break;
      case 'speckled':
      case 'plain':
        break;
    }
  }
  // darken the dorsal midline slightly
  const grad = g.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0.1, 'rgba(0,0,0,0)');
  grad.addColorStop(0.25, 'rgba(0,0,0,0.25)');
  grad.addColorStop(0.4, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  return tex(c);
}

export function tarsusTexture(p: SkinPaint): THREE.Texture {
  const W = 64, H = 512;
  const [c, g] = canvas(W, H);
  g.fillStyle = p.base;
  g.fillRect(0, 0, W, H);
  const cuts = [0, 0.42, 0.62, 0.76, 0.86];
  const widths: Record<LegPattern, number> = { aedes: 0.06, tiger: 0.09, none: 0, faint: 0.04, gold: 0.06, ringed: 0.05, shaggy: 0.08, speckle: 0 };
  const w = widths[p.legs];
  if (w > 0) {
    g.fillStyle = p.legs === 'faint' ? 'rgba(200,190,170,0.45)' : p.scale;
    for (const v of cuts) g.fillRect(0, vy(v + w, H), W, w * H);
    // Aedes aegypti hind tarsi end in an all-white last tarsomere
    if (p.legs === 'aedes' || p.legs === 'tiger') g.fillRect(0, 0, W, vy(0.9, H));
    // ringed: pale at both ends of each tarsomere
    if (p.legs === 'ringed') for (const v of cuts) g.fillRect(0, vy(v + 0.13, H), W, 0.03 * H);
  }
  if (p.legs === 'speckle' || p.legs === 'shaggy') {
    seed = 31;
    scales(g, W, H, p.scale, 500, p.legs === 'shaggy' ? 0.35 : 0.55);
  }
  return tex(c);
}

export function legTexture(p: SkinPaint): THREE.Texture {
  seed = 21;
  const W = 64, H = 256;
  const [c, g] = canvas(W, H);
  g.fillStyle = p.base;
  g.fillRect(0, 0, W, H);
  scales(g, W, H, p.scale, p.legs === 'speckle' ? 900 : p.legs === 'shaggy' ? 600 : 120, p.legs === 'speckle' ? 0.6 : p.legs === 'shaggy' ? 0.4 : 0.15);
  if (p.legs === 'shaggy') {
    // Psorophora: shaggy dark scale tufts on the hind tibiae
    g.fillStyle = 'rgba(10,8,6,0.8)';
    for (let i = 0; i < 160; i++) g.fillRect(rand() * W, rand() * H, 1 + rand() * 2, 4 + rand() * 6);
  }
  if (p.legs === 'aedes' || p.legs === 'tiger' || p.legs === 'ringed' || p.legs === 'shaggy') {
    // pale "knee spot" at the distal end of the femur/tibia
    g.fillStyle = p.scale;
    g.fillRect(0, 0, W, 6);
  }
  return tex(c);
}

/** Compound-eye facets as a bump map. */
export function ommatidiaTexture(): THREE.Texture {
  const W = 256, H = 256;
  const [c, g] = canvas(W, H);
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  const r = 7;
  const dx = r * Math.sqrt(3), dy = r * 1.5;
  for (let row = 0, y = 0; y < H + r; row++, y += dy) {
    for (let x = row % 2 ? dx / 2 : 0; x < W + r; x += dx) {
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, '#fff');
      grad.addColorStop(0.85, '#777');
      grad.addColorStop(1, '#000');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(x, y, r * 0.95, 0, Math.PI * 2);
      g.fill();
    }
  }
  const t = tex(c, false);
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 5);
  return t;
}

export function wingTexture(p: SkinPaint): THREE.Texture {
  const W = 256, H = 1024;
  const [c, g] = canvas(W, H);
  g.clearRect(0, 0, W, H);
  // membrane
  g.fillStyle = 'rgba(205,212,222,0.16)';
  g.fillRect(0, 0, W, H);
  g.lineCap = 'round';
  // veins: [u at base, u at tip, width, fork-at-v, fork u]
  const veins: [number, number, number, number?, number?][] = [
    [0.02, 0.0, 6],          // costa (leading edge)
    [0.12, 0.08, 3],         // subcosta
    [0.2, 0.18, 3.5],        // R1
    [0.32, 0.3, 2.5, 0.45, 0.44], // R2+3 fork
    [0.42, 0.56, 2.5],       // R4+5
    [0.52, 0.66, 2.5, 0.55, 0.78], // M fork
    [0.66, 0.86, 2.5, 0.35, 0.96], // Cu fork
    [0.8, 0.98, 2],          // anal
  ];
  g.strokeStyle = 'rgba(45,40,36,0.9)';
  for (const [u0, u1, w, forkV, forkU] of veins) {
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(u0 * W, vy(0, H));
    g.bezierCurveTo(u0 * W, vy(0.3, H), u1 * W, vy(0.6, H), u1 * W, vy(1, H));
    g.stroke();
    if (forkV !== undefined && forkU !== undefined) {
      const fx = (u0 + (u1 - u0) * forkV) * W;
      g.beginPath();
      g.moveTo(fx, vy(forkV, H));
      g.quadraticCurveTo(forkU * W, vy((forkV + 1) / 2, H), forkU * W, vy(1, H));
      g.stroke();
    }
  }
  // scales along the veins
  g.fillStyle = 'rgba(40,36,32,0.6)';
  for (let i = 0; i < 900; i++) {
    const vein = veins[i % veins.length];
    const v = Math.random();
    const u = vein[0] + (vein[1] - vein[0]) * v;
    g.fillRect(u * W + (Math.random() - 0.5) * 4, vy(v, H), 2, 3);
  }
  // trailing-edge fringe
  g.strokeStyle = 'rgba(50,45,40,0.55)';
  g.lineWidth = 1.2;
  for (let y = 6; y < H; y += 5) {
    g.beginPath();
    g.moveTo(W - 10, y);
    g.lineTo(W, y + 6);
    g.stroke();
  }
  if (p.wingSpots) {
    // Anopheles: dark scale blocks along the costa
    g.fillStyle = 'rgba(25,20,18,0.85)';
    for (const v of [0.18, 0.4, 0.6, 0.8]) g.fillRect(0, vy(v + 0.06, H), 0.3 * W, 0.06 * H);
  }
  const t = tex(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  return t;
}
