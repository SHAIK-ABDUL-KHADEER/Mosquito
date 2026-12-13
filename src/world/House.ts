import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { glowMaterial, houseMaterial } from './houseMaterials';
import { nightSky } from './textures';
import { LIGHT_POWER, M_TO_CM, illumination, readMarkers, roomAt, type SimWorld } from '../sim/world';

/**
 * Loads the Blender-built house (public/models/house.glb, made by
 * blender/build_house.py), swaps in game materials, creates lights from the
 * Light_* markers, and reads spawn / nest / room / human markers.
 * Static meshes are merged per material to keep draw calls low; the
 * originals (with their names) feed the collision BVH.
 */
export interface HouseLight {
  name: string;
  light: THREE.PointLight;
  power: number;
  on: boolean;
  flicker: boolean;
}

export interface HouseRoom {
  name: string;
  box: THREE.Box3;
}

export interface HouseBuild extends SimWorld {
  group: THREE.Group;
  /** Original named meshes (world-space), for collision. */
  collidables: THREE.Mesh[];
  lights: HouseLight[];
  moon: THREE.DirectionalLight;
  spawns: THREE.Vector3[];
  nests: { pos: THREE.Vector3; radius: number }[];
  rooms: HouseRoom[];
  humanSpots: { name: string; pos: THREE.Vector3; facing: number }[];
  fans: { group: THREE.Group; center: THREE.Vector3 }[];
  bounds: THREE.Box3;
  update(dt: number): void;
  roomAt(p: THREE.Vector3): string;
  /** Switch a lamp (name prefix, e.g. "Light_BedsideL"). Returns true if it changed. */
  setLight(prefix: string, on: boolean): boolean;
  isLightOn(prefix: string): boolean;
  /** How lit a point is (sum of lamp intensity / distance², ~1 = dim room, 10+ = near a lamp). */
  illumAt(p: THREE.Vector3): number;
}

const POWER = LIGHT_POWER;
const MAX_SHADOW_LIGHTS = 2;

let asset: GLTF | null = null;

export async function preloadHouse(url = '/models/house.glb', onProgress?: (e: ProgressEvent) => void): Promise<void> {
  if (!asset) asset = await new GLTFLoader().loadAsync(url, onProgress);
}


export function buildHouse(): HouseBuild {
  if (!asset) throw new Error('preloadHouse() must finish first');
  const root = asset.scene;
  root.scale.setScalar(M_TO_CM);
  root.updateMatrixWorld(true);

  const group = new THREE.Group();
  group.name = 'House';
  const collidables: THREE.Mesh[] = [];
  // ---------- markers ----------
  const mk = readMarkers(root);
  const { spawns, nests, rooms, humanSpots, fanCenters } = mk;
  const lights: HouseLight[] = mk.lights.map((l) => {
    const pl = new THREE.PointLight(new THREE.Color(l.color), 0, 0, 2);
    pl.position.copy(l.pos);
    pl.name = l.name;
    if (l.shadow) pl.userData.wantsShadow = true;
    return { name: l.name, light: pl, power: l.power, on: l.on, flicker: l.flicker };
  });
  const moonPos = mk.moon?.pos ?? new THREE.Vector3(-600, 700, 1200);
  const moonColor = new THREE.Color(mk.moon?.color ?? '#a9bcff');
  const moonPower = mk.moon?.power ?? 2.4;
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });

  // ---------- materials ----------
  const lightPositions = lights.map((l) => l.light.position);
  const nearestLight = (p: THREE.Vector3) => {
    let best = -1, bd = 60; // within 60 cm
    lightPositions.forEach((lp, i) => {
      const d = lp.distanceTo(p);
      if (d < bd) { bd = d; best = i; }
    });
    return best >= 0 ? lights[best] : null;
  };
  for (const m of meshes) {
    const src = m.material as THREE.MeshStandardMaterial;
    const name = src.name;
    if (name === 'M_Lampshade' || name === 'M_Bulb') {
      const l = nearestLight(m.getWorldPosition(new THREE.Vector3()));
      m.material = glowMaterial(name === 'M_Bulb' ? 'bulb' : 'shade', !!l?.on, l ? l.light.color : new THREE.Color(1, 0.8, 0.6));
      m.userData.glowFor = l?.name ?? 'none';
    } else {
      const gm = houseMaterial(name);
      if (gm) m.material = gm;
      else {
        src.envMapIntensity = 0.6;
        if (src.emissiveIntensity > 0 && name !== 'M_Bulb') src.emissiveIntensity = Math.min(src.emissiveIntensity, 1);
      }
    }
    const isGlass = name === 'M_Glass' || name === 'M_Water';
    m.castShadow = !isGlass && name !== 'M_Lampshade' && name !== 'M_Bulb';
    m.receiveShadow = true;
    collidables.push(m);
  }

  // ---------- fans stay as separate groups (Phase 4 spins them) ----------
  const fans: HouseBuild['fans'] = [];
  const fanMeshes = new Set<THREE.Mesh>();
  for (const c of fanCenters) {
    const g = new THREE.Group();
    g.position.copy(c);
    for (const m of meshes) {
      if (!/^(FanBlade|FanMotor)/.test(m.name)) continue;
      if (m.getWorldPosition(new THREE.Vector3()).distanceTo(c) > 90) continue;
      fanMeshes.add(m);
    }
    fans.push({ group: g, center: c });
    group.add(g);
  }

  // ---------- merge static meshes by material ----------
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const glowMeshes: THREE.Mesh[] = [];
  for (const m of meshes) {
    if (fanMeshes.has(m)) continue;
    if (m.userData.glowFor) {
      const c = m.clone();
      c.applyMatrix4(m.matrixWorld);
      c.userData = { ...m.userData, kind: (m.material as THREE.Material).name.startsWith('bulb') ? 'bulb' : 'shade' };
      group.add(c);
      glowMeshes.push(c);
      continue;
    }
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const mat = m.material as THREE.Material;
    if (!byMat.has(mat)) byMat.set(mat, []);
    byMat.get(mat)!.push(g.index ? g : g);
  }
  for (const [mat, geos] of byMat) {
    const indexed = geos.every((g) => g.index);
    const merged = mergeGeometries(indexed ? geos : geos.map((g) => (g.index ? g.toNonIndexed() : g)), false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = `House_${mat.name}`;
    const anySrc = meshes.find((m) => m.material === mat)!;
    mesh.castShadow = anySrc.castShadow;
    mesh.receiveShadow = true;
    if ((mat as THREE.Material).transparent) mesh.renderOrder = 1;
    group.add(mesh);
  }
  for (const m of fanMeshes) {
    const fan = fans.find((f) => m.getWorldPosition(new THREE.Vector3()).distanceTo(f.center) <= 90)!;
    const clone = m.clone();
    clone.applyMatrix4(m.matrixWorld);
    clone.position.sub(fan.center);
    fan.group.add(clone);
  }

  // ---------- lights ----------
  let shadowCount = 0;
  for (const l of lights) {
    l.light.intensity = l.on ? l.power * POWER : 0;
    if (l.light.userData.wantsShadow && shadowCount < MAX_SHADOW_LIGHTS) {
      shadowCount++;
      l.light.castShadow = true;
      l.light.shadow.mapSize.set(1024, 1024);
      l.light.shadow.camera.near = 3;
      l.light.shadow.camera.far = 1400;
      l.light.shadow.normalBias = 0.5;
      l.light.shadow.bias = -0.002;
    }
    group.add(l.light);
  }
  group.add(new THREE.HemisphereLight(0x46587e, 0x16110d, 0.35));
  const moon = new THREE.DirectionalLight(moonColor, moonPower);
  moon.position.copy(moonPos);
  moon.target.position.set(0, 0, 0);
  moon.castShadow = true;
  moon.shadow.mapSize.set(4096, 4096);
  const sc = moon.shadow.camera;
  sc.left = -720; sc.right = 720; sc.top = 720; sc.bottom = -720;
  sc.near = 100; sc.far = 3500;
  moon.shadow.normalBias = 0.8;
  moon.shadow.bias = -0.0003;
  group.add(moon, moon.target);

  // ---------- the night outside ----------
  const skyTex = nightSky();
  skyTex.wrapS = THREE.RepeatWrapping;
  skyTex.repeat.set(3, 1);
  const sky = new THREE.Mesh(
    new THREE.CylinderGeometry(3000, 3000, 3200, 48, 1, true),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, toneMapped: false, color: 0x7f8ea3, fog: false }),
  );
  sky.position.y = 900;
  group.add(sky);
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(3000, 48),
    new THREE.MeshStandardMaterial({ color: 0x0b0d0c, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -12;
  group.add(ground);

  const bounds = mk.bounds;

  let t = 0;
  const flickerers = lights.filter((l) => l.flicker && l.on);
  const tvScreen = houseMaterial('M_ScreenTV') as THREE.MeshStandardMaterial | null;

  return {
    group, collidables, lights, moon, spawns, nests, rooms, humanSpots, fans, bounds, fanCenters,
    update(dt: number) {
      t += dt;
      // TV light flickers with scene cuts
      const cut = Math.sin(t * 0.7) * 0.5 + Math.sin(t * 2.3 + 1) * 0.3 + (Math.sin(t * 9.1) > 0.95 ? 0.4 : 0);
      for (const l of flickerers) l.light.intensity = l.power * POWER * (0.75 + 0.25 * cut);
      if (tvScreen) tvScreen.emissiveIntensity = 0.75 + 0.2 * cut;
    },
    roomAt: (p: THREE.Vector3) => roomAt(rooms, p),
    lightPos(prefix: string) {
      const l = lights.find((x) => x.name.startsWith(prefix));
      return l ? l.light.position.clone().add(new THREE.Vector3(0, -12, 0)) : null;
    },
    lightStates: () => Object.fromEntries(lights.map((l) => [l.name, l.on])),
    setLight(prefix: string, on: boolean) {
      let changed = false;
      for (const l of lights) {
        if (!l.name.startsWith(prefix) || l.on === on) continue;
        l.on = on;
        l.light.intensity = on ? l.power * POWER : 0;
        changed = true;
        for (const g of glowMeshes) {
          if (g.userData.glowFor !== l.name) continue;
          g.material = glowMaterial(g.userData.kind, on, l.light.color);
        }
      }
      return changed;
    },
    isLightOn(prefix: string) {
      return lights.some((l) => l.name.startsWith(prefix) && l.on);
    },
    illumAt: (p: THREE.Vector3) => illumination(lights.map((l) => ({ pos: l.light.position, intensity: l.light.intensity })), p),
  };
}
