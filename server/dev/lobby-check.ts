// Two headless clients against the running dev server: lobby → ready → countdown → night (run: npx tsx server/dev/lobby-check.ts)
import { Client } from '@colyseus/sdk';
import type { LobbyInfo } from '../../src/net/protocol';

const url = process.env.MOSQUITO_URL ?? 'http://localhost:5173';
const log = (...a: unknown[]) => console.log(((performance.now() / 1000).toFixed(1) + 's').padStart(6), ...a);
const a = await new Client(url).create('night', { name: 'BotA', skin: 2, private: true });
const phases: string[] = [];
a.onMessage('lobby', (m: LobbyInfo) => { phases.push(m.phase); log('A lobby', m.phase, 'endsIn', m.endsIn, m.players.map((p) => `${p.name}${p.ready ? '✓' : ''}`).join(' ')); });
for (const t of ['welcome', 'feed', 'respawn', 'light', 'snap', 'sfx', 'kill', 'results']) a.onMessage(t, () => {});
let nightAt = 0;
a.onMessage('newNight', () => { nightAt = performance.now(); log('A newNight'); });
await new Promise((r) => setTimeout(r, 300));
const b = await new Client(url).joinById(a.roomId, { name: 'BotB', skin: 4 });
for (const t of ['welcome', 'feed', 'respawn', 'light', 'snap', 'sfx', 'kill', 'results', 'lobby', 'newNight']) b.onMessage(t, () => {});
await new Promise((r) => setTimeout(r, 300));
b.send('skin', { skin: 3 });
a.send('ready', { ready: true });
await new Promise((r) => setTimeout(r, 300));
b.send('ready', { ready: true });
const t0 = performance.now();
while (!nightAt && performance.now() - t0 < 9000) await new Promise((r) => setTimeout(r, 100));
log(nightAt ? `night began ${((nightAt - t0) / 1000).toFixed(1)} s after all ready` : 'NIGHT NEVER STARTED');
log('phases seen:', [...new Set(phases)].join(' → '));
await a.leave(true);
await b.leave(true);
process.exit(nightAt ? 0 : 1);
