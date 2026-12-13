import './social.css';
import { account } from '../net/Account';
import { levelProgress, xpForLevel, type FriendView } from '../net/levels';

/**
 * Profile chip, sign-in / sign-up window, friends panel and invite
 * pop-ups. Lives above the menus; the game tells it which screen is up.
 */

export interface SocialHooks {
  /** Join a friend's room by code. */
  join(code: string): void;
  /** The online room I'm in right now (null in solo or on the title). */
  room(): string | null;
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const STATUS: Record<FriendView['status'], string> = {
  night: 'In a night', lobby: 'In a lobby', solo: 'Playing solo', menu: 'Online', offline: 'Offline',
};

export class Social {
  readonly root: HTMLDivElement;
  private el: Record<string, HTMLElement> = {};
  private authMode: 'login' | 'register' = 'login';
  private panelOpen = false;

  constructor(parent: HTMLElement, private hooks: SocialHooks) {
    this.root = document.createElement('div');
    this.root.className = 'social';
    this.root.innerHTML = `
      <div class="so-bar" data-el="bar">
        <button class="so-friends glass" data-act="friends" data-el="friendsBtn">
          <svg viewBox="0 0 24 24"><path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm7 1a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM2 20c0-3.3 3.1-6 7-6s7 2.7 7 6v1H2v-1Zm15.5 1v-1c0-1.8-.7-3.4-1.9-4.6.5-.1.9-.1 1.4-.1 3.1 0 5 2.1 5 4.7v1h-4.5Z"/></svg>
          <span>Friends</span><b data-el="online"></b>
        </button>
        <button class="so-chip glass" data-act="profile">
          <i class="so-av" data-el="avatar">?</i>
          <span class="so-who"><b data-el="pName">Guest</b><small data-el="pLevel">Level 1</small><span class="so-xp"><i data-el="pXp"></i></span></span>
          <em data-el="pCta">Sign in</em>
        </button>
      </div>

      <div class="so-modal" data-el="modal">
        <div class="so-card glass">
          <button class="so-x" data-act="close">×</button>
          <div data-el="authView">
            <div class="so-tabs"><button data-act="tab-login" data-el="tLogin" class="on">Sign in</button><button data-act="tab-register" data-el="tRegister">Create account</button></div>
            <p class="so-lead" data-el="lead">Keep your name, level and friends on any device.</p>
            <form data-el="form" autocomplete="on">
              <label class="field"><span>Player name</span><input data-el="uName" name="username" autocomplete="username" maxlength="16" spellcheck="false" placeholder="3–16 letters, numbers or _"></label>
              <label class="field"><span>Password</span><input data-el="uPass" name="password" type="password" autocomplete="current-password" maxlength="128" placeholder="At least 6 characters"></label>
              <div class="so-err" data-el="err"></div>
              <button class="btn primary big" type="submit" data-el="submit">Sign in</button>
            </form>
            <p class="so-note" data-el="guestNote"></p>
          </div>
          <div data-el="profileView" class="so-profile">
            <div class="so-ph"><i class="so-av big" data-el="avatar2"></i><div><div class="so-pn" data-el="pName2"></div><div class="so-pl" data-el="pLevel2"></div></div></div>
            <div class="so-xpbig"><i data-el="pXp2"></i></div>
            <div class="so-xptext" data-el="pXpText"></div>
            <div class="so-stats" data-el="stats"></div>
            <button class="btn danger" data-act="logout">Sign out</button>
          </div>
        </div>
      </div>

      <aside class="so-panel glass" data-el="panel">
        <div class="so-ph2"><b>Friends</b><button class="so-x" data-act="closePanel">×</button></div>
        <div data-el="panelBody"></div>
      </aside>

      <div class="so-invites" data-el="invites"></div>
    `;
    parent.appendChild(this.root);
    this.root.querySelectorAll<HTMLElement>('[data-el]').forEach((e) => (this.el[e.dataset.el!] = e));

    this.root.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!t) {
        if (e.target === this.el.modal) this.closeModal();
        return;
      }
      void this.act(t.dataset.act!, t.dataset.id ?? '', t);
    });
    this.el.form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.submitAuth();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.el.modal.classList.contains('on')) this.closeModal();
    });
    account.on(() => this.render());
    account.onInvite((i) => this.showInvite(i.name, i.room));
  }

  /** Which menu screen is up: the chip shows on the title and in the lobby. */
  setScreen(s: string) {
    const show = s === 'main' || s === 'lobby' || s === 'pause';
    this.el.bar.classList.toggle('on', show);
    if (!show && this.panelOpen) this.togglePanel(false);
    account.setWhere(s === 'none' && !this.hooks.room() ? 'solo' : 'menu');
  }

  openAuth(mode: 'login' | 'register' = 'login') {
    this.authMode = mode;
    this.renderAuth();
    this.el.modal.classList.add('on');
    window.setTimeout(() => (this.el.uName as HTMLInputElement).focus(), 50);
  }

  private closeModal() {
    this.el.modal.classList.remove('on');
  }

  private togglePanel(on = !this.panelOpen) {
    this.panelOpen = on;
    this.el.panel.classList.toggle('on', on);
    if (on) void account.poll();
    this.renderPanel();
  }

  private async act(a: string, id: string, t: HTMLElement) {
    try {
      switch (a) {
        case 'profile': return account.signedIn ? (this.renderProfile(), this.el.modal.classList.add('on')) : this.openAuth('login');
        case 'close': return this.closeModal();
        case 'tab-login': this.authMode = 'login'; return this.renderAuth();
        case 'tab-register': this.authMode = 'register'; return this.renderAuth();
        case 'logout': await account.logout(); return this.closeModal();
        case 'friends': return account.signedIn ? this.togglePanel() : this.openAuth('register');
        case 'closePanel': return this.togglePanel(false);
        case 'add': {
          const inp = this.el.panelBody.querySelector<HTMLInputElement>('[data-el=addName]')!;
          const name = inp.value.trim();
          if (!name) return;
          this.panelMsg(await account.addFriend(name), false);
          inp.value = '';
          return;
        }
        case 'accept': return account.accept(id);
        case 'decline': case 'cancel': return account.remove(id);
        case 'unfriend':
          if (t.dataset.confirm !== '1') {
            t.dataset.confirm = '1';
            t.textContent = 'Remove?';
            window.setTimeout(() => { t.dataset.confirm = ''; t.textContent = '×'; }, 2500);
            return;
          }
          return account.remove(id);
        case 'join': {
          this.togglePanel(false);
          this.dismissInvite(t);
          return this.hooks.join(t.dataset.room ?? '');
        }
        case 'invite': {
          const room = this.hooks.room();
          if (!room) return this.panelMsg('Create or join an online room first', true);
          await account.invite(id, room);
          t.textContent = 'Invited ✓';
          (t as HTMLButtonElement).disabled = true;
          return;
        }
        case 'dismiss': return this.dismissInvite(t);
      }
    } catch (e) {
      if (this.panelOpen) this.panelMsg((e as Error).message, true);
    }
  }

  private async submitAuth() {
    const name = (this.el.uName as HTMLInputElement).value.trim();
    const pw = (this.el.uPass as HTMLInputElement).value;
    const btn = this.el.submit as HTMLButtonElement;
    this.el.err.textContent = '';
    btn.disabled = true;
    try {
      if (this.authMode === 'register') await account.register(name, pw);
      else await account.login(name, pw);
      (this.el.uPass as HTMLInputElement).value = '';
      this.closeModal();
    } catch (e) {
      this.el.err.textContent = (e as Error).message;
    } finally {
      btn.disabled = false;
    }
  }

  // ------------------------------------------------------------ rendering
  private render() {
    const u = account.user;
    const lvl = account.level;
    this.el.pName.textContent = u ? u.name : 'Guest';
    this.el.pLevel.textContent = `Level ${lvl}`;
    this.el.pXp.style.width = `${(levelProgress(account.xp) * 100).toFixed(1)}%`;
    this.el.avatar.textContent = (u?.name ?? '?').slice(0, 1).toUpperCase();
    this.el.pCta.textContent = u ? '' : 'Sign in';
    this.el.pCta.style.display = u ? 'none' : '';
    const n = account.onlineCount + account.friends.incoming.length;
    this.el.online.textContent = u && n ? String(n) : '';
    this.el.online.classList.toggle('req', account.friends.incoming.length > 0);
    if (this.panelOpen) this.renderPanel();
    if (this.el.modal.classList.contains('on') && u) this.renderProfile();
  }

  private renderAuth() {
    const reg = this.authMode === 'register';
    this.el.authView.style.display = '';
    this.el.profileView.style.display = 'none';
    this.el.tLogin.classList.toggle('on', !reg);
    this.el.tRegister.classList.toggle('on', reg);
    this.el.submit.textContent = reg ? 'Create account' : 'Sign in';
    (this.el.uPass as HTMLInputElement).autocomplete = reg ? 'new-password' : 'current-password';
    this.el.lead.textContent = reg ? 'Pick a name nobody else has. Friends find you by it.' : 'Keep your name, level and friends on any device.';
    this.el.err.textContent = '';
    const gx = account.guestXp;
    this.el.guestNote.textContent = reg && gx > 0 ? `Your ${gx} guest XP comes with you.` : '';
  }

  private renderProfile() {
    const u = account.user;
    if (!u) return;
    this.el.authView.style.display = 'none';
    this.el.profileView.style.display = '';
    this.el.avatar2.textContent = u.name.slice(0, 1).toUpperCase();
    this.el.pName2.textContent = u.name;
    this.el.pLevel2.textContent = `Level ${u.level}`;
    this.el.pXp2.style.width = `${(levelProgress(u.xp) * 100).toFixed(1)}%`;
    this.el.pXpText.textContent = `${u.xp.toLocaleString()} XP · next level at ${xpForLevel(u.level + 1).toLocaleString()}`;
    this.el.stats.innerHTML = [
      ['Nights', u.nights], ['Wins', u.wins], ['Best night', `${u.best.toFixed(1)} µL`],
    ].map(([a, b]) => `<div><span>${a}</span><b>${b}</b></div>`).join('');
  }

  private panelMsg(text: string, bad: boolean) {
    const m = this.el.panelBody.querySelector<HTMLElement>('[data-el=msg]');
    if (!m) return;
    m.textContent = text;
    m.classList.toggle('bad', bad);
  }

  private renderPanel() {
    if (!this.panelOpen) return;
    const f = account.friends;
    const inRoom = this.hooks.room();
    const active = document.activeElement as HTMLInputElement | null;
    const keep = active?.dataset.el === 'addName' ? active.value : null;
    const row = (v: FriendView, actions: string) => {
      const where = v.room && (v.status === 'night' || v.status === 'lobby') ? `${STATUS[v.status]} · ${v.room}` : STATUS[v.status];
      return `<div class="so-row"><i class="dot ${v.status}"></i><span class="so-fn"><b>${esc(v.name)}</b><small>Lv ${v.level} · ${esc(where)}</small></span><span class="so-acts">${actions}</span></div>`;
    };
    const friendActs = (v: FriendView) => {
      let a = '';
      if (v.room && v.room !== inRoom && (v.status === 'lobby' || v.status === 'night') && !v.roomBusy) a += `<button class="btn tiny primary" data-act="join" data-room="${v.room}">Join</button>`;
      if (inRoom && v.status !== 'offline' && v.room !== inRoom) a += `<button class="btn tiny" data-act="invite" data-id="${v.id}">Invite</button>`;
      return a + `<button class="so-del" data-act="unfriend" data-id="${v.id}" title="Remove friend">×</button>`;
    };
    const onlineN = f.friends.filter((x) => x.status !== 'offline').length;
    this.el.panelBody.innerHTML = `
      <form class="so-add" onsubmit="return false"><input data-el="addName" maxlength="16" placeholder="Add a friend by name" spellcheck="false"><button class="btn small" data-act="add">Add</button></form>
      <div class="so-msg" data-el="msg"></div>
      ${f.incoming.length ? `<div class="so-h">Requests</div>${f.incoming.map((v) => row(v, `<button class="btn tiny primary" data-act="accept" data-id="${v.id}">Accept</button><button class="btn tiny" data-act="decline" data-id="${v.id}">Decline</button>`)).join('')}` : ''}
      <div class="so-h">Friends · ${onlineN} online</div>
      ${f.friends.length ? f.friends.map((v) => row(v, friendActs(v))).join('') : '<div class="so-empty">No friends yet. Add someone by their player name.</div>'}
      ${f.outgoing.length ? `<div class="so-h">Sent</div>${f.outgoing.map((v) => row({ ...v, status: 'offline' }, `<button class="btn tiny" data-act="cancel" data-id="${v.id}">Cancel</button>`).replace('Offline', 'Waiting for a reply')).join('')}` : ''}
    `;
    if (keep !== null) {
      const inp = this.el.panelBody.querySelector<HTMLInputElement>('[data-el=addName]')!;
      inp.value = keep;
      inp.focus();
    }
    this.el.panelBody.querySelector<HTMLInputElement>('[data-el=addName]')!.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.act('add', '', e.target as HTMLElement);
    });
  }

  private showInvite(name: string, room: string) {
    if (room === this.hooks.room()) return;
    const d = document.createElement('div');
    d.className = 'so-invite glass';
    d.innerHTML = `<span><b>${esc(name)}</b> invited you to room <b>${esc(room)}</b></span><button class="btn tiny primary" data-act="join" data-room="${esc(room)}">Join</button><button class="so-x" data-act="dismiss">×</button>`;
    this.el.invites.appendChild(d);
    window.setTimeout(() => d.remove(), 30000);
  }

  private dismissInvite(t: HTMLElement) {
    t.closest('.so-invite')?.remove();
  }
}
