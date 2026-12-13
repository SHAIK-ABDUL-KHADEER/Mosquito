import * as THREE from 'three';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface SurfaceHit {
  point: THREE.Vector3;
  /** Normal facing the querying side. */
  normal: THREE.Vector3;
  distance: number;
  /** Name of the mesh that was hit (e.g. "Curtain", "Wall_L"). */
  surface: string;
}

const _tri = new THREE.Triangle();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _ray = new THREE.Ray();
const _sphere = new THREE.Sphere();
const _hpi: HitPointInfo = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };

/**
 * Static world collision built from every collidable mesh merged into one
 * world-space BVH. Handles the mosquito's sphere collision, raycasts for
 * landing/camera, and closest-surface queries for perching.
 */
export class WorldCollider {
  readonly bvh: MeshBVH;
  readonly geometry: THREE.BufferGeometry;
  private names: string[] = [];

  constructor(meshes: THREE.Mesh[]) {
    const geos: THREE.BufferGeometry[] = [];
    for (const m of meshes) {
      m.updateWorldMatrix(true, false);
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
      g.morphAttributes = {};
      g.applyMatrix4(m.matrixWorld);
      // tag every vertex with its source mesh so hits know what they touched
      const sid = this.names.length;
      this.names.push(m.name || 'Surface');
      g.setAttribute('sid', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(sid), 1));
      geos.push(g);
    }
    this.geometry = mergeGeometries(geos, false)!;
    this.bvh = new MeshBVH(this.geometry, { targetLeafSize: 8 });
  }

  surfaceName(faceIndex: number): string {
    const sid = this.geometry.attributes.sid.getX(this.geometry.index!.getX(faceIndex * 3));
    return this.names[sid] ?? 'Surface';
  }

  /** Face normal for a BVH triangle index. */
  faceNormal(faceIndex: number, target: THREE.Vector3): THREE.Vector3 {
    const idx = this.geometry.index!;
    const pos = this.geometry.attributes.position as THREE.BufferAttribute;
    _a.fromBufferAttribute(pos, idx.getX(faceIndex * 3));
    _b.fromBufferAttribute(pos, idx.getX(faceIndex * 3 + 1));
    _c.fromBufferAttribute(pos, idx.getX(faceIndex * 3 + 2));
    _tri.set(_a, _b, _c);
    return _tri.getNormal(target);
  }

  raycast(origin: THREE.Vector3, dir: THREE.Vector3, far: number): SurfaceHit | null {
    _ray.origin.copy(origin);
    _ray.direction.copy(dir).normalize();
    const hit = this.bvh.raycastFirst(_ray, THREE.DoubleSide, 0, far);
    if (!hit || !hit.face) return null;
    const n = hit.face.normal.clone();
    if (n.dot(_ray.direction) > 0) n.negate();
    return { point: hit.point.clone(), normal: n, distance: hit.distance, surface: this.surfaceName(hit.faceIndex ?? 0) };
  }

  /** Closest surface within `maxDist`, normal oriented towards `p`. */
  closest(p: THREE.Vector3, maxDist: number): SurfaceHit | null {
    const res = this.bvh.closestPointToPoint(p, _hpi, 0, maxDist);
    if (!res) return null;
    const n = this.faceNormal(res.faceIndex, new THREE.Vector3());
    if (_tmp.subVectors(p, res.point).dot(n) < 0) n.negate();
    return { point: res.point.clone(), normal: n, distance: res.distance, surface: this.surfaceName(res.faceIndex) };
  }

  /**
   * Push a sphere out of the geometry. Mutates `center`. Returns the
   * averaged contact normal (unnormalised length 0 if no contact).
   */
  resolveSphere(center: THREE.Vector3, radius: number, outNormal: THREE.Vector3): boolean {
    _sphere.set(center, radius);
    outNormal.set(0, 0, 0);
    let hit = false;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      this.bvh.shapecast({
        intersectsBounds: (box) => box.intersectsSphere(_sphere),
        intersectsTriangle: (tri) => {
          tri.closestPointToPoint(_sphere.center, _tmp);
          const d = _tmp.distanceTo(_sphere.center);
          if (d < radius) {
            if (d > 1e-6) _dir.subVectors(_sphere.center, _tmp).divideScalar(d);
            else tri.getNormal(_dir);
            _sphere.center.addScaledVector(_dir, radius - d + 1e-4);
            outNormal.add(_dir);
            hit = moved = true;
          }
          return false;
        },
      });
      if (!moved) break;
    }
    center.copy(_sphere.center);
    if (hit) outNormal.normalize();
    return hit;
  }
}
