import * as THREE from 'three';
import { serverWorld } from '../assets';
import { FAMILY } from '../../src/humans/family';
import { NightSim, type KillEvent, type V3 } from '../../src/sim/NightSim';

// A player playing Dad: stand up, walk, and swat bots with aim assist; Q slaps a biter.
const world = await serverWorld();
const humans = NightSim.family(world, FAMILY);
const kills: KillEvent[] = [];
const feed: string[] = [];
const sim = new NightSim(world, humans, {
  feed: (t) => feed.push(t), sfx: () => {}, kill: (e) => kills.push(e), respawn: () => {}, light: () => {}, nightEnd: () => {},
});
const DAD = FAMILY.findIndex((f) => f.id === 'dad');
sim.setPilot(DAD, 'me', 'Tester');
sim.fillBots();
const H = humans[DAD];
const ok = (cond: boolean, what: string, extra = '') => console.log(`${cond ? 'PASS' : 'FAIL'} ${what} ${extra}`);
ok(sim.botCount === 16 && sim.pilotOf('me') === DAD && !!sim.brains[DAD].pilot, '16 bots + Dad played by a player', `bots=${sim.botCount}`);

// stand up next to the sofa and walk 1 m forward
const start = H.root.position.clone();
const yaw = H.root.rotation.y;
const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
const p0 = start.clone().addScaledVector(fwd, 80);
const look = (from: THREE.Vector3): V3 => [from.x + fwd.x * 100, 150, from.z + fwd.z * 100];
sim.reportHuman('me', { p: [p0.x, 0, p0.z], yaw, stand: 1, walk: 0, look: look(p0) });
sim.step(1 / 30);
ok(H.standing && H.root.position.distanceTo(p0) < 1, 'stands up where the client says', H.root.position.toArray().map(Math.round).join(','));
for (let i = 0; i < 30; i++) {
  const p = p0.clone().addScaledVector(fwd, (i / 30) * 100);
  sim.reportHuman('me', { p: [p.x, 0, p.z], yaw, stand: 1, walk: 100, look: look(p) });
  sim.step(1 / 30);
}
ok(H.root.position.distanceTo(p0) > 90, 'walks', `${H.root.position.distanceTo(p0).toFixed(0)} cm`);
let swing = 0;
for (let i = 0; i < 15; i++) {
  const q = H.bones.thigh_L.quaternion.clone();
  sim.step(1 / 30);
  swing = Math.max(swing, q.angleTo(H.bones.thigh_L.quaternion));
}
ok(swing > 0.02, 'legs swing while walking', `max ${swing.toFixed(3)} rad/frame`);

// park a bot in front of Dad's face and swat it (aim a little off: aim assist)
const bot = [...sim.players.values()].find((p) => p.bot)!;
const eye = H.headPos(new THREE.Vector3());
const before = kills.length;
let hit = false;
for (let tries = 0; tries < 5 && !hit; tries++) {
  const at = eye.clone().addScaledVector(fwd, 45).add(new THREE.Vector3(0, -5, 0));
  bot.shield = 0;
  const aim = at.clone().add(new THREE.Vector3(2, 1, 0)).sub(eye).normalize();
  // hold the bot still (overwrite its own flying) during the swat
  let accepted = false;
  for (let i = 0; i < 25; i++) {
    bot.pos.copy(at);
    bot.vel.set(0, 0, 0);
    if (bot.r) bot.r = { ...bot.r, p: [at.x, at.y, at.z], st: 0 };
    if (i === 1) accepted = sim.command('me', { k: 'swat', d: [aim.x, aim.y, aim.z] });
    const save = bot.bot;
    bot.bot = null; // freeze its brain
    sim.step(1 / 30);
    bot.bot = save;
    bot.pos.copy(at);
    if (kills.length > before) { hit = true; break; }
  }
  if (!accepted) console.log('  swat not accepted (busy)');
}
ok(hit && kills.at(-1)!.by === DAD && kills.at(-1)!.byPlayer === 'Tester', 'aim-assisted swat kills the bot', kills.at(-1) ? `${kills.at(-1)!.weapon} by ${kills.at(-1)!.byPlayer}` : '');
ok(sim.kills[DAD] >= 1, 'kill counted for Dad', `kills=${sim.kills[DAD]}`);

// lamp
const lit = Object.entries(world.lightStates());
const okLamp = sim.command('me', { k: 'lamp', d: [fwd.x, 0, fwd.z] });
for (let i = 0; i < 30; i++) sim.step(1 / 30);
const changed = Object.entries(world.lightStates()).some(([, on], i) => lit[i][1] !== on);
ok(okLamp ? changed : true, 'E switches the nearest lamp (if one is in reach)', okLamp ? '' : '(none within reach here)');

// give him back to the AI
sim.setPilot(DAD, null);
ok(!H.standing && !sim.brains[DAD].pilot, 'released: back on the sofa, AI again');
const res = sim.results();
ok(res.humans.length === 4 && res.mosquitoes.length === 16, 'results have both sides', `top person ${res.humans[0].character} ${res.humans[0].kills}`);
