// Headless check of the night simulation (run: npx tsx server/dev/smoke.ts)
import fs from 'node:fs';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadHumanFromBuffer } from '../../src/humans/Human';
import { FAMILY } from '../../src/humans/family';
import { NightSim } from '../../src/sim/NightSim';
import { M_TO_CM, markerWorld, readMarkers } from '../../src/sim/world';

const read = (f: string) => { const b = fs.readFileSync('public/models/' + f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const t0 = performance.now();
for (const f of FAMILY) await loadHumanFromBuffer(f.id, read(`humans/${f.id}.glb`));
const g = await new GLTFLoader().parseAsync(read('house.glb'), '');
g.scene.scale.setScalar(M_TO_CM); g.scene.updateMatrixWorld(true);
const world = markerWorld(readMarkers(g.scene));
const log: string[] = [];
const sim = new NightSim(world, NightSim.family(world, FAMILY), {
  feed: (t, tone, to) => log.push(`feed[${tone}${to ? '→' + to : ''}] ${t}`),
  sfx: (k) => log.push('sfx ' + k), kill: (e) => log.push(`KILL ${e.victimName} by ${e.by} ${e.weapon} splat=${e.splat?.kind}`),
  respawn: (id, p, _y, life) => log.push(`respawn ${id} life ${life} at ${p.map(Math.round)}`), light: (n, on) => log.push(`light ${n} ${on}`), nightEnd: () => log.push('END'),
});
console.log('loaded in', Math.round(performance.now() - t0), 'ms; humans', sim.humans.length, 'spots', world.humanSpots.length);
const p = sim.addPlayer('a', 'Tester', 0);
// sit on Dad's left forearm and drink
const dad = sim.humans[1];
const bone = dad.bones.forearm_L;
sim.step(0.05);
const t1 = performance.now();
for (let i = 0; i < 30 * 20; i++) {
  const w = bone.localToWorld(bone.worldToLocal(bone.getWorldPosition(dad.root.position.clone())).set(0, 0.12, 0.03));
  const l = bone.worldToLocal(w.clone());
  sim.report('a', { life: p.life, p: [w.x, w.y, w.z], v: [0, 0, 0], q: [0, 0, 0, 1], st: 2, flap: 0, perch: 1, walk: 0, glide: false, boost: false, feed: i > 30 ? 2 : 1,
    at: { h: 1, b: 'forearm_L', l: [l.x, l.y, l.z], n: [0, 1, 0], f: [0, 0, 1], z: 'Forearm' } });
  sim.step(1 / 30);
  if (!p.alive) break;
}
console.log('step avg ms', ((performance.now() - t1) / (30 * 20)).toFixed(3));
console.log({ carried: p.carried.toFixed(2), drunk: p.drunk.toFixed(2), bites: p.bites, deaths: p.deaths, alive: p.alive, dad: sim.brains[1].stateLabel(), aw: sim.brains[1].awareness.toFixed(0) });
console.log(log.slice(0, 20).join('\n'));
console.log('snapshot bytes', JSON.stringify(sim.snapshot()).length);

// end of night → results → reset for the next night
sim.night = sim.length - 0.1;
sim.step(0.2);
console.log('ended:', log.includes('END'), 'night', sim.night.toFixed(1));
sim.reset();
console.log('after reset: night', sim.night, 'player', { carried: p.carried, banked: p.banked, deaths: p.deaths, alive: p.alive, life: p.life }, 'aw', sim.brains.map((b) => b.awareness.toFixed(0)).join(','));
