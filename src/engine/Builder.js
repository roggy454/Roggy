import * as THREE from 'three';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _n = new THREE.Vector3();

/** Accumulates quads/boxes into one BufferGeometry (one draw call per material). */
export class Builder {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = null;
    this.idx = [];
  }

  get vertexCount() {
    return this.pos.length / 3;
  }

  /** p0..p3 corners of a planar quad, uv0..uv3 their uvs. Winding fixed to face `normal`. */
  quad(p0, p1, p2, p3, normal, uv0, uv1, uv2, uv3, color) {
    _a.subVectors(p1, p0);
    _b.subVectors(p2, p0);
    _n.crossVectors(_a, _b);
    let pts = [p0, p1, p2, p3];
    let uvs = [uv0, uv1, uv2, uv3];
    if (_n.dot(normal) < 0) {
      pts = [p0, p3, p2, p1];
      uvs = [uv0, uv3, uv2, uv1];
    }
    const base = this.vertexCount;
    for (let i = 0; i < 4; i++) {
      this.pos.push(pts[i].x, pts[i].y, pts[i].z);
      this.nor.push(normal.x, normal.y, normal.z);
      this.uv.push(uvs[i][0], uvs[i][1]);
      if (color) (this.col ??= []).push(color.r, color.g, color.b);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Axis-aligned box with world-space UVs (u/v = metres / uvScale). */
  box(x0, y0, z0, x1, y1, z1, { uvScale = 1, top = true, bottom = false, sides = true } = {}) {
    const s = 1 / uvScale;
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    if (top) this.quad(V(x0, y1, z0), V(x1, y1, z0), V(x1, y1, z1), V(x0, y1, z1), V(0, 1, 0), [x0 * s, z0 * s], [x1 * s, z0 * s], [x1 * s, z1 * s], [x0 * s, z1 * s]);
    if (bottom) this.quad(V(x0, y0, z0), V(x1, y0, z0), V(x1, y0, z1), V(x0, y0, z1), V(0, -1, 0), [x0 * s, z0 * s], [x1 * s, z0 * s], [x1 * s, z1 * s], [x0 * s, z1 * s]);
    if (sides) {
      this.quad(V(x0, y0, z1), V(x1, y0, z1), V(x1, y1, z1), V(x0, y1, z1), V(0, 0, 1), [x0 * s, y0 * s], [x1 * s, y0 * s], [x1 * s, y1 * s], [x0 * s, y1 * s]);
      this.quad(V(x0, y0, z0), V(x1, y0, z0), V(x1, y1, z0), V(x0, y1, z0), V(0, 0, -1), [x0 * s, y0 * s], [x1 * s, y0 * s], [x1 * s, y1 * s], [x0 * s, y1 * s]);
      this.quad(V(x1, y0, z0), V(x1, y0, z1), V(x1, y1, z1), V(x1, y1, z0), V(1, 0, 0), [z0 * s, y0 * s], [z1 * s, y0 * s], [z1 * s, y1 * s], [z0 * s, y1 * s]);
      this.quad(V(x0, y0, z0), V(x0, y0, z1), V(x0, y1, z1), V(x0, y1, z0), V(-1, 0, 0), [z0 * s, y0 * s], [z1 * s, y0 * s], [z1 * s, y1 * s], [z0 * s, y1 * s]);
    }
  }

  /** Flat horizontal rectangle (decal/marking) centred at (cx, y, cz), rotated by yaw. */
  flatRect(cx, y, cz, w, l, yaw = 0, uvRect = [0, 0, 1, 1]) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const P = (dx, dz) => new THREE.Vector3(cx + dx * c + dz * s, y, cz - dx * s + dz * c);
    const [u0, v0, u1, v1] = uvRect;
    this.quad(P(-w / 2, -l / 2), P(w / 2, -l / 2), P(w / 2, l / 2), P(-w / 2, l / 2), new THREE.Vector3(0, 1, 0), [u0, v0], [u1, v0], [u1, v1], [u0, v1]);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.col) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.vertexCount > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
