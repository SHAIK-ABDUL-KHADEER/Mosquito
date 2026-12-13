import * as THREE from 'three';
import { MosquitoModel, SKINS } from '../player/MosquitoModel';

/**
 * Studio portraits of every species for the hangar and lobby, rendered once
 * with the game's own renderer (so they match the in-game look exactly).
 */
export function renderSkinThumbs(renderer: THREE.WebGLRenderer, env: THREE.Texture | null, size = 192): string[] {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x15161d);
  scene.environment = env;
  scene.environmentIntensity = 0.55;
  const key = new THREE.DirectionalLight(0xfff0dc, 2.6);
  key.position.set(1.2, 2, -1.4);
  const rim = new THREE.DirectionalLight(0xa8c4ff, 2.2);
  rim.position.set(-1.6, 0.8, 1.6);
  const fill = new THREE.HemisphereLight(0xc8d4ff, 0x2a1810, 0.6);
  scene.add(key, rim, fill);
  const cam = new THREE.PerspectiveCamera(28, 1, 0.01, 100);
  cam.position.set(0.78, 0.5, -0.72);
  cam.lookAt(0, 0.08, -0.02);

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const buf = renderer.getDrawingBufferSize(new THREE.Vector2());
  const dpr = renderer.getPixelRatio();
  const css = new THREE.Vector2();
  renderer.getSize(css);
  const shadows = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = false;
  renderer.setScissorTest(true);
  renderer.setViewport(0, 0, size / dpr, size / dpr);
  renderer.setScissor(0, 0, size / dpr, size / dpr);

  const out: string[] = [];
  for (const skin of SKINS) {
    const m = new MosquitoModel(skin);
    scene.add(m);
    for (let i = 0; i < 20; i++) m.update(1 / 30, { flap: 0, perch: 1, walking: false, walkSpeed: 0, blood: 0, speed: 0 });
    m.updateMatrixWorld(true);
    renderer.render(scene, cam);
    ctx.clearRect(0, 0, size, size);
    // read straight back in the same task (no preserveDrawingBuffer needed)
    ctx.drawImage(renderer.domElement, 0, buf.y - size, size, size, 0, 0, size, size);
    out.push(canvas.toDataURL('image/webp', 0.92));
    scene.remove(m);
  }

  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, css.x, css.y);
  renderer.shadowMap.enabled = shadows;
  return out;
}
