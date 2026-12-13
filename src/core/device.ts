/**
 * Phone / tablet detection. A coarse pointer without hover means a finger
 * is the main input; ?touch=1 / ?touch=0 in the URL forces it either way.
 */
const q = new URLSearchParams(location.search).get('touch');
export const TOUCH = q === '1' || (q !== '0' && typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && matchMedia('(hover: none)').matches);

/** What to call a key in on-screen hints (keyboard keys, or the touch button). */
const TOUCH_LABEL: Record<string, string> = { E: 'BITE', F: 'LAND', Space: 'UP', C: 'DOWN', Shift: 'BOOST', Q: 'GLIDE', Esc: 'II' };
export const keyName = (k: string) => (TOUCH ? TOUCH_LABEL[k] ?? k : k);
