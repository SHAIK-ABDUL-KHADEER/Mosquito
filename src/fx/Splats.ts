import * as THREE from 'three';

/**
 * Squashed-mosquito marks: a dark crushed body with a smear of whatever
 * blood it was carrying. Parented to whatever was hit (a wall, a person's
 * arm, a palm) so they move with it, and fade after a while.
 */
const variants: THREE.Texture[] = [];

function splatTexture(seed: number): THREE.Texture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  let r = seed * 9301 + 49297;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  // blood smear: overlapping blobs and a few droplets
  for (let i = 0; i < 9; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * 22;
    const x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d, rad = 10 + rnd() * 18;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, 'rgba(120,4,16,0.95)');
    grd.addColorStop(0.7, 'rgba(150,10,24,0.8)');
    grd.addColorStop(1, 'rgba(150,10,24,0)');
    g.fillStyle = grd;
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 14; i++) {
    const a = rnd() * Math.PI * 2, d = 30 + rnd() * 28;
    g.fillStyle = 'rgba(130,6,20,0.9)';
    g.beginPath(); g.arc(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, 1 + rnd() * 3, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function bodyTexture(): THREE.Texture {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(20,16,14,0.9)';
  g.lineCap = 'round';
  // crumpled legs
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.random() * 0.5;
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(S / 2, S / 2);
    g.quadraticCurveTo(S / 2 + Math.cos(a + 0.4) * 14, S / 2 + Math.sin(a + 0.4) * 14, S / 2 + Math.cos(a) * 28, S / 2 + Math.sin(a) * 28);
    g.stroke();
  }
  g.fillStyle = 'rgba(25,20,18,0.95)';
  g.beginPath(); g.ellipse(S / 2, S / 2, 5, 11, 0.4, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(200,210,220,0.35)';
  g.beginPath(); g.ellipse(S / 2 + 7, S / 2 - 4, 4, 10, 1.1, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let bodyTex: THREE.Texture | null = null;

interface Splat { mesh: THREE.Object3D; life: number; mats: THREE.MeshStandardMaterial[] }

export class Splats {
  private list: Splat[] = [];

  /** blood: µL the mosquito was carrying (sets the size of the smear). */
  add(parent: THREE.Object3D, pos: THREE.Vector3, normal: THREE.Vector3, blood: number): void {
    if (!variants.length) for (let i = 1; i <= 4; i++) variants.push(splatTexture(i));
    bodyTex ??= bodyTexture();
    const group = new THREE.Group();
    const mats: THREE.MeshStandardMaterial[] = [];
    const quad = (tex: THREE.Texture, size: number, rough: number, order: number) => {
      const m = new THREE.MeshStandardMaterial({
        map: tex, transparent: true, depthWrite: false, roughness: rough, metalness: 0,
        polygonOffset: true, polygonOffsetFactor: -2 - order, polygonOffsetUnits: -2 - order,
      });
      mats.push(m);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), m);
      mesh.renderOrder = 2 + order;
      mesh.rotation.z = Math.random() * Math.PI * 2;
      group.add(mesh);
    };
    if (blood > 0.05) quad(variants[Math.floor(Math.random() * variants.length)], 0.9 + Math.sqrt(blood) * 0.9, 0.25, 0);
    quad(bodyTex, 0.75, 0.7, 1);
    group.position.copy(pos).addScaledVector(normal, 0.02);
    group.lookAt(pos.clone().add(normal));
    parent.updateWorldMatrix(true, false);
    parent.attach(group);
    this.list.push({ mesh: group, life: 40, mats });
  }

  update(dt: number): void {
    for (const s of this.list) {
      s.life -= dt;
      if (s.life < 4) for (const m of s.mats) m.opacity = Math.max(0, s.life / 4);
    }
    for (const s of this.list.filter((x) => x.life <= 0)) {
      s.mesh.removeFromParent();
      s.mats.forEach((m) => m.dispose());
    }
    this.list = this.list.filter((x) => x.life > 0);
  }
}
