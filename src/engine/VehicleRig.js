import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mergeByMaterial, dedupeMaterials, normalizeAttributes, ensureIndexed, simplifyGeometry } from './GeometryTools.js';
import { finishParts, finishMerged } from './CarFinish.js';

// Turns an arbitrary downloaded car model into a drivable rig:
//  1. find wheel nodes by name (wheel/tire/tyre/rim...), cluster split tire+rim pieces
//  2. work out which way the car faces from front/rear wheel names
//  3. scale to a real-world length, put the tyres on y = 0, centre on the wheelbase
//  4. rebuild each wheel as pivot(steer about Y) > spin(about X) > align(un-steer) > meshes
//  5. merge all body meshes per material (50-100 draw calls -> ~15)
//  6. bake a far-distance proxy: whole car in 1-2 meshes, ~3k triangles, vertex colours
// Catalog entries with `finish` also get real materials and details (CarFinish.js).

const WHEEL_RE = /wheel|tire|tyre|(^|[^a-z])rims?([^a-z]|$)|felge|reifen/i;
const NOT_WHEEL_RE = /steer|spare|arch|well|house|cover|fender|guard/i;
const FRONT_RE = /front|(^|[^a-z])f[_\-. ]?[lr]([^a-z]|$)|[_\-. ]f([^a-z]|$)|vorne|avant/i;
const REAR_RE = /rear|back|(^|[^a-z])[rb][_\-. ]?[lr]([^a-z]|$)|[_\-. ]r([^a-z]|$)|hinten|arriere/i;
const PAINT_RE = /paint|body|carpaint|bodycolou?r|exterior|lack|car_?colou?r|colou?r_?body/i;
const NOT_PAINT_RE = /interior|glass|window|chrome|trim|light|lamp|tire|tyre|rubber|plastic|black|mirror|license|plate|grill|carbon|leather|carpet|metal_gray/i;

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();

function hasMesh(o) {
  let found = false;
  o.traverse((c) => { if (c.isMesh) found = true; });
  return found;
}

/** Box of `node`'s meshes expressed in `node`'s own local frame. */
function localBox(node) {
  node.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  node.traverse((o) => {
    if (!o.isMesh) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    tmp.copy(o.geometry.boundingBox).applyMatrix4(_m.multiplyMatrices(inv, o.matrixWorld));
    box.union(tmp);
  });
  return box;
}

/** Tight world box from vertices (rotated wheel meshes inflate the cheap AABB a lot). */
const preciseBox = (o) => new THREE.Box3().setFromObject(o, true);

function worldBoxExcluding(root, skip) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  const visit = (o) => {
    if (skip(o)) return;
    if (o.isMesh) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
      box.union(tmp);
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
  return box;
}

export function rigVehicle(asset) {
  if (asset.cache.has('rig')) return asset.cache.get('rig');
  const entry = asset.entry || {};
  const src = asset.root.clone(true);
  dedupeMaterials(src);
  const car = new THREE.Group();
  car.name = entry.name || 'vehicle';
  const adjust = new THREE.Group();
  adjust.name = 'adjust';
  car.add(adjust);
  adjust.add(src);
  car.updateMatrixWorld(true);

  // ---- 1. wheel candidates
  const cands = [];
  src.traverse((o) => {
    if (o === src) return;
    const name = o.name || '';
    if (WHEEL_RE.test(name) && !NOT_WHEEL_RE.test(name) && hasMesh(o)) cands.push(o);
  });
  const candSet = new Set(cands);
  let tops = cands.filter((o) => {
    for (let p = o.parent; p; p = p.parent) if (candSet.has(p)) return false;
    return true;
  });
  const modelBox = new THREE.Box3().setFromObject(src);
  const modelSize = modelBox.getSize(new THREE.Vector3());
  const longest = Math.max(modelSize.x, modelSize.z);
  tops = tops.filter((o) => {
    const s = preciseBox(o).getSize(_v);
    return s.y < modelSize.y * 0.8 && Math.min(s.x, s.z) < longest * 0.35;
  });

  // ---- cluster pieces of the same wheel (tire + rim + disc as siblings)
  const clusters = [];
  for (const o of tops) {
    const b = preciseBox(o);
    const c = b.getCenter(new THREE.Vector3());
    const r = b.getSize(new THREE.Vector3()).y / 2;
    let joined = null;
    for (const cl of clusters) {
      if (cl.center.distanceTo(c) < Math.max(cl.r, r) * 0.8) { joined = cl; break; }
    }
    if (joined) {
      joined.nodes.push(o);
      joined.box.union(b);
      joined.center = joined.box.getCenter(new THREE.Vector3());
      joined.r = Math.max(joined.r, r);
    } else {
      clusters.push({ nodes: [o], box: b, center: c, r });
    }
  }
  for (const cl of clusters) cl.label = cl.nodes.map((n) => n.name).join(' ');

  // ---- 2. facing
  if (!entry.forward && clusters.length >= 2) {
    const front = clusters.filter((c) => FRONT_RE.test(c.label) && !REAR_RE.test(c.label.replace(/front/ig, '')));
    const rear = clusters.filter((c) => REAR_RE.test(c.label) && !FRONT_RE.test(c.label));
    if (front.length && rear.length) {
      const fc = front.reduce((a, c) => a.add(c.center), new THREE.Vector3()).divideScalar(front.length);
      const rc = rear.reduce((a, c) => a.add(c.center), new THREE.Vector3()).divideScalar(rear.length);
      const d = fc.sub(rc);
      const yaw = Math.abs(d.x) > Math.abs(d.z) ? (d.x > 0 ? -Math.PI / 2 : Math.PI / 2) : d.z > 0 ? 0 : Math.PI;
      adjust.rotation.y = yaw;
    }
  }
  if (!entry.forward && adjust.rotation.y === 0) {
    // no usable wheel names: assume the long side is the length (sign unknown, +X -> +Z)
    const b = new THREE.Box3().setFromObject(adjust);
    const sz = b.getSize(new THREE.Vector3());
    if (sz.x > sz.z * 1.2) adjust.rotation.y = -Math.PI / 2;
  }
  car.updateMatrixWorld(true);

  // ---- 3. scale + ground + centre
  let box = new THREE.Box3().setFromObject(adjust);
  let size = box.getSize(new THREE.Vector3());
  let s = 1;
  const len = Math.max(size.z, size.x * 0.9);
  if (entry.length) s = entry.length / len;
  else if (len < 2.5 || len > 9) s = 4.4 / len;
  adjust.scale.setScalar(s);
  car.updateMatrixWorld(true);
  for (const cl of clusters) {
    cl.box = new THREE.Box3();
    for (const n of cl.nodes) cl.box.union(preciseBox(n));
    cl.center = cl.box.getCenter(new THREE.Vector3());
    cl.size = cl.box.getSize(new THREE.Vector3());
    cl.r = cl.size.y / 2;
  }
  box = new THREE.Box3().setFromObject(adjust);
  const minY = clusters.length ? Math.min(...clusters.map((c) => c.box.min.y)) : box.min.y;
  let cz = (box.min.z + box.max.z) / 2;
  const fr = clusters.filter((c) => c.center.z > cz);
  const rr = clusters.filter((c) => c.center.z <= cz);
  if (fr.length && rr.length) {
    const fz = fr.reduce((a, c) => a + c.center.z, 0) / fr.length;
    const rz = rr.reduce((a, c) => a + c.center.z, 0) / rr.length;
    cz = (fz + rz) / 2;
  }
  const cx = (box.min.x + box.max.x) / 2;
  adjust.position.set(-cx, -minY, -cz);
  car.updateMatrixWorld(true);
  const shift = new THREE.Vector3(-cx, -minY, -cz);
  for (const cl of clusters) {
    cl.box.translate(shift);
    cl.center.add(shift);
  }
  // real materials by part, while every part still has its own named mesh
  const fin = entry.finish ? finishParts(src, entry.finish) : null;

  // ---- 4. rebuild wheels as pivots
  const wheels = [];
  clusters.forEach((cl, i) => {
    const main = cl.nodes.reduce((a, n) => (preciseBox(n).getSize(_v).y > preciseBox(a).getSize(_v).y ? n : a), cl.nodes[0]);
    const lb = localBox(main);
    const ls = lb.getSize(new THREE.Vector3());
    const dims = [ls.x, ls.y, ls.z];
    const sorted = [...dims].sort((a, b) => a - b);
    const axlePair = cl.size.x > cl.size.y * 2.2;
    const axisIdx = axlePair ? dims.indexOf(sorted[2]) : dims.indexOf(sorted[0]);
    const axis = new THREE.Vector3().setComponent(axisIdx, 1).transformDirection(main.matrixWorld);
    let phi = Math.atan2(axis.z, axis.x);
    if (phi > Math.PI / 2) phi -= Math.PI;
    if (phi < -Math.PI / 2) phi += Math.PI;

    const pivot = new THREE.Group();
    pivot.name = `__wheel${i}`;
    pivot.userData.isWheelPivot = true;
    pivot.position.copy(cl.center);
    const spin = new THREE.Group();
    spin.name = 'spin';
    const align = new THREE.Group();
    align.name = 'align';
    pivot.add(spin);
    spin.add(align);
    car.add(pivot);
    car.updateMatrixWorld(true);
    for (const n of cl.nodes) align.attach(n);
    if (!axlePair) align.rotation.y = phi;
    car.updateMatrixWorld(true);
    mergeByMaterial(align);
    const w = {
      index: i,
      pivot: pivot.name,
      x: cl.center.x,
      y: cl.center.y,
      z: cl.center.z,
      radius: Math.max(0.15, cl.r),
      front: cl.center.z > 0,
      left: cl.center.x > 0,
      axlePair,
      width: axlePair ? 0.3 : Math.max(0.12, Math.min(sorted[0] * s, 0.45)),
    };
    wheels.push(w);
  });

  // ---- 5. merge the body
  mergeByMaterial(car, (o) => o.userData.isWheelPivot);
  car.updateMatrixWorld(true);
  const finished = fin ? finishMerged(car, fin) : null;
  const bodyBox = worldBoxExcluding(car, (o) => o.userData.isWheelPivot);
  if (bodyBox.isEmpty()) bodyBox.setFromCenterAndSize(new THREE.Vector3(0, 0.8, 0), new THREE.Vector3(1.8, 1.2, 4.4));
  const bsize = bodyBox.getSize(new THREE.Vector3());

  // physics wheels (axle pairs become two physics wheels; no wheels -> invisible ones)
  let phys = [];
  for (const w of wheels) {
    if (w.axlePair) {
      const x = Math.max(0.5, bsize.x / 2 - 0.2);
      phys.push({ ...w, x, left: true, visual: w.pivot }, { ...w, x: -x, left: false, visual: null });
    } else {
      phys.push({ ...w, visual: w.pivot });
    }
  }
  if (phys.length < 3) {
    const r = 0.36;
    const x = bsize.x / 2 - 0.25;
    const z = bsize.z / 2 - 0.85;
    phys = [
      { x, y: r, z, radius: r, front: true, left: true, visual: null },
      { x: -x, y: r, z, radius: r, front: true, left: false, visual: null },
      { x, y: r, z: -z, radius: r, front: false, left: true, visual: null },
      { x: -x, y: r, z: -z, radius: r, front: false, left: false, visual: null },
    ];
  }

  // paint & light materials for per-car colours / night lights
  const mats = new Map();
  car.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) mats.set(m.uuid, m);
  });
  const paintRe = entry.paint ? new RegExp(entry.paint, 'i') : null;
  const paint = finished?.paint.length
    ? finished.paint
    : [...mats.values()].filter((m) => (paintRe ? paintRe.test(m.name) : PAINT_RE.test(m.name) && !NOT_PAINT_RE.test(m.name))).map((m) => m.uuid);

  // only big opaque parts cast shadows (a car's shadow is its silhouette; 30 small
  // parts would mean 30 extra draw calls in the shadow pass)
  car.traverse((o) => {
    if (!o.isMesh) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    o.castShadow = o.geometry.boundingSphere.radius * o.getWorldScale(_v).x > 0.55 && !(m?.transparent && m.opacity < 0.7) && !m?.transmission;
  });
  const paintSet = new Set(paint);
  const proxy = buildProxy(car, paintSet);

  const lightY = THREE.MathUtils.clamp(bodyBox.min.y + bsize.y * 0.42, 0.55, 1.2);
  const lx = Math.max(0.35, bsize.x / 2 - 0.32);
  const rig = {
    template: car,
    wheels: phys,
    visualWheels: wheels,
    box: bodyBox,
    length: bsize.z,
    width: bsize.x,
    height: bodyBox.max.y,
    paint,
    proxy,
    // glow positions: the real lamps when the finish found them, else a guess from the box
    lights: finished?.lights || {
      front: [new THREE.Vector3(lx, lightY, bodyBox.max.z - 0.05), new THREE.Vector3(-lx, lightY, bodyBox.max.z - 0.05)],
      rear: [new THREE.Vector3(lx, lightY + 0.05, bodyBox.min.z + 0.04), new THREE.Vector3(-lx, lightY + 0.05, bodyBox.min.z + 0.04)],
    },
    lamps: finished?.lamps || null, // uuids of lamp materials Vehicle lights per car
    mass: entry.mass || THREE.MathUtils.clamp(bsize.x * bsize.z * bsize.y * 150, 900, 4000),
  };
  asset.cache.set('rig', rig);
  return rig;
}

// ---------------------------------------------------------------------------- far proxy

const _avg = new Map();
/** Average colour of a texture (sampled once on a tiny canvas), linear RGB. */
function averageColor(tex) {
  const key = tex.source?.uuid || tex.uuid;
  if (_avg.has(key)) return _avg.get(key);
  const c = new THREE.Color(0.6, 0.6, 0.6);
  try {
    const img = tex.image;
    if (img && (img.width || img.videoWidth)) {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 8;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, 8, 8);
      const d = g.getImageData(0, 0, 8, 8).data;
      let r = 0;
      let gg = 0;
      let b = 0;
      for (let i = 0; i < d.length; i += 4) {
        r += d[i];
        gg += d[i + 1];
        b += d[i + 2];
      }
      const n = (d.length / 4) * 255;
      c.setRGB(r / n, gg / n, b / n, THREE.SRGBColorSpace);
    }
  } catch { /* tainted or not decodable: keep grey */ }
  _avg.set(key, c);
  return c;
}

function proxyColor(m) {
  if (!m) return new THREE.Color(0.5, 0.5, 0.5);
  if (m.transmission > 0.2 || (m.transparent && m.opacity < 0.8)) return new THREE.Color(0.035, 0.04, 0.05); // glass reads dark
  const c = (m.color ? m.color.clone() : new THREE.Color(1, 1, 1));
  if (m.map) c.multiply(averageColor(m.map));
  if (m.emissive && m.emissiveIntensity > 0) c.add(m.emissive.clone().multiplyScalar(Math.min(1, m.emissiveIntensity) * 0.3));
  return c;
}

/**
 * Whole car (body + wheels) baked into at most two small meshes: one for the paint
 * (so every car keeps its own colour) and one vertex-coloured mesh for everything else.
 */
function buildProxy(car, paintSet) {
  car.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(car.matrixWorld).invert();
  const paint = [];
  const other = [];
  let paintColor = null;
  car.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const m = mats[0];
    let g = normalizeAttributes(o.geometry.clone());
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g.morphAttributes = {};
    g.clearGroups();
    g = ensureIndexed(g);
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    if (!g.attributes.normal) g.computeVertexNormals();
    if (m && paintSet.has(m.uuid)) {
      paint.push(g);
      paintColor ??= m.color?.clone() || new THREE.Color(0.7, 0.1, 0.1);
      return;
    }
    const col = proxyColor(m);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = col.r;
      arr[i * 3 + 1] = col.g;
      arr[i * 3 + 2] = col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    other.push(g);
  });
  const bake = (list, tris) => {
    if (!list.length) return null;
    let g = list.length === 1 ? list[0] : mergeGeometries(list, false);
    if (!g) return null;
    const total = g.index.count / 3;
    if (total > tris) g = simplifyGeometry(g, tris / total, 0.03);
    g.computeBoundingSphere();
    return g;
  };
  const share = paint.length ? 0.4 : 0;
  return {
    paint: bake(paint, 3200 * share),
    other: bake(other, 3200 * (1 - share)),
    paintColor: paintColor || new THREE.Color(0.7, 0.1, 0.1),
    material: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15, name: 'proxy' }),
  };
}
