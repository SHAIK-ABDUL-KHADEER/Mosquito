import * as THREE from 'three';
import { MosquitoModel, SKINS } from '../player/MosquitoModel';
import type { Human } from '../humans/Human';
import type { BuzzVoice, Buzz } from '../audio/Buzz';
import type { WorldCollider } from '../world/Collision';
import { BLOOD_CAPACITY, type PlayerReport } from '../sim/NightSim';
import { attachWorld, type RemoteTrack } from './Session';

/**
 * Other players' mosquitoes: drawn ~100 ms in the past, smoothly
 * interpolated between server snapshots. One sitting on a person is
 * pinned to that person's bone here, so it stays on the skin.
 * Each has a name tag and a positional whine.
 */

const DELAY = 0.1;
const _m = new THREE.Matrix4();

interface Remote {
  model: MosquitoModel;
  tag: HTMLDivElement;
  voice: BuzzVoice | null;
  skin: number;
  visibleT: number;
  occluded: boolean;
}

function surfaceQuat(normal: THREE.Vector3, fwdHint: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const fwd = fwdHint.clone().addScaledVector(normal, -fwdHint.dot(normal));
  if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1).addScaledVector(normal, -normal.z);
  fwd.normalize();
  const back = fwd.clone().negate();
  const right = new THREE.Vector3().crossVectors(normal, back).normalize();
  back.crossVectors(right, normal).normalize();
  return out.setFromRotationMatrix(_m.makeBasis(right, normal, back));
}

export class Remotes {
  private list = new Map<string, Remote>();
  private frame = 0;
  showTags = true;
  /** Off while not in play (menus, results). */
  tagsHidden = false;

  constructor(private scene: THREE.Scene, private humans: Human[], private world: WorldCollider, private buzz: Buzz) {}

  update(dt: number, tracks: Map<string, RemoteTrack>, camera: THREE.Camera) {
    this.frame++;
    const now = performance.now() / 1000 - DELAY;
    for (const [id, r] of this.list) if (!tracks.has(id)) this.remove(id, r);

    const w = window.innerWidth, h = window.innerHeight;
    const camPos = camera.getWorldPosition(new THREE.Vector3());
    for (const [id, t] of tracks) {
      let r = this.list.get(id);
      if (r && !r.voice) r.voice = this.buzz.voice();
      if (!r || r.skin !== t.info.skin) {
        if (r) this.remove(id, r);
        r = this.add(id, t.info.skin);
      }
      const s = this.sample(t, now);
      const show = !!s && t.info.alive;
      r.model.visible = show;
      if (!s || !show) {
        r.tag.style.opacity = '0';
        r.voice?.update(camPos, 0, 0, false);
        continue;
      }
      r.model.position.copy(s.pos);
      r.model.quaternion.copy(s.quat);
      r.model.update(dt, {
        flap: s.r.flap, perch: s.r.perch, walking: s.r.walk > 0, walkSpeed: s.r.walk,
        blood: Math.min(1, t.info.carried / BLOOD_CAPACITY), speed: s.speed, feeding: s.r.feed > 0,
      });
      r.voice?.update(s.pos, s.r.st === 0 && !s.r.glide ? s.r.flap : 0, s.speed, s.r.boost);

      // name tag (hidden behind walls / far away)
      if (this.frame % 6 === 0) {
        const d = camPos.distanceTo(s.pos);
        const dir = s.pos.clone().sub(camPos).normalize();
        const hit = this.world.raycast(camPos, dir, d);
        r.occluded = !!hit && hit.distance < d - 1;
      }
      const v = s.pos.clone().add(new THREE.Vector3(0, 0.9, 0)).project(camera);
      const dist = camPos.distanceTo(s.pos);
      const visible = this.showTags && !this.tagsHidden && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 && !r.occluded && dist < 700;
      r.tag.style.opacity = visible ? String(Math.min(1, 1.6 - dist / 500)) : '0';
      if (visible) {
        r.tag.style.transform = `translate(${((v.x * 0.5 + 0.5) * w).toFixed(0)}px, ${((-v.y * 0.5 + 0.5) * h - 4).toFixed(0)}px) translate(-50%, -100%)`;
        const label = `${escape(t.info.name)}<small>${t.info.carried > 0.05 ? `${t.info.carried.toFixed(1)} µL` : ''}${t.info.shield ? ' · spawning' : ''}</small>`;
        if (r.tag.dataset.l !== label) {
          r.tag.innerHTML = label;
          r.tag.dataset.l = label;
        }
      }
    }
  }

  /** Interpolated pose at time t (null if nothing to show). */
  private sample(t: RemoteTrack, time: number) {
    const b = t.buf;
    if (!b.length) return null;
    let i = b.length - 1;
    while (i > 0 && b[i - 1].t > time) i--;
    const B = b[i];
    const A = i > 0 ? b[i - 1] : B;
    const span = B.t - A.t;
    const k = span > 1e-4 ? THREE.MathUtils.clamp((time - A.t) / span, 0, 1) : 1;
    const r: PlayerReport = k < 0.5 ? A.r : B.r;
    const pos = new THREE.Vector3(...A.r.p).lerp(new THREE.Vector3(...B.r.p), k);
    const quat = new THREE.Quaternion(...A.r.q).slerp(new THREE.Quaternion(...B.r.q), k);
    const at = B.r.at;
    if (at && B.r.st === 2) {
      const n = new THREE.Vector3(), f = new THREE.Vector3();
      if (attachWorld(this.humans, at, pos, n, f)) surfaceQuat(n, f, quat);
    }
    const speed = new THREE.Vector3(...B.r.v).length();
    return { pos, quat, r, speed };
  }

  private add(id: string, skin: number): Remote {
    const model = new MosquitoModel(SKINS[skin % SKINS.length]);
    this.scene.add(model);
    const tag = document.createElement('div');
    tag.className = 'ptag';
    tag.style.opacity = '0';
    document.body.appendChild(tag);
    const r: Remote = { model, tag, voice: this.buzz.voice(), skin, visibleT: 0, occluded: false };
    this.list.set(id, r);
    return r;
  }

  private remove(id: string, r: Remote) {
    r.model.removeFromParent();
    r.tag.remove();
    r.voice?.dispose();
    this.list.delete(id);
  }

  clear() {
    for (const [id, r] of this.list) this.remove(id, r);
  }
}

function escape(t: string): string {
  return t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
