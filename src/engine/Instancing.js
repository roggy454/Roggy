import * as THREE from 'three';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Draws many copies of one model with GPU instancing, split into spatial chunks so
 * off-screen or far-away chunks are skipped. `parts` is a list of
 * { geometry, material, castShadow } in model space (from Assets.instancingParts).
 */
export class ChunkedInstances {
  constructor(scene, parts, { chunk = 224, name = 'instances', maxDistance = 600, castShadow = true, receiveShadow = true } = {}) {
    this.scene = scene;
    this.parts = parts;
    this.chunk = chunk;
    this.name = name;
    this.maxDistance = maxDistance;
    this.castShadow = castShadow;
    this.receiveShadow = receiveShadow;
    this.chunks = new Map();
    this.items = []; // { x,y,z,rotY,scale, chunk, index }
    this.group = new THREE.Group();
    this.group.name = name;
    scene.add(this.group);
  }

  static matrixFor(t, out = _m) {
    _q.setFromAxisAngle(UP, t.rotY || 0);
    if (t.quat) _q.copy(t.quat);
    _s.setScalar(t.scale || 1);
    if (t.scaleV) _s.copy(t.scaleV);
    return out.compose(_p.set(t.x, t.y, t.z), _q, _s);
  }

  /** Replace all transforms (array of {x,y,z,rotY,scale}). */
  set(transforms) {
    for (const c of this.chunks.values()) for (const m of c.meshes) m.removeFromParent();
    this.chunks.clear();
    this.items = transforms.map((t) => ({ ...t }));
    const byChunk = new Map();
    for (const it of this.items) {
      const key = `${Math.floor(it.x / this.chunk)},${Math.floor(it.z / this.chunk)}`;
      if (!byChunk.has(key)) byChunk.set(key, []);
      byChunk.get(key).push(it);
    }
    for (const [key, list] of byChunk) {
      const meshes = this.parts.map((p) => {
        const im = new THREE.InstancedMesh(p.geometry, p.material, list.length);
        im.castShadow = this.castShadow && p.castShadow !== false;
        im.receiveShadow = this.receiveShadow;
        im.name = `${this.name}-${key}`;
        return im;
      });
      list.forEach((it, idx) => {
        it.chunk = key;
        it.index = idx;
        ChunkedInstances.matrixFor(it);
        for (const im of meshes) im.setMatrixAt(idx, _m);
      });
      for (const im of meshes) {
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere();
        this.group.add(im);
      }
      const center = list.reduce((a, it) => a.add(_p.set(it.x, 0, it.z)), new THREE.Vector3()).divideScalar(list.length);
      this.chunks.set(key, { meshes, center, list });
    }
    return this.items;
  }

  /** Move one instance (used by props knocked over by cars). */
  setMatrix(item, matrix) {
    const c = this.chunks.get(item.chunk);
    if (!c) return;
    for (const im of c.meshes) {
      im.setMatrixAt(item.index, matrix);
      im.instanceMatrix.needsUpdate = true;
    }
    c.dirtyBounds = true;
  }

  hide(item) {
    _m.makeScale(0, 0, 0);
    this.setMatrix(item, _m);
  }

  update(camPos) {
    const max2 = this.maxDistance * this.maxDistance;
    for (const c of this.chunks.values()) {
      const d2 = (c.center.x - camPos.x) ** 2 + (c.center.z - camPos.z) ** 2;
      const vis = d2 < max2 + this.chunk * this.chunk;
      for (const im of c.meshes) {
        im.visible = vis;
        if (vis && c.dirtyBounds) im.computeBoundingSphere();
      }
      c.dirtyBounds = false;
    }
  }
}
