import * as THREE from 'three';
import type { WorldCollider } from '../world/Collision';

/**
 * Free air in the house as a grid of cells, for bot mosquitoes to plan
 * flights around furniture and through doorways. Each cell has one open
 * point (its centre, or a nearby spot with CLEARANCE when the centre is
 * too close to something: half-open doors leave narrow gaps), and two
 * neighbouring cells are linked only when a straight line between their
 * points hits nothing. Only the air linked to the spawn points is kept.
 */

const CELL = 20; // cm
const CLEARANCE = 4; // cm from a cell's point to the nearest surface
const OFFS = [0, -7, 7];

export class NavGrid {
  readonly origin: THREE.Vector3;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  private free: Uint8Array;
  /** Each cell's open point (x, y, z). */
  private pt: Float32Array;
  /** Bit 0/1/2: linked to the +x / +y / +z neighbour. */
  private link: Uint8Array;
  readonly buildMs: number;

  constructor(private collider: WorldCollider, bounds: THREE.Box3, seeds: THREE.Vector3[]) {
    const t0 = performance.now();
    const b = bounds.clone().expandByScalar(-2);
    this.origin = b.min.clone();
    const size = b.getSize(new THREE.Vector3());
    this.nx = Math.max(1, Math.floor(size.x / CELL));
    this.ny = Math.max(1, Math.floor(size.y / CELL));
    this.nz = Math.max(1, Math.floor(size.z / CELL));
    const N = this.nx * this.ny * this.nz;
    const raw = new Uint8Array(N);
    this.pt = new Float32Array(N * 3);
    const c = new THREE.Vector3();
    const q = new THREE.Vector3();
    for (let k = 0; k < this.nz; k++)
      for (let j = 0; j < this.ny; j++)
        for (let i = 0; i < this.nx; i++) {
          this.center(i, j, k, c);
          const n = this.idx(i, j, k);
          search: for (const dx of OFFS) for (const dy of OFFS) for (const dz of OFFS) {
            q.set(c.x + dx, c.y + dy, c.z + dz);
            if (!collider.closest(q, CLEARANCE)) {
              raw[n] = 1;
              this.pt[n * 3] = q.x;
              this.pt[n * 3 + 1] = q.y;
              this.pt[n * 3 + 2] = q.z;
              break search;
            }
          }
        }
    // links between neighbours: a clear straight line between their points
    this.link = new Uint8Array(N);
    const pa = new THREE.Vector3(), pb = new THREE.Vector3(), dir = new THREE.Vector3();
    for (let k = 0; k < this.nz; k++)
      for (let j = 0; j < this.ny; j++)
        for (let i = 0; i < this.nx; i++) {
          const n = this.idx(i, j, k);
          if (!raw[n]) continue;
          this.point(n, pa);
          for (let axis = 0; axis < 3; axis++) {
            const m = this.at(i + (axis === 0 ? 1 : 0), j + (axis === 1 ? 1 : 0), k + (axis === 2 ? 1 : 0));
            if (m < 0 || !raw[m]) continue;
            this.point(m, pb);
            const d = pa.distanceTo(pb);
            if (!collider.raycast(pa, dir.subVectors(pb, pa), d)) this.link[n] |= 1 << axis;
          }
        }
    // keep only the air the mosquitoes can actually reach
    this.free = new Uint8Array(N);
    const queue: number[] = [];
    for (const s of seeds) {
      const n = this.nearestIn(raw, s);
      if (n >= 0 && !this.free[n]) {
        this.free[n] = 1;
        queue.push(n);
      }
    }
    while (queue.length) {
      const n = queue.pop()!;
      for (const m of this.neighbours(n)) {
        if (!this.free[m]) {
          this.free[m] = 1;
          queue.push(m);
        }
      }
    }
    this.buildMs = performance.now() - t0;
  }

  private point(n: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.pt[n * 3], this.pt[n * 3 + 1], this.pt[n * 3 + 2]);
  }

  /** Linked neighbours of cell n (6 directions). */
  private neighbours(n: number): number[] {
    const [i, j, k] = this.ijk(n);
    const out: number[] = [];
    const L = this.link;
    if (L[n] & 1) out.push(this.idx(i + 1, j, k));
    if (L[n] & 2) out.push(this.idx(i, j + 1, k));
    if (L[n] & 4) out.push(this.idx(i, j, k + 1));
    let m = this.at(i - 1, j, k);
    if (m >= 0 && L[m] & 1) out.push(m);
    m = this.at(i, j - 1, k);
    if (m >= 0 && L[m] & 2) out.push(m);
    m = this.at(i, j, k - 1);
    if (m >= 0 && L[m] & 4) out.push(m);
    return out;
  }

  private idx(i: number, j: number, k: number): number {
    return i + this.nx * (j + this.ny * k);
  }

  private at(i: number, j: number, k: number): number {
    if (i < 0 || j < 0 || k < 0 || i >= this.nx || j >= this.ny || k >= this.nz) return -1;
    return this.idx(i, j, k);
  }

  private ijk(n: number): [number, number, number] {
    const i = n % this.nx;
    const j = Math.floor(n / this.nx) % this.ny;
    const k = Math.floor(n / (this.nx * this.ny));
    return [i, j, k];
  }

  center(i: number, j: number, k: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.origin.x + (i + 0.5) * CELL, this.origin.y + (j + 0.5) * CELL, this.origin.z + (k + 0.5) * CELL);
  }

  private cellOf(p: THREE.Vector3): [number, number, number] {
    return [
      Math.floor((p.x - this.origin.x) / CELL),
      Math.floor((p.y - this.origin.y) / CELL),
      Math.floor((p.z - this.origin.z) / CELL),
    ];
  }

  isFree(p: THREE.Vector3): boolean {
    const [i, j, k] = this.cellOf(p);
    const n = this.at(i, j, k);
    return n >= 0 && this.free[n] === 1;
  }

  /** Nearest cell marked in `grid` to p (searching outwards a few cells), or -1. */
  private nearestIn(grid: Uint8Array, p: THREE.Vector3, maxR = 6): number {
    const [ci, cj, ck] = this.cellOf(p);
    const c = new THREE.Vector3();
    for (let r = 0; r <= maxR; r++) {
      let best = -1, bd = Infinity;
      for (let dk = -r; dk <= r; dk++)
        for (let dj = -r; dj <= r; dj++)
          for (let di = -r; di <= r; di++) {
            if (Math.max(Math.abs(di), Math.abs(dj), Math.abs(dk)) !== r) continue;
            const n = this.at(ci + di, cj + dj, ck + dk);
            if (n < 0 || !grid[n]) continue;
            const d = (grid === this.free ? this.point(n, c) : this.center(ci + di, cj + dj, ck + dk, c)).distanceToSquared(p);
            if (d < bd) { bd = d; best = n; }
          }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** Centre of the free cell nearest to p (null if none close). */
  nearestFree(p: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 | null {
    const n = this.nearestIn(this.free, p);
    return n < 0 ? null : this.point(n, out);
  }

  /** A random free cell centre, optionally within `radius` of `near`. */
  randomFree(near?: THREE.Vector3, radius = 300, out = new THREE.Vector3()): THREE.Vector3 | null {
    for (let t = 0; t < 60; t++) {
      const p = near
        ? out.set(near.x + (Math.random() * 2 - 1) * radius, near.y + (Math.random() * 2 - 1) * radius * 0.4, near.z + (Math.random() * 2 - 1) * radius)
        : this.center(Math.floor(Math.random() * this.nx), Math.floor(Math.random() * this.ny), Math.floor(Math.random() * this.nz), out);
      if (this.isFree(p)) return this.nearestFree(p, out);
    }
    return null;
  }

  /** Nothing in the way of a straight flight from a to b. */
  lineFree(a: THREE.Vector3, b: THREE.Vector3): boolean {
    const d = a.distanceTo(b);
    return d < 1e-3 || !this.collider.raycast(a, new THREE.Vector3().subVectors(b, a), d);
  }

  /**
   * A* over the grid (26 neighbours), then string-pulled into a few
   * straight legs. Returns waypoints from (excluding) start to goal, or
   * null when the goal can't be reached.
   */
  path(from: THREE.Vector3, to: THREE.Vector3, maxNodes = 30000): THREE.Vector3[] | null {
    const s = this.nearestIn(this.free, from);
    const g = this.nearestIn(this.free, to);
    if (s < 0 || g < 0) return null;
    if (s === g) return [to.clone()];
    const gC = this.point(g);
    const cost = new Map<number, number>([[s, 0]]);
    const came = new Map<number, number>();
    const heap = new MinHeap();
    const c = new THREE.Vector3(), c2 = new THREE.Vector3();
    const h = (n: number) => this.point(n, c).distanceTo(gC);
    heap.push(s, h(s));
    let expanded = 0;
    let found = false;
    while (heap.size) {
      const n = heap.pop();
      if (n === g) { found = true; break; }
      if (++expanded > maxNodes) break;
      const base = cost.get(n)!;
      this.point(n, c2);
      for (const m of this.neighbours(n)) {
        if (!this.free[m]) continue;
        const nc = base + this.point(m, c).distanceTo(c2);
        if (nc < (cost.get(m) ?? Infinity)) {
          cost.set(m, nc);
          came.set(m, n);
          heap.push(m, nc + h(m));
        }
      }
    }
    if (!found) return null;
    const cells: THREE.Vector3[] = [];
    for (let n: number | undefined = g; n !== undefined && n !== s; n = came.get(n)) cells.push(this.point(n));
    cells.reverse();
    cells.push(to.clone());
    // string pulling: skip waypoints while the straight line stays in free air
    const out: THREE.Vector3[] = [];
    let cur = from.clone();
    let i = 0;
    while (i < cells.length) {
      let j = cells.length - 1;
      while (j > i && !this.lineFree(cur, cells[j])) j--;
      out.push(cells[j]);
      cur = cells[j];
      i = j + 1;
    }
    return out;
  }
}

/** Binary min-heap of node ids by priority. */
class MinHeap {
  private ids: number[] = [];
  private pr: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, p: number) {
    const a = this.ids, q = this.pr;
    a.push(id);
    q.push(p);
    let i = a.length - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (q[up] <= q[i]) break;
      [a[up], a[i]] = [a[i], a[up]];
      [q[up], q[i]] = [q[i], q[up]];
      i = up;
    }
  }
  pop(): number {
    const a = this.ids, q = this.pr;
    const top = a[0];
    const lastId = a.pop()!, lastP = q.pop()!;
    if (a.length) {
      a[0] = lastId;
      q[0] = lastP;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && q[l] < q[m]) m = l;
        if (r < a.length && q[r] < q[m]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        [q[m], q[i]] = [q[i], q[m]];
        i = m;
      }
    }
    return top;
  }
}
