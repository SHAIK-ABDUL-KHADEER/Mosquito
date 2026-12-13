import * as THREE from 'three';
import { Human, SENSITIVITY, describePart, type Side } from './Human';

/** What a human can sense about a mosquito this frame. */
export interface MosquitoSense {
  id: string;
  name: string;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  alive: boolean;
  flying: boolean;
  /** Wing-beat loudness 0..1 (0 when gliding or perched). */
  buzz: number;
  speed: number;
  boosting: boolean;
  /** Human it is sitting on (and where), if any. */
  on: Human | null;
  onBone: string;
  onSkin: boolean;
  feeding: 'none' | 'probe' | 'suck';
  /** Lamp light reaching it (house.illumAt). */
  illum: number;
}

export interface BrainHost {
  feed(text: string, tone?: 'info' | 'warn' | 'kill'): void;
  sfx(kind: 'slap' | 'clap' | 'swish' | 'zap' | 'click' | 'grunt', at: THREE.Vector3, gain?: number): void;
  /** Kill any mosquito within radius of `at`; returns ids of the victims. */
  strike(by: Human, at: THREE.Vector3, radius: number, weapon: 'hand' | 'clap' | 'racket'): string[];
  setLight(prefix: string, on: boolean): boolean;
  /** A puff of insecticide from `from`, heading along `dir`. */
  spray(by: Human, from: THREE.Vector3, dir: THREE.Vector3): void;
  /** Switch on / light / plug in a device (coil, fan, repellent). */
  device(by: Human, name: string, at: THREE.Vector3): void;
  isLightOn(prefix: string): boolean;
  lightPos(prefix: string): THREE.Vector3 | null;
}

export type Mode = 'calm' | 'annoyed' | 'hunting';
export type Kind = 'slap' | 'clap' | 'swing' | 'scratch' | 'lamp' | 'shoo' | 'spray' | 'device';
/** What a player playing this person can order. */
export type PilotKind = 'slap' | 'clap' | 'swing' | 'spray' | 'lamp' | 'device';

let nextActionId = 1;

export interface Action {
  id: number;
  kind: Kind;
  side: Side;
  t: number;
  windup: number;
  strike: number;
  recover: number;
  lockAt: number;
  target: THREE.Vector3;
  victim: string;
  checked: boolean;
  /** Racket: palm offset that puts the racket head (not the palm) on target. */
  corr?: THREE.Vector3;
  lastWant?: THREE.Vector3;
  data?: { bone: THREE.Bone; local: THREE.Vector3 } | { lamp: string; on: boolean } | { device: string };
  /** Spray: time of the last puff. */
  puffAt?: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const ease = (t: number) => t * t * (3 - 2 * t);

export class HumanBrain {
  awareness = 0;
  mode: Mode = 'calm';
  asleep: boolean;
  /** 0..1 while an attack is winding up (for HUD warnings), with its target. */
  threat = 0;
  threatTarget = '';
  action: Action | null = null;
  private cooldown = 1;
  private sinceStim = 99;
  private calmFor = 0;
  private known = { pos: new THREE.Vector3(), t: 99, id: '' };
  private bites: { bone: THREE.Bone; local: THREE.Vector3; at: number }[] = [];
  private suckTime = new Map<string, number>();
  private time = 0;

  constructor(readonly human: Human, private host: BrainHost) {
    this.asleep = human.spec.pose === 'sleep';
    human.eyesClosed = this.asleep ? 1 : 0;
  }

  get name(): string {
    return this.human.spec.name;
  }

  stateLabel(): string {
    if (this.pilot) return this.pilot.name;
    if (this.asleep) return this.awareness > 35 ? 'Stirring' : this.human.spec.pose === 'sofa' ? 'Dozing' : 'Asleep';
    if (this.action?.kind === 'spray') return 'Spraying!';
    if (this.action && ['slap', 'clap', 'swing'].includes(this.action.kind)) return 'Swatting!';
    return { calm: 'Calm', annoyed: 'Annoyed', hunting: 'Hunting' }[this.mode];
  }

  /** Queue reaching for a device (the night decides when). */
  useDevice(name: string, target: THREE.Vector3) {
    this.pendingDevice = { name, target: target.clone() };
  }
  private pendingDevice: { name: string; target: THREE.Vector3 } | null = null;
  private sprayCooldown = 0;
  private dozeFor = 0;
  /** 0..1: a running fan drowns out the whine. */
  fanNoise = 0;
  /** A player is this person: no senses or decisions of its own, only their orders. */
  pilot: { id: string; name: string } | null = null;
  /** Where the player is looking (world). */
  readonly pilotLook = new THREE.Vector3();

  /**
   * A player's order. Returns false if the hands are busy. `bone`: the
   * target sits on this person's own body (follow it there).
   */
  command(kind: PilotKind, target: THREE.Vector3, victim = '', extra?: { bone?: THREE.Bone; lamp?: string; on?: boolean; device?: string }): boolean {
    const a = this.action;
    if (a && a.t < a.windup + a.strike) return false;
    if (this.cooldown > 0) return false;
    this.action = null;
    const H = this.human;
    let side = this.nearSide(target);
    const bone = extra?.bone;
    if (bone && bone.name.endsWith(`_${side}`) && /arm|hand|fingers|thumb/.test(bone.name)) side = side === 'L' ? 'R' : 'L';
    const data = bone ? { bone, local: bone.worldToLocal(target.clone()) } : undefined;
    switch (kind) {
      case 'slap': case 'clap': case 'swing': {
        const windup = { slap: 0.22, clap: 0.26, swing: 0.27 }[kind];
        this.start({ kind, side: kind === 'swing' ? 'R' : side, windup, strike: 0.1, recover: 0.35, target: target.clone(), victim, data });
        this.host.sfx('swish', target, 0.3);
        break;
      }
      case 'spray':
        if (this.sprayCooldown > 0 || !H.spec.tools?.includes('spray')) return false;
        this.start({ kind: 'spray', side: 'R', windup: 0.3, strike: 1.1, recover: 0.4, target: target.clone(), victim });
        this.sprayCooldown = 5;
        break;
      case 'lamp':
        if (!extra?.lamp) return false;
        this.start({ kind: 'lamp', side, windup: 0.35, strike: 0.12, recover: 0.35, target: target.clone(), data: { lamp: extra.lamp, on: !!extra.on } });
        break;
      case 'device':
        if (!extra?.device) return false;
        this.start({ kind: 'device', side, windup: 0.5, strike: 0.3, recover: 0.5, target: target.clone(), data: { device: extra.device } });
        break;
    }
    this.cooldown = 0.12;
    return true;
  }

  /** Swat target to follow during the windup (a player's aim-assisted swat). */
  track(id: string, pos: THREE.Vector3) {
    this.known.pos.copy(pos);
    this.known.t = 0;
    this.known.id = id;
  }

  private updatePiloted(dt: number) {
    const H = this.human;
    this.time += dt;
    this.cooldown -= dt;
    this.sprayCooldown -= dt;
    this.known.t += dt;
    this.awareness = 0;
    this.mode = 'hunting';
    this.asleep = false;
    const L = H.look;
    L.pos.lerp(this.pilotLook, 1 - Math.exp(-12 * dt));
    L.weight = THREE.MathUtils.damp(L.weight, 1, 6, dt);
    // the spray follows the player's aim
    if (this.action?.kind === 'spray') this.action.target.copy(this.pilotLook);
    this.runAction(dt);
    H.eyesClosed = THREE.MathUtils.damp(H.eyesClosed, 0, 6, dt);
    H.setClip(H.standing ? 'Stand_Idle' : H.alertClip());
    H.racketOut = H.spec.weapon === 'racket';
    H.canOut = !!H.spec.tools?.includes('spray') && this.action?.kind === 'spray';
  }

  update(dt: number, mosquitoes: MosquitoSense[]) {
    if (this.pilot) return this.updatePiloted(dt);
    this.time += dt;
    this.sprayCooldown -= dt;
    const H = this.human;
    const sp = H.spec;
    const head = H.headPos(new THREE.Vector3());
    const fwd = H.headForward(new THREE.Vector3());
    this.known.t += dt;
    this.sinceStim += dt;
    this.cooldown -= dt;
    const sleepMul = this.asleep ? 0.55 : 1;
    let gain = 0;

    for (const m of mosquitoes) {
      if (!m.alive) continue;
      const toM = m.pos.clone().sub(head);
      const d = toM.length();
      // hearing: the whine near the ear
      if (m.buzz > 0.25 && d < 110) {
        const k = (1 - d / 110) ** 2 * (0.5 + Math.min(m.speed, 220) / 220) * (m.boosting ? 1.6 : 1) * m.buzz;
        gain += 26 * sp.hearing * k * sleepMul * (1 - 0.65 * this.fanNoise);
        // close by, or when already hunting, the whine gives away where it is
        if (d < 65 || (d < 110 && this.mode === 'hunting')) this.see(m, 0.6);
      }
      // touch: sitting on / biting this person
      if (m.on === H) {
        const sens = SENSITIVITY[m.onBone.replace(/_[LR]$/, '')] ?? 1;
        const rate = m.feeding === 'suck' ? 9 * sens : m.feeding === 'probe' ? 4 * sens : 1.1;
        gain += rate * sp.touch * (this.asleep ? 0.6 : 1);
        if (rate > 2 || this.awareness > 50) this.see(m, 1);
        if (m.feeding === 'suck') this.suckTime.set(m.id, (this.suckTime.get(m.id) ?? 0) + dt);
      } else if (this.suckTime.get(m.id)) {
        // it left: remember the bite so it can itch
        const t = this.suckTime.get(m.id)!;
        this.suckTime.delete(m.id);
        if (t > 0.6 && this.lastBite) this.bites.push({ ...this.lastBite, at: this.time + 1.2 + Math.random() * 2 });
      }
      if (m.on === H && m.feeding !== 'none') {
        const bone = H.bones[m.onBone];
        if (bone) this.lastBite = { bone, local: bone.worldToLocal(m.pos.clone()) };
      }
      // sight: only when awake, in front, and lit (or right in front of the face)
      if (!this.asleep && d < 220) {
        const facing = toM.clone().normalize().dot(fwd);
        if (facing > 0.42) {
          const lit = THREE.MathUtils.clamp((m.illum - 0.8) / 6, 0, 1) + (d < 45 ? 0.55 : 0);
          const vis = lit * (1 - d / 220) * (m.flying ? 1.25 : 0.8) * facing;
          if (vis > 0.05) {
            gain += 13 * vis;
            if (vis > 0.18) this.see(m, vis);
          }
        }
      }
    }

    if (gain > 0.4) this.sinceStim = 0;
    this.awareness += gain * dt;
    if (this.sinceStim > 2.5) this.awareness -= (this.mode === 'hunting' ? 3.5 : 6.5) * dt;
    this.awareness = THREE.MathUtils.clamp(this.awareness, 0, 100);
    this.updateMode(dt);
    this.updateLook(dt, head);
    this.plan(mosquitoes, head, fwd);
    this.runAction(dt);
    // eyes, clip
    H.eyesClosed = THREE.MathUtils.damp(H.eyesClosed, this.asleep ? 1 : 0, 6, dt);
    const wantAlert = !this.asleep && this.mode === 'hunting';
    H.setClip(wantAlert || (sp.pose === 'sleep' && !this.asleep) ? H.alertClip() : H.baseClip());
    H.racketOut = sp.weapon === 'racket' && !this.asleep && this.mode !== 'calm';
    H.canOut = !!sp.tools?.includes('spray') && !this.asleep && (this.mode === 'hunting' || this.action?.kind === 'spray');
  }

  private lastBite: { bone: THREE.Bone; local: THREE.Vector3 } | null = null;

  private see(m: MosquitoSense, _conf: number) {
    this.known.pos.copy(m.pos);
    this.known.t = 0;
    this.known.id = m.id;
  }

  private updateMode(dt: number) {
    const A = this.awareness;
    const prev = this.mode;
    if (this.mode === 'calm' && A >= 35) this.mode = 'annoyed';
    if (this.mode === 'annoyed' && A >= 70) this.mode = 'hunting';
    if (this.mode === 'hunting' && A < 40) this.mode = 'annoyed';
    if (this.mode === 'annoyed' && A < 18) this.mode = 'calm';
    if (prev !== this.mode && this.mode === 'hunting' && !this.asleep) this.host.feed(`${this.name} is hunting mosquitoes`, 'warn');

    // Dad nods off on the sofa when left alone long enough
    if (this.human.spec.pose === 'sofa' && !this.asleep) {
      this.dozeFor = A < 8 && this.time > 120 ? this.dozeFor + dt : 0;
      if (this.dozeFor > 40) {
        this.asleep = true;
        this.dozeFor = 0;
        this.host.feed(`${this.name} dozed off on the sofa`);
      }
    }
    if (this.asleep && A >= 70) {
      this.asleep = false;
      this.host.feed(`${this.name} woke up!`, 'warn');
      this.host.sfx('grunt', this.human.headPos(), 0.7);
      const lamp = this.human.spec.lamp;
      if (lamp && !this.host.isLightOn(lamp)) this.queueLamp(lamp, true, 1.1);
    }
    // the sleeper settles back down after a quiet while
    if (this.human.spec.pose === 'sleep' && !this.asleep) {
      this.calmFor = A < 12 ? this.calmFor + dt : 0;
      if (this.calmFor > 14) {
        const lamp = this.human.spec.lamp;
        if (lamp && this.host.isLightOn(lamp)) this.queueLamp(lamp, false, 0.2);
        else {
          this.asleep = true;
          this.host.feed(`${this.name} fell asleep again`);
        }
      }
    }
  }

  private pendingLamp: { lamp: string; on: boolean; at: number } | null = null;
  /** Still about to switch a lamp (devices wait for it). */
  pendingLampBusy(): boolean {
    return !!this.pendingLamp || this.action?.kind === 'lamp';
  }
  private queueLamp(lamp: string, on: boolean, delay: number) {
    this.pendingLamp = { lamp, on, at: this.time + delay };
  }

  private updateLook(dt: number, head: THREE.Vector3) {
    const L = this.human.look;
    const want = !this.asleep && this.mode !== 'calm' && this.known.t < 2.5 ? 1 : 0;
    if (want) L.pos.lerp(this.known.pos, 1 - Math.exp(-8 * dt));
    else if (L.weight < 0.01) L.pos.copy(head).addScaledVector(this.human.headForward(), 100);
    L.weight = THREE.MathUtils.damp(L.weight, want, want ? 5 : 2, dt);
  }

  // ------------------------------------------------------------ decisions
  private plan(ms: MosquitoSense[], head: THREE.Vector3, fwd: THREE.Vector3) {
    if (this.action) return;
    const H = this.human;
    // lamp first (when waking up / settling)
    if (this.pendingLamp && this.time >= this.pendingLamp.at) {
      const { lamp, on } = this.pendingLamp;
      this.pendingLamp = null;
      const lp = this.host.lightPos(lamp);
      if (lp) {
        const side = this.nearSide(lp);
        this.start({ kind: 'lamp', side, windup: 0.75, strike: 0.15, recover: 0.6, target: lp.clone(), data: { lamp, on } });
        return;
      }
    }
    if (this.pendingDevice && !this.asleep) {
      const { name, target } = this.pendingDevice;
      this.pendingDevice = null;
      this.start({ kind: 'device', side: this.nearSide(target), windup: 0.9, strike: 0.35, recover: 0.7, target, data: { device: name } });
      return;
    }
    if (this.asleep) {
      // sleepers still scratch a bite, slowly
      this.tryScratch(0.6);
      return;
    }
    if (this.cooldown > 0) return;
    if (this.mode === 'hunting' && this.known.t < 0.7) {
      const m = ms.find((x) => x.id === this.known.id && x.alive);
      // out of reach but in sight: the insecticide can
      if (m && H.spec.tools?.includes('spray') && m.on !== H && this.sprayCooldown <= 0) {
        const d = m.pos.distanceTo(head);
        if (d > 55 && d < 260 && m.pos.clone().sub(head).normalize().dot(fwd) > 0.2) {
          this.start({ kind: 'spray', side: 'R', windup: 0.7 * H.spec.reaction, strike: 1.3, recover: 0.6, target: m.pos.clone(), victim: m.id });
          this.sprayCooldown = 6;
          return;
        }
      }
      if (m) {
        const target = m.pos.clone();
        if (m.flying) target.addScaledVector(m.vel, 0.1);
        const kind: Kind = H.spec.weapon === 'racket' ? 'swing'
          : m.flying && target.distanceTo(head) < 70 && target.clone().sub(head).normalize().dot(fwd) > 0.3 ? 'clap' : 'slap';
        let side: Side = kind === 'swing' ? 'R' : this.nearSide(target);
        // never slap with the arm it is sitting on
        if (m.on === H && m.onBone.endsWith(`_${side}`) && /arm|hand|fingers|thumb/.test(m.onBone)) side = side === 'L' ? 'R' : 'L';
        const reachFrom = kind === 'clap' ? head : H.shoulderPos(side, new THREE.Vector3());
        if (target.distanceTo(reachFrom) <= H.reach * (kind === 'clap' ? 1.1 : 1)) {
          const base = { slap: 0.4, clap: 0.42, swing: 0.46 }[kind as 'slap' | 'clap' | 'swing'];
          const windup = base * H.spec.reaction * (0.85 + Math.random() * 0.3);
          // sitting on me: aim at that spot on my body, wherever it moves
          const bone = m.on === H ? H.bones[m.onBone] : undefined;
          const data = bone ? { bone, local: bone.worldToLocal(m.pos.clone()) } : undefined;
          this.start({ kind, side, windup, strike: 0.1, recover: 0.55, target, victim: m.id, data });
          this.host.sfx('swish', target, 0.35);
          return;
        }
      }
    }
    // annoyed and it's buzzing right at the face: wave it off
    if (this.mode !== 'calm') {
      const m = ms.find((x) => x.alive && x.flying && x.buzz > 0.3 && x.pos.distanceTo(head) < 45);
      if (m && Math.random() < 0.03) {
        this.start({ kind: 'shoo', side: this.nearSide(m.pos), windup: 0.25, strike: 0.5, recover: 0.4, target: m.pos.clone(), victim: m.id });
        return;
      }
    }
    this.tryScratch(1);
  }

  private tryScratch(speed: number) {
    const b = this.bites[0];
    if (!b || this.time < b.at) return;
    this.bites.shift();
    const at = b.bone.localToWorld(b.local.clone());
    let side = this.nearSide(at);
    if (b.bone.name.endsWith(`_${side}`) && /arm|hand|fingers/.test(b.bone.name)) side = side === 'L' ? 'R' : 'L';
    this.start({ kind: 'scratch', side, windup: 0.5 / speed, strike: 2.2, recover: 0.6 / speed, target: at, data: { bone: b.bone, local: b.local } });
  }

  private nearSide(p: THREE.Vector3): Side {
    const l = this.human.shoulderPos('L', new THREE.Vector3()).distanceTo(p);
    const r = this.human.shoulderPos('R', new THREE.Vector3()).distanceTo(p);
    return l < r ? 'L' : 'R';
  }

  private start(a: Omit<Action, 'id' | 't' | 'checked' | 'lockAt' | 'victim'> & { victim?: string }) {
    this.action = { t: 0, checked: false, lockAt: a.windup * 0.6, victim: a.victim ?? '', ...a, id: nextActionId++ };
  }

  // ------------------------------------------------------------ motion
  private runAction(dt: number) {
    const H = this.human;
    const a = this.action;
    if (a) {
      a.t += dt;
      const attack = a.kind === 'slap' || a.kind === 'clap' || a.kind === 'swing';
      // keep tracking the victim during the early windup, then commit
      if (attack && !a.data && a.t < a.lockAt && this.known.id === a.victim && this.known.t < 0.3) a.target.lerp(this.known.pos, 0.35);
      // spraying: follow the mosquito with the nozzle and puff every 0.1 s
      if (a.kind === 'spray' && a.t >= a.windup && a.t < a.windup + a.strike) {
        if (this.known.id === a.victim && this.known.t < 0.5) a.target.lerp(this.known.pos, 1 - Math.exp(-4 * dt));
        if (a.puffAt === undefined || a.t - a.puffAt >= 0.1) {
          a.puffAt = a.t;
          const from = H.strikePos('R', new THREE.Vector3());
          this.host.spray(H, from, a.target.clone().sub(from).normalize());
        }
      }
    }
    this.threat = moveArms(H, a, dt);
    if (this.threat > 0 && a) this.threatTarget = a.victim;
    if (!a) return;
    const T1 = a.windup, T2 = a.windup + a.strike, T3 = T2 + a.recover;
    const attack = a.kind === 'slap' || a.kind === 'clap' || a.kind === 'swing';

    // the moment of impact
    if (!a.checked && a.t >= (a.kind === 'shoo' ? T1 + a.strike * 0.5 : T2)) {
      a.checked = true;
      if (attack) {
        const weapon = a.kind === 'swing' ? 'racket' : a.kind === 'clap' ? 'clap' : 'hand';
        const at = a.kind === 'clap'
          ? H.strikePos('L', new THREE.Vector3()).lerp(H.strikePos('R', new THREE.Vector3()), 0.5)
          : H.strikePos(a.side, new THREE.Vector3());
        const r = { hand: 8.5, clap: 7.5, racket: 14 }[weapon] * H.scale;
        const victims = this.host.strike(H, at, r, weapon);
        this.host.sfx(weapon === 'racket' ? (victims.length ? 'zap' : 'swish') : weapon === 'clap' ? 'clap' : 'slap', at, 1);
        this.cooldown = this.pilot ? 0.15 : victims.length ? 2.5 : 0.9 + Math.random() * 0.8;
        if (victims.length) {
          this.awareness = Math.max(0, this.awareness - 45);
          this.known.t = 99;
        }
      } else if (a.kind === 'shoo') {
        const victims = this.host.strike(H, H.strikePos(a.side, new THREE.Vector3()), 4, 'hand');
        if (victims.length) this.host.sfx('slap', a.target, 0.6);
        this.cooldown = 1.5;
      } else if (a.kind === 'device' && a.data && 'device' in a.data) {
        this.host.device(H, a.data.device, a.target);
      } else if (a.kind === 'lamp' && a.data && 'lamp' in a.data) {
        if (this.host.setLight(a.data.lamp, a.data.on)) {
          this.host.sfx('click', a.target, 0.8);
          this.host.feed(`${this.name} switched the lamp ${a.data.on ? 'on' : 'off'}`, a.data.on ? 'warn' : 'info');
          if (!a.data.on && this.human.spec.pose === 'sleep') {
            this.asleep = true;
            this.calmFor = 0;
            this.host.feed(`${this.name} fell asleep again`);
          }
        }
      }
    }
    if (a.t >= T3) this.action = null;
  }

  describe(bone: string): string {
    return describePart(this.name, bone);
  }

  /** What clients need to show this person (sent ~20×/s by the server). */
  toNet(): HumanNet {
    const H = this.human;
    const a = this.action;
    const v = (x: THREE.Vector3) => [r1(x.x), r1(x.y), r1(x.z)] as [number, number, number];
    return {
      clip: H.clipName, eyes: +H.eyesClosed.toFixed(2), racket: H.racketOut, can: H.canOut,
      pos: v(H.root.position), yaw: +H.root.rotation.y.toFixed(3), st: H.standing ? 1 : 0, wk: r1(H.walkSpeed),
      ...(this.pilot ? { pid: this.pilot.id, pn: this.pilot.name } : {}),
      look: [...v(H.look.pos), +H.look.weight.toFixed(2)],
      aw: +this.awareness.toFixed(1), label: this.stateLabel(), threat: +this.threat.toFixed(2), tt: this.threatTarget,
      act: a ? {
        id: a.id, kind: a.kind, side: a.side, windup: a.windup, strike: a.strike, recover: a.recover, t: +a.t.toFixed(3),
        target: v(a.target), victim: a.victim,
        ...(a.data && 'bone' in a.data ? { bone: a.data.bone.name, local: [a.data.local.x, a.data.local.y, a.data.local.z] as [number, number, number] } : {}),
      } : null,
    };
  }
}

const r1 = (x: number) => Math.round(x * 10) / 10;

export interface HumanNet {
  clip: string;
  /** Where they are (root, on the floor), facing, standing up, walking speed. */
  pos?: [number, number, number];
  yaw?: number;
  st?: 0 | 1;
  wk?: number;
  /** The player playing them (id, name). */
  pid?: string;
  pn?: string;
  /** Mosquitoes killed tonight. */
  k?: number;
  eyes: number;
  racket: boolean;
  can?: boolean;
  look: [number, number, number, number];
  aw: number;
  label: string;
  threat: number;
  tt: string;
  act: null | {
    id: number; kind: Kind; side: Side; windup: number; strike: number; recover: number; t: number;
    target: [number, number, number]; victim: string; bone?: string; local?: [number, number, number];
  };
}

/**
 * Arm motion for an action (shared by the brain and network puppets):
 * windup → strike → recover, written into the person's IK targets.
 * Returns the windup progress 0..1 for attacks (0 otherwise).
 */
export function moveArms(H: Human, a: Action | null, dt: number): number {
  for (const s of ['L', 'R'] as Side[]) {
    if (!a || (a.side !== s && a.kind !== 'clap')) {
      H.arms[s].weight = THREE.MathUtils.damp(H.arms[s].weight, 0, 6, dt);
      H.arms[s].open = 0;
    }
  }
  if (!a) return 0;
  const T1 = a.windup, T2 = a.windup + a.strike;
  const attack = a.kind === 'slap' || a.kind === 'clap' || a.kind === 'swing';
  if (a.data && 'bone' in a.data) a.data.bone.localToWorld(a.target.copy(a.data.local));
  const threat = (attack || a.kind === 'spray') && a.t < T1 ? a.t / T1 : 0;

  const head = H.headPos(new THREE.Vector3());
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(H.root.quaternion);
  const arms: Side[] = a.kind === 'clap' ? ['L', 'R'] : [a.side];
  for (const s of arms) {
    const arm = H.arms[s];
    const sh = H.shoulderPos(s, new THREE.Vector3());
    const dir = a.target.clone().sub(sh).normalize();
    const lat = right.clone().multiplyScalar(s === 'L' ? 1 : -1);
    let pre: THREE.Vector3;
    if (a.kind === 'clap') pre = a.target.clone().addScaledVector(lat, 24).addScaledVector(dir, -6);
    else if (a.kind === 'swing') pre = a.target.clone().addScaledVector(lat, 40).addScaledVector(UP, 18).addScaledVector(dir, -12);
    else if (a.kind === 'slap') pre = a.target.clone().addScaledVector(dir, -22).addScaledVector(UP, 16);
    else if (a.kind === 'spray') pre = sh.clone().addScaledVector(dir, H.reach * 0.92).addScaledVector(UP, 4);
    else pre = a.target.clone();
    const hit = a.target.clone().addScaledVector(dir, a.kind === 'clap' ? 0 : 2.5);
    if (a.kind === 'clap') hit.addScaledVector(lat, 1.5);
    if (a.t < T1) {
      arm.pos.copy(pre);
      arm.weight = ease(Math.min(1, a.t / (T1 * 0.75)));
      arm.open = attack ? 1 : 0.3;
    } else if (a.t < T2) {
      const k = (a.t - T1) / a.strike;
      if (a.kind === 'scratch') {
        arm.pos.copy(a.target).addScaledVector(dir, -2).addScaledVector(UP, Math.sin(a.t * 26) * 1.6).addScaledVector(lat, Math.sin(a.t * 13) * 1.2);
        arm.open = 0.2;
      } else if (a.kind === 'spray') {
        arm.pos.copy(sh).addScaledVector(dir, H.reach * 0.92).addScaledVector(UP, 4 + Math.sin(a.t * 30) * 0.4);
        arm.open = 0.15;
      } else if (a.kind === 'shoo') {
        arm.pos.copy(head).lerp(a.target, 0.75).addScaledVector(lat, Math.sin(k * Math.PI * 4) * 14);
      } else {
        arm.pos.lerpVectors(pre, hit, Math.min(1, k * 1.2) ** 1.6);
      }
      arm.weight = 1;
    } else {
      arm.weight = 1 - ease(Math.min(1, (a.t - T2) / a.recover));
      arm.open *= 0.9;
    }
    if (a.kind === 'swing' && a.t < T2) {
      // the IK places the palm; steer it so the racket head lands where we want
      a.corr ??= new THREE.Vector3();
      if (a.lastWant) a.corr.addScaledVector(a.lastWant.clone().sub(H.strikePos('R', new THREE.Vector3())), 0.45).clampLength(0, 80);
      a.lastWant = arm.pos.clone();
      arm.pos.add(a.corr);
    }
  }
  return threat;
}

/**
 * A person on an online client: shows what the server's brain decided
 * (clip, gaze, eyelids, racket, current action) without deciding anything.
 */
export class HumanPuppet {
  awareness = 0;
  threat = 0;
  threatTarget = '';
  private label = 'Calm';
  private action: Action | null = null;
  private net: HumanNet | null = null;
  private lookTarget = new THREE.Vector3();
  private lookWeight = 0;
  private eyes = 0;
  /** I am playing this person: my own controller moves them, not the server. */
  local = false;
  pilotName = '';
  kills = 0;
  private pos: THREE.Vector3 | null = null;
  private yaw = 0;

  constructor(readonly human: Human) {
    this.eyes = human.spec.pose === 'sleep' ? 1 : 0;
    human.eyesClosed = this.eyes;
  }

  get name(): string {
    return this.human.spec.name;
  }

  stateLabel(): string {
    return this.label;
  }

  describe(bone: string): string {
    return describePart(this.name, bone);
  }

  apply(n: HumanNet) {
    this.net = n;
    this.pilotName = n.pn ?? '';
    this.kills = n.k ?? 0;
    if (!this.local) {
      this.human.setStanding(!!n.st);
      if (n.pos && n.st) {
        this.pos ??= new THREE.Vector3();
        this.pos.set(...n.pos);
        this.yaw = n.yaw ?? 0;
      } else this.pos = null;
      this.human.walkSpeed = n.wk ?? 0;
    }
    this.awareness = n.aw;
    this.label = n.label;
    this.threatTarget = n.tt;
    this.lookTarget.set(n.look[0], n.look[1], n.look[2]);
    this.lookWeight = n.look[3];
    this.eyes = n.eyes;
    const H = this.human;
    if (!n.act) {
      // let a finished local action play out its recovery
      if (this.action && this.action.t < this.action.windup + this.action.strike) this.action = null;
      return;
    }
    const a = n.act;
    if (!this.action || this.action.id !== a.id) {
      const bone = a.bone ? H.bones[a.bone] : undefined;
      this.action = {
        id: a.id, kind: a.kind, side: a.side, windup: a.windup, strike: a.strike, recover: a.recover,
        t: a.t, lockAt: a.windup * 0.6, target: new THREE.Vector3(...a.target), victim: a.victim, checked: false,
        data: bone && a.local ? { bone, local: new THREE.Vector3(...a.local) } : undefined,
      };
    } else {
      const loc = this.action;
      if (!loc.data && loc.t < loc.windup) loc.target.lerp(new THREE.Vector3(...a.target), 0.5);
      if (Math.abs(loc.t - a.t) > 0.15) loc.t = a.t;
    }
  }

  update(dt: number) {
    const H = this.human;
    const n = this.net;
    if (this.pos && !this.local && H.standing) {
      // glide to where the server says they are
      if (H.root.position.distanceTo(this.pos) > 150) H.root.position.copy(this.pos);
      else H.root.position.lerp(this.pos, 1 - Math.exp(-12 * dt));
      let d = this.yaw - H.root.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      H.root.rotation.y += d * (1 - Math.exp(-12 * dt));
    }
    if (n) {
      H.setClip(n.clip);
      H.racketOut = n.racket;
      H.canOut = !!n.can;
    }
    H.eyesClosed = THREE.MathUtils.damp(H.eyesClosed, this.eyes, 6, dt);
    H.look.pos.lerp(this.lookTarget, 1 - Math.exp(-8 * dt));
    H.look.weight = THREE.MathUtils.damp(H.look.weight, this.lookWeight, 6, dt);
    const a = this.action;
    if (a) a.t += dt;
    this.threat = moveArms(H, a, dt);
    if (a && a.t >= a.windup + a.strike + a.recover) this.action = null;
  }
}
