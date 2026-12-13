import * as THREE from 'three';
import type { Human } from '../humans/Human';
import type { Input } from '../core/Input';
import type { WorldCollider } from '../world/Collision';
import type { HumanReport, V3 } from '../sim/NightSim';
import { settings } from '../ui/settings';

/**
 * Playing one of the family, in first person: mouse look, WASD to get up
 * and walk around the house (bumping into walls and furniture like a
 * person does), the camera at their eyes. Moves the person's body directly;
 * the night (solo) or the server (online) gets a report of it.
 */

const WALK = 125; // cm/s
// collision spheres: [height above the feet, radius] in cm. Shins are narrow enough to
// stand between a sofa and a coffee table; the torso and head are not.
const BODY: [number, number][] = [[30, 12], [95, 21], [150, 19]];
const EYE_AHEAD = 9; // camera this far in front of the eyes, clear of the face

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');

export class HumanPilot {
  human: Human | null = null;
  yaw = 0;
  pitch = -0.15;
  /** Feet on the floor. */
  readonly pos = new THREE.Vector3();
  private vel = new THREE.Vector3();
  /** Zoom in (squinting at something tiny). */
  focus = 0;
  readonly eye = new THREE.Vector3();
  readonly dir = new THREE.Vector3(0, 0, 1);

  constructor(private world: WorldCollider) {}

  attach(h: Human) {
    this.detach();
    this.human = h;
    this.yaw = h.root.rotation.y;
    this.pitch = h.spec.pose === 'sleep' ? 0.9 : -0.12;
    this.pos.copy(h.root.position);
    this.vel.set(0, 0, 0);
    h.hideHead(true);
  }

  detach() {
    this.human?.hideHead(false);
    this.human = null;
  }

  get standing(): boolean {
    return !!this.human?.standing;
  }

  update(dt: number, input: Input, camera: THREE.PerspectiveCamera) {
    const H = this.human;
    if (!H) return;
    // look
    const sens = 0.0021 * settings.sensitivity * (1 - this.focus * 0.55);
    this.yaw -= input.mouseDX * sens;
    this.pitch -= input.mouseDY * sens * (settings.invertY ? -1 : 1);
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.35, 1.35);
    this.focus = THREE.MathUtils.damp(this.focus, input.down('ShiftLeft') || input.down('ShiftRight') ? 1 : 0, 10, dt);

    // walk
    const f = input.axis('KeyS', 'KeyW');
    const s = input.axis('KeyA', 'KeyD');
    if ((f || s) && !H.standing) this.standUp();
    const want = new THREE.Vector3();
    if (H.standing) {
      const fwd = _v.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      const right = _n.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
      want.addScaledVector(fwd, f).addScaledVector(right, s);
      if (want.lengthSq() > 1) want.normalize();
      want.multiplyScalar(WALK * (1 - this.focus * 0.6));
    }
    this.vel.lerp(want, 1 - Math.exp(-(want.lengthSq() ? 9 : 12) * dt));
    if (H.standing) {
      this.pos.addScaledVector(this.vel, dt);
      this.collide();
      H.root.position.copy(this.pos);
      H.root.rotation.y = this.yaw;
      H.walkSpeed = Math.hypot(this.vel.x, this.vel.z);
    } else {
      // seated or lying: the body stays put; the head turns as far as a neck allows
      let d = this.yaw - H.root.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw = H.root.rotation.y + THREE.MathUtils.clamp(d, -1.9, 1.9);
    }

    // eyes
    _e.set(this.pitch, this.yaw + Math.PI, 0);
    camera.quaternion.setFromEuler(_e);
    this.dir.set(0, 0, -1).applyQuaternion(camera.quaternion);
    H.headPos(this.eye);
    camera.position.copy(this.eye).addScaledVector(this.dir, EYE_AHEAD);
    // look target for the head (others see it turn)
    H.look.pos.copy(this.eye).addScaledVector(this.dir, 120);
    const fov = THREE.MathUtils.lerp(settings.fov, 28, this.focus);
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  /** Out of bed / off the sofa: the nearest clear bit of floor beside the spot. */
  private standUp() {
    const H = this.human!;
    const facing = H.root.rotation.y;
    let best: THREE.Vector3 | null = null;
    let bestScore = Infinity;
    // around the body: the root (seat / feet) and, for someone lying down, the head and middle
    const head = H.headPos(new THREE.Vector3()).setY(0);
    const root = H.root.position.clone().setY(0);
    const centres = [root, head, root.clone().lerp(head, 0.5)];
    for (const from of centres) {
     // what they're sitting or lying on, a little above it: the way out has to be open from there
     const under = this.world.raycast(_v.set(from.x, 170, from.z), _n.set(0, -1, 0), 170);
     const hip = from.clone().setY((under ? under.point.y : 45) + 22);
     for (let r = 40; r <= 200; r += 20) {
      for (let k = 0; k < 16; k++) {
        const a = facing + (k / 16) * Math.PI * 2;
        const c = new THREE.Vector3(from.x + Math.sin(a) * r, 0, from.z + Math.cos(a) * r);
        // prefer in front of them (getting up over the sofa back is wrong), and close
        const turn = Math.abs(Math.atan2(Math.sin(a - facing), Math.cos(a - facing)));
        const score = r + turn * 50;
        if (score >= bestScore || !this.clear(c)) continue;
        const to = _v.set(c.x, hip.y, c.z).sub(hip);
        const len = to.length();
        if (this.world.raycast(hip, to.divideScalar(len), len)) continue;
        bestScore = score;
        best = c;
      }
     }
    }
    if (!best) return;
    this.pos.copy(best);
    H.setStanding(true);
    H.root.position.copy(this.pos);
    H.root.rotation.y = this.yaw;
  }

  /** Room for a person standing here. */
  private clear(c: THREE.Vector3): boolean {
    for (const [h, r] of BODY) if (this.world.closest(_v.set(c.x, c.y + h, c.z), r)) return false;
    // and a floor under it
    const down = this.world.raycast(_v.set(c.x, 60, c.z), _n.set(0, -1, 0), 75);
    return !!down && down.point.y < 15;
  }

  /** Push the body out of walls and furniture (sideways only). */
  private collide() {
    // away from the nearest point of whatever the body touches, flattened: edges of
    // tables and counters push the legs back out too (their faces point straight up)
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (const [h, r] of BODY) {
        _v.set(this.pos.x, this.pos.y + h, this.pos.z);
        const hit = this.world.closest(_v, r);
        if (!hit) continue;
        _n.subVectors(_v, hit.point).setY(0);
        let d = _n.length();
        if (d < 0.01) {
          // dead centre over a flat top: back out the way they came
          _n.set(-this.vel.x, 0, -this.vel.z);
          d = 0;
          if (_n.lengthSq() < 1e-6) continue;
        }
        _n.normalize();
        const flat = Math.sqrt(Math.max(0, r * r - (_v.y - hit.point.y) ** 2));
        const push = flat - d;
        if (push <= 0) continue;
        this.pos.x += _n.x * (push + 0.05);
        this.pos.z += _n.z * (push + 0.05);
        moved = true;
      }
      if (!moved) break;
    }
    // the floor: rugs and thresholds, nothing taller
    const down = this.world.raycast(_v.set(this.pos.x, this.pos.y + 30, this.pos.z), _n.set(0, -1, 0), 60);
    if (down && Math.abs(down.point.y - this.pos.y) < 12) this.pos.y = THREE.MathUtils.damp(this.pos.y, down.point.y, 20, 1 / 60);
  }

  report(): HumanReport {
    const H = this.human!;
    const r = (x: number) => Math.round(x * 10) / 10;
    const look = _v.copy(this.eye).addScaledVector(this.dir, 120);
    return {
      p: [r(this.pos.x), r(this.pos.y), r(this.pos.z)] as V3,
      yaw: Math.round(this.yaw * 1000) / 1000,
      stand: H.standing ? 1 : 0,
      walk: r(H.walkSpeed),
      look: [r(look.x), r(look.y), r(look.z)] as V3,
    };
  }

  /** Aim direction for an order. */
  aim(): V3 {
    return [this.dir.x, this.dir.y, this.dir.z].map((x) => Math.round(x * 1e4) / 1e4) as V3;
  }
}
