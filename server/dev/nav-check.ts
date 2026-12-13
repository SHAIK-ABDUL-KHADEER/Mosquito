import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { WorldCollider } from '../../src/world/Collision';
import { NavGrid } from '../../src/sim/NavGrid';
import { M_TO_CM, readMarkers } from '../../src/sim/world';

const b = fs.readFileSync(path.resolve('public/models/house.glb'));
const g = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
g.scene.scale.setScalar(M_TO_CM);
g.scene.updateMatrixWorld(true);
const mk = readMarkers(g.scene);
const meshes: THREE.Mesh[] = [];
g.scene.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
let t = performance.now();
const col = new WorldCollider(meshes);
console.log('collider ms', (performance.now() - t).toFixed(0), 'bounds', mk.bounds.min.toArray().map(Math.round), mk.bounds.max.toArray().map(Math.round));
const nav = new NavGrid(col, mk.bounds, mk.spawns);
console.log('grid', nav.nx, nav.ny, nav.nz, 'ms', nav.buildMs.toFixed(0));
const nest = mk.nests[0].pos.clone().add(new THREE.Vector3(0, 20, 0));
for (const sp of mk.spawns) {
  t = performance.now();
  const p = nav.path(sp, nest);
  console.log('spawn→nest', p ? p.length + ' legs' : 'NO PATH', (performance.now() - t).toFixed(1), 'ms');
}
for (const s of mk.humanSpots) {
  const p = nav.path(mk.spawns[0], s.pos.clone().add(new THREE.Vector3(0, 130, 0)));
  console.log('to', s.name, p ? p.length + ' legs' : 'NO PATH');
}
console.log('nest', mk.nests[0].pos.toArray().map(Math.round), 'rooms', mk.rooms.map((r) => `${r.name}: x ${Math.round(r.box.min.x)}..${Math.round(r.box.max.x)} z ${Math.round(r.box.min.z)}..${Math.round(r.box.max.z)}`).join(' | '));
for (const x of [-115, 60, 305]) {
  let row = '';
  for (let z = -120; z <= 40; z += 10) row += nav.isFree(new THREE.Vector3(x, 100, z)) ? '.' : '#';
  console.log('door x', x, 'z -120..40 at y100:', row);
}
for (const y of [60, 100, 160]) {
  console.log('y', y, ' x 0..130 → (rows z -120..60)');
  for (let z = -120; z <= 60; z += 10) {
    let row = '';
    for (let x = 0; x <= 130; x += 5) row += nav.isFree(new THREE.Vector3(x, y, z)) ? '.' : col.closest(new THREE.Vector3(x, y, z), 5) ? '#' : 'o';
    console.log(String(z).padStart(5), row);
  }
}
for (const x of [30, 60, 90, 305]) {
  const h = col.raycast(new THREE.Vector3(x, 100, 20), new THREE.Vector3(0, 0, -1), 200);
  console.log('ray at x', x, '→', h ? `${h.surface} at z ${h.point.z.toFixed(1)}` : 'nothing');
}
