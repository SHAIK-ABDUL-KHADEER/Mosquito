import * as THREE from 'three';
import { Client, type Room } from '@colyseus/sdk';
import type { Human } from '../humans/Human';
import { HumanPuppet, type HumanBrain, type HumanNet } from '../humans/HumanBrain';
import {
  NIGHT_LENGTH, NightSim, type KillEvent, type PlayerNet, type PlayerReport, type NightResults, type Snapshot, type V3, type EnvNet,
  type HumanCommand, type HumanReport,
} from '../sim/NightSim';
import type { SimWorld } from '../sim/world';
import { hazardFromNet, type Hazard } from '../sim/Hazards';
import type { LobbyInfo, Phase, Role } from './protocol';
import type { Profile } from './levels';

/**
 * Where the night is decided. Solo: a NightSim in this tab. Online: the
 * Colyseus room on the server; this side only shows what it says.
 * The Game talks to both the same way.
 */

export type Tone = 'info' | 'warn' | 'kill' | 'good';

export interface SessionHandlers {
  feed(text: string, tone: Tone): void;
  sfx(kind: string, at: V3, gain: number): void;
  kill(e: KillEvent): void;
  /** My mosquito (re)spawns here. */
  respawn(pos: V3, yaw: number, life: number): void;
  light(name: string, on: boolean): void;
  results(res: NightResults, nextIn: number | null): void;
  newNight(): void;
  /** Room lobby changed (players, ready, phase, countdown). */
  lobby(info: LobbyInfo): void;
  /** The server awarded XP to my account for the night. */
  xp?(m: { xp: number; user: Profile }): void;
  disconnected(reason: string): void;
}

/** A person as the HUD sees them (brain in solo, puppet online). */
export type HumanView = Pick<HumanBrain, 'human' | 'awareness' | 'threat' | 'threatTarget' | 'stateLabel' | 'describe'> & { name: string };

/** Another player's mosquito: the latest reports with when they arrived. */
export interface RemoteTrack {
  info: PlayerNet;
  buf: { t: number; r: PlayerReport }[];
}

export interface MyState {
  carried: number;
  banked: number;
  alive: boolean;
  shield: boolean;
  /** Insecticide taken in 0..1. */
  tox: number;
}

/** One of the people, for the scoreboard. */
export interface PersonRow {
  h: number;
  character: string;
  /** Player playing them ('' for the AI). */
  name: string;
  id: string;
  kills: number;
}

/** Tonight's shared conditions. */
export interface NightEnv {
  hazards: Hazard[];
  sweet: number;
  cut: boolean;
  rush: boolean;
}

export abstract class Session {
  abstract readonly online: boolean;
  myId = 'me';
  code = '';
  night = 0;
  length = NIGHT_LENGTH;
  me: MyState = { carried: 0, banked: 0, alive: true, shield: false, tox: 0 };
  env: NightEnv = { hazards: [], sweet: -1, cut: false, rush: false };
  views: HumanView[] = [];
  /** Everyone's scores, for the scoreboard. */
  table: PlayerNet[] = [];
  readonly remotes = new Map<string, RemoteTrack>();
  phase: Phase = 'night';
  lobby: LobbyInfo | null = null;
  /** My side: a mosquito, or one of the people (myHuman). */
  role: Role = 'mosquito';
  myHuman = -1;
  /** The people's kills tonight. */
  people: PersonRow[] = [];
  get isHost(): boolean {
    return !!this.lobby && this.lobby.host === this.myId;
  }

  constructor(protected h: SessionHandlers) {}

  /** Advance by dt; report: where my mosquito is (null while dead), or where my person is. */
  abstract update(dt: number, report: PlayerReport | null, human?: HumanReport | null): void;
  /** My person's order (swat, clap, spray…). */
  abstract command(c: HumanCommand): void;
  /** Switch sides in the lobby. */
  setRole(_role: Role, _h: number): void {}
  abstract leave(): void;
  /** Change species (everyone sees it). */
  abstract setSkin(skin: number): void;
  setReady(_ready: boolean): void {}
  startNight(): void {}
}

// ------------------------------------------------------------------ solo
export class LocalSession extends Session {
  readonly online = false;
  readonly sim: NightSim;

  constructor(world: SimWorld, humans: Human[], h: SessionHandlers, name: string, skin: number, role: Role = 'mosquito', human = 0) {
    super(h);
    this.sim = new NightSim(world, humans, {
      feed: (text, tone, to) => (!to || to === this.myId) && h.feed(text, tone),
      sfx: (k, at, g) => h.sfx(k, at, g),
      kill: (e) => h.kill(e),
      respawn: (id, pos, yaw, life) => id === this.myId && h.respawn(pos, yaw, life),
      light: (n, on) => h.light(n, on),
      nightEnd: (rows) => h.results(rows, null),
    });
    this.views = this.sim.brains;
    if (role === 'human') {
      this.role = 'human';
      this.myHuman = Math.max(0, Math.min(humans.length - 1, human));
      this.sim.setPilot(this.myHuman, this.myId, name);
    } else this.sim.addPlayer(this.myId, name, skin);
    this.sim.fillBots();
  }

  update(dt: number, report: PlayerReport | null, human?: HumanReport | null) {
    if (report) this.sim.report(this.myId, report);
    if (human) this.sim.reportHuman(this.myId, human);
    this.sim.step(dt);
    this.views = this.sim.brains;
    this.night = this.sim.night;
    const p = this.sim.players.get(this.myId);
    if (p) this.me = { carried: p.carried, banked: p.banked, alive: p.alive, shield: p.shield > 0, tox: p.tox };
    const snap = this.sim.snapshot();
    this.table = snap.players;
    this.env = { hazards: this.sim.hazards, sweet: snap.env.sweet, cut: snap.env.cut, rush: snap.env.rush };
    this.people = this.sim.humans.map((x, i) => ({ h: i, character: x.spec.name, name: this.sim.pilots[i]?.name ?? '', id: this.sim.pilots[i]?.id ?? '', kills: this.sim.kills[i] ?? 0 }));
    // the bots, drawn like any other mosquito
    const now = performance.now() / 1000;
    const seen = new Set<string>();
    for (const q of snap.players) {
      if (q.id === this.myId) continue;
      seen.add(q.id);
      let t = this.remotes.get(q.id);
      if (!t) this.remotes.set(q.id, (t = { info: q, buf: [] }));
      t.info = q;
      if (q.r) {
        // a fresh life starts a fresh track (no sliding from the death spot)
        if (t.buf.length && t.buf[t.buf.length - 1].r.life !== q.r.life) t.buf.length = 0;
        t.buf.push({ t: now, r: { ...q.r } });
        if (t.buf.length > 12) t.buf.shift();
      } else t.buf.length = 0;
    }
    for (const id of [...this.remotes.keys()]) if (!seen.has(id)) this.remotes.delete(id);
  }

  command(c: HumanCommand) {
    this.sim.command(this.myId, c);
  }

  /** Tools my person still has tonight. */
  toolsLeft(): string[] {
    return this.myHuman >= 0 ? this.sim.toolsLeft(this.myHuman) : [];
  }

  leave() {}

  setSkin(skin: number) {
    const p = this.sim.players.get(this.myId);
    if (p) p.skin = skin;
  }
}

// ------------------------------------------------------------------ online
export interface JoinRequest {
  mode: 'quick' | 'create' | 'join';
  code?: string;
  name: string;
  skin: number;
  role: Role;
  human: number;
  /** Account token: the server then uses the account's name and awards XP. */
  token?: string;
}

export class NetSession extends Session {
  readonly online = true;
  private room!: Room;
  private puppets: HumanPuppet[];
  private sendAcc = 0;
  private hSendAcc = 0;
  private lastSnap = 0;

  private constructor(private humans: Human[], h: SessionHandlers) {
    super(h);
    this.puppets = humans.map((x) => new HumanPuppet(x));
    this.views = this.puppets;
  }

  static async connect(req: JoinRequest, humans: Human[], h: SessionHandlers, endpoint = defaultEndpoint()): Promise<NetSession> {
    const s = new NetSession(humans, h);
    const client = new Client(endpoint);
    const opts = { name: req.name, skin: req.skin, token: req.token || undefined, role: req.role, human: req.human };
    s.room =
      req.mode === 'join' ? await client.joinById((req.code ?? '').trim().toUpperCase(), opts)
      : req.mode === 'create' ? await client.create('night', { ...opts, private: true })
      : await client.joinOrCreate('night', opts);
    s.myId = s.room.sessionId;
    s.code = s.room.roomId;
    await s.wire();
    return s;
  }

  private wire(): Promise<void> {
    const r = this.room;
    const h = this.h;
    r.onMessage('feed', (m: { text: string; tone: Tone }) => h.feed(m.text, m.tone));
    r.onMessage('sfx', (m: { k: string; p: V3; g: number }) => h.sfx(m.k, m.p, m.g));
    r.onMessage('kill', (e: KillEvent) => h.kill(e));
    r.onMessage('respawn', (m: { id: string; pos: V3; yaw: number; life: number }) => {
      if (m.id === this.myId) h.respawn(m.pos, m.yaw, m.life);
      else this.remotes.get(m.id)?.buf.splice(0);
    });
    r.onMessage('light', (m: { name: string; on: boolean }) => h.light(m.name, m.on));
    r.onMessage('results', (m: { res: NightResults; next: number }) => h.results(m.res, m.next));
    r.onMessage('side', (m: { role: Role; h: number }) => this.setSide(m.role, m.h));
    r.onMessage('newNight', (m: { lights: Record<string, boolean> }) => {
      for (const [n, on] of Object.entries(m.lights)) h.light(n, on);
      h.newNight();
    });
    r.onMessage('snap', (s: Snapshot) => this.onSnap(s));
    r.onMessage('xp', (m: { xp: number; user: Profile }) => h.xp?.(m));
    r.onMessage('lobby', (m: LobbyInfo) => {
      this.lobby = m;
      this.phase = m.phase;
      h.lobby(m);
    });
    r.onLeave((code: number) => h.disconnected(code === 1000 ? 'Left the room' : `Disconnected (${code})`));
    return new Promise((resolve) => {
      r.onMessage('welcome', (w: { you: string; code: string; length: number; night: number; lights: Record<string, boolean>; spawn?: { pos: V3; yaw: number; life: number }; role: Role; h: number }) => {
        this.myId = w.you;
        this.setSide(w.role, w.h);
        this.code = w.code;
        this.length = w.length;
        this.night = w.night;
        for (const [n, on] of Object.entries(w.lights)) h.light(n, on);
        if (w.spawn) h.respawn(w.spawn.pos, w.spawn.yaw, w.spawn.life);
        resolve();
      });
    });
  }

  private setSide(role: Role, h: number) {
    this.role = role;
    this.myHuman = role === 'human' ? h : -1;
    this.puppets.forEach((p, i) => (p.local = i === this.myHuman));
  }

  private onSnap(s: Snapshot) {
    const now = performance.now() / 1000;
    this.lastSnap = now;
    this.night = s.night;
    this.table = s.players;
    s.humans.forEach((n: HumanNet, i) => this.puppets[i]?.apply(n));
    this.people = s.humans.map((n, i) => ({ h: i, character: this.humans[i]?.spec.name ?? '', name: n.pn ?? '', id: n.pid ?? '', kills: n.k ?? 0 }));
    if (s.env) this.applyEnv(s.env);
    const seen = new Set<string>();
    for (const p of s.players) {
      if (p.id === this.myId) {
        this.me = { carried: p.carried, banked: p.banked, alive: p.alive, shield: p.shield, tox: p.tox ?? 0 };
        continue;
      }
      seen.add(p.id);
      let t = this.remotes.get(p.id);
      if (!t) this.remotes.set(p.id, (t = { info: p, buf: [] }));
      t.info = p;
      if (p.r) {
        t.buf.push({ t: now, r: p.r });
        if (t.buf.length > 12) t.buf.shift();
      } else t.buf.length = 0;
    }
    for (const id of [...this.remotes.keys()]) if (!seen.has(id)) this.remotes.delete(id);
  }

  private applyEnv(e: EnvNet) {
    // keep our local copies so spray puffs keep their client-side age smoothly
    const old = new Map(this.env.hazards.map((h) => [h.id, h]));
    this.env = {
      hazards: e.hz.map((n) => {
        const h = hazardFromNet(n);
        const prev = old.get(h.id);
        if (prev && Math.abs(prev.age - h.age) < 0.3) h.age = prev.age;
        return h;
      }),
      sweet: e.sweet, cut: e.cut, rush: e.rush,
    };
  }

  /** Seconds since the last snapshot (connection health). */
  get silence(): number {
    return performance.now() / 1000 - this.lastSnap;
  }

  update(dt: number, report: PlayerReport | null, human?: HumanReport | null) {
    this.night += dt;
    for (const h of this.env.hazards) h.age += dt;
    this.sendAcc += dt;
    if (report && this.sendAcc >= 0.05) {
      this.sendAcc = 0;
      this.room.send('state', report);
    }
    this.hSendAcc += dt;
    if (human && this.hSendAcc >= 0.05) {
      this.hSendAcc = 0;
      this.room.send('hstate', human);
    }
    for (const p of this.puppets) p.update(dt);
    for (const x of this.humans) x.update(dt);
  }

  leave() {
    void this.room?.leave(true);
  }

  setSkin(skin: number) {
    this.room.send('skin', { skin });
  }

  command(c: HumanCommand) {
    this.room.send('cmd', c);
  }

  setRole(role: Role, h: number) {
    this.room.send('role', { role, human: h });
  }

  setReady(ready: boolean) {
    this.room.send('ready', { ready });
  }

  startNight() {
    this.room.send('start');
  }
}

function defaultEndpoint(): string {
  // the game server runs inside the same Vite/Node server as the page
  return `${location.protocol}//${location.host}`;
}

/** Bone-local → world for remote mosquitoes sitting on people. */
export function attachWorld(humans: Human[], at: NonNullable<PlayerReport['at']>, pos: THREE.Vector3, normal: THREE.Vector3, fwd: THREE.Vector3): boolean {
  const bone = humans[at.h]?.bones[at.b];
  if (!bone) return false;
  bone.localToWorld(pos.set(...at.l));
  const q = bone.getWorldQuaternion(new THREE.Quaternion());
  normal.set(...at.n).applyQuaternion(q).normalize();
  fwd.set(...at.f).applyQuaternion(q).normalize();
  return true;
}
