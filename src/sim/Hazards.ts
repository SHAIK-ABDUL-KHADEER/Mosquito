import * as THREE from 'three';
import type { V3 } from './NightSim';

/**
 * What the family uses besides their hands, as plain data shared by the
 * simulation (which decides who chokes) and the client (which draws it
 * and feels the fan's wind in its own flight).
 *
 * - spray: insecticide puffs from Mum's can, spreading and thinning out
 * - coil: a smouldering mosquito coil on the floor, a column of smoke
 * - repellent: a plug-in vaporiser, a large weak cloud
 * - fan: the ceiling fan, a downdraft (no poison, but it masks the buzz)
 */
export type HazardKind = 'spray' | 'coil' | 'repellent' | 'fan';

export interface Hazard {
  id: number;
  kind: HazardKind;
  pos: THREE.Vector3;
  /** Drift (spray puffs keep moving a little). */
  vel: THREE.Vector3;
  age: number;
  /** Seconds it lasts (Infinity = rest of the night). */
  life: number;
  /** Index of the person who set it off. */
  by: number;
}

/** Compact network form: [id, kind, x, y, z, age, life(-1 = forever), by]. */
export type HazardNet = [number, number, number, number, number, number, number, number];
const KINDS: HazardKind[] = ['spray', 'coil', 'repellent', 'fan'];

export function hazardToNet(h: Hazard): HazardNet {
  const r = (x: number) => Math.round(x * 10) / 10;
  return [h.id, KINDS.indexOf(h.kind), r(h.pos.x), r(h.pos.y), r(h.pos.z), r(h.age), Number.isFinite(h.life) ? h.life : -1, h.by];
}

export function hazardFromNet(n: HazardNet): Hazard {
  return {
    id: n[0], kind: KINDS[n[1]], pos: new THREE.Vector3(n[2], n[3], n[4]), vel: new THREE.Vector3(),
    age: n[5], life: n[6] < 0 ? Infinity : n[6], by: n[7],
  };
}

/** Radius of a spray puff as it spreads (cm). */
export const sprayRadius = (age: number) => 10 + 48 * Math.min(1, age / 2.5);
/** How strong a puff still is (1 fresh → 0 gone). */
export const sprayStrength = (h: Hazard) => Math.max(0, 1 - h.age / h.life) ** 1.3;

export const COIL = { radius: 85, height: 140 };
export const REPELLENT = { radius: 175 };
export const FAN = { radius: 125 };

/** Poison per second at a point, and who/what is responsible for the strongest part. */
export function toxicityAt(hz: Hazard[], p: THREE.Vector3): { rate: number; by: number; kind: HazardKind | null } {
  let rate = 0, best = 0, by = -1;
  let kind: HazardKind | null = null;
  for (const h of hz) {
    let r = 0;
    if (h.kind === 'spray') {
      const R = sprayRadius(h.age);
      const d = p.distanceTo(h.pos);
      if (d < R) r = 0.6 * sprayStrength(h) * Math.sqrt(1 - d / R);
    } else if (h.kind === 'coil') {
      const dy = p.y - h.pos.y;
      const d = Math.hypot(p.x - h.pos.x, p.z - h.pos.z);
      // the smoke column narrows with height and is thick right above the coil
      if (dy > -5 && dy < COIL.height && d < COIL.radius) r = 0.09 + 0.2 * Math.max(0, 1 - d / 30) * Math.max(0, 1 - dy / 60);
    } else if (h.kind === 'repellent') {
      const d = p.distanceTo(h.pos);
      if (d < REPELLENT.radius) r = 0.045 + 0.12 * (1 - d / REPELLENT.radius) ** 2;
    }
    rate += r;
    if (r > best) {
      best = r;
      by = h.by;
      kind = h.kind;
    }
  }
  return { rate, by, kind };
}

/**
 * Air movement at a point (cm/s, to blend into the mosquito's velocity)
 * and a speed multiplier (fumes make it sluggish).
 */
export function airAt(hz: Hazard[], p: THREE.Vector3, out: THREE.Vector3): number {
  out.set(0, 0, 0);
  let slow = 1;
  for (const h of hz) {
    if (h.kind === 'fan') {
      const dx = p.x - h.pos.x, dz = p.z - h.pos.z;
      const d = Math.hypot(dx, dz);
      const below = h.pos.y - p.y;
      if (below > 0 && d < FAN.radius) {
        // downwash under the blades, spreading outward near the floor
        const k = (1 - d / FAN.radius) * Math.min(1, below / 25);
        out.y -= 95 * k;
        const spread = Math.max(0, 1 - p.y / 70) * 60 * k;
        if (d > 1) {
          out.x += (dx / d) * spread;
          out.z += (dz / d) * spread;
        }
      }
    } else if (h.kind === 'repellent' && p.distanceTo(h.pos) < REPELLENT.radius) slow = Math.min(slow, 0.8);
    else if (h.kind === 'spray' && p.distanceTo(h.pos) < sprayRadius(h.age) && sprayStrength(h) > 0.2) slow = Math.min(slow, 0.85);
  }
  return slow;
}

/** Is a fan running near this point (its noise masks the whine)? */
export function fanNoiseAt(hz: Hazard[], p: THREE.Vector3): number {
  let n = 0;
  for (const h of hz) {
    if (h.kind !== 'fan') continue;
    const d = p.distanceTo(h.pos);
    n = Math.max(n, THREE.MathUtils.clamp(1 - (d - 120) / 400, 0, 1));
  }
  return n;
}

export type { V3 };
