import crypto from 'node:crypto';
import express, { type Application, type Request, type Response, type NextFunction } from 'express';
import { getStore, type UserRow } from './store';
import { levelOf, nightXp, type FriendView, type FriendsReply, type Presence, type Profile } from '../../src/net/levels';

/**
 * Accounts over plain HTTP under /api: sign up / sign in with a name and
 * password (scrypt-hashed), bearer tokens, XP and levels, friends with
 * live presence (menu, solo, in a room lobby or mid-night) and invites.
 */

// ------------------------------------------------------------------ presence (in memory)
interface Seen { at: number; where: Presence; room?: string; busy?: boolean }
const presence = new Map<string, Seen>();
const ONLINE_FOR = 25_000;

export function setPresence(userId: string, where: Presence, room?: string, busy?: boolean) {
  presence.set(userId, { at: Date.now(), where, room, busy });
}
export function clearRoomPresence(userId: string) {
  const p = presence.get(userId);
  if (p && p.room) presence.set(userId, { at: Date.now(), where: 'menu' });
}
function statusOf(id: string): Seen {
  const p = presence.get(id);
  // in a room the server keeps it fresh; elsewhere the client's poll does
  if (!p || Date.now() - p.at > (p.room ? ONLINE_FOR * 4 : ONLINE_FOR)) return { at: 0, where: 'offline' };
  return p;
}

// invites waiting to be picked up (in memory, a few minutes)
const invites = new Map<string, { from: string; name: string; room: string; at: number }[]>();

// ------------------------------------------------------------------ helpers
const NAME_RE = /^[A-Za-z0-9_]{3,16}$/;
const hash = (pw: string, salt: string) =>
  new Promise<string>((ok, bad) => crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? bad(e) : ok(k.toString('hex')))));

export function profile(u: UserRow): Profile {
  return { id: u.id, name: u.name, xp: u.xp, level: levelOf(u.xp), nights: u.nights, wins: u.wins, best: u.best };
}

const tokenCache = new Map<string, string>();
export async function userForToken(token: unknown): Promise<UserRow | null> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const store = await getStore();
  let id = tokenCache.get(token) ?? null;
  if (!id) {
    id = await store.tokenUser(token);
    if (id) tokenCache.set(token, id);
  }
  return id ? store.user(id) : null;
}

interface Authed extends Request { user?: UserRow; token?: string }

async function auth(req: Authed, res: Response, next: NextFunction) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
  const u = m ? await userForToken(m[1]).catch(() => null) : null;
  if (!u) {
    res.status(401).json({ error: 'Please sign in again' });
    return;
  }
  req.user = u;
  req.token = m![1];
  next();
}

// simple per-IP limiter for sign-in attempts
const attempts = new Map<string, { n: number; reset: number }>();
function limited(req: Request, max = 15, windowMs = 10 * 60_000): boolean {
  const ip = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0].trim() || req.socket.remoteAddress || '?';
  const now = Date.now();
  const a = attempts.get(ip);
  if (!a || now > a.reset) {
    attempts.set(ip, { n: 1, reset: now + windowMs });
    return false;
  }
  return ++a.n > max;
}

const wrap = (fn: (req: Authed, res: Response) => Promise<unknown>) => (req: Authed, res: Response) => {
  fn(req, res).catch((e) => {
    console.error('[accounts]', e);
    res.status(500).json({ error: 'Something went wrong on the server' });
  });
};

async function friendView(ids: string[]): Promise<Map<string, FriendView>> {
  const store = await getStore();
  const out = new Map<string, FriendView>();
  for (const u of await store.users(ids)) {
    const s = statusOf(u.id);
    out.set(u.id, { id: u.id, name: u.name, level: levelOf(u.xp), status: s.where, room: s.room, roomBusy: s.busy });
  }
  return out;
}

// solo XP is claimed by the browser, so keep it modest and rate-limited
const lastSolo = new Map<string, number>();

// ------------------------------------------------------------------ routes
export function mountAccounts(app: Application) {
  const r = express.Router();
  r.use(express.json({ limit: '4kb' }));

  r.post('/register', wrap(async (req, res) => {
    if (limited(req, 10)) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
    const name = String(req.body?.name ?? '').trim();
    const pw = String(req.body?.password ?? '');
    if (!NAME_RE.test(name)) return res.status(400).json({ error: 'Names are 3–16 letters, numbers or _' });
    if (pw.length < 6 || pw.length > 128) return res.status(400).json({ error: 'Use a password of at least 6 characters' });
    const store = await getStore();
    if (await store.userByName(name)) return res.status(409).json({ error: 'That name is taken' });
    const salt = crypto.randomBytes(16).toString('hex');
    const u: UserRow = { id: crypto.randomUUID(), name, salt, hash: await hash(pw, salt), xp: 0, nights: 0, wins: 0, best: 0, created: Date.now() };
    // carry over a guest's local XP (capped, it's only the browser's word)
    const guestXp = Math.max(0, Math.min(800, Math.floor(Number(req.body?.guestXp) || 0)));
    u.xp = guestXp;
    await store.createUser(u);
    const token = crypto.randomBytes(32).toString('base64url');
    await store.saveToken(token, u.id);
    setPresence(u.id, 'menu');
    res.json({ token, user: profile(u) });
  }));

  r.post('/login', wrap(async (req, res) => {
    if (limited(req)) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
    const name = String(req.body?.name ?? '').trim();
    const pw = String(req.body?.password ?? '');
    const store = await getStore();
    const u = name ? await store.userByName(name) : null;
    const ok = u && crypto.timingSafeEqual(Buffer.from(await hash(pw, u.salt), 'hex'), Buffer.from(u.hash, 'hex'));
    if (!u || !ok) return res.status(401).json({ error: 'Wrong name or password' });
    const token = crypto.randomBytes(32).toString('base64url');
    await store.saveToken(token, u.id);
    setPresence(u.id, 'menu');
    res.json({ token, user: profile(u) });
  }));

  r.post('/logout', auth, wrap(async (req, res) => {
    const store = await getStore();
    await store.dropToken(req.token!);
    tokenCache.delete(req.token!);
    presence.delete(req.user!.id);
    res.json({ ok: true });
  }));

  r.get('/me', auth, wrap(async (req, res) => res.json({ user: profile(req.user!) })));

  /** Friends list; also the heartbeat that keeps you "online". */
  r.get('/friends', auth, wrap(async (req, res) => {
    const me = req.user!.id;
    const where = String(req.query.where ?? 'menu') as Presence;
    const cur = presence.get(me);
    // a room sets presence itself; don't let the menu poll overwrite it
    if (!cur?.room || Date.now() - cur.at > ONLINE_FOR * 4) setPresence(me, ['menu', 'solo'].includes(where) ? where : 'menu');
    else cur.at = Math.max(cur.at, Date.now() - 1000);
    const store = await getStore();
    const rows = await store.friendsOf(me);
    const views = await friendView(rows.map((f) => (f.from === me ? f.to : f.from)));
    const pick = (id: string) => views.get(id)!;
    const order: Record<Presence, number> = { night: 0, lobby: 1, solo: 2, menu: 3, offline: 4 };
    const reply: FriendsReply = {
      friends: rows.filter((f) => f.status === 'accepted').map((f) => pick(f.from === me ? f.to : f.from)).filter(Boolean)
        .sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name)),
      incoming: rows.filter((f) => f.status === 'pending' && f.to === me).map((f) => pick(f.from)).filter(Boolean),
      outgoing: rows.filter((f) => f.status === 'pending' && f.from === me).map((f) => pick(f.to)).filter(Boolean),
      invites: (invites.get(me) ?? []).filter((i) => Date.now() - i.at < 5 * 60_000),
    };
    invites.delete(me);
    res.json(reply);
  }));

  r.post('/friends/add', auth, wrap(async (req, res) => {
    const me = req.user!;
    const store = await getStore();
    const other = await store.userByName(String(req.body?.name ?? '').trim());
    if (!other) return res.status(404).json({ error: 'No player with that name' });
    if (other.id === me.id) return res.status(400).json({ error: "That's you!" });
    const existing = (await store.friendsOf(me.id)).find((f) => f.from === other.id || f.to === other.id);
    if (existing?.status === 'accepted') return res.json({ ok: true, msg: `${other.name} is already your friend` });
    // they already asked you: that's a yes
    if (existing && existing.from === other.id) {
      await store.setFriend(other.id, me.id, 'accepted');
      return res.json({ ok: true, msg: `You and ${other.name} are now friends` });
    }
    await store.setFriend(me.id, other.id, 'pending');
    res.json({ ok: true, msg: `Request sent to ${other.name}` });
  }));

  r.post('/friends/accept', auth, wrap(async (req, res) => {
    const me = req.user!.id;
    const store = await getStore();
    const id = String(req.body?.id ?? '');
    const f = (await store.friendsOf(me)).find((x) => x.from === id && x.to === me && x.status === 'pending');
    if (!f) return res.status(404).json({ error: 'That request is gone' });
    await store.setFriend(id, me, 'accepted');
    res.json({ ok: true });
  }));

  /** Unfriend, decline or cancel. */
  r.post('/friends/remove', auth, wrap(async (req, res) => {
    const store = await getStore();
    await store.dropFriend(req.user!.id, String(req.body?.id ?? ''));
    res.json({ ok: true });
  }));

  r.post('/invite', auth, wrap(async (req, res) => {
    const me = req.user!;
    const id = String(req.body?.id ?? '');
    const room = String(req.body?.room ?? '').toUpperCase();
    if (!/^[A-Z]{4}$/.test(room)) return res.status(400).json({ error: 'Join a room first' });
    const store = await getStore();
    const ok = (await store.friendsOf(me.id)).some((f) => (f.from === id || f.to === id) && f.status === 'accepted');
    if (!ok) return res.status(403).json({ error: 'You can only invite friends' });
    const list = (invites.get(id) ?? []).filter((i) => i.from !== me.id);
    list.push({ from: me.id, name: me.name, room, at: Date.now() });
    invites.set(id, list.slice(-5));
    res.json({ ok: true });
  }));

  r.post('/solo', auth, wrap(async (req, res) => {
    const me = req.user!;
    const last = lastSolo.get(me.id) ?? 0;
    if (Date.now() - last < 4 * 60_000) return res.json({ user: profile(me), xp: 0 });
    lastSolo.set(me.id, Date.now());
    const banked = Math.max(0, Math.min(60, Number(req.body?.banked) || 0));
    const bites = Math.max(0, Math.min(40, Math.floor(Number(req.body?.bites) || 0)));
    const xp = nightXp({ banked, bites }, false, true);
    const store = await getStore();
    await store.addStats(me.id, { xp, nights: 1, wins: 0, best: banked });
    res.json({ user: profile((await store.user(me.id))!), xp });
  }));

  app.use('/api', r);
}

/** Online nights: the server already knows the scores, so it awards XP itself. */
export async function awardNight(rows: { userId?: string; banked: number; bites: number }[]): Promise<Map<string, { xp: number; user: Profile }>> {
  const out = new Map<string, { xp: number; user: Profile }>();
  const store = await getStore();
  const top = Math.max(0, ...rows.map((r) => r.banked));
  for (const r of rows) {
    if (!r.userId) continue;
    const won = rows.length > 1 && r.banked > 0 && r.banked === top;
    const xp = nightXp(r, won, false);
    await store.addStats(r.userId, { xp, nights: 1, wins: won ? 1 : 0, best: r.banked });
    const u = await store.user(r.userId);
    if (u) out.set(r.userId, { xp, user: profile(u) });
  }
  return out;
}
