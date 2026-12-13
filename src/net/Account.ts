import { levelOf, nightXp, type FriendsReply, type Presence, type Profile } from './levels';

/**
 * The player's account in this browser: signed in (token in localStorage,
 * profile from the server) or a guest (XP kept locally, carried over when
 * they create an account). Also polls the friends list, which doubles as
 * the "I'm online" heartbeat.
 */

const TOKEN = 'mosquito.token';
const GUEST_XP = 'mosquito.guestXp';

type Listener = () => void;

class AccountStore {
  user: Profile | null = null;
  friends: FriendsReply = { friends: [], incoming: [], outgoing: [], invites: [] };
  /** Where I am, for friends ("menu" / "solo"; rooms report themselves). */
  where: Presence = 'menu';
  private token = localStorage.getItem(TOKEN) ?? '';
  private listeners = new Set<Listener>();
  private inviteListeners = new Set<(i: FriendsReply['invites'][number]) => void>();
  private timer = 0;
  /** The server could not be reached (e.g. a static build without the server). */
  offline = false;

  get signedIn(): boolean {
    return !!this.user;
  }
  get authToken(): string {
    return this.token;
  }
  get guestXp(): number {
    return Math.max(0, Math.floor(Number(localStorage.getItem(GUEST_XP)) || 0));
  }
  /** XP that counts for unlocks right now. */
  get xp(): number {
    return this.user ? this.user.xp : this.guestXp;
  }
  get level(): number {
    return levelOf(this.xp);
  }
  get name(): string {
    return this.user?.name ?? '';
  }

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    fn();
    return () => this.listeners.delete(fn);
  }
  onInvite(fn: (i: FriendsReply['invites'][number]) => void) {
    this.inviteListeners.add(fn);
  }
  private emit() {
    for (const f of this.listeners) f();
  }

  private async call<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
    const res = await fetch(`/api${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => null);
    if (!res) {
      this.offline = true;
      throw new Error("Can't reach the game server");
    }
    this.offline = false;
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && this.token && url !== '/login') this.dropSession();
    if (!res.ok) throw new Error(data.error ?? `Server error (${res.status})`);
    return data as T;
  }

  /** Restore a saved session on load. */
  async init() {
    if (this.token) {
      try {
        this.user = (await this.call<{ user: Profile }>('GET', '/me')).user;
      } catch {
        /* offline or expired: stay a guest for now */
      }
    }
    this.emit();
    this.schedule(0);
  }

  async register(name: string, password: string) {
    const r = await this.call<{ token: string; user: Profile }>('POST', '/register', { name, password, guestXp: this.guestXp });
    this.setSession(r.token, r.user);
    localStorage.removeItem(GUEST_XP);
  }

  async login(name: string, password: string) {
    const r = await this.call<{ token: string; user: Profile }>('POST', '/login', { name, password });
    this.setSession(r.token, r.user);
  }

  async logout() {
    await this.call('POST', '/logout').catch(() => {});
    this.dropSession();
  }

  private setSession(token: string, user: Profile) {
    this.token = token;
    this.user = user;
    localStorage.setItem(TOKEN, token);
    localStorage.setItem('mosquito.name', user.name);
    this.emit();
    this.schedule(0);
  }

  private dropSession() {
    this.token = '';
    this.user = null;
    this.friends = { friends: [], incoming: [], outgoing: [], invites: [] };
    localStorage.removeItem(TOKEN);
    this.emit();
  }

  // ------------------------------------------------------------ friends
  private schedule(ms: number) {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.poll(), ms);
  }

  async poll() {
    if (!this.user) return;
    try {
      const r = await this.call<FriendsReply>('GET', `/friends?where=${this.where}`);
      this.friends = r;
      for (const i of r.invites) for (const f of this.inviteListeners) f(i);
      this.emit();
    } catch {
      /* try again later */
    }
    this.schedule(document.hidden ? 20000 : 6000);
  }

  async addFriend(name: string): Promise<string> {
    const r = await this.call<{ msg: string }>('POST', '/friends/add', { name });
    void this.poll();
    return r.msg;
  }
  async accept(id: string) {
    await this.call('POST', '/friends/accept', { id });
    void this.poll();
  }
  async remove(id: string) {
    await this.call('POST', '/friends/remove', { id });
    void this.poll();
  }
  async invite(id: string, room: string) {
    await this.call('POST', '/invite', { id, room });
  }

  /** How many friends are online. */
  get onlineCount(): number {
    return this.friends.friends.filter((f) => f.status !== 'offline').length;
  }

  // ------------------------------------------------------------ XP
  /** The server awarded XP for an online night. */
  setFromServer(user: Profile) {
    if (this.user && user.id === this.user.id) {
      this.user = user;
      this.emit();
    }
  }

  /** A solo night ended: XP from the server if signed in, else locally. Returns XP gained. */
  async soloNight(banked: number, bites: number): Promise<number> {
    if (this.user) {
      try {
        const r = await this.call<{ user: Profile; xp: number }>('POST', '/solo', { banked, bites });
        this.user = r.user;
        this.emit();
        return r.xp;
      } catch {
        return 0;
      }
    }
    const xp = nightXp({ banked, bites }, false, true);
    localStorage.setItem(GUEST_XP, String(this.guestXp + xp));
    this.emit();
    return xp;
  }

  /** Online night as a guest: no server record, so keep it locally. */
  guestOnlineNight(banked: number, bites: number, won: boolean): number {
    if (this.user) return 0;
    const xp = nightXp({ banked, bites }, won, false);
    localStorage.setItem(GUEST_XP, String(this.guestXp + xp));
    this.emit();
    return xp;
  }

  setWhere(w: Presence) {
    if (this.where === w) return;
    this.where = w;
    if (this.user) this.schedule(200);
  }
}

export const account = new AccountStore();
