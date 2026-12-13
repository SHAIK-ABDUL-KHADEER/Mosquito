import './touch.css';
import type { Input } from '../core/Input';
import type { MosquitoController } from '../player/MosquitoController';
import { CFG } from '../config';

/**
 * Phone controls, laid out for two thumbs in landscape:
 * - left half: a floating stick that appears under the thumb (fly / walk)
 * - right half: drag anywhere to look
 * - right edge: Bite, Land / Take off, Up, Down, Boost, Glide; Pause and
 *   Scores at the top
 * Everything feeds the same Input the keyboard does.
 */
/** Keep getting a finger's moves even if it slides off the element (never fatal). */
function capture(el: HTMLElement, id: number) {
  try {
    el.setPointerCapture(id);
  } catch {
    /* pointer already gone */
  }
}

export class TouchControls {
  readonly root: HTMLDivElement;
  private el: Record<string, HTMLElement> = {};
  private stickId = -1;
  private stickOrigin = { x: 0, y: 0 };
  private lookIds = new Map<number, { x: number; y: number }>();

  constructor(parent: HTMLElement, private input: Input, onPause: () => void) {
    this.root = document.createElement('div');
    this.root.className = 'touch';
    this.root.innerHTML = `
      <div class="tc-left" data-el="left"><div class="tc-stick" data-el="stick"><i data-el="knob"></i></div><span class="tc-hint" data-el="hint">Fly</span></div>
      <div class="tc-right" data-el="right"></div>
      <div class="tc-rotate"><svg viewBox="0 0 24 24"><path d="M7 2h7a2 2 0 0 1 2 2v7h-2V4H7v16h4v2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm8 11h5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-5v-2h5v-5h-5v-2Zm-3.5-9.5L13 2v4h-4l1.6-1.6A8 8 0 0 0 4 12H2a10 10 0 0 1 9.5-9.5Z"/></svg>Turn your phone sideways for the best flight</div>
      <button class="tc-top tc-pause" data-el="pause" aria-label="Pause">II</button>
      <button class="tc-top tc-scores" data-key="Tab" aria-label="Scores">☰</button>
      <div class="tc-pad">
        <button class="tc-btn tc-up" data-key="Space">▲<small>UP</small></button>
        <button class="tc-btn tc-down" data-key="KeyC">▼<small>DOWN</small></button>
        <button class="tc-btn tc-glide" data-key="KeyQ">GLIDE</button>
        <button class="tc-btn tc-boost" data-key="ShiftLeft" data-el="boost">BOOST</button>
        <button class="tc-btn tc-land" data-tap="KeyF" data-el="land">LAND</button>
        <button class="tc-btn tc-bite" data-key="KeyE" data-el="bite">BITE</button>
      </div>
    `;
    parent.appendChild(this.root);
    this.root.querySelectorAll<HTMLElement>('[data-el]').forEach((e) => (this.el[e.dataset.el!] = e));

    // hold buttons and tap buttons
    this.root.querySelectorAll<HTMLElement>('[data-key],[data-tap]').forEach((b) => {
      // what a button does can change (mosquito / person), so read it on each press
      let code = '';
      const down = (e: PointerEvent) => {
        e.preventDefault();
        code = b.dataset.key ?? b.dataset.tap!;
        capture(b, e.pointerId);
        b.classList.add('on');
        this.input.setKey(code, true);
        if (code === 'Tab') window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab' }));
        if (b.dataset.tap) window.setTimeout(() => this.input.setKey(code, false), 90);
      };
      const up = () => {
        b.classList.remove('on');
        if (code && b.dataset.key) this.input.setKey(code, false);
        if (code === 'Tab') window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Tab' }));
      };
      b.addEventListener('pointerdown', down);
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
    });
    this.el.pause.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onPause();
    });

    // the stick
    const left = this.el.left;
    left.addEventListener('pointerdown', (e) => {
      if (this.stickId !== -1) return;
      e.preventDefault();
      capture(left, e.pointerId);
      this.stickId = e.pointerId;
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      this.el.stick.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      this.el.stick.classList.add('on');
      this.el.hint.style.opacity = '0';
      this.moveStick(e.clientX, e.clientY);
    });
    left.addEventListener('pointermove', (e) => e.pointerId === this.stickId && this.moveStick(e.clientX, e.clientY));
    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = -1;
      this.el.stick.classList.remove('on');
      for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD']) this.input.setAnalog(k, 0);
    };
    left.addEventListener('pointerup', endStick);
    left.addEventListener('pointercancel', endStick);

    // look: drag on the right half
    const right = this.el.right;
    right.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      capture(right, e.pointerId);
      this.lookIds.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    right.addEventListener('pointermove', (e) => {
      const last = this.lookIds.get(e.pointerId);
      if (!last) return;
      // a finger travels further than a mouse for the same turn
      const k = 2.1;
      this.input.addLook((e.clientX - last.x) * k, (e.clientY - last.y) * k);
      last.x = e.clientX;
      last.y = e.clientY;
    });
    const endLook = (e: PointerEvent) => this.lookIds.delete(e.pointerId);
    right.addEventListener('pointerup', endLook);
    right.addEventListener('pointercancel', endLook);

    // no long-press menus, text selection or page zoom while playing
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private moveStick(x: number, y: number) {
    const R = 56;
    let dx = x - this.stickOrigin.x, dy = y - this.stickOrigin.y;
    const d = Math.hypot(dx, dy);
    if (d > R) {
      dx *= R / d;
      dy *= R / d;
    }
    this.el.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    // small dead zone, then a slightly eased response for fine control
    const ease = (v: number) => {
      const a = Math.max(0, Math.abs(v) / R - 0.12) / 0.88;
      return Math.min(1, a ** 1.3);
    };
    this.input.setAnalog('KeyD', dx > 0 ? ease(dx) : 0);
    this.input.setAnalog('KeyA', dx < 0 ? ease(dx) : 0);
    this.input.setAnalog('KeyS', dy > 0 ? ease(dy) : 0);
    this.input.setAnalog('KeyW', dy < 0 ? ease(dy) : 0);
  }

  /**
   * Mosquito buttons, or a person's: SWAT, CLAP, ITCH (slap a biter),
   * ZOOM (squint), LAMP and their tool.
   */
  setRole(role: 'mosquito' | 'human', tool?: { code: string; label: string }) {
    const set = (sel: string, kind: 'key' | 'tap', code: string, label: string) => {
      const b = this.root.querySelector<HTMLElement>(sel);
      if (!b) return;
      delete b.dataset.key;
      delete b.dataset.tap;
      b.dataset[kind] = code;
      b.innerHTML = label;
    };
    const human = role === 'human';
    this.root.classList.toggle('as-human', human);
    set('.tc-up', human ? 'tap' : 'key', human ? 'Mouse0' : 'Space', human ? 'SWAT' : '▲<small>UP</small>');
    set('.tc-down', human ? 'tap' : 'key', human ? 'Mouse2' : 'KeyC', human ? 'CLAP' : '▼<small>DOWN</small>');
    set('.tc-glide', human ? 'tap' : 'key', 'KeyQ', human ? 'ITCH' : 'GLIDE');
    set('.tc-boost', 'key', 'ShiftLeft', human ? 'ZOOM' : 'BOOST');
    set('.tc-land', 'tap', human ? 'KeyE' : 'KeyF', human ? 'LAMP' : 'LAND');
    set('.tc-bite', human ? 'tap' : 'key', human ? tool?.code ?? 'KeyG' : 'KeyE', human ? tool?.label ?? 'GADGET' : 'BITE');
    this.el.bite.classList.toggle('show', human);
    this.el.land.classList.toggle('ready', human);
    this.el.hint.textContent = human ? 'Walk' : 'Fly';
  }

  /** Buttons that only make sense in some states change with the mosquito. */
  update(m: MosquitoController) {
    const perched = m.state === 'perched';
    const onSkin = perched && !!m.attach?.skin;
    this.el.bite.classList.toggle('show', onSkin);
    const land = perched ? 'TAKE OFF' : 'LAND';
    if (this.el.land.textContent !== land) this.el.land.textContent = land;
    this.el.land.classList.toggle('ready', perched || (m.state === 'flying' && !!m.landTarget));
    this.el.boost.style.setProperty('--st', (m.stamina / CFG.mosquito.staminaMax).toFixed(3));
    this.el.hint.textContent = perched ? 'Walk' : 'Fly';
    this.root.classList.toggle('perched', perched);
  }
}
