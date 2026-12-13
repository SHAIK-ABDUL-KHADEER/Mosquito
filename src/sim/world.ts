import * as THREE from 'three';
import type { WorldCollider } from '../world/Collision';

/**
 * The house as data: markers placed in Blender (blender/build_house.py) and
 * read from the glTF scene. The client builds the visible house from these;
 * the game server only needs the data (spots, nest, spawns, lamps).
 */
export const M_TO_CM = 100;
/** Light "power" 1.0 → point-light intensity in our cm world (decay 2). */
export const LIGHT_POWER = 1.0e5;

export interface LightMarker {
  name: string;
  pos: THREE.Vector3;
  power: number;
  on: boolean;
  flicker: boolean;
  color: string;
  shadow: boolean;
}

export interface HouseMarkers {
  lights: LightMarker[];
  spawns: THREE.Vector3[];
  nests: { pos: THREE.Vector3; radius: number }[];
  humanSpots: { name: string; pos: THREE.Vector3; facing: number }[];
  rooms: { name: string; box: THREE.Box3 }[];
  fanCenters: THREE.Vector3[];
  moon: { pos: THREE.Vector3; color: string; power: number } | null;
  bounds: THREE.Box3;
}

/** What the night simulation needs from the house. */
export interface SimWorld {
  spawns: THREE.Vector3[];
  nests: { pos: THREE.Vector3; radius: number }[];
  humanSpots: { name: string; pos: THREE.Vector3; facing: number }[];
  bounds: THREE.Box3;
  /** Ceiling fans (centre of the blades). */
  fanCenters: THREE.Vector3[];
  roomAt(p: THREE.Vector3): string;
  setLight(prefix: string, on: boolean): boolean;
  isLightOn(prefix: string): boolean;
  illumAt(p: THREE.Vector3): number;
  lightPos(prefix: string): THREE.Vector3 | null;
  /** House geometry (bot mosquitoes need it to fly around). */
  collider?: WorldCollider;
  /** Every lamp's on/off state, by full name. */
  lightStates(): Record<string, boolean>;
}

const has = (o: THREE.Object3D, p: string) => o.name.startsWith(p);

/** root: the house glTF scene, already scaled to cm with world matrices updated. */
export function readMarkers(root: THREE.Object3D): HouseMarkers {
  const m: HouseMarkers = { lights: [], spawns: [], nests: [], humanSpots: [], rooms: [], fanCenters: [], moon: null, bounds: new THREE.Box3() };
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) return;
    const wp = o.getWorldPosition(new THREE.Vector3());
    const u = o.userData;
    if (has(o, 'Light_') && u.light === 'point') {
      m.lights.push({ name: o.name, pos: wp, power: Number(u.power ?? 1), on: !!u.on, flicker: !!u.flicker, color: String(u.color ?? '#ffffff'), shadow: !!u.shadow });
    } else if (has(o, 'Moon') && u.light === 'moon') {
      m.moon = { pos: wp, color: String(u.color ?? '#a9bcff'), power: Number(u.power ?? 2.4) };
    } else if (has(o, 'Spawn')) m.spawns.push(wp);
    else if (has(o, 'Nest_')) m.nests.push({ pos: wp, radius: Number(u.radius ?? 0.15) * M_TO_CM });
    else if (has(o, 'Human_')) m.humanSpots.push({ name: o.name.replace(/^Human_|_\d+$/g, ''), pos: wp, facing: THREE.MathUtils.degToRad(Number(u.facing ?? 0)) });
    else if (has(o, 'Fan_')) m.fanCenters.push(wp);
    else if (has(o, 'Room_')) {
      // Blender (x, y, z) sizes → three (x, z, y)
      const size = new THREE.Vector3(Number(u.sx), Number(u.sz), Number(u.sy)).multiplyScalar(M_TO_CM);
      m.rooms.push({ name: String(u.label ?? o.name), box: new THREE.Box3().setFromCenterAndSize(wp, size) });
    }
  });
  for (const r of m.rooms) m.bounds.union(r.box);
  return m;
}

export function roomAt(rooms: HouseMarkers['rooms'], p: THREE.Vector3): string {
  for (const r of rooms) if (r.box.containsPoint(p)) return r.name;
  return 'Outside';
}

/** Lamp light reaching a point: Σ intensity / d² (~1 = dim room, 10+ = near a lamp). */
export function illumination(lights: { pos: THREE.Vector3; intensity: number }[], p: THREE.Vector3): number {
  let s = 0;
  for (const l of lights) {
    if (l.intensity <= 0) continue;
    const d = Math.max(10, l.pos.distanceTo(p));
    s += l.intensity / (d * d);
  }
  return s;
}

/** A house with no visuals, for the game server. */
export function markerWorld(m: HouseMarkers): SimWorld {
  const lights = m.lights.map((l) => ({ ...l }));
  return {
    spawns: m.spawns, nests: m.nests, humanSpots: m.humanSpots, bounds: m.bounds, fanCenters: m.fanCenters,
    roomAt: (p) => roomAt(m.rooms, p),
    setLight(prefix, on) {
      let changed = false;
      for (const l of lights) if (l.name.startsWith(prefix) && l.on !== on) { l.on = on; changed = true; }
      return changed;
    },
    isLightOn: (prefix) => lights.some((l) => l.name.startsWith(prefix) && l.on),
    illumAt: (p) => illumination(lights.map((l) => ({ pos: l.pos, intensity: l.on ? l.power * LIGHT_POWER : 0 })), p),
    lightPos: (prefix) => lights.find((l) => l.name.startsWith(prefix))?.pos.clone().add(new THREE.Vector3(0, -12, 0)) ?? null,
    lightStates: () => Object.fromEntries(lights.map((l) => [l.name, l.on])),
  };
}
