import * as THREE from 'three';
import { settings } from '../ui/settings';
import { CFG } from '../config';
import type { WorldCollider } from '../world/Collision';
import type { MosquitoController } from './MosquitoController';

const C = CFG.camera;
const _look = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _n = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');

/**
 * Third-person chase camera that looks exactly along the player's aim (so
 * the crosshair is the landing/aim point), trails slightly, and never clips
 * through walls.
 */
export class ChaseCamera {
  private pos = new THREE.Vector3();
  private initialised = false;
  shake = 0;

  constructor(private camera: THREE.PerspectiveCamera, private world: WorldCollider) {}

  update(dt: number, m: MosquitoController): void {
    m.lookDir(_look);
    const dist = THREE.MathUtils.lerp(C.distance, C.perchDistance, m.perchBlend) * (m.boosting ? 1.15 : 1);
    const height = C.height * (1 - 0.35 * m.perchBlend);

    // pivot slightly above the body, then back along the aim
    _desired.copy(m.pos).addScaledVector(new THREE.Vector3(0, 1, 0), height).addScaledVector(_look, -dist);

    // keep the camera out of walls: cast from the mosquito to the desired spot
    _dir.subVectors(_desired, m.pos);
    const len = _dir.length();
    _dir.divideScalar(len);
    const hit = this.world.raycast(m.pos, _dir, len + 0.15);
    if (hit) _desired.copy(m.pos).addScaledVector(_dir, Math.max(0.25, hit.distance - 0.15));

    if (!this.initialised) {
      this.pos.copy(_desired);
      this.initialised = true;
    }
    this.pos.lerp(_desired, 1 - Math.exp(-C.follow * dt));
    // smoothing may cut a corner: push out of geometry
    this.world.resolveSphere(this.pos, 0.08, _n);

    this.camera.position.copy(this.pos);
    if (this.shake > 0) {
      const s = this.shake * 0.08 * (settings.shake ? 1 : 0);
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.shake = Math.max(0, this.shake - dt * 4);
    }
    this.camera.quaternion.setFromEuler(_e.set(m.pitch, m.yaw, 0));

    // FOV kick when boosting
    const fov = settings.fov + (m.boosting ? 8 : 0) + Math.min(6, m.speed / 40);
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, fov, 5, dt);
    this.camera.updateProjectionMatrix();
  }
}
