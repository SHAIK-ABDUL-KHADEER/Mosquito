import './menu.css';
import type { MosquitoSkin } from '../player/MosquitoModel';
import type { LobbyInfo, Role } from '../net/protocol';
import { FAMILY } from '../humans/family';
import { SPECIES_INFO } from './species';
import { TOUCH } from '../core/device';
import { settings, setSetting, resetSettings, onSettings, type Settings, type Quality } from './settings';

/**
 * Everything outside the night itself: title, hangar (species), settings,
 * room lobby, "click to fly" and the pause menu. The 3D house stays live
 * behind every screen; the game moves its camera to suit (see onScreen).
 */

export type Screen = 'main' | 'hangar' | 'settings' | 'lobby' | 'ready' | 'pause' | 'none';
export type MenuChoice = { mode: 'solo' | 'quick' | 'create' | 'join'; code: string; name: string; role: Role; human: number };

/** What each person brings to the fight. */
export const PEOPLE_INFO: Record<string, { where: string; kit: string }> = {
  grandpa: { where: 'Asleep in bed', kit: 'Bare hands · plug-in repellent' },
  dad: { where: 'On the sofa', kit: 'Bare hands · mosquito coil · ceiling fan' },
  mum: { where: 'Cooking in the kitchen', kit: 'Bare hands · bug spray' },
  teen: { where: 'At his desk', kit: 'Electric racket (long reach)' },
};

export interface MenuHooks {
  play(c: MenuChoice): void;
  /** Species shown in the hangar preview (index into SKINS). */
  skin(i: number): void;
  /** Species chosen for real. */
  choose(i: number): void;
  /** Which screen is showing (the game moves the camera to suit). */
  screen(s: Screen): void;
  /** Click to fly / resume: needs this click for pointer lock. */
  fly(): void;
  ready(on: boolean): void;
  /** Play as a mosquito or one of the people. */
  side(role: Role, human: number): void;
  start(): void;
  leave(): void;
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const k = (label: string) => `<span class="key">${label}</span>`;

const HUMAN_CONTROLS: [string, string][] = [
  [`${k('W')}${k('A')}${k('S')}${k('D')}`, 'Get up and walk'],
  ['Mouse', 'Look'],
  ['Left click', 'Swat (or swing the racket)'],
  ['Right click', 'Clap both hands'],
  [k('Q'), 'Slap whatever is biting you'],
  [k('Shift'), 'Squint: zoom in to spot them'],
  [k('E'), 'Switch the nearest lamp'],
  [k('R'), 'Bug spray (Mum)'],
  [k('G'), 'Coil, fan or repellent'],
];

const CONTROLS: [string, string][] = [
  [`${k('W')}${k('A')}${k('S')}${k('D')}`, 'Fly, or walk when landed'],
  ['Mouse', 'Steer'],
  [`${k('Space')} ${k('C')}`, 'Up / down'],
  [k('Shift'), 'Burst of speed (uses stamina)'],
  [k('Q'), 'Silent glide, wings folded'],
  [k('F'), 'Land on the surface under the crosshair / take off'],
  [k('E'), 'Hold on bare skin to bite and drink'],
  [k('Tab'), 'Scores (hold)'],
  [k('M'), 'Sound on / off'],
  [k('H'), 'Show / hide the key help'],
  [k('Esc'), 'Pause'],
];

export class Menu {
  readonly root: HTMLDivElement;
  private el: Record<string, HTMLElement> = {};
  private stack: Screen[] = [];
  private cur: Screen = 'none';
  private thumbs: string[] = [];
  private lobbyInfo: LobbyInfo | null = null;
  private myId = '';
  private amReady = false;
  private tick = 0;
  private hangarPick = 0;
  private level = 1;
  private accountName = '';
  role: Role = localStorage.getItem('mosquito.role') === 'human' ? 'human' : 'mosquito';
  human = Math.max(0, Math.min(FAMILY.length - 1, Number(localStorage.getItem('mosquito.human')) || 0));

  constructor(parent: HTMLElement, private hooks: MenuHooks, private skins: MosquitoSkin[], private skinIndex: number) {
    this.root = document.createElement('div');
    this.root.className = 'menu-root';
    const saved = localStorage.getItem('mosquito.name') ?? '';
    this.root.innerHTML = `
      <div class="scr main" data-scr="main">
        <div class="m-hero">
          <div class="wordmark">MOSQUIT<span class="drop">O</span></div>
          <div class="tagline">One night. One house. Every drop counts.</div>
        </div>
        <div class="m-card glass">
          <label class="field"><span>Your name</span><input data-el="name" maxlength="16" placeholder="Mosquito" value="${esc(saved)}" spellcheck="false"></label>
          <div class="side-pick" data-el="sideMain"></div>
          <button class="btn primary big" data-act="quick">Quick match<small>Join any open night</small></button>
          <div class="row2">
            <button class="btn" data-act="create">Private room</button>
            <button class="btn" data-act="solo">Play solo</button>
          </div>
          <div class="join">
            <input data-el="code" maxlength="4" placeholder="CODE" autocomplete="off" spellcheck="false">
            <button class="btn" data-act="join">Join</button>
          </div>
          <div class="status" data-el="status"></div>
        </div>
        <div class="m-foot">
          <button class="species-chip glass" data-act="hangar"><img data-el="chipImg" alt=""><span><small>Species</small><b data-el="chipName"></b></span><i>Change</i></button>
          <div class="m-links">
            <button class="link" data-act="controls">Controls</button>
            <button class="link" data-act="settings">Settings</button>
          </div>
        </div>
      </div>

      <div class="scr hangar" data-scr="hangar">
        <div class="h-head"><div class="h-title">Hangar</div><div class="h-sub">Choose your species · ${k('←')} ${k('→')}</div></div>
        <div class="h-list" data-el="hList"></div>
        <div class="h-info glass">
          <div class="h-name" data-el="hName"></div>
          <div class="h-latin" data-el="hLatin"></div>
          <p data-el="hBlurb"></p>
          <div class="h-facts" data-el="hFacts"></div>
          <div class="h-note">Looks only: every species flies and drinks the same.</div>
        </div>
        <div class="h-actions">
          <button class="btn" data-act="back">Back</button>
          <button class="btn primary" data-act="pick">Fly as this species</button>
        </div>
      </div>

      <div class="scr settings" data-scr="settings">
        <div class="s-card glass">
          <div class="s-title">Settings</div>
          <div class="s-tabs" data-el="sTabs">
            <button data-tab="controls" class="on">Controls</button><button data-tab="audio">Audio</button><button data-tab="graphics">Graphics</button><button data-tab="interface">Interface</button><button data-tab="keys">Keys</button>
          </div>
          <div class="s-body" data-el="sBody"></div>
          <div class="s-actions"><button class="link" data-act="reset">Reset to defaults</button><button class="btn primary" data-act="back">Done</button></div>
        </div>
      </div>

      <div class="scr lobby" data-scr="lobby">
        <div class="l-card glass">
          <div class="l-top">
            <div><div class="l-kind" data-el="lKind"></div><div class="l-code" data-el="lCode"></div></div>
            <button class="btn small" data-act="copy" data-el="copyBtn">Copy code</button>
          </div>
          <div class="side-pick" data-el="sideLobby"></div>
          <div class="l-sec">The family</div>
          <div class="l-people" data-el="lPeople"></div>
          <div class="l-sec" data-el="lMosqTitle">Mosquitoes</div>
          <div class="l-players" data-el="lPlayers"></div>
          <div class="l-status" data-el="lStatus"></div>
          <div class="l-actions">
            <button class="btn primary" data-act="ready" data-el="readyBtn">Ready</button>
            <button class="btn" data-act="start" data-el="startBtn">Start night</button>
          </div>
          <div class="l-foot">
            <button class="link" data-act="hangar">Species</button>
            <button class="link" data-act="settings">Settings</button>
            <button class="link" data-act="leave">Leave room</button>
          </div>
        </div>
      </div>

      <div class="scr ready" data-scr="ready">
        <div class="r-hero">
          <div class="r-time">23:00</div>
          <div class="wordmark small" data-el="rTitle">NIGHT FALLS</div>
          <div class="r-sub" data-el="rSub"></div>
          <button class="cta" data-act="fly" data-el="flyBtn">${TOUCH ? 'Tap to fly' : 'Click to fly'}</button>
          <div class="r-tip" data-el="rTip"></div>
        </div>
      </div>

      <div class="scr pause" data-scr="pause">
        <div class="p-card glass">
          <div class="p-title">Paused</div>
          <div class="p-sub" data-el="pSub"></div>
          <button class="btn primary big" data-act="fly">Resume</button>
          <button class="btn" data-act="hangar">Species</button>
          <button class="btn" data-act="settings">Settings</button>
          <button class="btn" data-act="controls">Controls</button>
          <button class="btn danger" data-act="leave" data-el="leaveBtn">Leave night</button>
        </div>
      </div>
    `;
    parent.appendChild(this.root);
    this.root.querySelectorAll<HTMLElement>('[data-el]').forEach((e) => (this.el[e.dataset.el!] = e));

    this.root.addEventListener('click', (e) => {
      const side = (e.target as HTMLElement).closest<HTMLElement>('[data-side]');
      if (side) return this.pickSide(side.dataset.side as Role, Number(side.dataset.h ?? this.human));
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-act],[data-tab],[data-skin]');
      if (!t) {
        if (this.cur === 'ready') this.hooks.fly();
        return;
      }
      if (t.dataset.tab) return this.settingsTab(t.dataset.tab);
      if (t.dataset.skin) return this.preview(Number(t.dataset.skin));
      this.act(t.dataset.act!);
    });
    const code = this.el.code as HTMLInputElement;
    code.addEventListener('input', () => (code.value = code.value.toUpperCase().replace(/[^A-Z]/g, '')));
    code.addEventListener('keydown', (e) => e.key === 'Enter' && this.act('join'));
    window.addEventListener('keydown', (e) => {
      if (this.cur === 'hangar' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        this.preview((this.hangarPick + (e.code === 'ArrowRight' ? 1 : this.skins.length - 1)) % this.skins.length);
      }
      if (e.code === 'Escape' && (this.cur === 'hangar' || this.cur === 'settings')) this.back();
    });

    this.buildHangar();
    this.renderSides();
    this.settingsTab('controls');
    this.setSkin(skinIndex);
    window.setInterval(() => this.tickLobby(), 250);
  }

  /** Pixels to shift the 3D view so the subject sits in the space the hangar panels leave free. */
  focusOffset(): { x: number; y: number } {
    if (this.cur !== 'hangar') return { x: 0, y: 0 };
    const W = window.innerWidth, H = window.innerHeight;
    let l = 0, r = W, b = H;
    for (const el of [this.el.hList, this.el.hList.parentElement!.querySelector('.h-info')!]) {
      const rc = el.getBoundingClientRect();
      if (rc.top > H * 0.55) b = Math.min(b, rc.top);
      else if (rc.left + rc.width / 2 < W / 2) l = Math.max(l, rc.right);
      else r = Math.min(r, rc.left);
    }
    return { x: W / 2 - (l + r) / 2, y: H / 2 - b / 2 };
  }

  get current(): Screen {
    return this.cur;
  }

  // ------------------------------------------------------------------ navigation
  show(s: Screen, push = false): void {
    if (push && this.cur !== 'none' && this.cur !== s) this.stack.push(this.cur);
    if (!push) this.stack = [];
    this.cur = s;
    this.root.querySelectorAll<HTMLElement>('[data-scr]').forEach((e) => e.classList.toggle('on', e.dataset.scr === s));
    this.root.classList.toggle('open', s !== 'none');
    if (s === 'hangar') this.preview(this.skinIndex);
    if (s === 'settings') this.settingsTab(this.tab);
    this.hooks.screen(s);
  }

  back(): void {
    const prev = this.stack.pop() ?? 'main';
    if (this.cur === 'hangar' && this.hangarPick !== this.skinIndex) this.hooks.skin(this.skinIndex); // put the preview back
    this.cur = prev;
    this.root.querySelectorAll<HTMLElement>('[data-scr]').forEach((e) => e.classList.toggle('on', e.dataset.scr === prev));
    this.hooks.screen(prev);
  }

  private act(a: string): void {
    switch (a) {
      case 'quick': case 'create': case 'solo': case 'join': {
        const name = (this.el.name as HTMLInputElement).value.trim();
        localStorage.setItem('mosquito.name', name);
        const code = (this.el.code as HTMLInputElement).value.trim().toUpperCase();
        if (a === 'join' && code.length !== 4) return this.status('Type the 4-letter room code first', true);
        this.hooks.play({ mode: a, code, name, role: this.role, human: this.human });
        return;
      }
      case 'hangar': return this.show('hangar', true);
      case 'settings': return this.show('settings', true);
      case 'controls': this.tab = 'keys'; return this.show('settings', true);
      case 'back': return this.back();
      case 'pick':
        if (!this.isUnlocked(this.hangarPick)) return;
        this.setSkin(this.hangarPick);
        this.hooks.choose(this.hangarPick);
        return this.back();
      case 'reset': resetSettings(); return this.settingsTab(this.tab);
      case 'fly': return this.hooks.fly();
      case 'ready':
        this.amReady = !this.amReady;
        this.hooks.ready(this.amReady);
        return this.renderLobby();
      case 'start': return this.hooks.start();
      case 'leave': return this.hooks.leave();
      case 'copy': {
        const code = this.lobbyInfo ? this.el.lCode.textContent ?? '' : '';
        void navigator.clipboard?.writeText(code).then(() => {
          this.el.copyBtn.textContent = 'Copied';
          window.setTimeout(() => (this.el.copyBtn.textContent = 'Copy code'), 1400);
        });
        return;
      }
    }
  }

  // ------------------------------------------------------------------ sides
  private pickSide(role: Role, h: number): void {
    // in a room, a person someone else plays can't be taken
    const taken = this.lobbyInfo?.players.find((p) => p.role === 'human' && p.h === h && p.id !== this.myId);
    if (role === 'human' && taken && this.cur === 'lobby') return;
    this.role = role;
    if (role === 'human') this.human = h;
    localStorage.setItem('mosquito.role', role);
    localStorage.setItem('mosquito.human', String(this.human));
    this.renderSides();
    this.hooks.side(role, this.human);
  }

  /** The "play as" picker on the title and in the lobby. */
  private renderSides(): void {
    const info = this.lobbyInfo;
    const html = (inLobby: boolean) => {
      const takenBy = (h: number) => (inLobby ? info?.players.find((p) => p.role === 'human' && p.h === h && p.id !== this.myId)?.name : undefined);
      const people = FAMILY.map((f, i) => {
        const by = takenBy(i);
        const on = this.role === 'human' && this.human === i;
        return `<button class="person${on ? ' on' : ''}${by ? ' taken' : ''}" data-side="human" data-h="${i}" ${by ? 'disabled' : ''} title="${esc(PEOPLE_INFO[f.id]?.where ?? '')}"><b>${esc(f.name)}<small>${by ? `· ${esc(by)}` : `· ${esc(PEOPLE_INFO[f.id]?.where ?? '')}`}</small></b><i>${esc(PEOPLE_INFO[f.id]?.kit ?? '')}</i></button>`;
      }).join('');
      return `<div class="sp-label">Play as</div>
        <div class="sp-roles"><button class="${this.role === 'mosquito' ? 'on' : ''}" data-side="mosquito"><b>Mosquito</b><small>Drink the most blood</small></button><button class="${this.role === 'human' ? 'on' : ''}" data-side="human"><b>Human</b><small>Kill the most mosquitoes</small></button></div>
        ${this.role === 'human' && !inLobby ? `<div class="sp-people">${people}</div>` : ''}`;
    };
    this.root.classList.toggle('role-human', this.role === 'human');
    this.el.sideMain.innerHTML = html(false);
    this.el.sideLobby.innerHTML = html(true);
  }

  status(text: string, bad = false): void {
    this.el.status.textContent = text;
    this.el.status.classList.toggle('bad', bad);
    this.root.querySelectorAll<HTMLButtonElement>('.main .btn').forEach((b) => (b.disabled = !bad && text !== ''));
  }

  /** Signed-in name (locks the name field) and level (unlocks species). */
  setAccount(name: string, level: number): void {
    const input = this.el.name as HTMLInputElement;
    if (name) input.value = name;
    else if (this.accountName) input.value = localStorage.getItem('mosquito.name') ?? '';
    input.readOnly = !!name;
    input.title = name ? 'Your account name' : '';
    this.accountName = name;
    if (level !== this.level) {
      this.level = level;
      this.buildHangar();
      if (this.cur === 'hangar') this.preview(this.hangarPick);
    }
  }

  isUnlocked(i: number): boolean {
    return (this.skins[i]?.unlock ?? 0) <= this.level;
  }

  // ------------------------------------------------------------------ species
  setThumbs(urls: string[]): void {
    this.thumbs = urls;
    this.buildHangar();
    this.setSkin(this.skinIndex);
  }

  setSkin(i: number): void {
    this.skinIndex = i;
    const s = this.skins[i];
    this.el.chipName.textContent = s.name;
    (this.el.chipImg as HTMLImageElement).src = this.thumbs[i] ?? '';
    this.el.chipImg.style.visibility = this.thumbs[i] ? 'visible' : 'hidden';
  }

  private buildHangar(): void {
    this.el.hList.innerHTML = this.skins
      .map((s, i) => `<button class="h-item${this.isUnlocked(i) ? '' : ' locked'}" data-skin="${i}"${this.isUnlocked(i) ? '' : ` data-lock="Lv ${s.unlock}"`}>${this.thumbs[i] ? `<img src="${this.thumbs[i]}" alt="">` : `<i style="background:linear-gradient(135deg, ${s.paint.base}, ${s.paint.scale})"></i>`}<span><b>${esc(s.name)}</b><small>${esc(s.species)}</small></span></button>`)
      .join('');
  }

  private preview(i: number): void {
    this.hangarPick = i;
    const s = this.skins[i];
    const info = SPECIES_INFO[s.id];
    this.el.hName.textContent = s.name;
    this.el.hLatin.textContent = s.species;
    this.el.hBlurb.textContent = info?.blurb ?? '';
    this.el.hFacts.innerHTML = (info?.facts ?? []).map(([a, b]) => `<div><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
    this.el.hList.querySelectorAll<HTMLElement>('.h-item').forEach((e) => {
      e.classList.toggle('on', Number(e.dataset.skin) === i);
      e.classList.toggle('current', Number(e.dataset.skin) === this.skinIndex);
      if (Number(e.dataset.skin) === i) e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    const pick = this.el.hList.closest('.hangar')!.querySelector('[data-act=pick]') as HTMLButtonElement;
    const open = this.isUnlocked(i);
    pick.disabled = !open;
    pick.textContent = !open ? `Unlocks at level ${s.unlock}` : i === this.skinIndex ? 'Keep this species' : `Fly as ${s.name}`;
    this.hooks.skin(i);
  }

  // ------------------------------------------------------------------ settings
  private tab = 'controls';
  private settingsTab(tab: string): void {
    this.tab = tab;
    this.el.sTabs.querySelectorAll<HTMLElement>('button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    const slider = (key: keyof Settings, label: string, min: number, max: number, step: number, fmt: (v: number) => string) =>
      `<label class="s-row"><span>${label}</span><input type="range" data-set="${key}" min="${min}" max="${max}" step="${step}" value="${settings[key]}"><output>${fmt(settings[key] as number)}</output></label>`;
    const toggle = (key: keyof Settings, label: string, hint = '') =>
      `<label class="s-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" class="switch" data-set="${key}" ${settings[key] ? 'checked' : ''}></label>`;
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    const fmts: Partial<Record<keyof Settings, (v: number) => string>> = {
      sensitivity: (v) => `${v.toFixed(2)}×`, fov: (v) => `${v}°`, master: pct, wings: pct, effects: pct, others: pct,
    };
    let html = '';
    if (tab === 'controls') {
      html = slider('sensitivity', 'Mouse sensitivity', 0.2, 3, 0.05, fmts.sensitivity!) + toggle('invertY', 'Invert mouse Y') + slider('fov', 'Field of view', 55, 95, 1, fmts.fov!) + toggle('shake', 'Camera shake', 'On bumps and near misses');
    } else if (tab === 'audio') {
      html = slider('master', 'Master volume', 0, 1, 0.01, pct) + slider('wings', 'Your wings', 0, 1, 0.01, pct) + slider('effects', 'Slaps, rackets and the house', 0, 1, 0.01, pct) + slider('others', 'Other mosquitoes', 0, 1, 0.01, pct);
    } else if (tab === 'graphics') {
      const q = (v: Quality, label: string, hint: string) => `<button class="seg${settings.quality === v ? ' on' : ''}" data-q="${v}"><b>${label}</b><small>${hint}</small></button>`;
      html = `<div class="s-row col"><span>Quality</span><div class="segs">${q('low', 'Low', 'No post effects')}${q('high', 'High', 'Shadows, AO, depth of field')}${q('ultra', 'Ultra', 'Full resolution, best AO')}</div></div>` +
        toggle('dof', 'Depth of field', 'Macro-lens blur around the mosquito');
    } else if (tab === 'interface') {
      html = toggle('nameTags', 'Name tags over other players') + toggle('minimap', 'Minimap') + toggle('showFps', 'Frame rate counter');
    } else {
      const list = (rows: [string, string][]) => rows.map(([a, b]) => `<div><span class="kk">${a}</span><span>${b}</span></div>`).join('');
      html = `<div class="keys-list"><div class="kl-title">As a mosquito</div>${list(CONTROLS)}<div class="kl-title">As a human</div>${list(HUMAN_CONTROLS)}</div>`;
    }
    this.el.sBody.innerHTML = html;
    this.el.sBody.querySelectorAll<HTMLInputElement>('[data-set]').forEach((inp) => {
      const key = inp.dataset.set as keyof Settings;
      inp.addEventListener('input', () => {
        if (inp.type === 'checkbox') setSetting(key, inp.checked as never);
        else {
          const v = Number(inp.value);
          setSetting(key, v as never);
          inp.nextElementSibling!.textContent = (fmts[key] ?? String)(v as never);
        }
      });
    });
    this.el.sBody.querySelectorAll<HTMLElement>('[data-q]').forEach((b) =>
      b.addEventListener('click', () => {
        setSetting('quality', b.dataset.q as Quality);
        this.settingsTab('graphics');
      }),
    );
  }

  // ------------------------------------------------------------------ lobby
  setLobby(info: LobbyInfo, myId: string, code: string): void {
    this.lobbyInfo = info;
    this.myId = myId;
    this.el.lCode.textContent = code;
    const me = info.players.find((p) => p.id === myId);
    this.amReady = !!me?.ready;
    this.renderLobby();
  }

  private lobbyAt = 0;
  private renderLobby(): void {
    const info = this.lobbyInfo;
    if (!info) return;
    this.lobbyAt = performance.now();
    this.el.lKind.textContent = info.quick ? 'Quick match · 16 mosquitoes vs the family' : 'Private room · share the code';
    const me = info.players.find((p) => p.id === this.myId);
    if (me && (me.role !== this.role || (me.role === 'human' && me.h !== this.human))) {
      // the room put me somewhere else (the person I wanted was taken)
      this.role = me.role;
      if (me.role === 'human') this.human = me.h;
    }
    this.renderSides();
    this.el.lPeople.innerHTML = FAMILY.map((f, i) => {
      const p = info.players.find((x) => x.role === 'human' && x.h === i);
      // a free person can be taken by clicking them
      const free = !p || p.id === this.myId;
      return `<button class="l-person${p ? ' played' : ''}${p?.id === this.myId ? ' me' : ''}${p?.ready ? ' ready' : ''}" ${free ? `data-side="human" data-h="${i}"` : 'disabled'} title="${esc(PEOPLE_INFO[f.id]?.kit ?? '')}"><b>${esc(f.name)}</b><small>${p ? esc(p.name) + (p.id === info.host ? ' · HOST' : '') : free ? 'AI · click to play' : 'AI'}</small>${p ? `<u>${p.ready ? 'Ready' : 'Not ready'}</u>` : `<i>${esc(PEOPLE_INFO[f.id]?.kit ?? '')}</i>`}</button>`;
    }).join('');
    const mosq = info.players.filter((p) => p.role !== 'human');
    this.el.lMosqTitle.textContent = `Mosquitoes · ${mosq.length} ${mosq.length === 1 ? 'player' : 'players'} + ${info.bots} bots`;
    const slots: string[] = [];
    for (let i = 0; i < Math.max(4, Math.min(16, mosq.length + 1)); i++) {
      const p = mosq[i];
      if (!p) {
        slots.push(`<div class="l-slot empty"><i></i><span>${info.bots} empty slots fly as bots</span></div>`);
        break;
      }
      const s = this.skins[p.skin % this.skins.length];
      const img = this.thumbs[p.skin % this.skins.length];
      slots.push(`<div class="l-slot${p.id === this.myId ? ' me' : ''}${p.ready ? ' ready' : ''}">
        ${img ? `<img src="${img}" alt="">` : `<i style="background:linear-gradient(135deg, ${s.paint.base}, ${s.paint.scale})"></i>`}
        <span><b>${esc(p.name)}${p.id === info.host ? '<em title="Host">HOST</em>' : ''}</b><small>${esc(s.name)}</small></span>
        <u>${p.ready ? 'Ready' : 'Not ready'}</u></div>`);
    }
    this.el.lPlayers.innerHTML = slots.join('');
    this.el.readyBtn.textContent = this.amReady ? 'Not ready' : 'Ready';
    this.el.readyBtn.classList.toggle('primary', !this.amReady);
    this.el.startBtn.style.display = info.host === this.myId && (info.phase === 'lobby' || info.phase === 'countdown') ? '' : 'none';
    (this.el.readyBtn as HTMLButtonElement).disabled = info.phase === 'dawn' || info.phase === 'night';
    this.tickLobby();
  }

  private tickLobby(): void {
    const info = this.lobbyInfo;
    if (!info || this.cur !== 'lobby') return;
    const left = info.endsIn === null ? null : Math.max(0, Math.ceil(info.endsIn - (performance.now() - this.lobbyAt) / 1000));
    const n = info.players.length;
    const ready = info.players.filter((p) => p.ready).length;
    let text = '';
    if (info.phase === 'countdown') text = `<b class="count">${left}</b> Night falls in ${left} s`;
    else if (info.phase === 'dawn') text = `The last night is ending · back in ${left} s`;
    else if (info.phase === 'night') text = 'A night is underway: you can fly in now';
    else if (info.quick) text = n < 2 ? 'Press Ready to start now: bots fill every empty slot' : `${ready} of ${n} ready`;
    else text = info.host === this.myId ? `${ready} of ${n} ready · start when you like` : `${ready} of ${n} ready · waiting for the host`;
    this.el.lStatus.innerHTML = text;
    this.el.lStatus.classList.toggle('counting', info.phase === 'countdown');
  }

  // ------------------------------------------------------------------ ready / pause
  setReadyScreen(opts: { online: boolean; code: string; resume: boolean }): void {
    this.el.rTitle.textContent = opts.resume ? 'BACK TO THE NIGHT' : 'NIGHT FALLS';
    const asHuman = this.role === 'human';
    const who = FAMILY[this.human]?.name ?? '';
    this.el.rSub.innerHTML = (opts.online ? `Room <b>${esc(opts.code)}</b> · ` : 'Solo night · ') + (asHuman ? `you are <b>${esc(who)}</b> · 16 mosquitoes are coming` : 'the family is going to bed');
    this.el.flyBtn.textContent = `${TOUCH ? 'Tap' : 'Click'} to ${opts.resume ? 'resume' : asHuman ? 'play' : 'fly'}`;
    const humanTips = [
      'Listen: the whine gets louder as one comes close.',
      'Hold Shift to squint. The crosshair turns red on a mosquito in reach.',
      'Something biting you? Q slaps the spot.',
      'Lights help you see them. E switches the nearest lamp.',
      'They bank blood at the bucket in the bathroom: wait for them there.',
    ];
    if (asHuman) {
      this.el.rTip.textContent = `Tip · ${humanTips[this.tick++ % humanTips.length]}`;
      return;
    }
    const tips = [
      'Bare skin only: clothes are too thick to bite through.',
      'Sleeping people notice less. Grandpa is a heavy sleeper.',
      'Q folds your wings: silent, but you fall.',
      'Bank blood at the bucket in the bathroom before you get swatted.',
      'Watch the SWAT! warning and fly sideways, not away.',
      'Lights make you easier to see. Dark corners are safer.',
    ];
    this.el.rTip.textContent = `Tip · ${tips[this.tick++ % tips.length]}`;
  }

  setPause(opts: { online: boolean; code: string }): void {
    this.el.pSub.innerHTML = opts.online ? `Room <b>${esc(opts.code)}</b> · the night goes on without you` : 'Solo night · time is stopped';
    this.el.leaveBtn.textContent = opts.online ? 'Leave room' : 'Quit to title';
  }
}

/** Live settings for other modules (audio, renderer) with the menu as editor. */
export { onSettings, settings };
