import * as THREE from 'three';
import type { Human } from '../humans/Human';
import type { HumanBrain } from '../humans/HumanBrain';
import type { WorldCollider } from '../world/Collision';
import type { NavGrid } from './NavGrid';
import { toxicityAt, type Hazard } from './Hazards';
import type { PlayerReport, SimPlayer, V3 } from './NightSim';

/**
 * A computer-controlled mosquito filling an empty slot. It plans flights
 * through the house on the nav grid, picks a person and a patch of bare
 * skin, lands, probes and drinks, flies the blood to the bucket, and dodges
 * swats as well as its skill allows. It produces the same reports a
 * player's client sends, so the night treats it like anyone else.
 */

export interface BotHost {
  humans: Human[];
  brains: HumanBrain[];
  nav: NavGrid;
  collider: WorldCollider;
  nests: { pos: THREE.Vector3; radius: number }[];
  sweet: number;
  hazards: Hazard[];
  /** Seconds of night left. */
  left: number;
  capacity: number;
  probeTime: number;
}

type State = 'pick' | 'travel' | 'land' | 'feed' | 'flee' | 'bank' | 'settle' | 'banking' | 'rest';

interface SkinGoal {
  h: number;
  bone: THREE.Bone;
  /** Body position in bone space (surface + perch height), surface normal and a forward, bone space. */
  l: THREE.Vector3;
  n: THREE.Vector3;
  f: THREE.Vector3;
  z: string;
}

const BOT_NAMES = [
  'Bzzt', 'Nightbiter', 'Itchy', 'Sip', 'Proboscis', 'Whiner', 'Dusk', 'Nibbles', 'Red Eye', 'Drone',
  'Skeeter', 'Hum', 'Tiny Vlad', 'Sucker', 'Pinprick', 'Midge', 'Shadow', 'Ruby', 'Twitch', 'Lancet',
];
let nameAt = Math.floor(Math.random() * BOT_NAMES.length);
export const botName = () => BOT_NAMES[nameAt++ % BOT_NAMES.length];

const UP = new THREE.Vector3(0, 1, 0);
const PERCH = 0.22;
const SKIN_BONES = /^(head|neck|hand|forearm|upperarm|shin|foot|chest|spine|thigh)(_[LR])?$/;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _n = new THREE.Vector3();
const r2 = (x: number) => Math.round(x * 100) / 100;
const v3 = (v: THREE.Vector3): V3 => [r2(v.x), r2(v.y), r2(v.z)];

export class MosquitoBot {
  private st: State = 'pick';
  private life = -1;
  private path: THREE.Vector3[] = [];
  private wp = 0;
  private goal: SkinGoal | null = null;
  private nest: THREE.Vector3 | null = null;
  private timer = 0;
  private feedT = 0;
  private bestD = Infinity;
  private stuckT = 0;
  private fails = 0;
  private dodged = new Set<number>();
  private q = new THREE.Quaternion();
  private fwd = new THREE.Vector3(0, 0, -1);
  private t = Math.random() * 100;
  private boost = false;
  /** 0..1: how often it notices a swat coming in time. */
  readonly skill: number;
  /** How full it gets before heading for the bucket (fraction of capacity). */
  private greed: number;
  private cruise: number;

  constructor() {
    this.skill = 0.35 + Math.random() * 0.5;
    this.greed = 0.55 + Math.random() * 0.45;
    this.cruise = 70 + Math.random() * 30;
  }

  /** One step: move the mosquito and say what it's doing. */
  think(p: SimPlayer, dt: number, H: BotHost): PlayerReport {
    this.t += dt;
    if (p.life !== this.life) {
      // fresh life at a spawn point
      this.life = p.life;
      this.st = 'rest';
      this.timer = 0.4 + Math.random() * 1.2;
      this.goal = null;
      this.path = [];
      this.dodged.clear();
      p.vel.set(0, 0, 0);
    }
    this.timer -= dt;
    this.boost = false;
    let feed: 0 | 1 | 2 = 0;
    let perched = false;
    let at: PlayerReport['at'];

    if (this.st !== 'flee' && this.inDanger(p, H, dt)) this.flee(p, H);

    switch (this.st) {
      case 'rest':
        this.hover(p, dt, H);
        if (this.timer <= 0) this.st = 'pick';
        break;
      case 'pick':
        this.hover(p, dt, H);
        this.decide(p, H);
        break;
      case 'travel': {
        const g = this.goal!;
        // the person may have moved: re-plan when the landing spot drifts away from the plan
        const appr = this.approachPoint(g, _w);
        const end = this.path[this.path.length - 1];
        if (end && end.distanceTo(appr) > 45 && this.timer <= 0) {
          this.timer = 1;
          this.plan(p, appr, H);
        }
        if (this.follow(p, dt, H, this.cruise)) {
          this.st = 'land';
          this.bestD = Infinity;
          this.stuckT = 0;
        }
        break;
      }
      case 'land': {
        const g = this.goal!;
        const spot = g.bone.localToWorld(_w.copy(g.l));
        const d = this.steer(p, spot, Math.min(45, 8 + p.pos.distanceTo(spot) * 2.2), dt, H, false);
        if (this.progress(d, dt) || d > 80) {
          // couldn't get there: try somewhere else
          this.st = 'pick';
          break;
        }
        if (d < 0.8) {
          this.st = 'feed';
          this.feedT = 0;
          p.vel.set(0, 0, 0);
        }
        break;
      }
      case 'feed': {
        const g = this.goal!;
        g.bone.localToWorld(p.pos.copy(g.l));
        perched = true;
        this.feedT += dt;
        feed = this.feedT < H.probeTime ? 1 : 2;
        at = { h: g.h, b: g.bone.name, l: v3(g.l), n: v3(g.n), f: v3(g.f), z: g.z };
        if (p.carried >= this.greed * H.capacity - 1e-3) this.takeOff(p, g, 'pick');
        break;
      }
      case 'flee':
        this.boost = true;
        if (this.follow(p, dt, H, 150)) {
          this.st = 'rest';
          this.timer = 0.6 + Math.random() * 1.5;
        }
        break;
      case 'bank':
        if (this.follow(p, dt, H, this.cruise)) {
          this.st = 'settle';
          this.bestD = Infinity;
          this.stuckT = 0;
        }
        break;
      case 'settle': {
        const d = this.steer(p, this.nest!, Math.min(35, 6 + p.pos.distanceTo(this.nest!) * 2), dt, H, true);
        if (this.progress(d, dt)) this.st = 'pick';
        else if (d < 0.6) {
          this.st = 'banking';
          p.vel.set(0, 0, 0);
        }
        break;
      }
      case 'banking':
        p.pos.copy(this.nest!);
        perched = true;
        if (p.carried <= 1e-4) {
          this.st = 'rest';
          this.timer = 0.8 + Math.random() * 2;
          p.vel.set(0, 30, 0);
        }
        break;
    }

    // body orientation: along the flight, or flat on the bucket
    if (!perched) {
      if (p.vel.lengthSq() > 25) this.fwd.lerp(_v.copy(p.vel).normalize(), 1 - Math.exp(-6 * dt)).normalize();
      const flat = _v.copy(this.fwd).setY(this.fwd.y * 0.5).normalize();
      const z = flat.clone().negate();
      const x = new THREE.Vector3().crossVectors(UP, z).normalize();
      if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
      const y = new THREE.Vector3().crossVectors(z, x);
      this.q.setFromRotationMatrix(_m.makeBasis(x, y, z));
    } else if (!at) {
      const z = _v.copy(this.fwd).setY(0).normalize().negate();
      const x = new THREE.Vector3().crossVectors(UP, z).normalize();
      this.q.setFromRotationMatrix(_m.makeBasis(x, UP, z));
    }
    return {
      life: p.life,
      p: v3(p.pos),
      v: v3(perched ? _v.set(0, 0, 0) : p.vel),
      q: [this.q.x, this.q.y, this.q.z, this.q.w].map((x) => Math.round(x * 1e4) / 1e4) as PlayerReport['q'],
      st: perched ? 2 : this.st === 'land' || this.st === 'settle' ? 1 : 0,
      sn: perched && !at ? [0, 1, 0] : undefined,
      flap: perched ? 0 : 1,
      perch: perched ? 1 : 0,
      walk: 0,
      glide: false,
      boost: this.boost,
      feed,
      at,
    };
  }

  // ------------------------------------------------------------ decisions
  private decide(p: SimPlayer, H: BotHost) {
    const nest = H.nests[0];
    const full = p.carried >= this.greed * H.capacity - 1e-3;
    const late = p.carried > 0.8 && H.left < 25;
    if (nest && (full || late)) {
      this.nest = nest.pos.clone().add(new THREE.Vector3(0, PERCH + 0.05, 0));
      const above = nest.pos.clone().add(new THREE.Vector3(0, 16, 0));
      if (this.plan(p, above, H, true)) this.st = 'bank';
      else this.wander(p, H);
      return;
    }
    const g = this.pickSkin(p, H);
    if (g && this.plan(p, this.approachPoint(g, new THREE.Vector3()), H, true)) {
      this.goal = g;
      this.st = 'travel';
      return;
    }
    this.wander(p, H);
  }

  /** Someone worth biting, and a patch of bare skin on them with open air in front. */
  private pickSkin(p: SimPlayer, H: BotHost): SkinGoal | null {
    const scored = H.humans.map((h, i) => {
      const b = H.brains[i];
      let s = (b.asleep ? 3 : 1) * (i === H.sweet ? 1.4 : 1) * (1.2 - b.awareness / 100) * (0.6 + Math.random() * 0.8);
      if (b.mode === 'hunting' && !b.pilot) s *= 0.3;
      s -= h.headPos(_v).distanceTo(p.pos) / 2000;
      return { i, s };
    }).sort((a, b) => b.s - a.s);
    for (const { i } of scored.slice(0, 2)) {
      const h = H.humans[i];
      const spots = skinSpots(h);
      for (let tries = 0; tries < 8 && spots.length; tries++) {
        const sp = spots[Math.floor(Math.random() * spots.length)];
        const q = sp.bone.getWorldQuaternion(_q);
        const body = sp.bone.localToWorld(new THREE.Vector3().copy(sp.l));
        const n = new THREE.Vector3().copy(sp.n).applyQuaternion(q).normalize();
        // open air in front of it (no blanket, cushion or desk), and room to hover there
        if (H.collider.raycast(body.clone().addScaledVector(n, 0.3), n, 26)) continue;
        const appr = body.clone().addScaledVector(n, 22);
        if (H.collider.closest(appr, 2.5)) continue;
        return { h: i, bone: sp.bone, l: sp.l.clone(), n: sp.n.clone(), f: sp.f.clone(), z: sp.z };
      }
    }
    return null;
  }

  /** In the open air a little way out from the landing spot. */
  private approachPoint(g: SkinGoal, out: THREE.Vector3): THREE.Vector3 {
    const spot = g.bone.localToWorld(out.copy(g.l));
    const n = _v.copy(g.n).applyQuaternion(g.bone.getWorldQuaternion(_q)).normalize();
    return spot.addScaledVector(n, 22);
  }

  private plan(p: SimPlayer, to: THREE.Vector3, H: BotHost, fresh = false): boolean {
    const path = H.nav.path(p.pos, to);
    if (!path) return false;
    if (fresh) this.fails = 0;
    this.path = path;
    this.wp = 0;
    this.bestD = Infinity;
    this.stuckT = 0;
    return true;
  }

  private wander(p: SimPlayer, H: BotHost) {
    const to = H.nav.randomFree(p.pos, 250);
    if (to && this.plan(p, to, H, true)) this.st = 'flee';
    else {
      this.st = 'rest';
      this.timer = 1;
    }
  }

  private takeOff(p: SimPlayer, g: SkinGoal, next: State) {
    const n = _v.copy(g.n).applyQuaternion(g.bone.getWorldQuaternion(_q)).normalize();
    p.vel.copy(n).multiplyScalar(60);
    this.goal = null;
    this.st = next;
  }

  private flee(p: SimPlayer, H: BotHost) {
    if (this.st === 'feed' && this.goal) this.takeOff(p, this.goal, 'flee');
    if (this.st === 'banking') p.vel.set(0, 60, 0);
    const to = H.nav.randomFree(p.pos, 220);
    if (to && this.plan(p, to, H, true)) this.st = 'flee';
    else {
      this.st = 'rest';
      this.timer = 0.5;
      p.vel.add(new THREE.Vector3(Math.random() - 0.5, 0.6, Math.random() - 0.5).multiplyScalar(120));
    }
  }

  /** A swat coming its way, insecticide, or the person it's on is hunting. */
  private inDanger(p: SimPlayer, H: BotHost, dt: number): boolean {
    for (const b of H.brains) {
      const a = b.action;
      if (!a || b.threatTarget !== p.id || b.threat < 0.15 || this.dodged.has(a.id)) continue;
      this.dodged.add(a.id);
      if (Math.random() < this.skill) return true;
    }
    if (toxicityAt(H.hazards, p.pos).rate > 0) return true;
    if (this.st === 'feed' && this.goal) {
      const b = H.brains[this.goal.h];
      if (b.mode === 'hunting' && !b.asleep && Math.random() < this.skill * 0.6 * dt) return true;
    }
    return false;
  }

  // ------------------------------------------------------------ flight
  /** Follow the planned path; true on arrival. */
  private follow(p: SimPlayer, dt: number, H: BotHost, speed: number): boolean {
    while (this.wp < this.path.length - 1 && p.pos.distanceTo(this.path[this.wp]) < 14) {
      this.wp++;
      this.bestD = Infinity;
    }
    const to = this.path[this.wp];
    if (!to) return true;
    const last = this.wp === this.path.length - 1;
    const d = this.steer(p, to, last ? Math.min(speed, 10 + p.pos.distanceTo(to) * 2.5) : speed, dt, H, true);
    if (this.progress(d, dt)) {
      // stuck against something: plan again from here, then give up on it
      const goal = this.path[this.path.length - 1];
      if (++this.fails > 2 || !this.plan(p, goal, H)) {
        this.fails = 0;
        this.goal = null;
        this.wander(p, H);
      }
      return false;
    }
    return last && d < 6;
  }

  /** No progress towards the current target for a while. */
  private progress(d: number, dt: number): boolean {
    if (d < this.bestD - 0.5) {
      this.bestD = d;
      this.stuckT = 0;
    } else this.stuckT += dt;
    if (this.stuckT > 3) {
      this.stuckT = 0;
      this.bestD = Infinity;
      return true;
    }
    return false;
  }

  /** Fly towards `to`; returns the distance left. */
  private steer(p: SimPlayer, to: THREE.Vector3, speed: number, dt: number, H: BotHost, avoidPeople: boolean): number {
    const want = _v.subVectors(to, p.pos);
    const d = want.length();
    if (d > 1e-4) want.multiplyScalar(speed / d);
    // a mosquito never flies quite straight
    const wob = Math.min(1, d / 30) * 7;
    want.x += Math.sin(this.t * 3.1) * wob;
    want.y += Math.sin(this.t * 4.3 + 1) * wob * 0.6;
    want.z += Math.cos(this.t * 2.7) * wob;
    p.vel.lerp(want, 1 - Math.exp(-(d < 10 ? 9 : 4.5) * dt));
    p.pos.addScaledVector(p.vel, dt);
    H.collider.resolveSphere(p.pos, 0.5, _n);
    if (avoidPeople) for (const h of H.humans) h.resolveSphere(p.pos, 1.5, _n);
    return p.pos.distanceTo(to);
  }

  private hover(p: SimPlayer, dt: number, H: BotHost) {
    p.vel.multiplyScalar(Math.exp(-3 * dt));
    p.vel.x += Math.sin(this.t * 2.3) * 20 * dt;
    p.vel.y += Math.sin(this.t * 3.7) * 20 * dt;
    p.vel.z += Math.cos(this.t * 1.9) * 20 * dt;
    p.pos.addScaledVector(p.vel, dt);
    H.collider.resolveSphere(p.pos, 0.5, _n);
  }
}

// ------------------------------------------------------------ landing spots
interface Spot { bone: THREE.Bone; l: THREE.Vector3; n: THREE.Vector3; f: THREE.Vector3; z: string }
const spotCache = new WeakMap<Human, { at: number; spots: Spot[] }>();
const _mw = new THREE.Matrix4();
const _bi = new THREE.Matrix4();

/**
 * Patches of bare skin on a person, in bone space: sampled straight from
 * the vertices of their skin meshes (cheap, exact), refreshed now and then
 * as they move.
 */
export function skinSpots(h: Human): Spot[] {
  const now = performance.now();
  const c = spotCache.get(h);
  if (c && now - c.at < 20000) return c.spots;
  const spots: Spot[] = [];
  h.root.updateMatrixWorld(true);
  for (const m of h.meshes) {
    const z = m.userData.zone as string;
    if (!h.isSkin(z) || !m.geometry.attributes.normal) continue;
    const g = m.geometry;
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight, nor = g.attributes.normal;
    const want = Math.min(90, Math.ceil(g.attributes.position.count / 40));
    for (let k = 0; k < want; k++) {
      const vi = Math.floor(Math.random() * g.attributes.position.count);
      let bw = -1, bb = 0;
      for (let j = 0; j < 4; j++) {
        const w = sw.getComponent(vi, j);
        if (w > bw) { bw = w; bb = si.getComponent(vi, j); }
      }
      const bone = m.skeleton.bones[bb];
      if (!bone || !SKIN_BONES.test(bone.name) || bw < 0.6) continue;
      const wp = m.getVertexPosition(vi, new THREE.Vector3()).applyMatrix4(m.matrixWorld);
      // normal through the same chain the skinning uses (dominant bone only)
      _mw.copy(m.matrixWorld).multiply(m.bindMatrixInverse).multiply(_bi.multiplyMatrices(bone.matrixWorld, m.skeleton.boneInverses[bb])).multiply(m.bindMatrix);
      const n = new THREE.Vector3().fromBufferAttribute(nor, vi).transformDirection(_mw);
      const wq = bone.getWorldQuaternion(new THREE.Quaternion()).invert();
      let f = new THREE.Vector3().crossVectors(n, UP);
      if (f.lengthSq() < 1e-4) f.set(1, 0, 0);
      f = f.normalize().applyQuaternion(wq);
      spots.push({ bone, l: bone.worldToLocal(wp.addScaledVector(n, PERCH)), n: n.applyQuaternion(wq).normalize(), f, z });
    }
  }
  spotCache.set(h, { at: now, spots });
  return spots;
}
