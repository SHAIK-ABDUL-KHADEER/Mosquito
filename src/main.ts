import { Game } from './core/Game';
import { MosquitoModel } from './player/MosquitoModel';
import { preloadHouse } from './world/House';
import { preloadHumans } from './humans/Human';
import { FAMILY } from './humans/family';

/** The loading screen lives in index.html so it shows before any script runs. */
const ui = {
  bar: document.getElementById('ld-bar'),
  stage: document.getElementById('ld-stage'),
  pct: document.getElementById('ld-pct'),
};
let shown = 0;
function stage(text: string, f: number) {
  shown = Math.max(shown, f);
  if (ui.stage) ui.stage.textContent = text;
  if (ui.bar) ui.bar.style.width = `${(shown * 100).toFixed(1)}%`;
  if (ui.pct) ui.pct.textContent = `${Math.round(shown * 100)}%`;
}
// a frame to let the screen update; a timer too, since background tabs get no frames
const nextFrame = () => new Promise<void>((r) => {
  requestAnimationFrame(() => r());
  setTimeout(r, 60);
});

async function boot() {
  const app = document.getElementById('app')!;
  // downloads: 0–70 %, weighted by size (fallback sizes when the server sends no length)
  const files = { mosquito: { got: 0, total: 830_000 }, house: { got: 0, total: 3_900_000 }, human: { got: 0, total: 6_800_000 } };
  const track = (k: keyof typeof files) => (e: ProgressEvent) => {
    files[k].got = e.loaded;
    if (e.lengthComputable && e.total) files[k].total = e.total;
    const all = Object.values(files);
    const f = all.reduce((a, x) => a + Math.min(x.got, x.total), 0) / all.reduce((a, x) => a + x.total, 0);
    stage('Downloading the house', f * 0.7);
  };
  stage('Downloading the house', 0.02);
  await Promise.all([MosquitoModel.preload(undefined, track('mosquito')), preloadHouse(undefined, track('house')), preloadHumans(FAMILY.map((f) => f.id), track('human'))]);
  stage('Furnishing the rooms', 0.74);
  await nextFrame();
  const game = new Game(app);
  // expose for debugging in the browser console
  (window as unknown as { game: Game }).game = game;
  await game.warmup(stage);
  stage('Ready', 1);
  await nextFrame();
  document.getElementById('loading')?.classList.add('done');
}

boot().catch((err) => {
  console.error(err);
  const ld = document.querySelector('#loading .ld');
  ld?.insertAdjacentHTML('beforeend', `<div class="err">Couldn't load the game: ${String(err).replace(/</g, '&lt;')}<br>Reload the page to try again.</div>`);
});
