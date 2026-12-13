import * as THREE from 'three';
import { Human, type HumanSpec, type Side } from '../humans/Human';
import { HumanBrain, type BrainHost, type HumanNet, type MosquitoSense } from '../humans/HumanBrain';
import type { SimWorld } from './world';
import { airAt, fanNoiseAt, hazardToNet, toxicityAt, type Hazard, type HazardKind, type HazardNet } from './Hazards';

/**
 * One night in the house: the family's brains and bodies, every mosquito's
 * blood, bites, deaths and banking, and the clock. Runs on the game server
 * for online play and in the browser for solo play, so both play the same.
 *
 * Mosquito movement is reported by each player's client (it owns its own
 * flight physics); everything that scores is decided here.
 */

export const NIGHT_LENGTH = 360;
export const RESPAWN_TIME = 3;
export const BLOOD_CAPACITY = 5;
export const PROBE_TIME = 1.2;
export const SUCK_RATE = 0.55;
export const BANK_RATE = 2.5;
const SPAWN_SHIELD = 2;
/** Last seconds of the night when banked blood counts double. */
export const DAWN_RUSH = 45;
/** Extra share for banking a completely full belly in one trip. */
export const FULL_TANK_BONUS = 0.2;
const POWER_CUT = 35;

export type V3 = [number, number, number];

/** A client's report of its own mosquito (~20 per second). */
export interface PlayerReport {
  /** Which life this report belongs to (bumped by every respawn). */
  life: number;
  p: V3;
  v: V3;
  q: [number, number, number, number];
  /** 0 flying, 1 landing, 2 perched */
  st: 0 | 1 | 2;
  /** Surface normal while perched. */
  sn?: V3;
  /** Species skin index (can change mid-night). */
  skin?: number;
  flap: number;
  perch: number;
  /** Walking speed (0 = standing). */
  walk: number;
  glide: boolean;
  boost: boolean;
  /** 0 none, 1 probing, 2 drinking */
  feed: 0 | 1 | 2;
  /** Sitting on a person: index, bone, and bone-local position/normal/forward. */
  at?: { h: number; b: string; l: V3; n: V3; f: V3; z: string };
}

export interface PlayerStats {
  banked: number;
  drunk: number;
  bites: number;
  deaths: number;
  closest: number;
  favourite: string;
}

export interface SimPlayer extends PlayerStats {
  id: string;
  name: string;
  skin: number;
  r: PlayerReport | null;
  life: number;
  rejects: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  alive: boolean;
  respawnIn: number;
  shield: number;
  carried: number;
  feedT: number;
  sucking: boolean;
  bankRun: number;
  victims: Record<string, number>;
  /** Insecticide in the body 0..1 (1 = dead). */
  tox: number;
  /** This bank run started with a completely full belly (earns a bonus). */
  fullLoad: boolean;
}

export type Splat =
  | { kind: 'bone'; h: number; bone: string; local: V3; n: V3 }
  | { kind: 'world'; pos: V3; n: V3 }
  | { kind: 'hand'; h: number; side: Side; pos: V3; n: V3 };

export interface KillEvent {
  victim: string;
  victimName: string;
  by: number;
  weapon: 'hand' | 'clap' | 'racket' | 'spray' | 'fumes';
  lost: number;
  splat: Splat | null;
  at: V3;
}

export interface ResultRow extends PlayerStats {
  id: string;
  name: string;
  skin: number;
}

export interface SimEvents {
  /** to: only that player sees it. */
  feed(text: string, tone: 'info' | 'warn' | 'kill' | 'good', to?: string): void;
  sfx(kind: 'slap' | 'clap' | 'swish' | 'zap' | 'click' | 'grunt', at: V3, gain: number): void;
  kill(e: KillEvent): void;
  respawn(id: string, pos: V3, yaw: number, life: number): void;
  light(name: string, on: boolean): void;
  nightEnd(results: ResultRow[]): void;
}

/** Shared night state for every client: hazards and events. */
export interface EnvNet {
  hz: HazardNet[];
  /** Whose blood is extra sweet tonight (index into humans). */
  sweet: number;
  /** Power cut in progress. */
  cut: boolean;
  /** Dawn rush (banked blood counts double). */
  rush: boolean;
}

/** Compact per-player state for clients: [id, name, skin, alive, carried, banked, deaths, report]. */
export interface PlayerNet {
  id: string;
  name: string;
  skin: number;
  alive: boolean;
  shield: boolean;
  tox?: number;
  carried: number;
  banked: number;
  deaths: number;
  bites: number;
  r: PlayerReport | null;
}

export interface Snapshot {
  night: number;
  players: PlayerNet[];
  humans: HumanNet[];
  env: EnvNet;
}

const v3 = (v: THREE.Vector3): V3 => [v.x, v.y, v.z];
const r2 = (x: number) => Math.round(x * 100) / 100;

export class NightSim {
  night = 0;
  over = false;
  readonly players = new Map<string, SimPlayer>();
  brains: HumanBrain[] = [];
  private host: BrainHost;
  private initialLights: Record<string, boolean>;
  hazards: Hazard[] = [];
  private hzId = 1;
  /** Devices already set off tonight (by name). */
  private used = new Set<string>();
  sweet = 0;
  private cutAt = 0;
  private cutLights: string[] | null = null;
  private cutDone = false;
  private rushOn = false;
  private announced = false;
  private wasAsleep: boolean[] = [];

  constructor(
    readonly world: SimWorld,
    readonly humans: Human[],
    private ev: SimEvents,
    readonly length = NIGHT_LENGTH,
  ) {
    this.initialLights = world.lightStates();
    this.host = {
      feed: (text, tone) => ev.feed(text, tone ?? 'info'),
      sfx: (kind, at, gain = 1) => ev.sfx(kind, v3(at), gain),
      strike: (by, at, radius, weapon) => this.strike(by, at, radius, weapon),
      setLight: (n, on) => {
        const changed = world.setLight(n, on);
        if (changed) for (const [name, s] of Object.entries(world.lightStates())) if (name.startsWith(n)) ev.light(name, s);
        return changed;
      },
      isLightOn: (n) => world.isLightOn(n),
      lightPos: (n) => world.lightPos(n),
      spray: (by, from, dir) => this.addHazard('spray', from.clone().addScaledVector(dir, 12), this.humans.indexOf(by), 6.5, dir.clone().multiplyScalar(70)),
      device: (by, name, at) => this.deviceOn(by, name, at),
    };
    this.brains = humans.map((h) => new HumanBrain(h, this.host));
    this.planNight();
  }

  /** Tonight's surprises: whose blood is sweet, when the power goes. */
  private planNight() {
    this.sweet = Math.floor(Math.random() * Math.max(1, this.humans.length));
    this.cutAt = this.length * (0.3 + Math.random() * 0.4);
    this.cutLights = null;
    this.cutDone = false;
    this.rushOn = false;
    this.announced = false;
    this.used.clear();
    this.hazards = [];
    this.wasAsleep = this.brains.map((b) => b.asleep);
  }

  private addHazard(kind: HazardKind, pos: THREE.Vector3, by: number, life: number, vel = new THREE.Vector3()) {
    this.hazards.push({ id: this.hzId++, kind, pos: pos.clone(), vel, age: 0, life, by });
  }

  private deviceOn(by: Human, name: string, at: THREE.Vector3) {
    const i = this.humans.indexOf(by);
    if (this.used.has(name)) return;
    this.used.add(name);
    const who = by.spec.name;
    if (name === 'coil') {
      this.addHazard('coil', at, i, Infinity);
      this.ev.feed(`${who} lit a mosquito coil`, 'warn');
    } else if (name === 'fan') {
      this.addHazard('fan', at, i, Infinity);
      this.ev.feed(`${who} switched on the ceiling fan`, 'warn');
      this.ev.sfx('click', v3(at), 0.6);
    } else if (name === 'repellent') {
      this.addHazard('repellent', at, i, Infinity);
      this.ev.feed(`${who} plugged in the repellent`, 'warn');
      this.ev.sfx('click', v3(at), 0.6);
    }
  }

  /** People reach for their devices as the night gets worse. */
  private household() {
    this.brains.forEach((b, i) => {
      const H = b.human;
      const tools = H.spec.tools ?? [];
      const busy = !!b.action;
      if (tools.includes('coil') && !this.used.has('coil') && !busy && b.mode !== 'calm' && !b.asleep) {
        // on the floor in front of them
        const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(H.root.quaternion);
        const spot = this.world.humanSpots.find((s) => s.name === H.spec.spot);
        const at = H.root.position.clone().addScaledVector(fwd, 70);
        at.y = (spot?.pos.y ?? 0) + 1;
        b.useDevice('coil', at);
      }
      if (tools.includes('fan') && !this.used.has('fan') && !busy && b.mode === 'hunting' && !b.asleep) {
        const head = H.headPos();
        const fan = [...this.world.fanCenters].sort((a, c) => a.distanceTo(head) - c.distanceTo(head))[0];
        if (fan && fan.distanceTo(head) < 500) b.useDevice('fan', fan);
      }
      if (tools.includes('repellent') && !this.used.has('repellent') && !busy && this.wasAsleep[i] && !b.asleep && !b.pendingLampBusy()) {
        // the socket by the bed, under the bedside lamp
        const lp = H.spec.lamp ? this.world.lightPos(H.spec.lamp) : null;
        const at = (lp ?? H.headPos()).clone();
        at.y = Math.max(25, at.y - 45);
        b.useDevice('repellent', at);
        this.wasAsleep[i] = false;
      }
    });
  }

  /** Power cut, dawn rush, the sweet-blood announcement. */
  private events() {
    if (!this.announced && this.night > 1.5) {
      this.announced = true;
      const h = this.humans[this.sweet];
      if (h) this.ev.feed(`Tonight ${h.spec.name}'s blood is extra sweet: drink faster`, 'good');
    }
    if (!this.cutLights && this.night >= this.cutAt && this.night < this.cutAt + 1) {
      this.cutLights = Object.entries(this.world.lightStates()).filter(([, on]) => on).map(([n]) => n);
      for (const n of this.cutLights) if (this.world.setLight(n, false)) this.ev.light(n, false);
      this.ev.feed('Power cut! The house goes dark', 'warn');
    }
    if (this.cutLights && !this.cutDone && this.night >= this.cutAt + POWER_CUT) {
      for (const n of this.cutLights) if (this.world.setLight(n, true)) this.ev.light(n, true);
      this.cutDone = true;
      this.ev.feed('The power is back', 'info');
    }
    if (!this.rushOn && this.night >= this.length - DAWN_RUSH) {
      this.rushOn = true;
      this.ev.feed('Dawn rush! Banked blood counts double', 'good');
    }
  }

  get powerCut(): boolean {
    return !!this.cutLights && !this.cutDone;
  }

  /** Build the family at their spots in the house. */
  static family(world: SimWorld, specs: HumanSpec[]): Human[] {
    const out: Human[] = [];
    for (const spec of specs) {
      const spot = world.humanSpots.find((s) => s.name === spec.spot);
      if (spot) out.push(new Human(spec, spot));
    }
    return out;
  }

  // ------------------------------------------------------------ players
  addPlayer(id: string, name: string, skin: number): SimPlayer {
    const p: SimPlayer = {
      id, name, skin, r: null, life: 0, rejects: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), alive: true, respawnIn: 0, shield: SPAWN_SHIELD,
      carried: 0, feedT: 0, sucking: false, bankRun: 0, victims: {}, tox: 0, fullLoad: false,
      banked: 0, drunk: 0, bites: 0, deaths: 0, closest: 99, favourite: '',
    };
    this.players.set(id, p);
    this.spawn(p, null);
    return p;
  }

  removePlayer(id: string) {
    this.players.delete(id);
  }

  report(id: string, r: PlayerReport) {
    const p = this.players.get(id);
    if (!p || !p.alive || r.life !== p.life) return;
    const next = new THREE.Vector3(...r.p);
    // teleport guard: ignore wild jumps, but re-sync after a second of them (tab woke from sleep, lag)
    if (p.r && next.distanceTo(p.pos) > 400 && p.rejects++ < 20) return;
    p.rejects = 0;
    // sitting on someone: trust which spot, not the client's copy of their pose
    if (r.at) {
      const bone = this.humans[r.at.h]?.bones[r.at.b];
      if (!bone) return;
      bone.localToWorld(next.set(...r.at.l));
    }
    if (typeof r.skin === 'number') p.skin = Math.max(0, Math.min(16, Math.floor(r.skin)));
    p.r = r;
    p.pos.copy(next);
    p.vel.set(...r.v);
  }

  private spawn(p: SimPlayer, awayFrom: THREE.Vector3 | null) {
    const others = [...this.players.values()].filter((o) => o !== p && o.alive).map((o) => o.pos);
    const score = (s: THREE.Vector3) => {
      let d = awayFrom ? s.distanceTo(awayFrom) : 0;
      for (const o of others) d += Math.min(300, s.distanceTo(o)) * 0.5;
      return d + Math.random() * 120;
    };
    const sp = [...this.world.spawns].sort((a, b) => score(b) - score(a))[0] ?? new THREE.Vector3(0, 150, 0);
    const toCentre = this.world.bounds.getCenter(new THREE.Vector3()).sub(sp);
    const yaw = Math.atan2(-toCentre.x, -toCentre.z);
    p.pos.copy(sp);
    p.vel.set(0, 0, 0);
    p.r = null;
    p.life++;
    p.alive = true;
    p.shield = SPAWN_SHIELD;
    p.feedT = 0;
    p.sucking = false;
    p.tox = 0;
    this.ev.respawn(p.id, v3(sp), yaw, p.life);
  }

  // ------------------------------------------------------------ the tick
  step(dt: number) {
    if (!this.over) {
      this.night += dt;
      if (this.night >= this.length) {
        this.over = true;
        this.ev.nightEnd(this.results());
      }
    }
    if (!this.over) {
      this.events();
      this.household();
    }
    // hazards drift, spread and fade
    for (const h of this.hazards) {
      h.age += dt;
      if (h.kind === 'spray') {
        h.pos.addScaledVector(h.vel, dt);
        h.vel.multiplyScalar(Math.exp(-1.6 * dt));
        h.vel.y -= 4 * dt; // the mist settles slowly
      }
    }
    this.hazards = this.hazards.filter((h) => h.age < h.life);
    for (const b of this.brains) b.fanNoise = fanNoiseAt(this.hazards, b.human.headPos());
    const senses: MosquitoSense[] = [];
    for (const p of this.players.values()) {
      if (!p.alive || p.shield > 0 || !p.r) continue;
      const r = p.r;
      const h = r.at ? this.humans[r.at.h] ?? null : null;
      senses.push({
        id: p.id, name: p.name, pos: p.pos, vel: p.vel, alive: true,
        flying: r.st !== 2, buzz: r.st === 0 && !r.glide ? r.flap : 0, speed: p.vel.length(), boosting: r.boost,
        on: h, onBone: r.at?.b ?? '', onSkin: !!(h && r.at && h.isSkin(r.at.z)),
        feeding: r.feed === 2 ? 'suck' : r.feed === 1 ? 'probe' : 'none',
        illum: this.world.illumAt(p.pos),
      });
    }
    for (const b of this.brains) b.update(this.over ? 0 : dt, this.over ? [] : senses);
    this.brains.forEach((b, i) => {
      if (b.asleep) this.wasAsleep[i] = true;
    });
    for (const h of this.humans) h.update(dt);
    for (const p of this.players.values()) this.stepPlayer(p, dt);
  }

  private stepPlayer(p: SimPlayer, dt: number) {
    if (!p.alive) {
      p.respawnIn -= dt;
      if (p.respawnIn <= 0) this.spawn(p, this.lastKiller.get(p.id) ?? null);
      return;
    }
    p.shield = Math.max(0, p.shield - dt);
    const r = p.r;
    if (!r || this.over) return;

    // feeding: only on bare skin, only where the client really is, and only after probing
    let valid = false;
    if (r.feed > 0 && r.at) {
      const h = this.humans[r.at.h];
      valid = !!(h && h.bones[r.at.b] && h.isSkin(r.at.z) && r.st === 2);
    }
    if (valid) {
      p.feedT += dt;
      if (r.feed === 2 && p.feedT >= PROBE_TIME * 0.85 && p.carried < BLOOD_CAPACITY) {
        const h = this.humans[r.at!.h];
        if (!p.sucking) {
          p.sucking = true;
          p.bites++;
          const n = h.spec.name;
          p.victims[n] = (p.victims[n] ?? 0) + 1;
          p.favourite = Object.entries(p.victims).sort((a, b) => b[1] - a[1])[0][0];
          this.ev.feed(`Drinking from ${this.brains[r.at!.h].describe(r.at!.b)}`, 'good', p.id);
        }
        const sweet = r.at!.h === this.sweet ? 1.5 : 1;
        const amt = Math.min(BLOOD_CAPACITY - p.carried, SUCK_RATE * sweet * dt);
        p.carried += amt;
        p.drunk += amt;
        if (p.carried >= BLOOD_CAPACITY - 1e-6) this.ev.feed('Full! Bank it all at the bucket in the bathroom for +20%', 'good', p.id);
      }
    } else {
      p.feedT = 0;
      p.sucking = false;
    }

    // insecticide: builds up inside a cloud, clears slowly in fresh air
    if (p.shield <= 0) {
      const tx = toxicityAt(this.hazards, p.pos);
      if (tx.rate > 0) {
        if (p.tox < 0.5 && p.tox + tx.rate * dt >= 0.5) this.ev.feed('Fumes! Get out of the cloud', 'warn', p.id);
        p.tox += tx.rate * dt;
      } else p.tox = Math.max(0, p.tox - 0.16 * dt);
      if (p.tox >= 1) {
        const by = this.humans[tx.by] ?? this.humans[0];
        this.kill(p, by, tx.kind === 'spray' ? 'spray' : 'fumes');
        return;
      }
    }

    // banking at the nest
    const nest = r.st === 2 && !r.at ? this.nestNear(p.pos) : null;
    if (nest && p.carried > 0) {
      if (p.bankRun === 0) p.fullLoad = p.carried >= BLOOD_CAPACITY - 1e-3;
      const amt = Math.min(p.carried, BANK_RATE * dt);
      const mul = this.rushOn ? 2 : 1;
      p.carried -= amt;
      p.banked += amt * mul;
      p.bankRun += amt * mul;
      if (p.carried <= 1e-4) {
        p.carried = 0;
        // a full belly brought home in one go is worth a fifth more
        if (p.fullLoad) {
          const bonus = p.bankRun * FULL_TANK_BONUS;
          p.banked += bonus;
          p.bankRun += bonus;
          this.ev.feed(`Full-tank bonus +${bonus.toFixed(1)} µL`, 'good', p.id);
          p.fullLoad = false;
        }
        this.ev.feed(`Banked ${p.bankRun.toFixed(1)} µL · total ${p.banked.toFixed(1)} µL`, 'good', p.id);
        if (this.players.size > 1) this.ev.feed(`${p.name} banked ${p.bankRun.toFixed(1)} µL`, 'info');
        p.bankRun = 0;
      }
    }
  }

  nestNear(pos: THREE.Vector3): { pos: THREE.Vector3; radius: number } | null {
    for (const n of this.world.nests) {
      const dx = pos.x - n.pos.x, dz = pos.z - n.pos.z, dy = pos.y - n.pos.y;
      if (Math.hypot(dx, dz) < n.radius + 3 && dy > -35 && dy < 6) return n;
    }
    return null;
  }

  // ------------------------------------------------------------ swats
  private lastKiller = new Map<string, THREE.Vector3>();

  private strike(by: Human, at: THREE.Vector3, radius: number, weapon: 'hand' | 'clap' | 'racket'): string[] {
    const victims: string[] = [];
    for (const p of this.players.values()) {
      if (!p.alive || p.shield > 0 || !p.r) continue;
      const d = p.pos.distanceTo(at);
      if (d > radius) {
        if (d < 40) {
          p.closest = Math.min(p.closest, d - radius);
          this.ev.feed(`Close one! ${by.spec.name} missed by ${(d - radius).toFixed(1)} cm`, 'warn', p.id);
        }
        continue;
      }
      this.kill(p, by, weapon);
      victims.push(p.id);
    }
    return victims;
  }

  private kill(p: SimPlayer, by: Human, weapon: KillEvent['weapon']) {
    const r = p.r!;
    const hIdx = this.humans.indexOf(by);
    let splat: Splat | null = null;
    if (r.at) {
      splat = { kind: 'bone', h: r.at.h, bone: r.at.b, local: r.at.l, n: r.at.n };
    } else if (r.st === 2 && r.sn) {
      splat = { kind: 'world', pos: v3(p.pos), n: r.sn };
    } else if (weapon === 'hand' || weapon === 'clap') {
      const side: Side = by.strikePos('L').distanceTo(p.pos) < by.strikePos('R').distanceTo(p.pos) ? 'L' : 'R';
      const n = p.pos.clone().sub(by.bones[`hand_${side}`].getWorldPosition(new THREE.Vector3())).normalize();
      splat = { kind: 'hand', h: hIdx, side, pos: v3(p.pos), n: v3(n) };
    }
    const lost = p.carried;
    p.deaths++;
    p.carried = 0;
    p.alive = false;
    p.respawnIn = RESPAWN_TIME;
    p.feedT = 0;
    p.sucking = false;
    p.bankRun = 0;
    p.tox = 0;
    this.lastKiller.set(p.id, by.root.position.clone());
    this.ev.kill({ victim: p.id, victimName: p.name, by: hIdx, weapon, lost, splat, at: v3(p.pos) });
  }

  // ------------------------------------------------------------ results / state
  results(): ResultRow[] {
    return [...this.players.values()]
      .map((p) => ({ id: p.id, name: p.name, skin: p.skin, banked: p.banked, drunk: p.drunk, bites: p.bites, deaths: p.deaths, closest: p.closest, favourite: p.favourite }))
      .sort((a, b) => b.banked - a.banked);
  }

  snapshot(): Snapshot {
    return {
      night: r2(this.night),
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, skin: p.skin, alive: p.alive, shield: p.shield > 0, tox: r2(p.tox),
        carried: r2(p.carried), banked: r2(p.banked), deaths: p.deaths, bites: p.bites, r: p.alive ? p.r : null,
      })),
      humans: this.brains.map((b) => b.toNet()),
      env: this.envNet(),
    };
  }

  envNet(): EnvNet {
    return { hz: this.hazards.map(hazardToNet), sweet: this.sweet, cut: this.powerCut, rush: this.rushOn };
  }

  /** Start a fresh night with the same players. */
  reset() {
    this.night = 0;
    this.over = false;
    for (const [name, on] of Object.entries(this.initialLights)) {
      if (this.world.setLight(name, on)) this.ev.light(name, on);
    }
    for (const h of this.humans) {
      h.arms.L.weight = h.arms.R.weight = 0;
      h.look.weight = 0;
      h.racketOut = false;
    }
    this.brains = this.humans.map((h) => new HumanBrain(h, this.host));
    this.planNight();
    for (const p of this.players.values()) {
      Object.assign(p, { carried: 0, banked: 0, drunk: 0, bites: 0, deaths: 0, closest: 99, favourite: '', victims: {}, bankRun: 0, tox: 0 });
      this.spawn(p, null);
    }
  }
}

export { airAt };
