import './hud.css';
import type { MosquitoController } from '../player/MosquitoController';
import type { MosquitoSkin } from '../player/MosquitoModel';
import { CFG } from '../config';
import { keyName } from '../core/device';
import { medalsFor } from './medals';
import { BLOOD_CAPACITY } from '../player/MosquitoController';

/** Everything the HUD shows about the night beyond the mosquito itself. */
export interface HudFrame {
  room: string;
  /** Seconds since the night started. */
  night: number;
  nightLength: number;
  banked: number;
  /** Nearest person: name, state label, awareness 0..100, distance cm. */
  threat: { name: string; state: string; awareness: number; dist: number } | null;
  /** 0..1 windup of an attack aimed at us (0 = none). */
  swat: number;
  swatBy: string;
  /** Prompt text for what we're perched on (built by the game). */
  context: string;
  /** Screen position of the nest marker (null = hidden). */
  nest: { x: number; y: number; dist: number; onScreen: boolean; angle: number } | null;
  banking: boolean;
  /** Insecticide taken in 0..1. */
  tox: number;
  /** Event chips under the clock (power cut, dawn rush, sweet blood). */
  events: { text: string; tone: 'warn' | 'good' | 'info' }[];
}


export interface ScoreRow {
  id: string;
  name: string;
  banked: number;
  carried: number;
  deaths: number;
  bites: number;
  alive: boolean;
  bot?: boolean | 1;
}

/** One of the people on the scoreboard / at dawn. */
export interface PersonScore {
  id: string;
  /** Player name ('' = the house's own AI). */
  name: string;
  character: string;
  kills: number;
  bitten?: number;
}

/** What the HUD shows while playing one of the family. */
export interface HumanFrame {
  character: string;
  kills: number;
  rank: string;
  night: number;
  nightLength: number;
  room: string;
  /** A mosquito under the crosshair, within reach. */
  locked: boolean;
  /** Something is biting me: where ("left forearm"), and is it drinking. */
  itch: { where: string; drinking: boolean } | null;
  /** Key hints for what I can do here. */
  hints: string;
  events: { text: string; tone: string }[];
}

export interface NightStats {
  banked: number;
  drunk: number;
  bites: number;
  deaths: number;
  closest: number;
  favourite: string;
}

const k = (label: string) => `<span class="key">${keyName(label)}</span>`;

/** Turns a mesh name like "Wall_Back_L" or "BedFrame" into "Wall" / "Bed Frame". */
export function prettySurface(name: string): string {
  const base = name.split('_')[0] || 'Surface';
  return base.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
}

export class Hud {
  readonly root: HTMLDivElement;
  private el: Record<string, HTMLElement> = {};
  private toastTimer = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private playing = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud hidden';
    this.root.innerHTML = `
      <div class="crosshair" data-el="cross"></div>
      <div class="itch" data-el="itch"><b>SOMETHING'S BITING YOU</b><span data-el="itchWhere"></span></div>
      <div class="h-panel panel" data-el="hPanel">
        <div class="label">YOU ARE</div>
        <div class="h-who" data-el="hWho"></div>
        <div class="h-kills"><span data-el="hKills">0</span><small>mosquitoes killed</small></div>
        <div class="sub rank" data-el="hRank"></div>
      </div>
      <div class="h-keys panel" data-el="hKeys"></div>
      <svg class="probe-ring" data-el="ring" viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" class="track"/><circle cx="32" cy="32" r="26" class="fill" data-el="ringFill"/></svg>
      <div class="prompt" data-el="prompt"></div>
      <div class="swat" data-el="swat"><b>SWAT!</b><span data-el="swatBy"></span></div>
      <div class="vignette-danger" data-el="danger"></div>
      <div class="threat panel" data-el="threat">
        <div class="t-head"><span class="t-name" data-el="tName"></span><span class="t-state" data-el="tState"></span></div>
        <div class="t-bar"><i data-el="tBar"></i><s style="left:35%"></s><s style="left:70%"></s></div>
        <div class="t-sub" data-el="tSub"></div>
      </div>
      <div class="nest-marker" data-el="nest"><div class="pin"><svg viewBox="0 0 20 26"><path d="M10 1 C14 8 18 12 18 17 A8 8 0 0 1 2 17 C2 12 6 8 10 1Z"/></svg></div><span data-el="nestDist"></span></div>
      <div class="feed" data-el="feed"></div>
      <div class="death" data-el="death"><div class="d-title" data-el="deathTitle">SQUASHED</div><div class="d-sub" data-el="deathSub"></div><div class="d-count" data-el="deathCount"></div></div>
      <div class="toast panel" data-el="toast"></div>

      <div class="blood panel">
        <svg viewBox="0 0 30 58">
          <defs>
            <clipPath id="abd"><path d="M15 2 C25 6 28 20 27 34 C26 47 21 56 15 56 C9 56 4 47 3 34 C2 20 5 6 15 2Z"/></clipPath>
            <linearGradient id="bl" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stop-color="#ff4d64"/><stop offset="1" stop-color="#7a0b1c"/>
            </linearGradient>
          </defs>
          <path d="M15 2 C25 6 28 20 27 34 C26 47 21 56 15 56 C9 56 4 47 3 34 C2 20 5 6 15 2Z" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.35)" stroke-width="1.2"/>
          <g clip-path="url(#abd)"><rect data-el="bloodFill" x="0" y="58" width="30" height="58" fill="url(#bl)"/></g>
          ${[14, 22, 30, 38, 46].map((y) => `<line x1="3" x2="27" y1="${y}" y2="${y}" stroke="rgba(0,0,0,0.25)" stroke-width="1"/>`).join('')}
        </svg>
        <div>
          <div class="label">BLOOD CARRIED</div>
          <div class="value"><span data-el="blood">0.0</span><small>µL</small></div>
          <div class="sub">Banked: <b data-el="banked">0.0</b> µL</div>
          <div class="sub rank" data-el="rank"></div>
        </div>
      </div>

      <div class="clock panel">
        <div class="label">NIGHT</div>
        <div class="value" data-el="clock">23:00</div>
        <div class="night-bar"><i data-el="nightBar"></i></div>
        <div class="fps" data-el="fpsWrap"><span data-el="roomTag"></span> · <span data-el="fps"></span></div>
        <div class="events" data-el="events"></div>
      </div>

      <div class="status panel">
        <div class="species" data-el="species"></div>
        <div class="latin" data-el="latin"></div>
        <div class="row">
          <span class="chip flying" data-el="state">FLYING</span>
          <span class="speed"><b data-el="speed">0</b> cm/s</span>
        </div>
        <div class="cap">WING STAMINA</div>
        <div class="bar" data-el="staminaBar"><i data-el="stamina"></i></div>
        <div class="tox" data-el="toxWrap"><div class="cap">FUMES</div><div class="bar tox-bar"><i data-el="tox"></i></div></div>
        <div class="cap" style="margin-top:10px">LOCATION</div>
        <div class="where" data-el="surface">—</div>
      </div>

      <div class="controls panel hidden" data-el="controls">
        <span>Fly</span><span class="keys">${k('W')}${k('A')}${k('S')}${k('D')}</span>
        <span>Up / Down</span><span class="keys">${k('Space')}${k('C')}</span>
        <span>Burst</span><span class="keys">${k('Shift')}</span>
        <span>Silent glide</span><span class="keys">${k('Q')}</span>
        <span>Land / Take off</span><span class="keys">${k('F')}</span>
        <span>Bite (hold)</span><span class="keys">${k('E')}</span>
        <span>Change species</span><span class="keys">${k('K')}</span>
        <span>Graphics quality</span><span class="keys">${k('P')}</span>
        <span>Hide help</span><span class="keys">${k('H')}</span>
      </div>
    `;
    parent.appendChild(this.root);
    this.root.querySelectorAll<HTMLElement>('[data-el]').forEach((e) => (this.el[e.dataset.el!] = e));

    // scoreboard (hold Tab)
    this.scores = document.createElement('div');
    this.scores.className = 'scores panel';
    parent.appendChild(this.scores);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Tab' && this.playing) {
        e.preventDefault();
        this.scores.classList.add('show');
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Tab') this.scores.classList.remove('show');
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyH') this.el.controls.classList.toggle('hidden');
    });
  }

  private feedItems: { el: HTMLElement; t: number }[] = [];
  /** Kill feed / event line. */
  feed(text: string, tone: 'info' | 'warn' | 'kill' | 'good' = 'info'): void {
    const el = document.createElement('div');
    el.className = `item ${tone}`;
    el.textContent = text;
    this.el.feed.prepend(el);
    this.feedItems.unshift({ el, t: 6 });
    while (this.feedItems.length > 5) this.feedItems.pop()!.el.remove();
  }

  showDeath(title: string, sub: string, seconds: number): void {
    this.el.deathTitle.textContent = title;
    this.el.deathSub.textContent = sub;
    this.el.deathCount.textContent = `Respawning in ${Math.ceil(seconds)}`;
    this.el.death.classList.add('show');
  }

  deathCountdown(seconds: number): void {
    this.el.deathCount.textContent = `Respawning in ${Math.ceil(seconds)}`;
  }

  hideDeath(): void {
    this.el.death.classList.remove('show');
  }

  private results: HTMLDivElement | null = null;
  private nextTimer = 0;
  hideResults(): void {
    this.results?.remove();
    this.results = null;
    window.clearInterval(this.nextTimer);
    this.root.classList.toggle('hidden', !this.playing);
  }

  showResults(st: NightStats, onReplay: () => void, board: ScoreRow[] = [], myId = '', nextIn: number | null = null, people: PersonScore[] = [], asHuman = false): void {
    this.hideResults();
    const r = document.createElement('div');
    this.results = r;
    r.className = 'overlay results';
    const row = (label: string, v: string) => `<div class="r-row"><span>${label}</span><b>${v}</b></div>`;
    const place = Math.max(0, board.findIndex((b) => b.id === myId));
    const medals = asHuman ? [] : medalsFor(st, place, board.length);
    const fam = [...people].sort((a, b) => b.kills - a.kills || (a.bitten ?? 0) - (b.bitten ?? 0));
    const me = fam.find((p) => p.id && p.id === myId);
    const bloodWin = board[0], killWin = fam[0];
    const who = (n: string, bot?: unknown) => `${escapeHtml(n)}${bot ? ' <em class="bot">BOT</em>' : ''}`;
    const medal = (i: number) => ['🥇', '🥈', '🥉'][i] ?? String(i + 1);
    r.innerHTML = `
      <div class="inner">
        <div class="dawn">05:00 · DAWN</div>
        <div class="wordmark small">NIGHT OVER</div>
        ${asHuman && me ? `<div class="r-score r-kills"><span>${me.kills}</span><small>mosquitoes killed as ${escapeHtml(me.character)}</small></div>
        <div class="r-grid">${row('Place in the family', `${fam.indexOf(me) + 1} of ${fam.length}`)}${row('Times you were bitten', String(me.bitten ?? 0))}</div>`
        : `<div class="r-score"><span>${st.banked.toFixed(1)}</span><small>µL banked</small></div>
        <div class="r-grid">
          ${row('Blood drunk', st.drunk.toFixed(1) + ' µL')}
          ${row('Bites', String(st.bites))}
          ${row('Times squashed', String(st.deaths))}
          ${row('Closest escape', st.closest < 99 ? st.closest.toFixed(1) + ' cm' : '—')}
          ${row('Favourite victim', st.favourite || '—')}
        </div>`}
        ${medals.length ? `<div class="r-medals">${medals.map((m) => `<div class="medal"><i>${m.icon}</i><b>${m.name}</b><small>${m.why}</small></div>`).join('')}</div>` : ''}
        ${bloodWin || killWin ? `<div class="r-winners">
          ${bloodWin ? (bloodWin.banked > 0 ? `<div class="r-win w-blood"><small>Most blood · mosquito winner</small><b>${who(bloodWin.name, bloodWin.bot)}</b><span>${bloodWin.banked.toFixed(1)} µL</span></div>` : `<div class="r-win w-blood"><small>Most blood · mosquito winner</small><b>Nobody</b><span>No blood banked</span></div>`) : ''}
          ${killWin ? `<div class="r-win w-kills"><small>Most kills · human winner</small><b>${escapeHtml(killWin.character)}${killWin.name ? ` <em>${escapeHtml(killWin.name)}</em>` : ' <em class="bot">AI</em>'}</b><span>${killWin.kills} kills</span></div>` : ''}
        </div>` : ''}
        <div class="r-boards">
          ${board.length ? `<div class="r-board"><div class="r-bt">Mosquitoes</div>${board.slice(0, 6).map((b, i) => `<div class="r-place${b.id === myId ? ' me' : ''}"><span>${medal(i)}</span><span>${who(b.name, b.bot)}</span><b>${b.banked.toFixed(1)} µL</b></div>`).join('')}${board.length > 6 && place >= 6 ? `<div class="r-place me"><span>${place + 1}</span><span>${who(board[place].name)}</span><b>${board[place].banked.toFixed(1)} µL</b></div>` : ''}</div>` : ''}
          ${fam.length ? `<div class="r-board"><div class="r-bt">The family</div>${fam.map((p, i) => `<div class="r-place${p.id && p.id === myId ? ' me' : ''}"><span>${medal(i)}</span><span>${escapeHtml(p.character)} <em${p.name ? '' : ' class="bot"'}>${p.name ? escapeHtml(p.name) : 'AI'}</em></span><b class="k">${p.kills} kills</b></div>`).join('')}</div>` : ''}
        </div>
        ${nextIn !== null ? `<div class="r-next" data-el="next">Back to the lobby in ${nextIn}s</div><div><span class="cta ghost" data-el="again">Leave room</span></div>` : `<div><span class="cta" data-el="again">Fly another night</span></div>`}
      </div>`;
    document.body.appendChild(r);
    this.root.classList.add('hidden');
    r.querySelector('.cta')!.addEventListener('click', onReplay);
    if (nextIn !== null) {
      let left = nextIn;
      const el = r.querySelector('.r-next')!;
      this.nextTimer = window.setInterval(() => {
        left = Math.max(0, left - 1);
        el.textContent = left > 0 ? `Back to the lobby in ${left}s` : 'Back to the lobby…';
      }, 1000);
    }
  }

  /** Mosquito HUD or the person's HUD. */
  setRole(role: 'mosquito' | 'human'): void {
    this.root.classList.toggle('as-human', role === 'human');
    this.scoreSig = '';
  }

  /** The HUD while playing one of the family. */
  updateHuman(dt: number, f: HumanFrame): void {
    this.tickClock(dt, f.night, f.nightLength);
    this.el.roomTag.textContent = this.el.roomTag.textContent || '';
    this.el.hWho.textContent = f.character;
    this.el.hKills.textContent = String(f.kills);
    this.el.hRank.textContent = f.rank;
    this.el.cross.classList.toggle('locked', f.locked);
    this.el.cross.classList.remove('can-land', 'perched');
    this.el.itch.classList.toggle('show', !!f.itch);
    if (f.itch) {
      this.el.itch.classList.toggle('drinking', f.itch.drinking);
      this.el.itchWhere.innerHTML = `On your ${escapeHtml(f.itch.where)} · ${k('Q')} slap it`;
    }
    if (this.el.hKeys.dataset.v !== f.hints) {
      this.el.hKeys.innerHTML = f.hints;
      this.el.hKeys.dataset.v = f.hints;
    }
    this.el.prompt.classList.remove('show');
    this.el.swat.classList.remove('show');
    this.el.danger.style.opacity = '0';
    this.el.threat.classList.remove('show');
    this.el.nest.classList.remove('show');
    this.el.ring.classList.remove('show');
    this.root.style.setProperty('--tox', '0');
    const ev = f.events.map((e) => `<span class="ev ${e.tone}">${e.text}</span>`).join('');
    if (this.el.events.dataset.v !== ev) {
      this.el.events.innerHTML = ev;
      this.el.events.dataset.v = ev;
      this.el.feed.style.top = `${Math.round(this.el.clock.closest('.clock')!.getBoundingClientRect().bottom + 10)}px`;
    }
    this.ageFeed(dt);
  }

  private tickClock(dt: number, night: number, length: number): void {
    this.fpsAcc += dt;
    this.fpsFrames++;
    if (this.fpsAcc > 0.5) {
      this.el.fps.textContent = `${Math.round(this.fpsFrames / this.fpsAcc)} FPS`;
      this.fpsAcc = 0;
      this.fpsFrames = 0;
    }
    const mins = 23 * 60 + Math.floor((night / length) * 360);
    this.el.nightBar.style.width = `${Math.min(100, (night / length) * 100).toFixed(2)}%`;
    this.el.clock.textContent = `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  }

  private ageFeed(dt: number): void {
    for (const it of this.feedItems) {
      it.t -= dt;
      if (it.t < 1) it.el.style.opacity = String(Math.max(0, it.t));
    }
    while (this.feedItems.length && this.feedItems[this.feedItems.length - 1].t <= 0) this.feedItems.pop()!.el.remove();
  }

  /** Empty the kill feed (leaving a night). */
  clearFeed(): void {
    for (const it of this.feedItems) it.el.remove();
    this.feedItems.length = 0;
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    this.root.classList.toggle('hidden', !playing);
    if (!playing) this.scores.classList.remove('show');
  }

  /** "Room ABCD" / "Solo" under the clock. */
  setRoom(code: string): void {
    this.el.roomTag.textContent = code ? `Room ${code}` : 'Solo';
  }

  /** Small extras from settings. */
  setOptions(o: { showFps: boolean; minimap: boolean }): void {
    this.el.fpsWrap.style.display = o.showFps ? '' : 'none';
    this.root.classList.toggle('has-map', o.minimap);
  }

  private scores!: HTMLDivElement;
  private scoreSig = '';
  /** Scoreboard rows + my rank in the blood panel. */
  setScores(rows: ScoreRow[], myId: string, people: PersonScore[] = []): void {
    const sorted = [...rows].sort((a, b) => b.banked - a.banked);
    const rank = sorted.findIndex((r) => r.id === myId) + 1;
    this.el.rank.textContent = sorted.length > 1 && rank ? `Rank ${rank} of ${sorted.length}` : '';
    const fam = [...people].sort((a, b) => b.kills - a.kills);
    const sig = sorted.map((r) => `${r.id}:${r.banked.toFixed(1)}:${r.carried.toFixed(1)}:${r.deaths}:${r.alive}`).join('|') + fam.map((p) => `${p.id}:${p.kills}`).join('|');
    if (sig === this.scoreSig) return;
    this.scoreSig = sig;
    const tag = (bot: unknown) => (bot ? '<em class="bot">BOT</em>' : '');
    this.scores.innerHTML = `<div class="s-cols"><div class="s-side">
      <div class="s-title">Mosquitoes · most blood wins</div>
      <div class="s-head"><span>#</span><span>Mosquito</span><span>Banked</span><span>Carrying</span><span>Bites</span><span>Deaths</span></div>` +
      sorted.map((r, i) => `<div class="s-row${r.id === myId ? ' me' : ''}${r.alive ? '' : ' dead'}"><span>${i + 1}</span><span>${escapeHtml(r.name)}${tag(r.bot)}</span><span>${r.banked.toFixed(1)} µL</span><span>${r.carried.toFixed(1)} µL</span><span>${r.bites}</span><span>${r.deaths}</span></div>`).join('') +
      `</div><div class="s-side fam">
      <div class="s-title">The family · most kills wins</div>
      <div class="s-head"><span>#</span><span>Person</span><span>Kills</span></div>` +
      fam.map((p, i) => `<div class="s-row${p.id && p.id === myId ? ' me' : ''}"><span>${i + 1}</span><span>${escapeHtml(p.character)}<small>${p.name ? escapeHtml(p.name) : 'AI'}</small></span><span>${p.kills}</span></div>`).join('') +
      '</div></div>';
  }

  setSkin(skin: MosquitoSkin): void {
    this.el.species.textContent = skin.name;
    this.el.latin.textContent = skin.species;
  }

  toast(text: string, ms = 1600): void {
    this.el.toast.textContent = text;
    this.el.toast.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.el.toast.classList.remove('show'), ms);
  }

  update(dt: number, m: MosquitoController, f: HudFrame): void {
    const carried = m.carried;
    const banked = f.banked;
    const room = f.room;
    // fps, and the 6-hour night running in f.nightLength seconds
    this.tickClock(dt, f.night, f.nightLength);

    const perched = m.state === 'perched';
    this.el.cross.classList.toggle('can-land', !!m.landTarget && m.state === 'flying');
    this.el.cross.classList.toggle('perched', perched);

    let prompt = '';
    if (!m.alive) prompt = '';
    else if (m.state === 'flying' && m.landTarget) prompt = `${k('F')} Land on ${m.landTarget.human ? f.context : prettySurface(m.landTarget.surface)}`;
    else if (perched && f.context) prompt = f.context;
    else if (perched) prompt = `${k('F')} Take off`;
    if (this.el.prompt.dataset.p !== prompt) {
      this.el.prompt.innerHTML = prompt;
      this.el.prompt.dataset.p = prompt;
    }
    this.el.prompt.classList.toggle('show', prompt !== '');

    const state = m.state === 'flying' ? (m.gliding ? 'gliding' : m.boosting ? 'boost' : 'flying') : m.state;
    if (this.el.state.dataset.s !== state) {
      this.el.state.dataset.s = state;
      this.el.state.className = `chip ${state}`;
      this.el.state.textContent = state.toUpperCase();
    }
    this.el.speed.textContent = String(Math.round(perched ? 0 : m.speed));
    const st = m.stamina / CFG.mosquito.staminaMax;
    this.el.stamina.style.width = `${(st * 100).toFixed(1)}%`;
    this.el.staminaBar.classList.toggle('low', st < 0.25);
    this.el.surface.textContent = perched && m.attach ? `${room} · on ${m.attach.human.spec.name}` : perched ? `${room} · on the ${prettySurface(m.perchSurface).split(' ').map((w) => (/^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase())).join(' ')}` : room;

    // probing / drinking ring around the crosshair
    const ring = m.feeding !== 'none';
    this.el.ring.classList.toggle('show', ring);
    this.el.ring.classList.toggle('suck', m.feeding === 'suck');
    const C = 2 * Math.PI * 26;
    const prog = m.feeding === 'probe' ? m.probeT / 1.2 : carried / BLOOD_CAPACITY;
    this.el.ringFill.setAttribute('stroke-dasharray', `${(prog * C).toFixed(1)} ${C.toFixed(1)}`);

    // poison
    this.el.toxWrap.classList.toggle('show', f.tox > 0.02);
    this.el.tox.style.width = `${(Math.min(1, f.tox) * 100).toFixed(1)}%`;
    this.root.style.setProperty('--tox', f.tox.toFixed(3));
    const ev = f.events.map((e) => `<span class="ev ${e.tone}">${e.text}</span>`).join('');
    if (this.el.events.dataset.v !== ev) {
      this.el.events.innerHTML = ev;
      this.el.events.dataset.v = ev;
      // keep the kill feed just under the clock, however tall it grew
      this.el.feed.style.top = `${Math.round(this.el.clock.closest('.clock')!.getBoundingClientRect().bottom + 10)}px`;
    }

    // danger
    const swat = f.swat > 0;
    this.el.swat.classList.toggle('show', swat);
    this.el.danger.style.opacity = String(swat ? 0.35 + f.swat * 0.65 : 0);
    if (swat) this.el.swatBy.textContent = f.swatBy;

    // nearest person
    const t = f.threat;
    this.el.threat.classList.toggle('show', !!t);
    if (t) {
      this.el.tName.textContent = t.name;
      this.el.tState.textContent = t.state;
      this.el.tState.dataset.s = t.state.toLowerCase().replace(/[^a-z]/g, '');
      this.el.tBar.style.width = `${t.awareness.toFixed(1)}%`;
      this.el.tBar.className = t.awareness >= 70 ? 'hot' : t.awareness >= 35 ? 'warm' : '';
      this.el.tSub.textContent = t.dist < 100 ? `${Math.round(t.dist)} cm away` : `${(t.dist / 100).toFixed(1)} m away`;
    }

    // nest waypoint
    const n = f.nest;
    this.el.nest.classList.toggle('show', !!n);
    if (n) {
      this.el.nest.style.transform = `translate(${n.x.toFixed(0)}px, ${n.y.toFixed(0)}px)`;
      this.el.nest.classList.toggle('edge', !n.onScreen);
      this.el.nestDist.textContent = f.banking ? 'Banking…' : n.dist < 100 ? `${Math.round(n.dist)} cm` : `${(n.dist / 100).toFixed(1)} m`;
    }

    this.ageFeed(dt);

    this.el.blood.textContent = carried.toFixed(1);
    this.el.banked.textContent = banked.toFixed(1);
    const fill = Math.min(1, carried / BLOOD_CAPACITY);
    this.el.bloodFill.setAttribute('y', String(58 - fill * 56));
  }
}

function escapeHtml(t: string): string {
  return t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
