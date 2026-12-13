import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import * as MT from './mosquitoTextures';

/**
 * The Blender-built mosquito (public/models/mosquito.glb, made by
 * blender/build_mosquito.py): a rigid-skinned rig with clips Fly, Glide,
 * Perch_Idle, Walk, Feed, Groom and an "Engorged" abdomen shape key.
 * Species skins are painted materials applied per material slot.
 *
 * Model space: millimetres, forward -Z, up +Y; scaled to cm here.
 */
export interface MosquitoSkin {
  id: string;
  name: string;
  species: string;
  paint: MT.SkinPaint;
  eye: number;
  wingTint: number;
  sheen: number;
  metalness: number;
  iridescence: number;
  /** Body angle to the surface when perched (Anopheles stands at ~45°). */
  perchTilt: number;
  /** Player level needed to fly it (0 = from the start). */
  unlock: number;
  /** Fluorescent marker colour (lab strain), else none. */
  glow?: number;
}

export const SKINS: MosquitoSkin[] = [
  {
    id: 'aedes', name: 'Yellow Fever', species: 'Aedes aegypti',
    paint: { base: '#17161a', scale: '#d6d7da', belly: '#3a3a40', thorax: 'lyre', abdomen: 'aedes', legs: 'aedes', wingSpots: false },
    eye: 0x1b0d10, wingTint: 0xd0d8e2, sheen: 0.6, metalness: 0.05, iridescence: 0.8, perchTilt: 0, unlock: 0,
  },
  {
    id: 'tiger', name: 'Asian Tiger', species: 'Aedes albopictus',
    paint: { base: '#0c0c0f', scale: '#e2e2e4', belly: '#2a2a30', thorax: 'stripe', abdomen: 'tiger', legs: 'tiger', wingSpots: false },
    eye: 0x120a0c, wingTint: 0xc8d0da, sheen: 0.7, metalness: 0.05, iridescence: 0.9, perchTilt: 0, unlock: 0,
  },
  {
    id: 'culex', name: 'House Mosquito', species: 'Culex pipiens',
    paint: { base: '#5e4630', scale: '#c4a273', belly: '#8a7558', thorax: 'plain', abdomen: 'banded', legs: 'none', wingSpots: false },
    eye: 0x241410, wingTint: 0xddd3be, sheen: 0.4, metalness: 0, iridescence: 0.5, perchTilt: 0, unlock: 0,
  },
  {
    id: 'anopheles', name: 'Malaria Carrier', species: 'Anopheles gambiae',
    paint: { base: '#4a3d31', scale: '#a8977c', belly: '#5e5040', thorax: 'plain', abdomen: 'plain', legs: 'faint', wingSpots: true },
    eye: 0x1f1210, wingTint: 0xd6ccb6, sheen: 0.3, metalness: 0, iridescence: 0.4, perchTilt: 0.75, unlock: 0,
  },
  {
    id: 'toxo', name: 'Elephant Mosquito', species: 'Toxorhynchites',
    paint: { base: '#1c2a86', scale: '#e2b450', belly: '#3a3070', thorax: 'metallic', abdomen: 'metallic', legs: 'gold', wingSpots: false },
    eye: 0x0c0c18, wingTint: 0xa6b2e8, sheen: 0.2, metalness: 0.7, iridescence: 1, perchTilt: 0, unlock: 0,
  },
  // ---- more real species (unlock with level)
  {
    id: 'quinque', name: 'Southern House', species: 'Culex quinquefasciatus',
    paint: { base: '#6a5038', scale: '#d4b88a', belly: '#9a8460', thorax: 'plain', abdomen: 'banded', legs: 'none', wingSpots: false },
    eye: 0x2a1610, wingTint: 0xddd2bc, sheen: 0.4, metalness: 0, iridescence: 0.45, perchTilt: 0, unlock: 2,
  },
  {
    id: 'gallinipper', name: 'Gallinipper', species: 'Psorophora ciliata',
    paint: { base: '#2a2418', scale: '#e2c77a', belly: '#4a4030', thorax: 'shield', abdomen: 'apical', legs: 'shaggy', wingSpots: false },
    eye: 0x1a120c, wingTint: 0xd8cfb0, sheen: 0.55, metalness: 0.05, iridescence: 0.5, perchTilt: 0, unlock: 3,
  },
  {
    id: 'japonicus', name: 'Asian Bush', species: 'Aedes japonicus',
    paint: { base: '#1a1612', scale: '#d9b25e', belly: '#3a3228', thorax: 'gold-lines', abdomen: 'banded', legs: 'aedes', wingSpots: false },
    eye: 0x160c0a, wingTint: 0xd4ccb4, sheen: 0.6, metalness: 0.05, iridescence: 0.7, perchTilt: 0, unlock: 4,
  },
  {
    id: 'vexans', name: 'Floodwater', species: 'Aedes vexans',
    paint: { base: '#4a3a2c', scale: '#e8e0d0', belly: '#6a5a48', thorax: 'plain', abdomen: 'notched', legs: 'ringed', wingSpots: false },
    eye: 0x221410, wingTint: 0xdcd4c2, sheen: 0.45, metalness: 0, iridescence: 0.5, perchTilt: 0, unlock: 5,
  },
  {
    id: 'culiseta', name: 'Banded House', species: 'Culiseta annulata',
    paint: { base: '#3e3024', scale: '#e9dcc0', belly: '#5a4a38', thorax: 'plain', abdomen: 'banded', legs: 'ringed', wingSpots: true },
    eye: 0x1e120e, wingTint: 0xd8cdb4, sheen: 0.45, metalness: 0, iridescence: 0.45, perchTilt: 0, unlock: 6,
  },
  {
    id: 'mansonia', name: 'Salt & Pepper', species: 'Mansonia titillans',
    paint: { base: '#2e281e', scale: '#e0d6b8', belly: '#4e4636', thorax: 'speckled', abdomen: 'speckled', legs: 'speckle', wingSpots: false },
    eye: 0x1a140e, wingTint: 0xd0c8b0, sheen: 0.5, metalness: 0, iridescence: 0.4, perchTilt: 0, unlock: 7,
  },
  // ---- lab strains and rare colours
  {
    id: 'whiteeye', name: 'White-eye Strain', species: 'Aedes aegypti · lab mutant',
    paint: { base: '#17161a', scale: '#d6d7da', belly: '#3a3a40', thorax: 'lyre', abdomen: 'aedes', legs: 'aedes', wingSpots: false },
    eye: 0xf1ece2, wingTint: 0xd0d8e2, sheen: 0.6, metalness: 0.05, iridescence: 0.8, perchTilt: 0, unlock: 9,
  },
  {
    id: 'gfp', name: 'Glow Strain', species: 'Aedes aegypti · fluorescent marker',
    paint: { base: '#121a14', scale: '#c8ffd8', belly: '#2a3a2e', thorax: 'lyre', abdomen: 'aedes', legs: 'aedes', wingSpots: false },
    eye: 0x0c2414, wingTint: 0xc8f0d4, sheen: 0.6, metalness: 0.05, iridescence: 0.9, perchTilt: 0, unlock: 12, glow: 0x2cff6a,
  },
  {
    id: 'bloodmoon', name: 'Blood Moon', species: 'Toxorhynchites · rare colour',
    paint: { base: '#4a0a12', scale: '#ffb070', belly: '#2a0610', thorax: 'metallic', abdomen: 'metallic', legs: 'gold', wingSpots: false },
    eye: 0x120406, wingTint: 0xe8b0a0, sheen: 0.25, metalness: 0.75, iridescence: 1, perchTilt: 0, unlock: 15,
  },
];

export interface MosquitoAnim {
  /** 0 = wings folded, 1 = beating. */
  flap: number;
  /** 0 = flight pose, 1 = standing on a surface. */
  perch: number;
  walking: boolean;
  /** Walking speed (cm/s) drives the gait rate. */
  walkSpeed: number;
  /** 0..1 abdomen fullness. */
  blood: number;
  speed: number;
  feeding?: boolean;
}

type ClipName = 'Fly' | 'Glide' | 'Perch_Idle' | 'Walk' | 'Feed' | 'Groom';
const CLIPS: ClipName[] = ['Fly', 'Glide', 'Perch_Idle', 'Walk', 'Feed', 'Groom'];
/** One clip cycle of Walk covers ~1.1 mm of ground. */
const WALK_STRIDE_CM = 0.11;
const WALK_CLIP_SEC = 0.5;

const matCache = new Map<string, Record<string, THREE.Material>>();
let ommatidia: THREE.Texture | null = null;

function buildMaterials(skin: MosquitoSkin): Record<string, THREE.Material> {
  const cached = matCache.get(skin.id);
  if (cached) return cached;
  const p = skin.paint;
  ommatidia ??= MT.ommatidiaTexture();
  const scaleSheen = new THREE.Color(p.scale).multiplyScalar(0.28);
  const chitin = (map: THREE.Texture, extra: THREE.MeshPhysicalMaterialParameters = {}) =>
    new THREE.MeshPhysicalMaterial({
      map, roughness: 0.5, metalness: skin.metalness,
      sheen: skin.sheen * 0.6, sheenColor: scaleSheen, sheenRoughness: 0.5,
      iridescence: skin.metalness > 0.5 ? 0.9 : 0.1, iridescenceIOR: 1.4,
      ...extra,
    });
  const legMap = MT.legTexture(p);
  const mats: Record<string, THREE.Material> = {
    Mat_Thorax: chitin(MT.thoraxTexture(p)),
    Mat_Head: new THREE.MeshPhysicalMaterial({ color: p.base, roughness: 0.45, metalness: skin.metalness, sheen: skin.sheen, sheenColor: scaleSheen }),
    Mat_Eye: new THREE.MeshPhysicalMaterial({
      color: skin.eye, roughness: 0.25, bumpMap: ommatidia, bumpScale: 2,
      clearcoat: 1, clearcoatRoughness: 0.15, iridescence: 0.7, iridescenceIOR: 1.6,
    }),
    Mat_Abdomen: chitin(MT.abdomenTexture(p), { emissive: new THREE.Color(0, 0, 0), clearcoat: 0.15, clearcoatRoughness: 0.2 }),
    Mat_Leg: chitin(legMap, { roughness: 0.55 }),
    Mat_Tarsus: chitin(MT.tarsusTexture(p), { roughness: 0.55 }),
    Mat_Proboscis: new THREE.MeshPhysicalMaterial({ color: p.base, roughness: 0.4, metalness: skin.metalness, sheen: 0.3, sheenColor: scaleSheen }),
    Mat_Antenna: new THREE.MeshStandardMaterial({ color: new THREE.Color(p.base).lerp(new THREE.Color(p.scale), 0.15), roughness: 0.7 }),
    Mat_Wing: new THREE.MeshPhysicalMaterial({
      map: MT.wingTexture(p), color: skin.wingTint, transparent: true, side: THREE.DoubleSide,
      roughness: 0.12, iridescence: skin.iridescence, iridescenceIOR: 1.35, depthWrite: false,
    }),
  };
  if (skin.glow !== undefined) {
    // lab strain: the pale scales glow (emissive through the pattern texture)
    const glow = new THREE.Color(skin.glow);
    for (const k of ['Mat_Thorax', 'Mat_Leg', 'Mat_Tarsus', 'Mat_Abdomen'] as const) {
      const m = mats[k] as THREE.MeshPhysicalMaterial;
      m.emissive = glow.clone();
      m.emissiveMap = m.map;
      m.emissiveIntensity = 0.9;
    }
    (mats.Mat_Eye as THREE.MeshPhysicalMaterial).emissive = glow.clone().multiplyScalar(0.4);
  }
  matCache.set(skin.id, mats);
  return mats;
}

export class MosquitoModel extends THREE.Group {
  private static asset: GLTF | null = null;

  static async preload(url = '/models/mosquito.glb', onProgress?: (e: ProgressEvent) => void): Promise<void> {
    if (MosquitoModel.asset) return;
    MosquitoModel.asset = await new GLTFLoader().loadAsync(url, onProgress);
  }

  skin: MosquitoSkin;
  private body: THREE.Object3D;
  private meshes: THREE.SkinnedMesh[] = [];
  private mixer: THREE.AnimationMixer;
  private actions = {} as Record<ClipName, THREE.AnimationAction>;
  private weights = {} as Record<ClipName, number>;
  private blurs: THREE.Mesh[] = [];
  private abdomenMat: THREE.MeshPhysicalMaterial | null = null;
  private idleTime = 0;
  private groomUntil = 0;
  private time = 0;
  private nextGroom = 6 + Math.random() * 6;

  constructor(skin: MosquitoSkin = SKINS[0]) {
    super();
    const asset = MosquitoModel.asset;
    if (!asset) throw new Error('MosquitoModel.preload() must finish first');
    this.skin = skin;
    this.body = cloneSkinned(asset.scene);
    this.body.scale.setScalar(0.1); // mm → cm
    this.add(this.body);

    this.body.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      m.userData.slot = (m.material as THREE.Material).name;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      if (m.userData.slot === 'Mat_Wing') {
        m.renderOrder = 2;
        m.castShadow = false;
      }
      this.meshes.push(m);
    });

    this.mixer = new THREE.AnimationMixer(this.body);
    for (const clip of asset.animations) {
      const name = clip.name.replace(/^MQ_/, '') as ClipName;
      if (!CLIPS.includes(name)) continue;
      const action = this.mixer.clipAction(clip);
      action.play();
      action.setEffectiveWeight(0);
      this.actions[name] = action;
      this.weights[name] = 0;
    }
    this.weights.Fly = 1;
    this.actions.Fly?.setEffectiveWeight(1);

    this.buildWingBlur();
    this.applySkin(skin);
  }

  /** Translucent fans that read as a 600 Hz wing-beat blur. */
  private buildWingBlur(): void {
    const mat = new THREE.MeshBasicMaterial({ color: 0xdfe6ee, transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthWrite: false });
    for (const s of [1, -1]) {
      const phi = Math.atan2(-0.35, 0.92 * s);
      const geo = new THREE.CircleGeometry(2.9, 24, phi - THREE.MathUtils.degToRad(42), THREE.MathUtils.degToRad(84));
      geo.rotateX(-Math.PI / 2);
      const fan = new THREE.Mesh(geo, mat.clone());
      fan.position.set(0.28 * s, 0.62, 0.02);
      fan.renderOrder = 3;
      this.body.add(fan);
      this.blurs.push(fan);
    }
  }

  setSkin(skin: MosquitoSkin): void {
    this.skin = skin;
    this.applySkin(skin);
  }

  private applySkin(skin: MosquitoSkin): void {
    const mats = buildMaterials(skin);
    for (const m of this.meshes) {
      const mat = mats[m.userData.slot as string];
      if (mat) m.material = mat;
    }
    // each mosquito tints its own abdomen with blood
    this.abdomenMat = (mats.Mat_Abdomen as THREE.MeshPhysicalMaterial).clone();
    for (const m of this.meshes) if (m.userData.slot === 'Mat_Abdomen') m.material = this.abdomenMat;
  }

  update(dt: number, a: MosquitoAnim): void {
    this.time += dt;

    // ---- pick the clip for the current state ----
    let target: ClipName;
    if (a.perch > 0.5) {
      if (a.walking) {
        target = 'Walk';
        this.idleTime = 0;
      } else if (a.feeding) {
        target = 'Feed';
        this.idleTime = 0;
      } else {
        this.idleTime += dt;
        if (this.groomUntil > this.time) target = 'Groom';
        else if (this.idleTime > this.nextGroom) {
          this.groomUntil = this.time + 3;
          this.idleTime = 0;
          this.nextGroom = 6 + Math.random() * 8;
          this.actions.Groom?.reset();
          target = 'Groom';
        } else target = 'Perch_Idle';
      }
    } else {
      target = a.flap < 0.5 ? 'Glide' : 'Fly';
      this.idleTime = 0;
      this.groomUntil = 0;
    }

    // ---- crossfade by weights ----
    for (const name of CLIPS) {
      const action = this.actions[name];
      if (!action) continue;
      const rate = name === 'Fly' || target === 'Fly' ? 14 : 9;
      this.weights[name] = THREE.MathUtils.damp(this.weights[name], name === target ? 1 : 0, rate, dt);
      action.setEffectiveWeight(this.weights[name]);
    }
    // ~45 wing beats/s on screen (the real 600 Hz is sold by the blur fans)
    if (this.actions.Fly) this.actions.Fly.timeScale = 9 + Math.min(a.speed, 220) / 60;
    if (this.actions.Walk) this.actions.Walk.timeScale = a.walking ? (a.walkSpeed / WALK_STRIDE_CM) * WALK_CLIP_SEC : 0.5;
    this.mixer.update(dt);

    // ---- wing-beat blur ----
    const flyW = this.weights.Fly ?? 0;
    for (const b of this.blurs) {
      b.visible = flyW > 0.4;
      (b.material as THREE.MeshBasicMaterial).opacity = (0.03 + Math.random() * 0.025) * flyW;
    }

    // ---- blood: engorged shape key + reddening ----
    const blood = THREE.MathUtils.clamp(a.blood, 0, 1);
    for (const m of this.meshes) {
      if (m.morphTargetInfluences && m.morphTargetDictionary?.Engorged !== undefined) {
        m.morphTargetInfluences[m.morphTargetDictionary.Engorged] = blood;
      }
    }
    if (this.abdomenMat) {
      this.abdomenMat.color.setRGB(1 - blood * 0.3, 1 - blood * 0.82, 1 - blood * 0.8);
      if (this.skin.glow !== undefined) {
        // glow fades as the abdomen fills with dark blood
        this.abdomenMat.emissive.setHex(this.skin.glow).multiplyScalar(1 - 0.8 * blood);
      } else this.abdomenMat.emissive.setRGB(0.1 * blood, 0.0, 0.005 * blood);
      this.abdomenMat.clearcoat = 0.15 + 0.85 * blood; // stretched cuticle turns glossy
    }
  }
}
