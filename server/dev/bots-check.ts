import { serverWorld } from '../assets';
import { FAMILY } from '../../src/humans/family';
import { NightSim, type KillEvent } from '../../src/sim/NightSim';

// 16 bots against the family's own AI for a while, headless: do they feed, bank, die?
const world = await serverWorld();
const humans = NightSim.family(world, FAMILY);
const kills: KillEvent[] = [];
const sim = new NightSim(world, humans, {
  feed: () => {}, sfx: () => {}, kill: (e) => kills.push(e), respawn: () => {}, light: () => {},
  nightEnd: () => {},
});
let t0 = performance.now();
sim.fillBots(16);
console.log('bots', sim.botCount, 'nav ms', sim.nav!.buildMs.toFixed(0), 'fill ms', (performance.now() - t0).toFixed(0));
const SECS = Number(process.argv[2] ?? 120);
const dt = 1 / 30;
let worst = 0;
t0 = performance.now();
for (let i = 0; i < SECS * 30; i++) {
  const s = performance.now();
  sim.step(dt);
  worst = Math.max(worst, performance.now() - s);
  if (i % (30 * 30) === 0 && i) {
    const ps = [...sim.players.values()];
    console.log(`t=${(i * dt).toFixed(0)}s carried ${ps.reduce((a, p) => a + p.carried, 0).toFixed(1)} banked ${ps.reduce((a, p) => a + p.banked, 0).toFixed(1)} bites ${ps.reduce((a, p) => a + p.bites, 0)} deaths ${kills.length} aw ${sim.brains.map((b) => b.awareness.toFixed(0)).join('/')}`);
  }
}
const ms = performance.now() - t0;
console.log(`stepped ${SECS}s in ${ms.toFixed(0)} ms (avg ${(ms / (SECS * 30)).toFixed(2)} ms/step, worst ${worst.toFixed(1)} ms)`);
const res = sim.results();
console.log('top bots', res.mosquitoes.slice(0, 5).map((r) => `${r.name}:${r.banked.toFixed(1)}`).join(' '));
console.log('kills', res.humans.map((h) => `${h.character}:${h.kills} bitten ${h.bitten}`).join(' | '));
console.log('weapons', Object.entries(kills.reduce((a, k) => ({ ...a, [k.weapon]: (a[k.weapon] ?? 0) + 1 }), {} as Record<string, number>)));
