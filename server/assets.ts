import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadHumanFromBuffer } from '../src/humans/Human';
import { FAMILY } from '../src/humans/family';
import { M_TO_CM, markerWorld, readMarkers, type HouseMarkers, type SimWorld } from '../src/sim/world';
import { WorldCollider } from '../src/world/Collision';

/**
 * What the server needs from public/models: the family (without textures),
 * the house markers, and the house geometry for bot mosquitoes to fly in.
 * Loaded once per process.
 */
let loaded: Promise<{ markers: HouseMarkers; collider: WorldCollider }> | null = null;

export function loadAssets(): Promise<{ markers: HouseMarkers; collider: WorldCollider }> {
  loaded ??= (async () => {
    const dir = path.resolve(process.cwd(), 'public/models');
    const read = (f: string) => {
      const b = fs.readFileSync(path.join(dir, f));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    };
    for (const f of FAMILY) await loadHumanFromBuffer(f.id, read(`humans/${f.id}.glb`));
    const gltf = await new GLTFLoader().parseAsync(read('house.glb'), '');
    gltf.scene.scale.setScalar(M_TO_CM);
    gltf.scene.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    gltf.scene.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
    return { markers: readMarkers(gltf.scene), collider: new WorldCollider(meshes) };
  })();
  return loaded;
}

/** A fresh house (its own lamp states) sharing the loaded geometry. */
export async function serverWorld(): Promise<SimWorld> {
  const { markers, collider } = await loadAssets();
  const w = markerWorld(markers);
  w.collider = collider;
  return w;
}
