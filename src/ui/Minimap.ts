import * as THREE from 'three';

/**
 * North-up house plan in the corner: a top-down render of the real house
 * (made once, ceilings clipped away), with you, other players, the family
 * and the nest drawn on top.
 */

export interface MapFrame {
  me: { x: number; z: number; yaw: number; alive: boolean };
  others: { x: number; z: number }[];
  humans: { x: number; z: number; awareness: number; name: string }[];
  nest: { x: number; z: number } | null;
  room: string;
}

const W = 236, H = 198, RES = 2;

export class Minimap {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private plan: HTMLCanvasElement | null = null;
  private x0 = 0; private z0 = 0; private sx = 1; private sz = 1;
  private ox = 0; private oy = 0;
  private roomEl: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'minimap panel';
    this.canvas = document.createElement('canvas');
    this.canvas.width = W * RES;
    this.canvas.height = H * RES;
    this.ctx = this.canvas.getContext('2d')!;
    this.roomEl = document.createElement('div');
    this.roomEl.className = 'mm-room';
    this.el.append(this.canvas, this.roomEl);
    parent.appendChild(this.el);
  }

  /** Top-down render of the house; call once after it is built (and lights set). */
  renderPlan(renderer: THREE.WebGLRenderer, scene: THREE.Scene, bounds: THREE.Box3, hide: THREE.Object3D[]): void {
    const size = bounds.getSize(new THREE.Vector3());
    const c = bounds.getCenter(new THREE.Vector3());
    // fit the plan inside the map keeping its aspect
    const k = Math.min((W * RES) / size.x, (H * RES) / size.z);
    const pw = Math.round(size.x * k), ph = Math.round(size.z * k);
    const cam = new THREE.OrthographicCamera(-size.x / 2, size.x / 2, size.z / 2, -size.z / 2, 1, size.y + 50);
    cam.up.set(0, 0, -1);
    cam.position.set(c.x, bounds.max.y - 18, c.z); // just under the ceiling
    cam.lookAt(c.x, bounds.min.y, c.z);

    const light = new THREE.AmbientLight(0xffffff, 2.2);
    const sun = new THREE.DirectionalLight(0xffffff, 1.2);
    sun.position.set(c.x + 200, bounds.max.y + 400, c.z + 300);
    scene.add(light, sun);
    const was = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    const bg = scene.background;
    scene.background = new THREE.Color(0x07080c);
    const shadows = renderer.shadowMap.enabled;
    renderer.shadowMap.enabled = false;
    const buf = renderer.getDrawingBufferSize(new THREE.Vector2());
    const dpr = renderer.getPixelRatio();
    const css = new THREE.Vector2();
    renderer.getSize(css);
    renderer.setScissorTest(true);
    renderer.setViewport(0, 0, pw / dpr, ph / dpr);
    renderer.setScissor(0, 0, pw / dpr, ph / dpr);
    renderer.render(scene, cam);

    const plan = document.createElement('canvas');
    plan.width = W * RES;
    plan.height = H * RES;
    const g = plan.getContext('2d')!;
    this.ox = (W * RES - pw) / 2;
    this.oy = (H * RES - ph) / 2;
    g.filter = 'grayscale(0.55) brightness(0.8) contrast(1.15) sepia(0.2)';
    g.drawImage(renderer.domElement, 0, buf.y - ph, pw, ph, this.ox, this.oy, pw, ph);
    g.filter = 'none';
    this.plan = plan;

    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, css.x, css.y);
    renderer.shadowMap.enabled = shadows;
    scene.background = bg;
    hide.forEach((o, i) => (o.visible = was[i]));
    scene.remove(light, sun);

    this.x0 = bounds.min.x;
    this.z0 = bounds.min.z;
    this.sx = pw / size.x;
    this.sz = ph / size.z;
  }

  private u(x: number) { return this.ox + (x - this.x0) * this.sx; }
  private v(z: number) { return this.oy + (z - this.z0) * this.sz; }

  draw(f: MapFrame): void {
    const g = this.ctx;
    g.clearRect(0, 0, W * RES, H * RES);
    if (this.plan) g.drawImage(this.plan, 0, 0);
    this.roomEl.textContent = f.room;
    const R = RES;

    // nest: a blood drop
    if (f.nest) {
      const x = this.u(f.nest.x), y = this.v(f.nest.z);
      g.fillStyle = '#e0233f';
      g.shadowColor = 'rgba(224,35,63,0.9)';
      g.shadowBlur = 8 * R;
      g.beginPath();
      g.moveTo(x, y - 7 * R);
      g.quadraticCurveTo(x + 5 * R, y - 1 * R, x, y + 4 * R);
      g.quadraticCurveTo(x - 5 * R, y - 1 * R, x, y - 7 * R);
      g.fill();
      g.shadowBlur = 0;
    }
    // the family: awareness-coloured rings with an initial
    g.font = `700 ${8 * R}px 'Chakra Petch', sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const h of f.humans) {
      const x = this.u(h.x), y = this.v(h.z);
      const col = h.awareness >= 70 ? '#ff4d64' : h.awareness >= 35 ? '#ffd27a' : '#7fe0a6';
      g.fillStyle = 'rgba(10,12,18,0.85)';
      g.strokeStyle = col;
      g.lineWidth = 2 * R;
      g.beginPath();
      g.arc(x, y, 7 * R, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.fillStyle = col;
      g.fillText(h.name[0] ?? '?', x, y + 0.5 * R);
    }
    // other players
    g.fillStyle = '#9fd3ff';
    for (const o of f.others) {
      g.beginPath();
      g.arc(this.u(o.x), this.v(o.z), 3 * R, 0, Math.PI * 2);
      g.fill();
    }
    // me: an arrow along my heading (forward = -sin yaw, -cos yaw)
    if (f.me.alive) {
      const x = this.u(f.me.x), y = this.v(f.me.z);
      const a = Math.atan2(-Math.cos(f.me.yaw), -Math.sin(f.me.yaw));
      g.save();
      g.translate(x, y);
      g.rotate(a);
      g.fillStyle = '#ffffff';
      g.shadowColor = 'rgba(0,0,0,0.8)';
      g.shadowBlur = 4 * R;
      g.beginPath();
      g.moveTo(8 * R, 0);
      g.lineTo(-5 * R, 5 * R);
      g.lineTo(-2 * R, 0);
      g.lineTo(-5 * R, -5 * R);
      g.closePath();
      g.fill();
      g.restore();
    }
  }
}
