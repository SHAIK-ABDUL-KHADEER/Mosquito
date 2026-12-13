import { TOUCH } from './device';

/**
 * Keyboard + pointer-locked mouse input, sampled once per frame. On touch
 * devices the on-screen controls feed the same keys, analog stick values
 * and look deltas, and "locking" just means the night has the screen.
 */
export class Input {
  readonly touch = TOUCH;
  private analog = new Map<string, number>();
  private keys = new Set<string>();
  private pressed = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  locked = false;
  onLockChange?: (locked: boolean) => void;

  constructor(private target: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (this.locked && (e.code === 'Space' || e.code === 'Tab')) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // Ignore the occasional huge spike some browsers emit on lock.
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    // mouse buttons as keys: Mouse0 (left), Mouse2 (right)
    document.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      const code = `Mouse${e.button}`;
      if (!this.keys.has(code)) this.pressed.add(code);
      this.keys.add(code);
    });
    document.addEventListener('mouseup', (e) => this.keys.delete(`Mouse${e.button}`));
    document.addEventListener('contextmenu', (e) => {
      if (this.locked) e.preventDefault();
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.target;
      if (!this.locked) this.keys.clear();
      this.onLockChange?.(this.locked);
    });
  }

  lock(): void {
    if (this.touch) {
      if (this.locked) return;
      this.locked = true;
      // phones: take the whole screen, sideways if the browser allows it
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        el.requestFullscreen({ navigationUI: 'hide' })
          .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })?.lock?.('landscape'))
          .catch(() => {});
      }
      this.onLockChange?.(true);
      return;
    }
    const p = this.target.requestPointerLock() as unknown as Promise<void> | undefined;
    p?.catch?.(() => {});
  }

  /** Give the mouse back (or, on touch, hand the screen to the menus). */
  unlock(): void {
    if (this.touch) {
      if (!this.locked) return;
      this.locked = false;
      this.keys.clear();
      this.analog.clear();
      this.onLockChange?.(false);
      return;
    }
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** On-screen buttons. */
  setKey(code: string, on: boolean): void {
    if (on) {
      if (!this.keys.has(code)) this.pressed.add(code);
      this.keys.add(code);
    } else this.keys.delete(code);
  }

  /** On-screen stick: 0..1 per direction key. */
  setAnalog(code: string, v: number): void {
    if (v > 0.001) this.analog.set(code, v);
    else this.analog.delete(code);
  }

  /** Finger-drag look. */
  addLook(dx: number, dy: number): void {
    if (!this.locked) return;
    this.mouseDX += dx;
    this.mouseDY += dy;
  }

  down(code: string): boolean {
    return this.keys.has(code);
  }

  /** True only on the frame the key went down. */
  hit(code: string): boolean {
    return this.pressed.has(code);
  }

  axis(neg: string, pos: string): number {
    const v = (this.down(pos) ? 1 : 0) - (this.down(neg) ? 1 : 0) + (this.analog.get(pos) ?? 0) - (this.analog.get(neg) ?? 0);
    return Math.max(-1, Math.min(1, v));
  }

  endFrame(): void {
    this.pressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
  }
}
