import * as THREE from 'three';
import { COIL, REPELLENT, sprayRadius, sprayStrength, type Hazard } from '../sim/Hazards';

/**
 * Draws the night's hazards from the shared hazard list: spray mist as
 * soft drifting billboards, a smouldering coil with a rising ribbon of
 * smoke, a plug-in vaporiser with a glowing LED, and the ceiling fans
 * spinning up when someone switches them on.
 */

function puffTexture(): THREE.Texture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  // a lumpy soft cloud: several overlapping radial blobs
  let r = 7;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 14; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * 26;
    const x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d, rad = 22 + rnd() * 26;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, 'rgba(255,255,255,0.22)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Particle { pos: THREE.Vector3; vel: THREE.Vector3; age: number; life: number; size: number; spin: number }

/** A pool of camera-facing smoke sprites drawn as one Points-like mesh. */
class SmokePool {
  readonly mesh: THREE.InstancedMesh;
  private parts: Particle[] = [];
  private dummy = new THREE.Object3D();
  private colors: Float32Array;

  constructor(private max: number, private tint: THREE.Color, opacity: number, tex: THREE.Texture) {
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity, color: 0xffffff, vertexColors: false });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, max);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 5;
    this.colors = new Float32Array(max * 3);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(this.colors, 3);
  }

  emit(pos: THREE.Vector3, vel: THREE.Vector3, life: number, size: number) {
    if (this.parts.length >= this.max) this.parts.shift();
    this.parts.push({ pos: pos.clone(), vel: vel.clone(), age: 0, life, size, spin: Math.random() * Math.PI * 2 });
  }

  clear() {
    this.parts.length = 0;
    this.mesh.count = 0;
  }

  update(dt: number, cam: THREE.Camera, drift = 0) {
    this.parts = this.parts.filter((p) => (p.age += dt) < p.life);
    const q = cam.quaternion;
    let i = 0;
    for (const p of this.parts) {
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.exp(-0.9 * dt));
      p.vel.x += Math.sin(p.age * 1.7 + p.spin) * drift * dt;
      p.vel.z += Math.cos(p.age * 1.3 + p.spin) * drift * dt;
      const k = p.age / p.life;
      const fade = Math.min(1, p.age / 0.25) * (1 - k) ** 1.4;
      this.dummy.position.copy(p.pos);
      this.dummy.quaternion.copy(q);
      this.dummy.rotateZ(p.spin + p.age * 0.3);
      this.dummy.scale.setScalar(p.size * (0.6 + k * 1.1));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.colors[i * 3] = this.tint.r * fade;
      this.colors[i * 3 + 1] = this.tint.g * fade;
      this.colors[i * 3 + 2] = this.tint.b * fade;
      i++;
    }
    this.mesh.count = i;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}

export class HazardView {
  readonly group = new THREE.Group();
  private spray: SmokePool;
  private smoke: SmokePool;
  private props = new Map<number, THREE.Object3D>();
  private seen = new Map<number, number>();
  private fanSpeed: number[];
  private fanOn: boolean[];
  private t = 0;
  /** Set by the game: fumes reaching the camera tint the screen. */
  haze = 0;

  constructor(private fans: { group: THREE.Group; center: THREE.Vector3 }[]) {
    const tex = puffTexture();
    // blending: the mist is lit by nothing but should stay subtle in the dark
    this.spray = new SmokePool(260, new THREE.Color(0.78, 0.86, 0.8), 0.55, tex);
    this.smoke = new SmokePool(160, new THREE.Color(0.62, 0.64, 0.68), 0.5, tex);
    this.group.add(this.spray.mesh, this.smoke.mesh);
    this.fanSpeed = fans.map(() => 0);
    this.fanOn = fans.map(() => false);
  }

  reset() {
    for (const o of this.props.values()) this.group.remove(o);
    this.props.clear();
    this.seen.clear();
    this.spray.clear();
    this.smoke.clear();
    this.fanOn = this.fans.map(() => false);
  }

  update(dt: number, hz: Hazard[], cam: THREE.Camera) {
    this.t += dt;
    const live = new Set<number>();
    this.fanOn = this.fans.map(() => false);
    for (const h of hz) {
      live.add(h.id);
      const first = !this.seen.has(h.id);
      this.seen.set(h.id, h.age);
      if (h.kind === 'spray') {
        // a burst of mist when the puff appears, then a few trailing wisps
        const R = sprayRadius(h.age);
        const s = sprayStrength(h);
        if (first) for (let i = 0; i < 5; i++) {
          const jitter = new THREE.Vector3((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6);
          this.spray.emit(h.pos.clone().add(jitter), jitter.multiplyScalar(4), 4 + Math.random() * 2.5, 18 + Math.random() * 10);
        }
        else if (s > 0.15 && Math.random() < dt * 2) {
          const off = new THREE.Vector3().randomDirection().multiplyScalar(R * 0.5 * Math.random());
          this.spray.emit(h.pos.clone().add(off), new THREE.Vector3(0, -1, 0), 3, R * 0.9);
        }
      } else if (h.kind === 'coil') {
        if (!this.props.has(h.id)) this.props.set(h.id, this.addProp(coilMesh(), h.pos));
        // a thin ribbon of smoke rises, curls and spreads
        if (Math.random() < dt * 9) {
          const p = h.pos.clone().add(new THREE.Vector3(Math.cos(this.t * 0.8) * 6.5, 2.5, Math.sin(this.t * 0.8) * 6.5));
          this.smoke.emit(p, new THREE.Vector3((Math.random() - 0.5) * 3, 16 + Math.random() * 6, (Math.random() - 0.5) * 3), COIL.height / 18, 4 + Math.random() * 3);
        }
        const ember = this.props.get(h.id)!.userData.ember as THREE.Mesh | undefined;
        if (ember) {
          ember.position.set(Math.cos(this.t * 0.8) * 6.5, 0.9, Math.sin(this.t * 0.8) * 6.5);
          (ember.material as THREE.MeshBasicMaterial).color.setScalar(1).multiplyScalar(0.8 + Math.sin(this.t * 6) * 0.2).multiply(new THREE.Color(1, 0.35, 0.1));
        }
      } else if (h.kind === 'repellent') {
        if (!this.props.has(h.id)) this.props.set(h.id, this.addProp(repellentMesh(), h.pos));
        const led = this.props.get(h.id)!.userData.led as THREE.PointLight | undefined;
        if (led) led.intensity = 900 * (0.85 + Math.sin(this.t * 2) * 0.15);
        // faint heat shimmer above the vaporiser
        if (Math.random() < dt * 2.5) this.smoke.emit(h.pos.clone().add(new THREE.Vector3(0, 8, 0)), new THREE.Vector3(0, 5, 0), 5, REPELLENT.radius * 0.06);
      } else if (h.kind === 'fan') {
        let best = -1, bd = Infinity;
        this.fans.forEach((f, i) => {
          const d = f.center.distanceTo(h.pos);
          if (d < bd) { bd = d; best = i; }
        });
        if (best >= 0) this.fanOn[best] = true;
      }
    }
    for (const [id, o] of this.props) if (!live.has(id)) {
      this.group.remove(o);
      this.props.delete(id);
    }
    for (const id of [...this.seen.keys()]) if (!live.has(id)) this.seen.delete(id);
    // fans spin up over a few seconds (about 4 turns a second at full speed)
    this.fans.forEach((f, i) => {
      this.fanSpeed[i] = THREE.MathUtils.damp(this.fanSpeed[i], this.fanOn[i] ? 26 : 0, this.fanOn[i] ? 0.6 : 0.35, dt);
      f.group.rotation.y += this.fanSpeed[i] * dt;
    });
    this.spray.update(dt, cam, 8);
    this.smoke.update(dt, cam, 5);
  }

  private addProp(o: THREE.Object3D, at: THREE.Vector3): THREE.Object3D {
    o.position.copy(at);
    this.group.add(o);
    return o;
  }
}

/** A green spiral coil on its little metal stand (cm). */
function coilMesh(): THREE.Object3D {
  const g = new THREE.Group();
  const pts: THREE.Vector3[] = [];
  for (let a = 0; a < Math.PI * 2 * 3.2; a += 0.12) {
    const r = 1.2 + a * 0.29;
    pts.push(new THREE.Vector3(Math.cos(a) * r, 0.5, Math.sin(a) * r));
  }
  const tube = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 260, 0.42, 6),
    new THREE.MeshStandardMaterial({ color: 0x3f5a2a, roughness: 0.95 }),
  );
  tube.castShadow = true;
  tube.receiveShadow = true;
  g.add(tube);
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 8.5, 0.15, 32), new THREE.MeshStandardMaterial({ color: 0x9a9ea3, metalness: 0.8, roughness: 0.45 }));
  plate.receiveShadow = true;
  g.add(plate);
  // ash and the glowing tip
  const ember = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff5a1a }));
  g.add(ember);
  const glow = new THREE.PointLight(0xff6a2a, 180, 40, 2);
  glow.position.y = 2;
  ember.add(glow);
  g.userData.ember = ember;
  return g;
}

/** A plug-in vaporiser: white body, blue liquid bottle, orange LED (cm). */
function repellentMesh(): THREE.Object3D {
  const g = new THREE.Group();
  const white = new THREE.MeshPhysicalMaterial({ color: 0xf1f1ee, roughness: 0.4, clearcoat: 0.5 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(5.6, 7, 3.2), white);
  body.castShadow = true;
  g.add(body);
  const bottle = new THREE.Mesh(
    new THREE.CylinderGeometry(1.8, 2, 4.5, 20),
    new THREE.MeshPhysicalMaterial({ color: 0x5aa8e8, transmission: 0.6, roughness: 0.1, thickness: 1, transparent: true, opacity: 0.8 }),
  );
  bottle.position.y = -5.6;
  g.add(bottle);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffa040 }));
  led.position.set(0, 2.2, 1.65);
  g.add(led);
  const light = new THREE.PointLight(0xff9a40, 900, 55, 2);
  light.position.set(0, 2.2, 3);
  g.add(light);
  g.userData.led = light;
  return g;
}
