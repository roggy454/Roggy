import * as THREE from 'three';
import { mergeGeometries, deinterleaveGeometry } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

let simplifierReady = null;
let simplifierOk = false;
export function initSimplifier() {
  simplifierReady ??= MeshoptSimplifier.ready.then(() => (simplifierOk = true)).catch(() => false);
  return simplifierReady;
}

export function triangleCount(root) {
  let n = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    n += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });
  return Math.round(n);
}

export function ensureIndexed(g) {
  if (g.index) return g;
  const n = g.attributes.position.count;
  const idx = n > 65535 ? new Uint32Array(n) : new Uint16Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

/**
 * Simplify one geometry with meshoptimizer. Only the index buffer changes, so every
 * vertex attribute (UVs, skin weights, morph targets) stays valid.
 *  - careful: topology-preserving collapses only, stopping at `error` (characters, car paint)
 *  - otherwise: drops tiny parts, and falls back to sloppy clustering when seams stall
 *    the careful pass (fine for small props seen from a distance)
 */
export function simplifyGeometry(geometry, ratio, error = 0.02, careful = false) {
  const g = ensureIndexed(normalizeAttributes(geometry.clone()));
  const pos = g.attributes.position;
  if (pos.itemSize !== 3) return g;
  const positions = pos.array;
  const indices = new Uint32Array(g.index.array);
  const target = Math.max(36, Math.floor((indices.length * ratio) / 3) * 3);
  if (target >= indices.length) return g;
  let [out] = MeshoptSimplifier.simplify(indices, positions, 3, target, error, careful ? [] : ['Prune']);
  if (out.length > target * 1.5) {
    // split UV/normal seams lock most edges of many exported meshes: allow collapses
    // across them, still bounded by the same geometric error
    const [perm] = MeshoptSimplifier.simplify(indices, positions, 3, target, error, careful ? ['Permissive'] : ['Permissive', 'Prune']);
    if (perm.length >= 3 && perm.length < out.length) out = perm;
  }
  if (!careful && out.length > target * 1.5) {
    const [sloppy] = MeshoptSimplifier.simplifySloppy(indices, positions, 3, null, target, Math.max(0.06, error * 3));
    if (sloppy.length >= 36 && sloppy.length < out.length) out = sloppy;
  }
  if (out.length < 3 || out.length >= indices.length) return g;
  g.setIndex(new THREE.BufferAttribute(pos.count > 65535 ? out : new Uint16Array(out), 1));
  g.clearGroups();
  return g;
}

/**
 * Reduce a whole model to roughly `budget` triangles (synchronous once initSimplifier()
 * has resolved; a no-op before). Geometries shared by several meshes are simplified once.
 * Mutates the meshes (they get the simplified geometry); returns the new triangle count.
 */
export function simplifyToBudget(root, budget, { error = 0.02, careful = false, skip = null } = {}) {
  const total = triangleCount(root);
  if (total <= budget || !simplifierOk) return total;
  const ratio = budget / total;
  const done = new Map();
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || !o.geometry?.attributes?.position || skip?.(o)) return;
    if (o.geometry.groups.length > 1) return; // multi-material: the merge step splits these first
    if (!done.has(o.geometry)) done.set(o.geometry, simplifyGeometry(o.geometry, ratio, error, careful));
    o.geometry = done.get(o.geometry);
  });
  return triangleCount(root);
}

/**
 * Many downloaded models use dozens of materials that are identical apart from their
 * name. Share one material per look so mergeByMaterial can batch them together.
 */
export function dedupeMaterials(root) {
  const seen = new Map();
  const tex = (t) => (t ? t.source?.uuid || t.uuid : '-');
  const key = (m) => [
    m.type, m.color?.getHexString(), m.emissive?.getHexString(), m.emissiveIntensity, m.roughness, m.metalness, m.opacity,
    m.transparent, m.alphaTest, m.side, m.vertexColors, m.transmission, m.clearcoat, m.envMapIntensity,
    tex(m.map), tex(m.normalMap), tex(m.roughnessMap), tex(m.metalnessMap), tex(m.emissiveMap), tex(m.aoMap), tex(m.alphaMap),
  ].join('|');
  root.traverse((o) => {
    if (!o.isMesh) return;
    const one = (m) => {
      if (!m) return m;
      const k = key(m);
      if (!seen.has(k)) seen.set(k, m);
      return seen.get(k);
    };
    o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
  });
  return seen.size;
}

function attributeSignature(g) {
  // after normalizeAttributes() every attribute is a plain Float32 array
  return Object.keys(g.attributes)
    .filter((k) => !k.startsWith('_'))
    .sort()
    .map((k) => `${k}${g.attributes[k].itemSize}`)
    .join(',');
}

/**
 * Quantized (KHR_mesh_quantization) or interleaved (meshopt) attributes cannot be
 * transformed or merged safely: convert everything to plain Float32 attributes.
 */
export function normalizeAttributes(g) {
  let interleaved = false;
  for (const k in g.attributes) if (g.attributes[k].isInterleavedBufferAttribute) interleaved = true;
  if (interleaved) deinterleaveGeometry(g);
  for (const k of Object.keys(g.attributes)) {
    const a = g.attributes[k];
    if (a.array instanceof Float32Array && !a.normalized) continue;
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) {
      for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
    }
    g.setAttribute(k, new THREE.BufferAttribute(out, a.itemSize, false));
  }
  return g;
}

/**
 * Bakes every mesh under `root` (except excluded subtrees, skinned and morphing meshes)
 * into one mesh per material. Typical downloaded cars go from 50-100 draw calls to ~15.
 * Meshes are expressed relative to `root`'s frame; result replaces them under `root`.
 */
export function mergeByMaterial(root, exclude = () => false) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const groups = new Map();
  const victims = [];
  const visit = (o) => {
    if (o !== root && exclude(o)) return;
    if (o.isMesh && !o.isSkinnedMesh && !o.isInstancedMesh && !(o.morphTargetInfluences?.length) && o.visible) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const src = o.geometry;
      if (src?.attributes?.position) {
        const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
        if (mats.length > 1 && src.groups.length) {
          // split multi-material meshes by group
          for (const grp of src.groups) {
            const mat = mats[grp.materialIndex];
            if (!mat) continue;
            const part = extractGroup(src, grp);
            push(mat, part, m, o);
          }
        } else {
          push(mats[0], src, m, o);
        }
        victims.push(o);
      }
    }
    for (const c of o.children) visit(c);
  };
  const push = (mat, geom, matrix, mesh) => {
    const key = mat.uuid + '|' + attributeSignature(geom) + (geom.index ? '' : '|n');
    if (!groups.has(key)) groups.set(key, { mat, parts: [], cast: false, receive: false, name: mesh.name });
    const gr = groups.get(key);
    gr.parts.push({ geom, matrix });
    gr.cast ||= mesh.castShadow;
    gr.receive ||= mesh.receiveShadow;
  };
  visit(root);
  if (!victims.length) return root;

  const merged = [];
  for (const { mat, parts, cast, receive, name } of groups.values()) {
    const geoms = parts.map(({ geom, matrix }) => {
      const g = ensureIndexed(normalizeAttributes(geom.clone()));
      for (const k of Object.keys(g.morphAttributes)) delete g.morphAttributes[k];
      g.applyMatrix4(matrix);
      if (!g.attributes.normal) g.computeVertexNormals();
      return g;
    });
    let g = null;
    try {
      g = geoms.length === 1 ? geoms[0] : mergeGeometries(geoms, false);
    } catch {
      g = null;
    }
    if (!g) {
      // incompatible attributes: keep them as separate meshes
      for (const pg of geoms) merged.push(makeMesh(pg, mat, cast, receive, name));
      continue;
    }
    g.computeBoundingBox();
    g.computeBoundingSphere();
    merged.push(makeMesh(g, mat, cast, receive, name));
  }
  for (const v of victims) {
    // keep the node (it may hold excluded children); just drop the mesh itself
    const keep = v.children.filter((c) => exclude(c) || hasExcluded(c, exclude));
    if (keep.length) {
      const holder = new THREE.Group();
      holder.name = v.name;
      holder.position.copy(v.position);
      holder.quaternion.copy(v.quaternion);
      holder.scale.copy(v.scale);
      v.parent.add(holder);
      for (const k of keep) holder.add(k);
    }
    v.removeFromParent();
  }
  // drop empty groups left behind
  pruneEmpty(root, exclude);
  for (const m of merged) root.add(m);
  return root;
}

function hasExcluded(o, exclude) {
  let found = false;
  o.traverse((c) => { if (exclude(c)) found = true; });
  return found;
}

function pruneEmpty(o, exclude) {
  for (const c of [...o.children]) {
    if (exclude(c)) continue;
    pruneEmpty(c, exclude);
    if (!c.isMesh && !c.isBone && !c.isLight && !c.isCamera && c.children.length === 0 && c.type === 'Group') c.removeFromParent();
    else if (!c.isMesh && c.type === 'Object3D' && c.children.length === 0) c.removeFromParent();
  }
}

function makeMesh(g, mat, cast, receive, name) {
  const m = new THREE.Mesh(g, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  m.name = name + '_merged';
  return m;
}

function extractGroup(src, grp) {
  const g = ensureIndexed(src.clone());
  const idx = g.index.array.slice(grp.start, grp.start + grp.count);
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.clearGroups();
  return g;
}

/** World-space Box3 of a subtree (uses geometry bounds, fast). */
export function boxOf(object, precise = false) {
  object.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(object, precise);
}
