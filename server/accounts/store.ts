import fs from 'node:fs';
import path from 'node:path';

/**
 * Where accounts live. With DATABASE_URL set (Render, Neon, Supabase…)
 * everything goes to Postgres; without it, a JSON file in ./data for
 * local play. Both behave the same.
 */

export interface UserRow {
  id: string;
  name: string;
  hash: string;
  salt: string;
  xp: number;
  nights: number;
  wins: number;
  best: number;
  created: number;
}

export interface FriendRow {
  from: string;
  to: string;
  status: 'pending' | 'accepted';
}

export interface Store {
  init(): Promise<void>;
  userByName(name: string): Promise<UserRow | null>;
  user(id: string): Promise<UserRow | null>;
  users(ids: string[]): Promise<UserRow[]>;
  createUser(u: UserRow): Promise<void>;
  addStats(id: string, s: { xp: number; nights: number; wins: number; best: number }): Promise<void>;
  saveToken(token: string, userId: string): Promise<void>;
  tokenUser(token: string): Promise<string | null>;
  dropToken(token: string): Promise<void>;
  friendsOf(id: string): Promise<FriendRow[]>;
  setFriend(from: string, to: string, status: FriendRow['status']): Promise<void>;
  dropFriend(a: string, b: string): Promise<void>;
}

// ------------------------------------------------------------------ JSON file
interface JsonData { users: Record<string, UserRow>; tokens: Record<string, { user: string; at: number }>; friends: FriendRow[] }

class JsonStore implements Store {
  private d: JsonData = { users: {}, tokens: {}, friends: [] };
  private timer: NodeJS.Timeout | null = null;
  constructor(private file: string) {}

  async init() {
    try {
      this.d = { users: {}, tokens: {}, friends: [], ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch {
      /* first run */
    }
    console.log(`[accounts] JSON store at ${this.file} (${Object.keys(this.d.users).length} users)`);
  }

  private save() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.d));
      fs.renameSync(this.file + '.tmp', this.file);
    }, 300);
  }

  async userByName(name: string) {
    const lc = name.toLowerCase();
    return Object.values(this.d.users).find((u) => u.name.toLowerCase() === lc) ?? null;
  }
  async user(id: string) { return this.d.users[id] ?? null; }
  async users(ids: string[]) { return ids.map((i) => this.d.users[i]).filter(Boolean); }
  async createUser(u: UserRow) { this.d.users[u.id] = u; this.save(); }
  async addStats(id: string, s: { xp: number; nights: number; wins: number; best: number }) {
    const u = this.d.users[id];
    if (!u) return;
    u.xp += s.xp;
    u.nights += s.nights;
    u.wins += s.wins;
    u.best = Math.max(u.best, s.best);
    this.save();
  }
  async saveToken(token: string, user: string) { this.d.tokens[token] = { user, at: Date.now() }; this.save(); }
  async tokenUser(token: string) { return this.d.tokens[token]?.user ?? null; }
  async dropToken(token: string) { delete this.d.tokens[token]; this.save(); }
  async friendsOf(id: string) { return this.d.friends.filter((f) => f.from === id || f.to === id); }
  async setFriend(from: string, to: string, status: FriendRow['status']) {
    this.d.friends = this.d.friends.filter((f) => !((f.from === from && f.to === to) || (f.from === to && f.to === from)));
    this.d.friends.push({ from, to, status });
    this.save();
  }
  async dropFriend(a: string, b: string) {
    this.d.friends = this.d.friends.filter((f) => !((f.from === a && f.to === b) || (f.from === b && f.to === a)));
    this.save();
  }
}

// ------------------------------------------------------------------ Postgres
class PgStore implements Store {
  private pool!: import('pg').Pool;
  constructor(private url: string) {}

  async init() {
    const { default: pg } = await import('pg');
    const local = /localhost|127\.0\.0\.1/.test(this.url);
    this.pool = new pg.Pool({ connectionString: this.url, ssl: local ? false : { rejectUnauthorized: false }, max: 5 });
    await this.pool.query(`
      create table if not exists users (
        id text primary key, name text not null, name_lc text not null unique,
        hash text not null, salt text not null,
        xp integer not null default 0, nights integer not null default 0, wins integer not null default 0,
        best real not null default 0, created bigint not null
      );
      create table if not exists tokens (token text primary key, user_id text not null references users(id) on delete cascade, created bigint not null);
      create table if not exists friends (
        from_id text not null references users(id) on delete cascade, to_id text not null references users(id) on delete cascade,
        status text not null, primary key (from_id, to_id)
      );
    `);
    console.log('[accounts] Postgres store ready');
  }

  private row(r: Record<string, unknown> | undefined): UserRow | null {
    if (!r) return null;
    return {
      id: String(r.id), name: String(r.name), hash: String(r.hash), salt: String(r.salt),
      xp: Number(r.xp), nights: Number(r.nights), wins: Number(r.wins), best: Number(r.best), created: Number(r.created),
    };
  }

  async userByName(name: string) {
    return this.row((await this.pool.query('select * from users where name_lc = $1', [name.toLowerCase()])).rows[0]);
  }
  async user(id: string) {
    return this.row((await this.pool.query('select * from users where id = $1', [id])).rows[0]);
  }
  async users(ids: string[]) {
    if (!ids.length) return [];
    return (await this.pool.query('select * from users where id = any($1)', [ids])).rows.map((r) => this.row(r)!);
  }
  async createUser(u: UserRow) {
    await this.pool.query(
      'insert into users (id, name, name_lc, hash, salt, xp, nights, wins, best, created) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [u.id, u.name, u.name.toLowerCase(), u.hash, u.salt, u.xp, u.nights, u.wins, u.best, u.created],
    );
  }
  async addStats(id: string, s: { xp: number; nights: number; wins: number; best: number }) {
    await this.pool.query(
      'update users set xp = xp + $2, nights = nights + $3, wins = wins + $4, best = greatest(best, $5) where id = $1',
      [id, s.xp, s.nights, s.wins, s.best],
    );
  }
  async saveToken(token: string, user: string) {
    await this.pool.query('insert into tokens (token, user_id, created) values ($1, $2, $3)', [token, user, Date.now()]);
  }
  async tokenUser(token: string) {
    return (await this.pool.query('select user_id from tokens where token = $1', [token])).rows[0]?.user_id ?? null;
  }
  async dropToken(token: string) {
    await this.pool.query('delete from tokens where token = $1', [token]);
  }
  async friendsOf(id: string) {
    return (await this.pool.query('select from_id, to_id, status from friends where from_id = $1 or to_id = $1', [id])).rows
      .map((r) => ({ from: r.from_id, to: r.to_id, status: r.status }));
  }
  async setFriend(from: string, to: string, status: FriendRow['status']) {
    await this.pool.query('delete from friends where (from_id = $1 and to_id = $2) or (from_id = $2 and to_id = $1)', [from, to]);
    await this.pool.query('insert into friends (from_id, to_id, status) values ($1, $2, $3)', [from, to, status]);
  }
  async dropFriend(a: string, b: string) {
    await this.pool.query('delete from friends where (from_id = $1 and to_id = $2) or (from_id = $2 and to_id = $1)', [a, b]);
  }
}

let store: Promise<Store> | null = null;
export function getStore(): Promise<Store> {
  store ??= (async () => {
    const url = process.env.DATABASE_URL;
    const s: Store = url ? new PgStore(url) : new JsonStore(path.resolve(process.cwd(), 'data/accounts.json'));
    await s.init();
    return s;
  })();
  return store;
}
