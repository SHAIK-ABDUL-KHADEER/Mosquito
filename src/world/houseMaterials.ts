import * as THREE from 'three';
import * as TX from './textures';

/**
 * Game materials for the Blender house, keyed by Blender material name.
 * House UVs are world-space metres (see blender/build_house.py), so a
 * texture's `repeat` = 1 / (metres covered by one texture tile).
 * Unknown names keep the glTF material exported from Blender.
 */

function canvas(w: number, h = w): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function tex(c: HTMLCanvasElement, metres: number, color = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / metres, 1 / metres);
  t.anisotropy = 8;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function setRepeat(set: TX.TextureSet, metres: number): TX.TextureSet {
  for (const t of [set.map, set.bump]) if (t) t.repeat.set(1 / metres, 1 / metres);
  return set;
}

function noiseSpeckle(g: CanvasRenderingContext2D, w: number, h: number, n: number, alpha: number, light = true) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = light ? `rgba(255,255,255,${Math.random() * alpha})` : `rgba(0,0,0,${Math.random() * alpha})`;
    g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
}

/** Square tiles with grout. `tiles` per texture side; returns map + bump. */
function tiles(base: string, grout: string, tilesAcross: number, vary: number, rect = 1): TX.TextureSet {
  const S = 1024;
  const [c, g] = canvas(S);
  const [bc, bg] = canvas(S);
  g.fillStyle = grout;
  g.fillRect(0, 0, S, S);
  bg.fillStyle = '#000';
  bg.fillRect(0, 0, S, S);
  const tw = S / tilesAcross, th = tw / rect;
  const gw = Math.max(2, tw * 0.035);
  for (let y = 0, row = 0; y < S; y += th, row++) {
    const off = rect > 1 && row % 2 ? tw / 2 : 0;
    for (let x = -tw; x < S + tw; x += tw) {
      const k = 1 + (Math.random() - 0.5) * vary;
      const col = new THREE.Color(base).multiplyScalar(k);
      g.fillStyle = `#${col.getHexString()}`;
      g.fillRect(x + off + gw / 2, y + gw / 2, tw - gw, th - gw);
      bg.fillStyle = '#fff';
      bg.fillRect(x + off + gw / 2, y + gw / 2, tw - gw, th - gw);
    }
  }
  noiseSpeckle(g, S, S, 6000, 0.05);
  return { map: tex(c, 1), bump: tex(bc, 1, false) };
}

function marble(): THREE.Texture {
  const S = 1024;
  const [c, g] = canvas(S);
  g.fillStyle = '#e9e7e3';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 26; i++) {
    g.strokeStyle = `rgba(120,118,115,${0.08 + Math.random() * 0.2})`;
    g.lineWidth = 0.5 + Math.random() * 2.5;
    g.beginPath();
    let x = Math.random() * S, y = Math.random() * S;
    g.moveTo(x, y);
    for (let k = 0; k < 12; k++) {
      x += (Math.random() - 0.3) * 120;
      y += (Math.random() - 0.5) * 90;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  noiseSpeckle(g, S, S, 8000, 0.06, false);
  return tex(c, 1.2);
}

function painting(kind: 1 | 2 | 3): THREE.Texture {
  const [c, g] = canvas(512, 384);
  if (kind === 1) {
    const grd = g.createLinearGradient(0, 0, 0, 384);
    grd.addColorStop(0, '#f2a65a'); grd.addColorStop(0.55, '#c45a4a'); grd.addColorStop(1, '#2d2a4a');
    g.fillStyle = grd; g.fillRect(0, 0, 512, 384);
    g.fillStyle = '#1e1b33';
    g.beginPath(); g.moveTo(0, 300); g.lineTo(140, 170); g.lineTo(260, 280); g.lineTo(380, 150); g.lineTo(512, 270); g.lineTo(512, 384); g.lineTo(0, 384); g.fill();
    g.fillStyle = '#fbe7c6'; g.beginPath(); g.arc(340, 100, 34, 0, Math.PI * 2); g.fill();
  } else if (kind === 2) {
    g.fillStyle = '#e8e2d4'; g.fillRect(0, 0, 512, 384);
    const cols = ['#1f3b5c', '#c4553a', '#e0b13c', '#2e6b5e', '#111'];
    for (let i = 0; i < 14; i++) {
      g.fillStyle = cols[i % cols.length];
      g.globalAlpha = 0.85;
      if (i % 3 === 0) { g.beginPath(); g.arc(Math.random() * 512, Math.random() * 384, 20 + Math.random() * 70, 0, Math.PI * 2); g.fill(); }
      else g.fillRect(Math.random() * 512, Math.random() * 384, 30 + Math.random() * 160, 8 + Math.random() * 40);
    }
    g.globalAlpha = 1;
  } else {
    g.fillStyle = '#f1ede2'; g.fillRect(0, 0, 512, 384);
    g.strokeStyle = '#3c5a34'; g.lineWidth = 3;
    for (let i = 0; i < 9; i++) {
      const x = 80 + i * 45;
      g.beginPath(); g.moveTo(x, 360); g.quadraticCurveTo(x + 30, 200, x - 10 + Math.random() * 40, 60 + Math.random() * 60); g.stroke();
      g.fillStyle = '#5f8a4c';
      for (let k = 0; k < 5; k++) { g.beginPath(); g.ellipse(x + 10 + k * 3, 300 - k * 50, 16, 6, 0.6, 0, Math.PI * 2); g.fill(); }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  return t;
}

/** A dim late-night TV picture. */
function tvPicture(): THREE.Texture {
  const [c, g] = canvas(512, 288);
  const grd = g.createLinearGradient(0, 0, 512, 288);
  grd.addColorStop(0, '#203a6a'); grd.addColorStop(0.6, '#4b6fa8'); grd.addColorStop(1, '#162238');
  g.fillStyle = grd; g.fillRect(0, 0, 512, 288);
  g.fillStyle = 'rgba(255,220,160,0.7)'; g.beginPath(); g.arc(150, 140, 60, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(10,15,30,0.8)'; g.fillRect(0, 210, 512, 78);
  g.fillStyle = '#fff'; g.font = 'bold 22px sans-serif'; g.fillText('LIVE · NIGHT NEWS', 24, 250);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  return t;
}

type Factory = () => THREE.Material;

const std = (p: THREE.MeshStandardMaterialParameters & { set?: TX.TextureSet; bump?: number }): THREE.MeshStandardMaterial => {
  const { set, bump, ...rest } = p;
  const m = new THREE.MeshStandardMaterial({ roughness: 0.8, ...rest });
  if (set) {
    m.map = set.map;
    if (set.bump) {
      m.bumpMap = set.bump;
      m.bumpScale = bump ?? 1;
    }
  }
  return m;
};

const fabric = (rgb: [number, number, number], metres: number, seed: number, rough = 0.97) =>
  std({ set: setRepeat(TX.fabric(rgb, 1, seed), metres), roughness: rough, bump: 0.6 });

const FACTORIES: Record<string, Factory> = {
  M_Plaster: () => std({ set: setRepeat(TX.plaster([206, 201, 190], 1), 1.6), roughness: 0.93, bump: 0.35 }),
  M_PlasterAccent: () => std({ set: setRepeat(TX.plaster([70, 94, 100], 1), 1.6), roughness: 0.93, bump: 0.35 }),
  M_PlasterBed: () => std({ set: setRepeat(TX.plaster([160, 166, 178], 1), 1.6), roughness: 0.93, bump: 0.35 }),
  M_Ceiling: () => std({ set: setRepeat(TX.plaster([228, 226, 220], 1), 1.6), roughness: 0.96, bump: 0.25 }),
  M_WoodFloor: () => std({ set: setRepeat(TX.woodFloor(), 1.2), roughness: 0.5, bump: 0.7 }),
  M_TileFloor: () => std({ set: setRepeat(tiles('#9b9890', '#5a5853', 2, 0.08), 1.2), roughness: 0.45, bump: 1 }),
  M_TileBath: () => std({ set: setRepeat(tiles('#d3dcdf', '#9aa3a6', 8, 0.05), 1.6), roughness: 0.18, bump: 1 }),
  M_TileKitchen: () => std({ set: setRepeat(tiles('#e2dfd6', '#a8a49a', 6, 0.06, 2), 0.9), roughness: 0.2, bump: 1 }),
  M_Oak: () => std({ set: setRepeat(TX.furnitureWood([150, 104, 66], 4), 0.8), roughness: 0.55, bump: 0.3 }),
  M_Walnut: () => std({ set: setRepeat(TX.furnitureWood([92, 60, 40], 8), 0.8), roughness: 0.5, bump: 0.3 }),
  M_Countertop: () => std({ map: marble(), roughness: 0.15 }),
  M_FabricSofa: () => fabric([70, 78, 92], 0.35, 2),
  M_FabricChair: () => fabric([150, 112, 72], 0.35, 4),
  M_FabricDuvet: () => fabric([128, 142, 166], 0.4, 3),
  M_FabricSheet: () => fabric([228, 225, 218], 0.4, 5),
  M_FabricPillow: () => fabric([222, 208, 182], 0.3, 7),
  M_FabricCurtain: () => std({ ...{ set: setRepeat(TX.fabric([40, 74, 78], 1, 6), 0.5) }, roughness: 0.97, side: THREE.DoubleSide, bump: 0.6 }),
  M_FabricTowel: () => fabric([190, 140, 122], 0.2, 9, 1),
  M_Doormat: () => fabric([80, 64, 48], 0.15, 11, 1),
  M_RugLiving: () => {
    const set = TX.rug();
    set.map.flipY = false;
    return std({ set, roughness: 1, bump: 1.2 });
  },
  M_RugBed: () => fabric([200, 190, 170], 0.08, 12, 1),
  M_Glass: () => new THREE.MeshPhysicalMaterial({
    color: 0xb8c8d8, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.1, clearcoat: 1, depthWrite: false, side: THREE.DoubleSide,
  }),
  M_Water: () => new THREE.MeshPhysicalMaterial({
    color: 0x0e1512, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.9, ior: 1.33, envMapIntensity: 0.25,
  }),
  M_Steel: () => new THREE.MeshStandardMaterial({ color: 0xb9bbbe, roughness: 0.32, metalness: 1, envMapIntensity: 0.45 }),
  M_Mirror: () => new THREE.MeshStandardMaterial({ color: 0xd8dde4, roughness: 0.02, metalness: 1, envMapIntensity: 2 }),
  M_Ceramic: () => new THREE.MeshPhysicalMaterial({ color: 0xf1f1ef, roughness: 0.12, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
  M_Art1: () => std({ map: painting(1), roughness: 0.7 }),
  M_Art2: () => std({ map: painting(2), roughness: 0.7 }),
  M_Art3: () => std({ map: painting(3), roughness: 0.7 }),
  M_ScreenTV: () => std({ color: 0x050608, emissive: 0xffffff, emissiveMap: tvPicture(), emissiveIntensity: 0.9, roughness: 0.15 }),
  M_ScreenLaptop: () => std({ color: 0x050608, emissive: 0x9ab8ff, emissiveIntensity: 1.1, roughness: 0.15 }),
  M_Leaf: () => new THREE.MeshStandardMaterial({ color: 0x24501c, roughness: 0.55, side: THREE.DoubleSide }),
};

const cache = new Map<string, THREE.Material>();

/** Game material for a Blender material name, or null to keep the glTF one. */
export function houseMaterial(name: string): THREE.Material | null {
  if (cache.has(name)) return cache.get(name)!;
  const f = FACTORIES[name];
  if (!f) return null;
  const m = f();
  m.name = name;
  cache.set(name, m);
  return m;
}

/** Lampshades and bulbs glow only when their light is on: one material per lamp state. */
export function glowMaterial(kind: 'shade' | 'bulb', on: boolean, color: THREE.Color): THREE.Material {
  const key = `${kind}:${on}:${color.getHexString()}`;
  if (cache.has(key)) return cache.get(key)!;
  let m: THREE.Material;
  if (kind === 'bulb') {
    m = new THREE.MeshBasicMaterial({ color: on ? color.clone().lerp(new THREE.Color(1, 1, 1), 0.6).multiplyScalar(6) : new THREE.Color(0x777570), toneMapped: !on });
  } else {
    const set = TX.fabric([240, 222, 190], 1, 9);
    setRepeat(set, 0.25);
    m = new THREE.MeshStandardMaterial({
      map: set.map, color: 0xf3e6cc, roughness: 1, side: THREE.DoubleSide,
      emissive: on ? color : new THREE.Color(0), emissiveIntensity: on ? 0.32 : 0, transparent: true, opacity: 0.97,
    });
  }
  m.name = key;
  cache.set(key, m);
  return m;
}
