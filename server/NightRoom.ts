import { Room, type Client } from 'colyseus';
import { FAMILY } from '../src/humans/family';
import { MOSQUITOES, NightSim, type HumanCommand, type HumanReport, type PlayerReport, type V3 } from '../src/sim/NightSim';
import type { LobbyInfo, Phase, Role } from '../src/net/protocol';
import { awardNight, clearRoomPresence, setPresence, userForToken } from './accounts/api';
import { serverWorld } from './assets';

/**
 * One online night: 16 mosquitoes and the 4 people. Players pick a side:
 * a mosquito, or one of the family. Empty mosquito slots are flown by bots
 * and people nobody plays by their own AI. The server runs the bots, the
 * family's brains and bodies, and owns every score: blood drunk and banked,
 * kills. Clients report where their own mosquito or person is, and send
 * the people's swats as orders.
 */

const SNAP_EVERY = 0.05; // 20 snapshots / second
const DAWN_SECONDS = 20; // results on screen before everyone returns to the lobby
const COUNTDOWN = 5; // once everyone is ready (or the host starts)
const AUTO_START = 30; // quick match: start anyway this long after a 2nd player arrives


const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const makeCode = () => Array.from({ length: 4 }, () => CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)]).join('');

const finite = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every((x) => typeof x === 'number' && Number.isFinite(x));
function saneReport(r: PlayerReport): boolean {
  if (!r || typeof r !== 'object') return false;
  if (!finite(r.p, 3) || !finite(r.v, 3) || !finite(r.q, 4)) return false;
  if (![0, 1, 2].includes(r.st) || ![0, 1, 2].includes(r.feed) || typeof r.life !== 'number') return false;
  if (r.sn && !finite(r.sn, 3)) return false;
  if (r.at && (typeof r.at.h !== 'number' || typeof r.at.b !== 'string' || typeof r.at.z !== 'string' || !finite(r.at.l, 3) || !finite(r.at.n, 3) || !finite(r.at.f, 3))) return false;
  return true;
}

function saneHuman(r: HumanReport): boolean {
  return !!r && typeof r === 'object' && finite(r.p, 3) && finite(r.look, 3) && Number.isFinite(r.yaw) && Number.isFinite(r.walk) && (r.stand === 0 || r.stand === 1);
}
const ORDERS = new Set(['swat', 'clap', 'spray', 'lamp', 'device', 'itch']);
function saneCommand(c: HumanCommand): boolean {
  return !!c && typeof c === 'object' && ORDERS.has(c.k) && finite(c.d, 3);
}

function cleanName(n: unknown): string {
  const s = String(n ?? '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 16);
  return s || 'Mosquito';
}

interface JoinOptions { name?: string; skin?: number; private?: boolean; token?: string; role?: Role; human?: number }

export class NightRoom extends Room {
  maxClients = MOSQUITOES + FAMILY.length;
  private sim!: NightSim;
  private snapAcc = 0;
  private spawns = new Map<string, { pos: V3; yaw: number; life: number }>();
  private phase: Phase = 'lobby';
  private phaseEnds = 0;
  private countdownWhy: 'ready' | 'host' | 'auto' = 'ready';
  private host = '';
  private quick = true;
  private ready = new Set<string>();
  /** Signed-in players: session → account id. */
  private accounts = new Map<string, string>();
  private presenceAcc = 0;
  /** Which side each player is on (and which person, for a human). */
  private roles = new Map<string, { role: Role; h: number; name: string; skin: number }>();

  async onCreate(options: JoinOptions) {
    this.roomId = makeCode();
    if (options?.private) await this.setPrivate(true);
    this.quick = !options?.private;
    const world = await serverWorld();
    const humans = NightSim.family(world, FAMILY);
    this.sim = new NightSim(world, humans, {
      feed: (text, tone, to) => (to ? this.clients.get(to)?.send('feed', { text, tone }) : this.broadcast('feed', { text, tone })),
      sfx: (k, p, g) => this.broadcast('sfx', { k, p, g }),
      kill: (e) => this.broadcast('kill', e),
      respawn: (id, pos, yaw, life) => {
        this.spawns.set(id, { pos, yaw, life });
        this.broadcast('respawn', { id, pos, yaw, life });
      },
      light: (name, on) => this.broadcast('light', { name, on }),
      nightEnd: (res) => {
        this.setPhase('dawn', DAWN_SECONDS);
        this.broadcast('results', { res, next: DAWN_SECONDS });
        // winners: most blood banked (bots count), most mosquitoes killed (the AI counts)
        const topBlood = Math.max(0, ...res.mosquitoes.map((r) => r.banked));
        const topKills = Math.max(0, ...res.humans.map((r) => r.kills));
        const scored = [
          ...res.mosquitoes.filter((r) => !r.bot).map((r) => ({ id: r.id, userId: this.accounts.get(r.id), banked: r.banked, bites: r.bites, won: r.banked > 0 && r.banked === topBlood })),
          ...res.humans.filter((r) => r.id).map((r) => ({ id: r.id, userId: this.accounts.get(r.id), banked: r.kills * 0.6, bites: r.kills * 2, won: r.kills > 0 && r.kills === topKills })),
        ];
        awardNight(scored)
          .then((got) => {
            for (const r of scored) {
              const g = r.userId ? got.get(r.userId) : undefined;
              if (g) this.clients.getById(r.id)?.send('xp', g);
            }
          })
          .catch((e) => console.error('[night] xp', e));
      },
    });
    this.onMessage('state', (client: Client, r: PlayerReport) => {
      if (this.phase === 'night' && saneReport(r)) this.sim.report(client.sessionId, r);
    });
    this.onMessage('hstate', (client: Client, r: HumanReport) => {
      if (this.phase === 'night' && saneHuman(r)) this.sim.reportHuman(client.sessionId, r);
    });
    this.onMessage('cmd', (client: Client, c: HumanCommand) => {
      if (this.phase === 'night' && saneCommand(c)) this.sim.command(client.sessionId, c);
    });
    this.onMessage('role', (client: Client, m: { role?: Role; human?: number }) => {
      if (this.phase !== 'lobby' && this.phase !== 'countdown') return;
      const cur = this.roles.get(client.sessionId);
      if (!cur) return;
      this.leaveSide(client.sessionId);
      this.takeSide(client.sessionId, m?.role === 'human' ? 'human' : 'mosquito', Number(m?.human), cur.name, cur.skin);
      client.send('side', this.roles.get(client.sessionId));
      this.sendLobby();
    });
    this.onMessage('ready', (client: Client, m: { ready?: boolean }) => {
      if (m?.ready) this.ready.add(client.sessionId);
      else this.ready.delete(client.sessionId);
      this.checkStart();
      this.sendLobby();
    });
    this.onMessage('start', (client: Client) => {
      if (client.sessionId !== this.host || (this.phase !== 'lobby' && this.phase !== 'countdown')) return;
      this.setPhase('countdown', Math.min(COUNTDOWN, this.phase === 'countdown' ? this.left() : COUNTDOWN), 'host');
    });
    this.onMessage('skin', (client: Client, m: { skin?: number }) => {
      const skin = Math.max(0, Math.min(16, Math.floor(Number(m?.skin) || 0)));
      const r = this.roles.get(client.sessionId);
      if (r) r.skin = skin;
      const p = this.sim.players.get(client.sessionId);
      if (p) p.skin = skin;
      this.sendLobby();
    });
    this.setSimulationInterval((ms) => this.tick(Math.min(ms, 100) / 1000), 1000 / 30);
  }

  async onJoin(client: Client, options: JoinOptions) {
    // signed in: play under the account name
    const user = options?.token ? await userForToken(options.token).catch(() => null) : null;
    if (user) {
      this.accounts.set(client.sessionId, user.id);
      setPresence(user.id, this.phase === 'lobby' || this.phase === 'countdown' ? 'lobby' : 'night', this.roomId, this.busy());
    }
    const name = user ? user.name : cleanName(options?.name);
    const skin = Math.max(0, Math.min(16, Math.floor(Number(options?.skin) || 0)));
    this.takeSide(client.sessionId, options?.role === 'human' ? 'human' : 'mosquito', Number(options?.human), name, skin);
    // joining mid-night as a mosquito: a bot flies home to make room
    if (this.phase === 'night') this.sim.fillBots();
    if (!this.host) this.host = client.sessionId;
    const side = this.roles.get(client.sessionId)!;
    client.send('welcome', {
      role: side.role,
      h: side.h,
      you: client.sessionId,
      code: this.roomId,
      length: this.sim.length,
      night: this.sim.night,
      lights: this.sim.world.lightStates(),
      spawn: this.spawns.get(client.sessionId),
      over: this.sim.over,
    });
    this.checkStart();
    this.sendLobby();
    this.broadcast('feed', { text: side.role === 'human' ? `${name} is playing ${FAMILY[side.h].name}` : `${name} flew in`, tone: 'info' }, { except: client });
  }

  /** Put a player on a side: the person they asked for (or another free one), else a mosquito. */
  private takeSide(id: string, want: Role, wantH: number, name: string, skin: number) {
    let role: Role = want;
    let h = -1;
    if (want === 'human') {
      const free = (i: number) => i >= 0 && i < FAMILY.length && !this.sim.pilots[i];
      h = free(wantH) ? wantH : FAMILY.findIndex((_, i) => free(i));
      if (h < 0) role = 'mosquito';
    }
    const mosquitoes = [...this.roles.values()].filter((r) => r.role === 'mosquito').length;
    if (role === 'mosquito' && mosquitoes >= MOSQUITOES) {
      // every mosquito slot is a player: play a free person instead
      h = FAMILY.findIndex((_, i) => !this.sim.pilots[i]);
      if (h >= 0) role = 'human';
    }
    if (role === 'human') this.sim.setPilot(h, id, name);
    else this.sim.addPlayer(id, name, skin);
    this.roles.set(id, { role, h, name, skin });
  }

  private leaveSide(id: string) {
    this.sim.removePlayer(id);
    this.roles.delete(id);
  }

  onLeave(client: Client) {
    const name = this.roles.get(client.sessionId)?.name;
    this.leaveSide(client.sessionId);
    if (this.phase === 'night') this.sim.fillBots();
    this.spawns.delete(client.sessionId);
    this.ready.delete(client.sessionId);
    const acct = this.accounts.get(client.sessionId);
    if (acct) clearRoomPresence(acct);
    this.accounts.delete(client.sessionId);
    if (this.host === client.sessionId) this.host = this.clients.find((c) => c.sessionId !== client.sessionId)?.sessionId ?? '';
    if (name) this.broadcast('feed', { text: `${name} left`, tone: 'info' });
    this.checkStart();
    this.sendLobby();
  }

  /** Can friends drop in right now? */
  private busy(): boolean {
    return this.clients.length >= this.maxClients;
  }

  private tick(dt: number) {
    // keep signed-in players' presence fresh for their friends
    this.presenceAcc -= dt;
    if (this.presenceAcc <= 0) {
      this.presenceAcc = 5;
      const where = this.phase === 'lobby' || this.phase === 'countdown' ? 'lobby' : 'night';
      for (const id of this.accounts.values()) setPresence(id, where, this.roomId, this.busy());
    }
    if (this.phase === 'countdown' && this.left() <= 0) this.beginNight();
    if (this.phase === 'dawn' && this.left() <= 0) {
      this.ready.clear();
      this.setPhase('lobby');
      this.checkStart();
    }
    // the night keeps running through dawn so late swats and splats still resolve
    if (this.phase !== 'night' && this.phase !== 'dawn') return;
    this.sim.step(dt);
    this.snapAcc += dt;
    if (this.snapAcc >= SNAP_EVERY) {
      this.snapAcc = 0;
      this.broadcast('snap', this.sim.snapshot());
    }
  }

  private left(): number {
    return Math.max(0, (this.phaseEnds - this.clock.currentTime) / 1000);
  }

  private setPhase(phase: Phase, seconds = 0, why: 'ready' | 'host' | 'auto' = 'ready') {
    this.phase = phase;
    this.phaseEnds = this.clock.currentTime + seconds * 1000;
    this.countdownWhy = why;
    this.sendLobby();
  }

  /** Lobby rules: everyone ready → 5 s; quick match with 2+ → 30 s anyway. */
  private checkStart() {
    const n = this.clients.length;
    const allReady = n > 0 && this.clients.every((c) => this.ready.has(c.sessionId));
    if (this.phase === 'lobby') {
      if (allReady) this.setPhase('countdown', COUNTDOWN, 'ready');
      else if (this.quick && n >= 2) this.setPhase('countdown', AUTO_START, 'auto');
    } else if (this.phase === 'countdown') {
      if (allReady && this.left() > COUNTDOWN) this.setPhase('countdown', COUNTDOWN, 'ready');
      else if (n === 0 || (this.countdownWhy === 'ready' && !allReady && !(this.quick && n >= 2)) || (this.countdownWhy === 'auto' && n < 2 && !allReady)) {
        this.setPhase('lobby');
      }
    }
  }

  private beginNight() {
    this.sim.fillBots();
    this.sim.reset();
    this.phase = 'night';
    this.broadcast('newNight', { lights: this.sim.world.lightStates() });
    this.sendLobby();
  }

  private sendLobby() {
    const info: LobbyInfo = {
      phase: this.phase,
      host: this.host,
      quick: this.quick,
      endsIn: this.phase === 'countdown' || this.phase === 'dawn' ? Math.ceil(this.left()) : null,
      players: this.clients.map((c) => {
        const r = this.roles.get(c.sessionId);
        return { id: c.sessionId, name: r?.name ?? '?', skin: r?.skin ?? 0, ready: this.ready.has(c.sessionId), role: r?.role ?? 'mosquito', h: r?.h ?? -1 };
      }),
      bots: Math.max(0, MOSQUITOES - [...this.roles.values()].filter((r) => r.role === 'mosquito').length),
    };
    this.broadcast('lobby', info);
  }
}

