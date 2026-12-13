import fs from 'node:fs';
import path from 'node:path';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Room, type Client } from 'colyseus';
import { loadHumanFromBuffer } from '../src/humans/Human';
import { FAMILY } from '../src/humans/family';
import { NightSim, type PlayerReport, type V3 } from '../src/sim/NightSim';
import type { LobbyInfo, Phase } from '../src/net/protocol';
import { M_TO_CM, markerWorld, readMarkers, type HouseMarkers } from '../src/sim/world';
import { awardNight, clearRoomPresence, setPresence, userForToken } from './accounts/api';

/**
 * One online night for up to 8 mosquitoes. The server runs the family's
 * brains and bodies and owns every score: blood drunk, banked, kills.
 * Clients only report where their own mosquito is.
 */

const SNAP_EVERY = 0.05; // 20 snapshots / second
const DAWN_SECONDS = 20; // results on screen before everyone returns to the lobby
const COUNTDOWN = 5; // once everyone is ready (or the host starts)
const AUTO_START = 30; // quick match: start anyway this long after a 2nd player arrives


let markers: Promise<HouseMarkers> | null = null;
function loadAssets(): Promise<HouseMarkers> {
  markers ??= (async () => {
    const dir = path.resolve(process.cwd(), 'public/models');
    const read = (f: string) => {
      const b = fs.readFileSync(path.join(dir, f));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    };
    for (const f of FAMILY) await loadHumanFromBuffer(f.id, read(`humans/${f.id}.glb`));
    const gltf = await new GLTFLoader().parseAsync(read('house.glb'), '');
    gltf.scene.scale.setScalar(M_TO_CM);
    gltf.scene.updateMatrixWorld(true);
    return readMarkers(gltf.scene);
  })();
  return markers;
}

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

function cleanName(n: unknown): string {
  const s = String(n ?? '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 16);
  return s || 'Mosquito';
}

interface JoinOptions { name?: string; skin?: number; private?: boolean; token?: string }

export class NightRoom extends Room {
  maxClients = 8;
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

  async onCreate(options: JoinOptions) {
    this.roomId = makeCode();
    if (options?.private) await this.setPrivate(true);
    this.quick = !options?.private;
    const world = markerWorld(await loadAssets());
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
      nightEnd: (rows) => {
        this.setPhase('dawn', DAWN_SECONDS);
        this.broadcast('results', { rows, next: DAWN_SECONDS });
        const scored = rows.map((r) => ({ ...r, userId: this.accounts.get(r.id) }));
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
      const p = this.sim.players.get(client.sessionId);
      if (!p) return;
      p.skin = Math.max(0, Math.min(16, Math.floor(Number(m?.skin) || 0)));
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
    this.sim.addPlayer(client.sessionId, name, skin);
    if (!this.host) this.host = client.sessionId;
    client.send('welcome', {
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
    this.broadcast('feed', { text: `${name} flew in`, tone: 'info' }, { except: client });
  }

  onLeave(client: Client) {
    const p = this.sim.players.get(client.sessionId);
    this.sim.removePlayer(client.sessionId);
    this.spawns.delete(client.sessionId);
    this.ready.delete(client.sessionId);
    const acct = this.accounts.get(client.sessionId);
    if (acct) clearRoomPresence(acct);
    this.accounts.delete(client.sessionId);
    if (this.host === client.sessionId) this.host = this.clients.find((c) => c.sessionId !== client.sessionId)?.sessionId ?? '';
    if (p) this.broadcast('feed', { text: `${p.name} left`, tone: 'info' });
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
        const p = this.sim.players.get(c.sessionId);
        return { id: c.sessionId, name: p?.name ?? '?', skin: p?.skin ?? 0, ready: this.ready.has(c.sessionId) };
      }),
    };
    this.broadcast('lobby', info);
  }
}

