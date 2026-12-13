import * as THREE from 'three';
import { settings } from '../ui/settings';
import { CFG } from '../config';
import type { Input } from '../core/Input';
import type { SurfaceHit, WorldCollider } from '../world/Collision';
import type { Human } from '../humans/Human';

export type FlightState = 'flying' | 'landing' | 'perched';
export type FeedState = 'none' | 'probe' | 'suck';

/** A landing spot: the house, or a person (then bone is the body part). */
export interface LandTarget extends SurfaceHit {
  human?: Human;
  bone?: string;
}

/** Sitting on a person: position and normal ride along with one bone. */
export interface Attach {
  human: Human;
  bone: THREE.Bone;
  local: THREE.Vector3;
  localN: THREE.Vector3;
  localF: THREE.Vector3;
  /** Material zone hit (Skin, Torso, ...) and whether it's bare skin. */
  zone: string;
  skin: boolean;
}

/** Microlitres a female mosquito can hold (real: ~3–5 µL). */
export const BLOOD_CAPACITY = 5;
const PROBE_TIME = 1.2;


const C = CFG.mosquito;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _m2n = new THREE.Vector3();
const _qa = new THREE.Quaternion();

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

/**
 * Player mosquito movement: free 6-DoF-ish flight with momentum and hover
 * wobble, collision against the house, landing on any surface (walls,
 * ceiling, furniture), and walking on surfaces including wrapping around
 * edges and climbing into corners.
 */
export class MosquitoController {
  state: FlightState = 'flying';
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  /** Orientation of the body (model forward = -Z). */
  readonly bodyQuat = new THREE.Quaternion();
  /** Camera/look angles. */
  yaw = 0;
  pitch = 0;
  stamina: number = C.staminaMax;
  boosting = false;
  gliding = false;
  walking = false;
  walkPhase = 0;
  /** Current walking speed (cm/s), for the gait animation. */
  walkSpeedNow = 0;
  /** 0 = flight pose, 1 = standing pose (animated). */
  perchBlend = 0;
  /** 0 = wings folded, 1 = beating (animated). */
  flap = 1;
  /** Surface currently perched on. */
  readonly surfaceNormal = new THREE.Vector3(0, 1, 0);
  /** Name of the surface currently perched on. */
  perchSurface = '';
  /** Where F would land right now (null if nothing in range). */
  landTarget: LandTarget | null = null;
  /** Air movement pushing the mosquito (cm/s, from a fan). */
  readonly wind = new THREE.Vector3();
  /** Speed multiplier from fumes (1 = clean air). */
  slow = 1;
  /** Fires with impact speed when the mosquito bumps into something. */
  onBump?: (speed: number) => void;
  /** Fires when a person moves too fast for the mosquito to hold on. */
  onShaken?: (h: Human) => void;
  /** People in the house (for landing on them and flying around them). */
  humans: Human[] = [];
  attach: Attach | null = null;
  feeding: FeedState = 'none';
  probeT = 0;
  /** µL of blood in the abdomen. */
  carried = 0;
  /** E held on something that can't be bitten (for the HUD hint). */
  biteBlocked = false;
  /** False while dead (no control). */
  alive = true;

  private time = 0;
  private walkSig = '';
  private carriedDir: THREE.Vector3 | null = null;
  private landing = {
    t: 0, dur: 0,
    fromPos: new THREE.Vector3(), toPos: new THREE.Vector3(),
    fromQuat: new THREE.Quaternion(), toQuat: new THREE.Quaternion(),
    normal: new THREE.Vector3(),
  };

  constructor(private world: WorldCollider) {}

  spawn(x: number, y: number, z: number, yaw = 0): void {
    this.attach = null;
    this.feeding = 'none';
    this.walking = false;
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = 0;
    this.state = 'flying';
    this.bodyQuat.setFromEuler(_e.set(0, yaw, 0));
  }

  lookDir(out = new THREE.Vector3()): THREE.Vector3 {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
  }

  get speed(): number {
    return this.vel.length();
  }

  get fill(): number {
    return Math.min(1, this.carried / BLOOD_CAPACITY);
  }

  update(dt: number, input: Input, camera: THREE.Camera): void {
    this.time += dt;
    if (!this.alive) return;
    const look = C.lookSensitivity * settings.sensitivity;
    this.yaw -= input.mouseDX * look;
    this.pitch -= input.mouseDY * look * (settings.invertY ? -1 : 1);
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.5, 1.5);

    const toggleLand = input.hit('KeyF');

    switch (this.state) {
      case 'flying':
        this.updateFlying(dt, input);
        this.landTarget = this.findLandTarget(camera);
        if (toggleLand && this.landTarget) this.beginLanding(this.landTarget, camera);
        break;
      case 'landing':
        this.updateLanding(dt);
        this.landTarget = null;
        break;
      case 'perched':
        if (this.attach) this.updateOnHuman(dt, input);
        else this.updatePerched(dt, input, camera);
        this.landTarget = null;
        if (this.state === 'perched' && (toggleLand || input.hit('Space'))) this.takeOff();
        break;
    }

    // animate pose blends
    const wantPerch = this.state === 'perched' || (this.state === 'landing' && this.landing.t > 0.55) ? 1 : 0;
    this.perchBlend = THREE.MathUtils.damp(this.perchBlend, wantPerch, 9, dt);
    const wantFlap = this.state === 'perched' || this.gliding ? 0 : 1;
    this.flap = THREE.MathUtils.damp(this.flap, wantFlap, wantFlap ? 22 : 10, dt);
  }

  // ------------------------------------------------------------- flying
  private updateFlying(dt: number, input: Input): void {
    const fwd = this.lookDir(_v);
    const right = _v2.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const mz = input.axis('KeyS', 'KeyW');
    const mx = input.axis('KeyA', 'KeyD');
    const my = input.axis('KeyC', 'Space');
    const moving = mz !== 0 || mx !== 0 || my !== 0;

    this.gliding = input.down('KeyQ');
    this.boosting = !this.gliding && moving && input.down('ShiftLeft') && this.stamina > 1;
    if (this.boosting) this.stamina = Math.max(0, this.stamina - C.staminaDrain * dt);
    else this.stamina = Math.min(C.staminaMax, this.stamina + C.staminaRegen * dt);

    if (this.gliding) {
      // wings folded: fall with drag, slight steering
      this.vel.y -= C.glideGravity * dt;
      this.vel.multiplyScalar(Math.exp(-C.glideDrag * dt));
      this.vel.addScaledVector(fwd.setY(0).normalize(), mz * 30 * dt);
      this.vel.addScaledVector(this.wind, 2.2 * dt);
    } else {
      const heavy = (1 - 0.4 * this.fill) * this.slow;
      const top = (this.boosting ? C.boostSpeed : C.cruiseSpeed) * heavy;
      const target = new THREE.Vector3()
        .addScaledVector(this.lookDir(new THREE.Vector3()), mz * top)
        .addScaledVector(right, mx * top * 0.8)
        .addScaledVector(WORLD_UP, my * C.verticalSpeed * heavy - this.fill * 12);
      if (mz !== 0 && mx !== 0) target.multiplyScalar(0.8);
      // a fan's downdraft is stronger than a mosquito can fully fight
      target.addScaledVector(this.wind, this.boosting ? 0.55 : 0.85);
      const k = 1 - Math.exp(-C.response * (this.boosting ? 1.4 : 1) * dt);
      this.vel.lerp(target, k);
      // insect hover wobble: layered incommensurate sines
      const t = this.time;
      const wob = C.hoverWobble * (moving ? 0.5 : 1);
      this.vel.x += (Math.sin(t * 5.3) + Math.sin(t * 13.1 + 1.3) * 0.6) * wob * dt * 8;
      this.vel.y += (Math.sin(t * 6.7 + 0.5) + Math.sin(t * 15.7) * 0.5) * wob * dt * 8;
      this.vel.z += (Math.sin(t * 4.9 + 2.1) + Math.sin(t * 11.3 + 0.7) * 0.6) * wob * dt * 8;
    }

    this.integrate(dt);

    // body orientation: face look yaw, pitch with climb, bank into strafes
    const forwardSpeed = -this.vel.x * Math.sin(this.yaw) - this.vel.z * Math.cos(this.yaw);
    const lateral = this.vel.x * Math.cos(this.yaw) - this.vel.z * Math.sin(this.yaw);
    const bodyPitch = THREE.MathUtils.clamp(this.vel.y / 180 - forwardSpeed / 900, -0.6, 0.6) + this.pitch * 0.35;
    const bodyRoll = THREE.MathUtils.clamp(-lateral / 160, -0.7, 0.7);
    _q.setFromEuler(_e.set(bodyPitch, this.yaw, bodyRoll));
    this.bodyQuat.slerp(_q, 1 - Math.exp(-10 * dt));
  }

  private integrate(dt: number): void {
    const disp = _n.copy(this.vel).multiplyScalar(dt);
    const len = disp.length();
    const steps = Math.min(40, Math.max(1, Math.ceil(len / (C.radius * 0.7))));
    disp.divideScalar(steps);
    const normal = new THREE.Vector3();
    const near = this.humans.filter((h) => h.root.position.distanceTo(this.pos) < 260);
    for (let i = 0; i < steps; i++) {
      this.pos.add(disp);
      let touched = this.world.resolveSphere(this.pos, C.radius, normal);
      for (const h of near) if (h.resolveSphere(this.pos, C.radius, _m2n)) { touched = true; normal.copy(_m2n); }
      if (touched) {
        const vn = this.vel.dot(normal);
        if (vn < 0) {
          if (-vn > 40) this.onBump?.(-vn);
          // bounce a little off hard hits, slide along otherwise
          const restitution = -vn > 60 ? 0.35 : 0;
          this.vel.addScaledVector(normal, -vn * (1 + restitution));
          // remaining displacement shouldn't push into the surface
          const dn = disp.dot(normal);
          if (dn < 0) disp.addScaledVector(normal, -dn);
        }
      }
    }
  }

  // ------------------------------------------------------------- landing
  private findLandTarget(camera: THREE.Camera): LandTarget | null {
    // aim with the crosshair first
    const origin = camera.getWorldPosition(new THREE.Vector3());
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const camDist = origin.distanceTo(this.pos);
    const far = camDist + C.landRange;
    let hit: LandTarget | null = this.world.raycast(origin, dir, far);
    // people: cheap capsule test every frame (exact skin test happens on landing)
    for (const h of this.humans) {
      if (h.root.position.distanceTo(this.pos) > 260) continue;
      const c = h.raycastCapsules(origin, dir, hit ? hit.distance : far);
      if (c && (!hit || c.t < hit.distance)) hit = { point: c.point, normal: c.normal, distance: c.t, surface: h.spec.name, human: h, bone: c.bone };
    }
    if (hit && hit.point.distanceTo(this.pos) <= C.landRange) return hit;
    // otherwise: whatever we're right next to
    return this.world.closest(this.pos, 3);
  }

  /** Turn a capsule hit on a person into an exact spot on their skin or clothes. */
  private attachTo(t: LandTarget, origin: THREE.Vector3): boolean {
    const h = t.human!;
    const dir = t.point.clone().sub(origin).normalize();
    let hit = h.raycastPrecise(origin, dir, origin.distanceTo(t.point) + 25);
    if (!hit) hit = h.raycastPrecise(t.point.clone().addScaledVector(t.normal, 14), t.normal.clone().negate(), 40);
    if (!hit) return false;
    const bone = hit.bone;
    const wq = bone.getWorldQuaternion(_qa).invert();
    this.attach = {
      human: h,
      bone,
      local: bone.worldToLocal(hit.point.clone().addScaledVector(hit.normal, C.perchHeight)),
      localN: hit.normal.clone().applyQuaternion(wq),
      localF: this.lookDir(new THREE.Vector3()).applyQuaternion(wq),
      zone: hit.zone,
      skin: h.isSkin(hit.zone),
    };
    t.point.copy(hit.point);
    t.normal.copy(hit.normal);
    t.surface = hit.zone;
    t.bone = bone.name;
    return true;
  }

  /** Current world position/normal/forward of the spot on the person. */
  attachFrame(pos: THREE.Vector3, normal: THREE.Vector3, fwd?: THREE.Vector3): void {
    const a = this.attach!;
    a.bone.localToWorld(pos.copy(a.local));
    const q = a.bone.getWorldQuaternion(_qa);
    normal.copy(a.localN).applyQuaternion(q).normalize();
    fwd?.copy(a.localF).applyQuaternion(q);
  }

  private surfaceQuat(normal: THREE.Vector3, forwardHint: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
    const fwd = _v.copy(forwardHint).addScaledVector(normal, -forwardHint.dot(normal));
    if (fwd.lengthSq() < 1e-4) {
      // looking straight at the surface: use world up (or z) projected
      fwd.copy(Math.abs(normal.y) > 0.9 ? new THREE.Vector3(0, 0, -1) : WORLD_UP);
      fwd.addScaledVector(normal, -fwd.dot(normal));
    }
    fwd.normalize();
    const back = _v2.copy(fwd).negate();
    const right = new THREE.Vector3().crossVectors(normal, back).normalize();
    back.crossVectors(right, normal).normalize();
    _m.makeBasis(right, normal, back);
    return out.setFromRotationMatrix(_m);
  }

  private beginLanding(hit: LandTarget, camera?: THREE.Camera): void {
    this.attach = null;
    if (hit.human && !this.attachTo(hit, camera ? camera.getWorldPosition(new THREE.Vector3()) : this.pos.clone())) return;
    const L = this.landing;
    L.t = 0;
    L.fromPos.copy(this.pos);
    L.normal.copy(hit.normal);
    this.perchSurface = hit.surface;
    L.toPos.copy(hit.point).addScaledVector(hit.normal, C.perchHeight);
    L.fromQuat.copy(this.bodyQuat);
    this.surfaceQuat(hit.normal, this.lookDir(new THREE.Vector3()), L.toQuat);
    L.dur = THREE.MathUtils.clamp(L.fromPos.distanceTo(L.toPos) / 75, 0.18, 0.55);
    this.vel.set(0, 0, 0);
    this.state = 'landing';
    this.gliding = false;
    this.boosting = false;
  }

  private updateLanding(dt: number): void {
    const L = this.landing;
    if (this.attach) {
      // the person keeps moving: chase the spot
      const f = new THREE.Vector3();
      this.attachFrame(L.toPos, L.normal, f);
      this.surfaceQuat(L.normal, f, L.toQuat);
    }
    L.t = Math.min(1, L.t + dt / L.dur);
    const e = easeInOut(L.t);
    // approach along a slight arc that comes in along the surface normal
    this.pos.lerpVectors(L.fromPos, L.toPos, e);
    this.pos.addScaledVector(L.normal, Math.sin(e * Math.PI) * 0.6);
    this.bodyQuat.slerpQuaternions(L.fromQuat, L.toQuat, Math.min(1, e * 1.3));
    if (L.t >= 1) {
      this.state = 'perched';
      this.surfaceNormal.copy(L.normal);
      this.pos.copy(L.toPos);
    }
  }

  // ------------------------------------------------------------- on a person
  private updateOnHuman(dt: number, input: Input): void {
    this.stamina = Math.min(C.staminaMax, this.stamina + C.staminaRegenPerched * dt);
    this.gliding = this.boosting = this.walking = false;
    this.walkSpeedNow = 0;
    const prev = this.pos.clone();
    const fwd = new THREE.Vector3();
    this.attachFrame(this.pos, this.surfaceNormal, fwd);
    // a big sudden movement (swat, scratch, turning over) throws it off
    const v = prev.distanceTo(this.pos) / Math.max(dt, 1e-3);
    if (v > 160 && this.feeding !== 'suck') {
      const h = this.attach!.human;
      this.takeOff();
      this.vel.multiplyScalar(2.2);
      this.onShaken?.(h);
      return;
    }
    this.surfaceQuat(this.surfaceNormal, fwd, _q);
    this.bodyQuat.slerp(_q, 1 - Math.exp(-12 * dt));

    const a = this.attach!;
    const wantBite = input.down('KeyE');
    this.biteBlocked = wantBite && !a.skin;
    if (wantBite && a.skin && this.carried < BLOOD_CAPACITY) {
      if (this.feeding === 'none') {
        this.feeding = 'probe';
        this.probeT = 0;
      }
      if (this.feeding === 'probe') {
        this.probeT += dt;
        if (this.probeT >= PROBE_TIME) this.feeding = 'suck';
      }
      // the blood itself is counted by the night simulation (server online)
    } else {
      this.feeding = 'none';
      this.probeT = 0;
    }
  }

  // ------------------------------------------------------------- perched
  private updatePerched(dt: number, input: Input, camera: THREE.Camera): void {
    this.stamina = Math.min(C.staminaMax, this.stamina + C.staminaRegenPerched * dt);
    this.gliding = this.boosting = false;
    const n = this.surfaceNormal;
    const mz = input.axis('KeyS', 'KeyW');
    const mx = input.axis('KeyA', 'KeyD');

    // walking frame from the camera, projected onto the surface
    const camFwd = camera.getWorldDirection(new THREE.Vector3());
    const fwdT = camFwd.clone().addScaledVector(n, -camFwd.dot(n));
    if (fwdT.lengthSq() < 0.02) {
      const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
      fwdT.copy(camUp).addScaledVector(n, -camUp.dot(n));
    }
    fwdT.normalize();
    const rightT = new THREE.Vector3().crossVectors(fwdT, n).normalize();
    const move = new THREE.Vector3().addScaledVector(fwdT, mz).addScaledVector(rightT, mx);

    // While the same keys stay held, a direction carried across a corner
    // wins over the camera-derived one (otherwise you'd ping-pong between
    // the two surfaces of a corner).
    const sig = `${mz},${mx}`;
    if (sig !== this.walkSig) {
      this.walkSig = sig;
      this.carriedDir = null;
    }
    if (this.carriedDir) {
      move.copy(this.carriedDir).addScaledVector(n, -this.carriedDir.dot(n));
    }

    this.walking = move.lengthSq() > 1e-6;
    let faceDir: THREE.Vector3;
    if (this.walking) {
      move.normalize();
      this.walkSpeedNow = C.walkSpeed * (input.down("ShiftLeft") ? 2 : 1);
      const step = this.walkSpeedNow * dt;
      this.walkPhase += dt * (input.down('ShiftLeft') ? 28 : 16);
      const prevN = n.clone();
      this.walkStep(move, step);
      if (prevN.dot(this.surfaceNormal) < 0.99) {
        // rotate the walking direction around the corner with the body
        _q.setFromUnitVectors(prevN, this.surfaceNormal);
        this.carriedDir = move.clone().applyQuaternion(_q).normalize();
      } else if (this.carriedDir) {
        this.carriedDir.copy(move);
      }
      faceDir = move.clone().addScaledVector(this.surfaceNormal, -move.dot(this.surfaceNormal));
    } else {
      faceDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.bodyQuat);
    }
    this.surfaceQuat(this.surfaceNormal, faceDir, _q);
    this.bodyQuat.slerp(_q, 1 - Math.exp(-(this.walking ? 14 : 6) * dt));
  }

  private walkStep(moveDir: THREE.Vector3, step: number): void {
    const n = this.surfaceNormal;
    const h = C.perchHeight;
    // 1) concave corner: a surface right ahead (wall meeting floor) → climb onto it
    const ahead = this.world.raycast(this.pos, moveDir, step + 0.35);
    if (ahead && ahead.normal.dot(n) < 0.85) {
      this.snapTo(ahead);
      return;
    }
    // 2) stay glued to the current surface
    const cand = this.pos.clone().addScaledVector(moveDir, step);
    const down = this.world.raycast(cand.clone().addScaledVector(n, 0.3), n.clone().negate(), 0.3 + h + 0.5);
    if (down) {
      this.snapTo(down);
      return;
    }
    // 3) convex edge (table edge, top of a wall): wrap around it
    const under = cand.clone().addScaledVector(n, -(h + 0.45));
    const wrap = this.world.raycast(under, moveDir.clone().negate(), 1.6);
    if (wrap && wrap.normal.dot(n) < 0.85) this.snapTo(wrap);
    // otherwise blocked; stay put
  }

  private snapTo(hit: SurfaceHit): void {
    this.perchSurface = hit.surface;
    this.surfaceNormal.copy(hit.normal);
    this.pos.copy(hit.point).addScaledVector(hit.normal, C.perchHeight);
  }

  takeOff(): void {
    this.state = 'flying';
    this.walking = false;
    this.attach = null;
    this.feeding = 'none';
    this.probeT = 0;
    this.biteBlocked = false;
    this.pos.addScaledVector(this.surfaceNormal, 0.25);
    this.vel.copy(this.surfaceNormal).multiplyScalar(45).addScaledVector(this.lookDir(new THREE.Vector3()), 25);
  }
}
