import { TOUCH } from '../core/device';

/**
 * Player settings, kept in localStorage. One shared object: read it
 * anywhere, change it through set() so listeners (audio, renderer, camera)
 * can react straight away.
 */

export type Quality = 'low' | 'high' | 'ultra';

export interface Settings {
  /** Mouse sensitivity multiplier (1 = default). */
  sensitivity: number;
  invertY: boolean;
  /** Base field of view in degrees. */
  fov: number;
  /** Volumes 0..1. */
  master: number;
  wings: number;
  effects: number;
  others: number;
  quality: Quality;
  dof: boolean;
  shake: boolean;
  nameTags: boolean;
  minimap: boolean;
  showFps: boolean;
}

export const DEFAULTS: Settings = {
  sensitivity: TOUCH ? 1.4 : 1,
  invertY: false,
  fov: 68,
  master: 0.8,
  wings: 1,
  effects: 1,
  others: 1,
  // phones: lighter rendering and no depth of field by default
  quality: TOUCH ? 'low' : 'high',
  dof: !TOUCH,
  shake: true,
  nameTags: true,
  minimap: true,
  showFps: true,
};

const KEY = 'mosquito.settings';

function load(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    const s = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (typeof raw[k] === typeof DEFAULTS[k]) (s as Record<string, unknown>)[k] = raw[k];
    }
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

export const settings: Readonly<Settings> = load();
const listeners = new Set<(s: Readonly<Settings>, changed: keyof Settings | null) => void>();

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  (settings as Settings)[key] = value;
  localStorage.setItem(KEY, JSON.stringify(settings));
  for (const l of listeners) l(settings, key);
}

export function resetSettings(): void {
  Object.assign(settings as Settings, DEFAULTS);
  localStorage.setItem(KEY, JSON.stringify(settings));
  for (const l of listeners) l(settings, null);
}

/** Calls fn now and on every change. */
export function onSettings(fn: (s: Readonly<Settings>, changed: keyof Settings | null) => void): void {
  listeners.add(fn);
  fn(settings, null);
}
