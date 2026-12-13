// Headless check of the family's tools and night events (run: npx tsx server/dev/hazards-check.ts)
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadHumanFromBuffer } from '../../src/humans/Human';
import { FAMILY } from '../../src/humans/family';
import { NightSim, type PlayerReport } from '../../src/sim/NightSim';
import { airAt } from '../../src/sim/Hazards';
import { M_TO_CM, markerWorld, readMarkers } from '../../src/sim/world';

const read = (f: string) => { const b = fs.readFileSync('public/models/' + f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
for (const f of FAMILY) await loadHumanFromBuffer(f.id, read(`humans/${f.id}.glb`));
const g = await new GLTFLoader().parseAsync(read('house.glb'), '');
g.scene.scale.setScalar(M_TO_CM); g.scene.updateMatrixWorld(true);
const world = markerWorld(readMarkers(g.scene));
const log: string[] = [];
const sim = new NightSim(world, NightSim.family(world, FAMILY), {
  feed: (t, tone, to) => log.push(`feed[${tone}${to ? '→' + to : ''}] ${t}`),
  sfx: () => {}, kill: (e) => log.push(`KILL ${e.victimName} by ${sim.humans[e.by]?.spec.name} ${e.weapon}`),
  respawn: () => {}, light: (n, on) => log.push(`light ${n} ${on}`), nightEnd: () => log.push('END'),
});
const ok = (name: string, pass: boolean, extra = '') => console.log(`${pass ? 'PASS' : 'FAIL'} ${name} ${extra}`);
const fly = (id: string, pos: THREE.Vector3, vel = new THREE.Vector3()): PlayerReport => ({
  life: sim.players.get(id)!.life, p: [pos.x, pos.y, pos.z], v: [vel.x, vel.y, vel.z], q: [0, 0, 0, 1], st: 0, flap: 1, perch: 0, walk: 0, glide: false, boost: false, feed: 0,
});

// 1. Mum sprays a mosquito buzzing out of reach in front of her
const p = sim.addPlayer('a', 'Tester', 0);
const mum = sim.humans.find((h) => h.spec.id === 'mum')!;
const mb = sim.brains[sim.humans.indexOf(mum)];
sim.step(0.05);
const head = mum.headPos();
const fwd = mum.headForward();
const spot = head.clone().addScaledVector(fwd, 90);
p.shield = 0;
mb.awareness = 90;
let sprayed = false, maxTox = 0, t = 0;
for (; t < 12 && p.alive; t += 1 / 30) {
  const wob = new THREE.Vector3(Math.sin(t * 3) * 6, Math.sin(t * 2) * 4, 0);
  sim.report('a', fly('a', spot.clone().add(wob), new THREE.Vector3(30, 0, 0)));
  sim.step(1 / 30);
  if (mb.action?.kind === 'spray') sprayed = true;
  maxTox = Math.max(maxTox, p.tox);
}
ok('Mum reaches for the spray', sprayed, `label seen, hazards=${sim.hazards.length}`);
ok('fumes build up and kill', !p.alive || maxTox > 0.5, `maxTox=${maxTox.toFixed(2)} alive=${p.alive} after ${t.toFixed(1)}s`);
console.log(log.filter((l) => /KILL|Fumes|spray/i.test(l)).slice(0, 5).join('\n'));

// 2. Fan pushes down
sim.hazards.push({ id: 999, kind: 'fan', pos: world.fanCenters[0].clone(), vel: new THREE.Vector3(), age: 0, life: Infinity, by: 1 });
const w = new THREE.Vector3();
airAt(sim.hazards, world.fanCenters[0].clone().add(new THREE.Vector3(30, -60, 0)), w);
ok('fan blows down', w.y < -30, `wind=${w.toArray().map((x) => x.toFixed(0))} fans=${world.fanCenters.length}`);

// 3. Power cut and dawn rush happen on their own
sim.reset();
log.length = 0;
for (let s = 0; s < sim.length; s += 0.5) sim.step(0.5);
ok('power cut', log.some((l) => l.includes('Power cut')), log.filter((l) => /Power|power/.test(l)).join(' | '));
ok('dawn rush', log.some((l) => l.includes('Dawn rush')));
ok('sweet blood announced', log.some((l) => l.includes('extra sweet')));
console.log('devices used tonight:', log.filter((l) => /coil|fan|repellent/.test(l)).join(' | ') || '(none without a mosquito)');
console.log('snapshot env', JSON.stringify(sim.snapshot().env).slice(0, 160));
