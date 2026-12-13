import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { eyesFromModel, garmentFromModel, skinFromModel, strandsFromModel } from './realism';

/**
 * A human in the house: one MPFB-built person per model
 * (public/models/humans/<id>.glb, made by blender/build_family.py) with
 * skin, hair and clothes textures, posed by clips, with
 * arms and head driven by IK on top (reach, slap, clap, scratch, look).
 * Also provides collision capsules and precise hit tests so mosquitoes can
 * land on (and bite) the skin.
 */

export type Zone =
  | 'Skin' | 'Torso' | 'SleeveShort' | 'SleeveLong' | 'Forearm' | 'Hips'
  | 'ThighUpper' | 'ThighLower' | 'Shin' | 'Feet';
export type PoseKind = 'sofa' | 'desk' | 'cook' | 'sleep';
export type HairStyle = 'HairShort' | 'HairLong' | 'HairMessy' | 'HairOld';
export type Side = 'L' | 'R';

export interface Garment { color: string; pattern?: 'plain' | 'check' | 'stripe'; color2?: string }

export interface HumanSpec {
  id: string;
  name: string;
  /** Human_* marker in the house (Sofa, Kitchen, Bed, Desk). */
  spot: string;
  pose: PoseKind;
  height: number; // metres
  female: number;
  heavy: number;
  skin: string;
  hair: HairStyle;
  hairColor: string;
  iris: string;
  /** Zones covered by fabric; any zone not listed is bare skin. */
  clothes: Partial<Record<Zone, Garment>>;
  weapon: 'hand' | 'racket';
  hearing: number;
  touch: number;
  /** How fast they act (lower = quicker windup). */
  reaction: number;
  /** Lamp they switch on when disturbed (house light name prefix). */
  lamp?: string;
  /** Things they reach for besides their hands. */
  tools?: ('spray' | 'coil' | 'fan' | 'repellent')[];
}

const CM = 100;
/** Running without a browser (the game server): skip materials and textures. */
const HEADLESS = typeof document === 'undefined';

const assets = new Map<string, GLTF>();
const GUESS_BYTES = 1_700_000;

/** Browser: load each person's model; progress is reported for all of them together. */
export async function preloadHumans(ids: string[], onProgress?: (e: ProgressEvent) => void): Promise<void> {
  const got: Record<string, [number, number]> = {};
  const report = () => {
    let loaded = 0, total = 0;
    for (const id of ids) {
      const [l, t] = got[id] ?? [0, GUESS_BYTES];
      loaded += l;
      total += t;
    }
    onProgress?.({ loaded, total, lengthComputable: true } as ProgressEvent);
  };
  await Promise.all(ids.map(async (id) => {
    if (assets.has(id)) return;
    const g = await new GLTFLoader().loadAsync(`/models/humans/${id}.glb`, (e) => {
      got[id] = [e.loaded, e.lengthComputable && e.total ? e.total : GUESS_BYTES];
      report();
    });
    assets.set(id, g);
  }));
}

/** Server side: parse one person's GLB bytes, without its textures (no image decoder there). */
export async function loadHumanFromBuffer(id: string, buf: ArrayBuffer): Promise<void> {
  if (!assets.has(id)) assets.set(id, await new GLTFLoader().parseAsync(HEADLESS ? stripTextures(buf) : buf, ''));
}

/** The same GLB with images, textures and samplers removed from its JSON chunk. */
function stripTextures(buf: ArrayBuffer): ArrayBuffer {
  const dv = new DataView(buf);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  delete json.images;
  delete json.textures;
  delete json.samplers;
  for (const m of json.materials ?? []) {
    if (m.pbrMetallicRoughness) {
      delete m.pbrMetallicRoughness.baseColorTexture;
      delete m.pbrMetallicRoughness.metallicRoughnessTexture;
    }
    delete m.normalTexture;
    delete m.occlusionTexture;
    delete m.emissiveTexture;
    delete m.extensions;
  }
  for (const k of ['extensionsUsed', 'extensionsRequired']) {
    if (json[k]) json[k] = json[k].filter((e: string) => !/texture|materials/i.test(e));
  }
  const enc = new TextEncoder().encode(JSON.stringify(json));
  const jb = new Uint8Array(Math.ceil(enc.length / 4) * 4).fill(0x20);
  jb.set(enc);
  const rest = new Uint8Array(buf, 20 + jsonLen); // the BIN chunk, header included
  const out = new Uint8Array(20 + jb.length + rest.length);
  const o = new DataView(out.buffer);
  o.setUint32(0, 0x46546c67, true); // "glTF"
  o.setUint32(4, 2, true);
  o.setUint32(8, out.length, true);
  o.setUint32(12, jb.length, true);
  o.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(jb, 20);
  out.set(rest, 20 + jb.length);
  return out.buffer;
}

/** "Dad's left forearm", "Mum's face". */
export function describePart(name: string, bone: string): string {
  const part = PART_NAMES[bone.replace(/_[LR]$/, '')] ?? 'skin';
  const side = bone.endsWith('_L') ? 'left ' : bone.endsWith('_R') ? 'right ' : '';
  return `${name}'s ${['face', 'neck', 'chest', 'belly'].includes(part) ? '' : side}${part}`;
}

// ------------------------------------------------------------------ materials
function canvas(w: number, h = w): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function repeatTex(c: HTMLCanvasElement, metres: number, color: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / metres, 1 / metres);
  t.anisotropy = 8;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let skinTex: { map: THREE.Texture; bump: THREE.Texture } | null = null;
/** Pores, fine creases and blotchy tone variation: what a mosquito sees up close. */
function skinTextures() {
  if (skinTex) return skinTex;
  const S = 512;
  const [c, g] = canvas(S);
  const [bc, bg] = canvas(S);
  g.fillStyle = '#f2f2f2';
  g.fillRect(0, 0, S, S);
  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, S, S);
  for (let i = 0; i < 220; i++) {
    const x = Math.random() * S, y = Math.random() * S, r = 10 + Math.random() * 50;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    const warm = Math.random() < 0.5;
    grd.addColorStop(0, warm ? 'rgba(200,120,110,0.07)' : 'rgba(120,100,90,0.05)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) { g.save(); g.translate(dx, dy); g.fillRect(x - r, y - r, 2 * r, 2 * r); g.restore(); }
  }
  // creases: a fine cross-hatched net
  bg.strokeStyle = 'rgba(40,40,40,0.35)';
  bg.lineWidth = 0.8;
  for (let i = 0; i < 160; i++) {
    const x = Math.random() * S, y = Math.random() * S, a = (Math.random() < 0.5 ? 0.5 : 2.1) + (Math.random() - 0.5) * 0.5, L = 20 + Math.random() * 60;
    bg.beginPath();
    bg.moveTo(x, y);
    bg.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L);
    bg.stroke();
  }
  // pores
  for (let i = 0; i < 5200; i++) {
    const x = Math.random() * S, y = Math.random() * S, r = 0.6 + Math.random() * 1.1;
    g.fillStyle = `rgba(90,50,40,${0.06 + Math.random() * 0.08})`;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    bg.fillStyle = `rgba(0,0,0,${0.35 + Math.random() * 0.3})`;
    bg.beginPath(); bg.arc(x, y, r, 0, Math.PI * 2); bg.fill();
  }
  // tiny hairs (vellus)
  g.strokeStyle = 'rgba(60,40,30,0.12)';
  for (let i = 0; i < 260; i++) {
    const x = Math.random() * S, y = Math.random() * S, a = 1.2 + Math.random() * 0.5;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9); g.stroke();
  }
  skinTex = { map: repeatTex(c, 0.035, true), bump: repeatTex(bc, 0.035, false) };
  return skinTex;
}

function racketMaterial(name: string): THREE.Material {
  if (name === 'RacketFrame') return new THREE.MeshStandardMaterial({ color: 0xf2c21b, roughness: 0.35 });
  const [c, g] = canvas(128);
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(200,205,210,1)';
  g.lineWidth = 1.2;
  for (let i = 0; i <= 128; i += 8) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(128, i); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 6);
  return new THREE.MeshStandardMaterial({ map: t, transparent: true, alphaTest: 0.3, metalness: 0.8, roughness: 0.4, side: THREE.DoubleSide });
}

// ------------------------------------------------------------------ IK helpers
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _qi = new THREE.Quaternion();

/** Rotate a bone by `angle` about a world-space axis (through its own head). */
function turnBone(bone: THREE.Bone | undefined, axis: THREE.Vector3, angle: number) {
  if (!bone || Math.abs(angle) < 1e-5) return;
  const parent = bone.parent!;
  parent.getWorldQuaternion(_qi);
  _q.setFromAxisAngle(axis, angle);
  bone.quaternion.premultiply(_qi.clone().premultiply(_q).premultiply(_qi.clone().invert()));
  bone.updateMatrixWorld(true);
}

/** Rotate `bone` (in world space) so the direction to `from` points at `to`; blended by weight. */
function aimBone(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, weight: number, maxAngle = Math.PI) {
  const p = bone.getWorldPosition(_a);
  const u = _b.copy(from).sub(p).normalize();
  const v = _c.copy(to).sub(p).normalize();
  if (u.lengthSq() < 1e-8 || v.lengthSq() < 1e-8) return;
  _q.setFromUnitVectors(u, v);
  const ang = 2 * Math.acos(Math.min(1, Math.abs(_q.w)));
  const k = Math.min(1, maxAngle / Math.max(1e-6, ang)) * weight;
  _q2.identity().slerp(_q, k);
  _q.copy(_q2);
  const parent = bone.parent!;
  parent.getWorldQuaternion(_qi);
  // local' = parentW⁻¹ · q · parentW · local
  bone.quaternion.premultiply(_qi.clone().premultiply(_q).premultiply(_qi.clone().invert()));
  bone.updateMatrixWorld(true);
}

interface Capsule { a: THREE.Object3D; b: THREE.Object3D | null; r: number; tip?: THREE.Vector3; zoneBone: string }

export interface HumanHit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
  bone: THREE.Bone;
  zone: string;
}

export interface ArmTarget {
  /** World-space target for the palm (cm). */
  pos: THREE.Vector3;
  weight: number;
  /** 0 = relaxed hand, 1 = flat open palm (slap). */
  open: number;
}

const ZONE_OF_BONE: Record<string, Zone> = {
  head: 'Skin', neck: 'Skin', hand: 'Skin', fingers: 'Skin', thumb: 'Skin',
  chest: 'Torso', spine: 'Torso', clavicle: 'Torso', hips: 'Hips',
  upperarm: 'SleeveShort', forearm: 'Forearm', thigh: 'ThighUpper', shin: 'Shin', foot: 'Feet', toe: 'Feet',
};

export const PART_NAMES: Record<string, string> = {
  head: 'face', neck: 'neck', hand: 'hand', fingers: 'fingers', thumb: 'thumb', chest: 'chest', spine: 'belly',
  clavicle: 'shoulder', hips: 'hip', upperarm: 'arm', forearm: 'forearm', thigh: 'thigh', shin: 'leg', foot: 'foot', toe: 'toes',
};

/** How much a bite there is felt (face and hands are sensitive, ankles less so). */
export const SENSITIVITY: Record<string, number> = {
  head: 1.7, neck: 1.5, hand: 1.35, fingers: 1.5, thumb: 1.4, chest: 1.0, spine: 1.0, clavicle: 1.0, hips: 0.9,
  upperarm: 0.9, forearm: 1.0, thigh: 0.75, shin: 0.6, foot: 0.55, toe: 0.6,
};

export class Human {
  readonly root = new THREE.Group();
  readonly inner = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly scale: number;
  readonly bones: Record<string, THREE.Bone> = {};
  readonly meshes: THREE.SkinnedMesh[] = [];
  private mixer: THREE.AnimationMixer;
  private actions: Record<string, THREE.AnimationAction> = {};
  private weights: Record<string, number> = {};
  private target = '';
  private capsules: Capsule[] = [];
  private headFwdLocal = new THREE.Vector3();
  private racketLocal = new THREE.Vector3();
  private racketMeshes: THREE.Object3D[] = [];
  private lidRest: Record<Side, THREE.Quaternion> = { L: new THREE.Quaternion(), R: new THREE.Quaternion() };
  private blinkT = 2;
  private raycaster = new THREE.Raycaster();
  private ikPose: [THREE.Bone, THREE.Quaternion][] = [];
  /** Arm IK targets, set by the brain each frame. */
  readonly arms: Record<Side, ArmTarget> = {
    L: { pos: new THREE.Vector3(), weight: 0, open: 0 },
    R: { pos: new THREE.Vector3(), weight: 0, open: 0 },
  };
  /** Where to look (world), and how strongly. */
  readonly look = { pos: new THREE.Vector3(), weight: 0 };
  eyesClosed = 0;
  racketOut = false;
  /** Holding the insecticide can. */
  canOut = false;
  private can: THREE.Group | null = null;
  /** Out of their pose and on their feet (a player walking around the house). */
  standing = false;
  /** Walking speed (cm/s): drives the gait while standing. */
  walkSpeed = 0;
  private gait = 0;
  private bob = 0;
  private readonly spot: { pos: THREE.Vector3; facing: number };

  constructor(readonly spec: HumanSpec, spot: { pos: THREE.Vector3; facing: number }) {
    const asset = assets.get(spec.id);
    if (!asset) throw new Error(`preloadHumans() must load ${spec.id} first`);
    this.scale = 1; // each model is built at the person's real height
    this.model = cloneSkinned(asset.scene);
    this.model.scale.setScalar(CM);
    this.inner.add(this.model);
    this.root.add(this.inner);
    this.root.name = `Human_${spec.id}`;
    this.model.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.bones[o.name] = o as THREE.Bone;
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) this.meshes.push(o as THREE.SkinnedMesh);
    });
    this.spot = { pos: spot.pos.clone(), facing: spot.facing };
    this.root.position.set(spot.pos.x, 0, spot.pos.z);
    this.root.rotation.y = spot.facing;
    this.place(spot);
    if (!HEADLESS) {
      this.dress();
      if (spec.tools?.includes('spray')) this.buildCan();
    }
    else for (const m of this.meshes) m.userData.zone = ((m.material as THREE.Material).name || '').replace(/^HU_/, '');
    // Bones IK touches. The mixer only rewrites a bone when its clip value
    // changes, so these are put back to their last mixed pose before each
    // mix: IK then never accumulates frame over frame.
    for (const n of ['neck', 'head', 'upperarm_L', 'forearm_L', 'hand_L', 'fingers_L', 'upperarm_R', 'forearm_R', 'hand_R', 'fingers_R', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']) {
      if (this.bones[n]) this.ikPose.push([this.bones[n], this.bones[n].quaternion.clone()]);
    }

    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of asset.animations) {
      const name = clip.name.replace(/^HU_/, '');
      const a = this.mixer.clipAction(clip);
      a.play();
      a.setEffectiveWeight(0);
      // de-synchronise people sharing a clip, the same way everywhere (server and clients)
      let hsh = 0;
      for (const ch of spec.id + name) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
      a.time = ((hsh % 1000) / 1000) * clip.duration;
      this.actions[name] = a;
      this.weights[name] = 0;
    }
    this.setClip(this.baseClip(), true);
    this.model.updateMatrixWorld(true);
    this.mixer.update(0);
    this.root.updateMatrixWorld(true);
    this.setupRig();
  }

  // ------------------------------------------------------------ setup
  /** Rest-pose height of a bone above the feet (cm). */
  private restHeight(bone: string): number {
    this.model.updateMatrixWorld(true);
    const w = this.bones[bone].getWorldPosition(new THREE.Vector3());
    return this.model.worldToLocal(w).y * CM;
  }

  private place(spot: { pos: THREE.Vector3; facing: number }) {
    const hips = this.restHeight('hips');
    switch (this.spec.pose) {
      case 'sofa':
        this.inner.position.set(0, 48 + 9 - hips, -10);
        break;
      case 'desk':
        this.inner.position.set(0, 48 + 9 - hips, -6);
        break;
      case 'cook':
        this.inner.position.set(0, 0, 0);
        break;
      case 'sleep': {
        // lie on the back, head on the pillow (north of the marker), on top of the duvet
        this.inner.rotation.x = -Math.PI / 2;
        this.inner.position.set(0, spot.pos.y + 10, -55 + this.restHeight('lid_L') + 2);
        break;
      }
    }
  }

  /**
   * Get up out of the pose (true) or go back to it at their spot (false).
   * Standing puts the feet on the floor at root.position.
   */
  setStanding(on: boolean) {
    if (on === this.standing) return;
    this.standing = on;
    if (on) {
      this.inner.position.set(0, 0, 0);
      this.inner.rotation.set(0, 0, 0);
    } else {
      this.inner.position.set(0, 0, 0);
      this.inner.rotation.set(0, 0, 0);
      this.root.position.set(this.spot.pos.x, 0, this.spot.pos.z);
      this.root.rotation.y = this.spot.facing;
      this.walkSpeed = 0;
      this.place(this.spot);
    }
    this.setClip(this.baseClip(), true);
  }

  /** First person: hide what would sit in front of the camera (hair, brows, lashes, eyes). */
  hideHead(hide: boolean) {
    for (const m of this.meshes) if (/^(Hair|Brow|Lashes|Eyes)$/.test(m.userData.zone)) m.visible = !hide;
  }

  private dress() {
    const made: Record<string, THREE.Material> = {};
    const once = (key: string, make: () => THREE.Material) => (made[key] ??= make());
    const pores = skinTextures().bump;
    pores.repeat.set(40, 40);
    for (const m of this.meshes) {
      const src = m.material as THREE.MeshStandardMaterial;
      const name = (src.name || '').replace(/^HU_/, '');
      m.userData.zone = name;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      if (name.startsWith('Racket')) {
        this.racketMeshes.push(m);
        m.visible = false;
        m.material = once(name, () => racketMaterial(name));
      } else if (name === 'Eyes') m.material = once(name, () => eyesFromModel(src));
      else if (name === 'Hair' || name === 'Brow' || name === 'Lashes') {
        m.material = once(name, () => strandsFromModel(src, name));
        m.castShadow = name === 'Hair';
      } else if (name === 'Cloth') m.material = once(name, () => garmentFromModel(src));
      else m.material = once('skin', () => skinFromModel(src, pores)); // every body zone shares the skin
    }
  }

  private setupRig() {
    const B = this.bones;
    // where the face points, in head-bone space
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.root.getWorldQuaternion(new THREE.Quaternion()));
    if (this.spec.pose === 'sleep') fwd.set(0, 1, 0);
    this.headFwdLocal.copy(fwd).applyQuaternion(B.head.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize();
    for (const s of ['L', 'R'] as Side[]) this.lidRest[s].copy(B[`lid_${s}`].quaternion);
    // racket head centre, in hand_R space (from the net geometry's bind position)
    const net = this.meshes.find((m) => m.userData.zone === 'RacketNet');
    if (net) {
      net.geometry.computeBoundingBox();
      const c = net.geometry.boundingBox!.getCenter(new THREE.Vector3());
      const idx = net.skeleton.bones.indexOf(B.hand_R);
      this.racketLocal.copy(c).applyMatrix4(net.bindMatrix).applyMatrix4(net.skeleton.boneInverses[idx]);
    }
    // collision capsules (radii in model metres, scaled to cm)
    const cap = (a: string, b: string | null, r: number, zoneBone = a, tip?: THREE.Vector3) =>
      this.capsules.push({ a: B[a], b: b ? B[b] : null, r: r * CM * this.scale * (1 + this.spec.heavy * 0.25), tip, zoneBone });
    cap('head', null, 0.1, 'head', new THREE.Vector3(0, 0.09, 0.0));
    cap('neck', 'head', 0.055);
    cap('hips', 'spine', 0.14);
    cap('spine', 'neck', 0.15, 'chest');
    for (const s of ['L', 'R']) {
      cap(`upperarm_${s}`, `forearm_${s}`, 0.048);
      cap(`forearm_${s}`, `hand_${s}`, 0.038);
      cap(`hand_${s}`, `fingers_${s}`, 0.03);
      cap(`thigh_${s}`, `shin_${s}`, 0.075);
      cap(`shin_${s}`, `foot_${s}`, 0.05);
      cap(`foot_${s}`, `toe_${s}`, 0.04);
    }
  }

  // ------------------------------------------------------------ animation
  baseClip(): string {
    if (this.standing) return 'Stand_Idle';
    return { sofa: 'Sit_Sofa', desk: 'Sit_Desk', cook: 'Stand_Cook', sleep: 'Lie_Sleep' }[this.spec.pose];
  }

  alertClip(): string {
    if (this.standing) return 'Stand_Alert';
    return { sofa: 'Sit_Alert', desk: 'Sit_Alert', cook: 'Stand_Alert', sleep: 'Lie_Awake' }[this.spec.pose];
  }

  /** Clip the person is blending towards. */
  get clipName(): string {
    return this.target;
  }

  setClip(name: string, instant = false) {
    this.target = name;
    if (instant) for (const k in this.weights) this.weights[k] = k === name ? 1 : 0;
  }

  update(dt: number) {
    for (const k in this.actions) {
      const w = (this.weights[k] = THREE.MathUtils.damp(this.weights[k], k === this.target ? 1 : 0, 3.5, dt));
      this.actions[k].setEffectiveWeight(w);
    }
    for (const [b, q] of this.ikPose) b.quaternion.copy(q);
    this.mixer.update(dt);
    for (const [b, q] of this.ikPose) q.copy(b.quaternion);
    if (this.standing) this.applyGait(dt);
    this.root.updateMatrixWorld(true);
    this.applyHead(dt);
    this.applyArm('L');
    this.applyArm('R');
    this.applyLids(dt);
    for (const m of this.racketMeshes) m.visible = this.racketOut;
    if (this.can) this.can.visible = this.canOut;
  }

  /** An aerosol can held in the right palm (sizes in cm, hand bone space). */
  private buildCan() {
    const hand = this.bones.hand_R;
    if (!hand) return;
    const g = new THREE.Group();
    const body = new THREE.MeshPhysicalMaterial({ color: 0x1f6b3a, metalness: 0.6, roughness: 0.35, clearcoat: 0.8 });
    const label = new THREE.MeshPhysicalMaterial({ color: 0xf2c230, metalness: 0.2, roughness: 0.5, clearcoat: 0.6 });
    const metal = new THREE.MeshStandardMaterial({ color: 0xd8dade, metalness: 1, roughness: 0.25 });
    const cyl = (r: number, h: number, m: THREE.Material, y: number) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 24), m);
      mesh.position.y = y;
      mesh.castShadow = true;
      g.add(mesh);
    };
    cyl(3.3, 13, body, 0);
    cyl(3.32, 5, label, -1);
    cyl(2.6, 1.6, metal, 7.2);
    cyl(1.1, 1.8, new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.6 }), 8.6);
    // the hand bone is scaled with the model: undo it so the can is real size
    const s = 1 / (CM * this.scale);
    g.scale.setScalar(s * 100 / 100);
    g.position.set(0, 0.085, 0.03);
    g.rotation.set(0, 0, Math.PI / 2);
    g.visible = false;
    hand.add(g);
    this.can = g;
    this.model.updateMatrixWorld(true);
    const ws = new THREE.Vector3();
    hand.getWorldScale(ws);
    g.scale.setScalar(1 / ws.x);
  }

  /** Walking: legs swing and bend, arms swing against them, hips bob. */
  private applyGait(dt: number) {
    const k = THREE.MathUtils.clamp(this.walkSpeed / 110, 0, 1.2);
    this.gait = (this.gait + (this.walkSpeed / 140) * Math.PI * 2 * dt) % (Math.PI * 2);
    this.bob = THREE.MathUtils.damp(this.bob, k, 8, dt);
    if (this.bob < 0.01) {
      this.inner.position.y = 0;
      return;
    }
    const w = this.bob;
    this.root.updateMatrixWorld(true);
    const left = _d.set(1, 0, 0).applyQuaternion(this.root.quaternion).normalize(); // the character's left
    const B = this.bones;
    for (const [s, ph] of [['L', 0], ['R', Math.PI]] as const) {
      const a = this.gait + ph;
      turnBone(B[`thigh_${s}`], left, -Math.sin(a) * 0.42 * w);
      turnBone(B[`shin_${s}`], left, Math.max(0, Math.sin(a + 1.2)) * 0.7 * w);
      turnBone(B[`foot_${s}`], left, -Math.max(0, Math.sin(a + 0.4)) * 0.25 * w);
      // the arm on this side swings with the opposite leg
      if (this.arms[s].weight < 0.5) turnBone(B[`upperarm_${s}`], left, Math.sin(a) * 0.32 * w * (1 - this.arms[s].weight * 2));
    }
    this.inner.position.y = -Math.abs(Math.cos(this.gait)) * 1.6 * w;
  }

  private applyHead(_dt: number) {
    if (this.look.weight <= 0.001) return;
    const B = this.bones;
    for (const [bone, w, max] of [[B.neck, 0.45, 0.7], [B.head, 0.75, 0.9]] as const) {
      const p = bone.getWorldPosition(_d);
      const fwd = this.headFwdLocal.clone().applyQuaternion(B.head.getWorldQuaternion(new THREE.Quaternion()));
      const from = p.clone().addScaledVector(fwd, 50);
      aimBone(bone, from, this.look.pos, w * this.look.weight, max);
    }
  }

  private applyArm(s: Side) {
    const t = this.arms[s];
    if (t.weight <= 0.001) return;
    const B = this.bones;
    const up = B[`upperarm_${s}`], fo = B[`forearm_${s}`], ha = B[`hand_${s}`], fi = B[`fingers_${s}`];
    const S = up.getWorldPosition(new THREE.Vector3());
    const E = fo.getWorldPosition(new THREE.Vector3());
    const W = ha.getWorldPosition(new THREE.Vector3());
    const la = S.distanceTo(E), lb = E.distanceTo(W);
    const palmLen = W.distanceTo(fi.getWorldPosition(new THREE.Vector3())) * 0.55;
    // wrist target: back off from the palm target along the reach direction
    const reach = t.pos.clone().sub(S);
    const dist = reach.length();
    const dir = reach.normalize();
    let d = Math.max(0.01, dist - palmLen);
    d = THREE.MathUtils.clamp(d, Math.abs(la - lb) * 1.05 + 0.01, (la + lb) * 0.995);
    const wristT = S.clone().addScaledVector(dir, d);
    // elbow: bend down and outward, away from the body
    const out = s === 'L' ? 1 : -1;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.root.quaternion);
    const pole = new THREE.Vector3(0, -1, 0).addScaledVector(right, out * 0.8).addScaledVector(dir, -0.3);
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const cosA = THREE.MathUtils.clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    const elbowT = S.clone().addScaledVector(dir, la * cosA).addScaledVector(pole, la * sinA);
    aimBone(up, E, elbowT, t.weight);
    const W2 = ha.getWorldPosition(new THREE.Vector3());
    aimBone(fo, W2, wristT, t.weight);
    // hand continues along the forearm, fingers flatten for a slap
    const Wn = ha.getWorldPosition(new THREE.Vector3());
    const Fn = fi.getWorldPosition(new THREE.Vector3());
    const fwdDir = Wn.clone().sub(fo.getWorldPosition(new THREE.Vector3())).normalize();
    aimBone(ha, Fn, Wn.clone().addScaledVector(fwdDir, 10), t.weight * 0.7);
    if (t.open > 0) {
      // straighten the fingers (bones point along their local +Y)
      const base = fi.getWorldPosition(new THREE.Vector3());
      const along = new THREE.Vector3(0, 1, 0).applyQuaternion(fi.getWorldQuaternion(new THREE.Quaternion()));
      const handDir = base.clone().sub(ha.getWorldPosition(new THREE.Vector3())).normalize();
      aimBone(fi, base.clone().addScaledVector(along, 5), base.clone().addScaledVector(handDir, 5), t.open * t.weight);
    }
  }

  private applyLids(dt: number) {
    this.blinkT -= dt;
    let blink = 0;
    if (this.blinkT < 0.12) blink = Math.sin((Math.max(0, this.blinkT) / 0.12) * Math.PI);
    if (this.blinkT < 0) this.blinkT = 2 + Math.random() * 4;
    const closed = Math.max(this.eyesClosed, blink);
    for (const s of ['L', 'R'] as Side[]) {
      const b = this.bones[`lid_${s}`];
      b.quaternion.copy(this.lidRest[s]).multiply(_q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -1.05 * closed));
      b.updateMatrixWorld(true);
    }
  }

  // ------------------------------------------------------------ queries
  headPos(out = new THREE.Vector3()): THREE.Vector3 {
    return this.bones.head.localToWorld(out.set(0, 0.06, 0.03));
  }

  headForward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.headFwdLocal).applyQuaternion(this.bones.head.getWorldQuaternion(_qi)).normalize();
  }

  shoulderPos(s: Side, out = new THREE.Vector3()): THREE.Vector3 {
    return this.bones[`upperarm_${s}`].getWorldPosition(out);
  }

  /** Centre of the palm (or racket face) in world space. */
  strikePos(s: Side, out = new THREE.Vector3()): THREE.Vector3 {
    if (s === 'R' && this.racketOut) return this.bones.hand_R.localToWorld(out.copy(this.racketLocal));
    const w = this.bones[`hand_${s}`].getWorldPosition(_a);
    const f = this.bones[`fingers_${s}`].getWorldPosition(_b);
    return out.copy(w).lerp(f, 0.45);
  }

  /** Arm reach from the shoulder (cm). */
  get reach(): number {
    return 66 * this.scale + (this.racketOut ? 45 : 0);
  }

  // ------------------------------------------------------------ collision
  private capSeg(c: Capsule, a: THREE.Vector3, b: THREE.Vector3) {
    if (c.b) {
      c.a.getWorldPosition(a);
      c.b.getWorldPosition(b);
    } else {
      c.a.localToWorld(a.copy(c.tip!));
      b.copy(a);
    }
  }

  /** Cheap ray test against the body capsules. */
  raycastCapsules(ro: THREE.Vector3, rd: THREE.Vector3, far: number): { t: number; point: THREE.Vector3; normal: THREE.Vector3; bone: string } | null {
    let best: { t: number; point: THREE.Vector3; normal: THREE.Vector3; bone: string } | null = null;
    const pa = new THREE.Vector3(), pb = new THREE.Vector3();
    for (const c of this.capsules) {
      this.capSeg(c, pa, pb);
      const t = capIntersect(ro, rd, pa, pb, c.r);
      if (t < 0 || t > far || (best && t >= best.t)) continue;
      const point = ro.clone().addScaledVector(rd, t);
      best = { t, point, normal: capNormal(point, pa, pb, c.r), bone: c.zoneBone };
    }
    return best;
  }

  /** Push a sphere out of the body; returns true if it touched. */
  resolveSphere(center: THREE.Vector3, radius: number, outNormal: THREE.Vector3): boolean {
    const pa = new THREE.Vector3(), pb = new THREE.Vector3(), q = new THREE.Vector3();
    let hit = false;
    for (const c of this.capsules) {
      this.capSeg(c, pa, pb);
      closestOnSegment(center, pa, pb, q);
      const d = center.distanceTo(q);
      const min = c.r + radius;
      if (d < min && d > 1e-6) {
        const n = center.clone().sub(q).divideScalar(d);
        center.copy(q).addScaledVector(n, min);
        outNormal.copy(n);
        hit = true;
      }
    }
    return hit;
  }

  /** Exact hit on the skinned surface (a few ms: only when landing). */
  raycastPrecise(ro: THREE.Vector3, rd: THREE.Vector3, far: number): HumanHit | null {
    this.raycaster.set(ro, rd);
    this.raycaster.far = far;
    const targets = this.meshes.filter((m) => m.visible && !m.userData.zone.startsWith('Racket'));
    for (const m of targets) {
      m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4);
      m.boundingBox = new THREE.Box3(new THREE.Vector3(-4, -4, -4), new THREE.Vector3(4, 4, 4));
    }
    const hits = this.raycaster.intersectObjects(targets, false);
    const h = hits[0];
    if (!h || !h.face) return null;
    const m = h.object as THREE.SkinnedMesh;
    const g = m.geometry;
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    let bestW = -1, bestB = 0;
    for (const vi of [h.face.a, h.face.b, h.face.c]) {
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(vi, k);
        if (w > bestW) { bestW = w; bestB = si.getComponent(vi, k); }
      }
    }
    const bone = m.skeleton.bones[bestB];
    // world normal from the skinned triangle
    const A = m.getVertexPosition(h.face.a, new THREE.Vector3()).applyMatrix4(m.matrixWorld);
    const Bv = m.getVertexPosition(h.face.b, new THREE.Vector3()).applyMatrix4(m.matrixWorld);
    const Cv = m.getVertexPosition(h.face.c, new THREE.Vector3()).applyMatrix4(m.matrixWorld);
    const n = Bv.sub(A).cross(Cv.sub(A)).normalize();
    if (n.dot(rd) > 0) n.negate();
    return { point: h.point.clone(), normal: n, distance: h.distance, bone, zone: m.userData.zone };
  }

  /** Is a zone of this person bare skin (bite-able)? */
  isSkin(zone: string): boolean {
    if (zone === 'Skin' || zone === 'Lips') return true;
    if (zone in ZONE_OF_BONE || /^(Torso|Sleeve|Forearm|Hips|Thigh|Shin|Feet)/.test(zone)) return !this.spec.clothes[zone as Zone];
    return false;
  }

  zoneForBone(boneName: string): string {
    return ZONE_OF_BONE[boneName.replace(/_[LR]$/, '')] ?? 'Skin';
  }

  dispose() {
    this.mixer.stopAllAction();
  }
}

// ------------------------------------------------------------------ geometry
const _ba = new THREE.Vector3();
const _oa = new THREE.Vector3();
/** Ray–capsule intersection distance (or -1). */
function capIntersect(ro: THREE.Vector3, rd: THREE.Vector3, pa: THREE.Vector3, pb: THREE.Vector3, r: number): number {
  const ba = _ba.copy(pb).sub(pa);
  const oa = _oa.copy(ro).sub(pa);
  const baba = ba.dot(ba), bard = ba.dot(rd), baoa = ba.dot(oa), rdoa = rd.dot(oa), oaoa = oa.dot(oa);
  if (baba < 1e-8) {
    const b = rd.dot(oa), c = oaoa - r * r, h = b * b - c;
    return h > 0 ? -b - Math.sqrt(h) : -1;
  }
  const a = baba - bard * bard;
  let b = baba * rdoa - baoa * bard;
  let c = baba * oaoa - baoa * baoa - r * r * baba;
  let h = b * b - a * c;
  if (h >= 0) {
    const t = (-b - Math.sqrt(h)) / a;
    const y = baoa + t * bard;
    if (y > 0 && y < baba) return t;
    const oc = y <= 0 ? oa : new THREE.Vector3().copy(ro).sub(pb);
    b = rd.dot(oc);
    c = oc.dot(oc) - r * r;
    h = b * b - c;
    if (h > 0) return -b - Math.sqrt(h);
  }
  return -1;
}

function capNormal(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, r: number): THREE.Vector3 {
  const q = closestOnSegment(p, a, b, new THREE.Vector3());
  return p.clone().sub(q).divideScalar(r).normalize();
}

function closestOnSegment(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const ab = _ba.copy(b).sub(a);
  const L = ab.lengthSq();
  const t = L < 1e-8 ? 0 : THREE.MathUtils.clamp(_oa.copy(p).sub(a).dot(ab) / L, 0, 1);
  return out.copy(a).addScaledVector(ab, t);
}
