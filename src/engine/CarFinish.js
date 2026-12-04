import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './Textures.js';
import { ensureIndexed, normalizeAttributes, repairNormals, simplifyGeometry } from './GeometryTools.js';

// Car finishing: real materials for downloaded car models that ship with flat colours
// (one grey for every metal, white carbon, opaque glass, no textures at all).
//  1. finishParts(), before the rig merges anything: every part gets a material from the
//     library below, picked by mesh name: clear-coated paint, tinted glass, clear and red
//     lenses with lamps, chrome, alloy, rubber, leather with grain, carbon twill, carpet...
//  2. finishMerged(), after the merge: brand badges are removed, lamps are split where they
//     light differently, textured parts get box-projected UVs, and details are added:
//     number plates, generic badges, brake calipers, an instrument face.
// Everything is procedural (canvas textures). A catalog entry opts in with
// `finish: { parts, strip, split, plates, badges, calipers }` (see the sports car in ModelCatalog).

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _n = new THREE.Vector3();
const Y_UP = new THREE.Vector3(0, 1, 0);
const Z_FWD = new THREE.Vector3(0, 0, 1);

// ------------------------------------------------------------------------- reflections

let envChunk = null;

/**
 * The city keeps scene.environmentIntensity low (the sky probe is only a fill light), which
 * leaves clear coat, chrome and glass with almost no reflections. This multiplies just the
 * reflected (specular) part of the environment light of one material by `k`, and darkens
 * reflections from below the horizon: the probe has no ground, so without this the sides
 * of a car would mirror bright haze and look washed out instead of showing a horizon line.
 * `mat.envBoost.value` can be changed at any time; every boosted material shares a shader.
 */
export function boostReflections(mat, k) {
  envChunk ??= THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
    'return envMapColor.rgb * envMapIntensity;',
    'return envMapColor.rgb * envMapIntensity * envBoost * mix( 0.12, 1.0, smoothstep( -0.03 - roughness * 0.3, 0.03 + roughness * 0.3, reflectVec.y ) );',
  );
  const u = { value: k };
  mat.envBoost = u;
  mat.userData.envBoost = k;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.envBoost = u;
    shader.fragmentShader = `uniform float envBoost;\n${shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>', envChunk)}`;
  };
  mat.customProgramCacheKey = () => 'carEnvBoost';
  return mat;
}

/** material.clone() keeps userData but drops shader hooks: put the reflection boost back. */
export function cloneFinish(m) {
  const c = m.clone();
  if (m.envBoost) boostReflections(c, m.envBoost.value);
  return c;
}

// ------------------------------------------------------------- textures (made once, shared)

const TEX = {};

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function canvasTexture(c, srgb, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Tangent-space normal map from a tileable height field (values about 0..1). */
function normalMapFromHeight(h, size, strength) {
  const c = canvas(size);
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  const d = img.data;
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const ny = (at(x, y + 1) - at(x, y - 1)) * strength;
      const l = Math.hypot(nx, ny, 1);
      const i = (y * size + x) * 4;
      d[i] = (nx / l * 0.5 + 0.5) * 255;
      d[i + 1] = (ny / l * 0.5 + 0.5) * 255;
      d[i + 2] = (0.5 / l + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return canvasTexture(c, false);
}

/** Pebbled leather grain: rounded cells with creases between them (tileable cell noise). */
function leatherGrain() {
  if (TEX.leather) return TEX.leather;
  const S = 512;
  const N = 40;
  const r = rng(11);
  const pts = new Float32Array(N * N * 2);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      pts[(j * N + i) * 2] = i + 0.1 + r() * 0.8;
      pts[(j * N + i) * 2 + 1] = j + 0.1 + r() * 0.8;
    }
  }
  const h = new Float32Array(S * S);
  const k = N / S;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const fx = (x + 0.5) * k;
      const fy = (y + 0.5) * k;
      const ci = Math.floor(fx);
      const cj = Math.floor(fy);
      let d1 = 9;
      let d2 = 9;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ii = ci + di;
          const jj = cj + dj;
          const wi = (ii + N) % N;
          const wj = (jj + N) % N;
          const dx = pts[(wj * N + wi) * 2] + (ii - wi) - fx;
          const dy = pts[(wj * N + wi) * 2 + 1] + (jj - wj) - fy;
          const dd = dx * dx + dy * dy;
          if (dd < d1) {
            d2 = d1;
            d1 = dd;
          } else if (dd < d2) d2 = dd;
        }
      }
      h[y * S + x] = 1 - Math.exp(-(Math.sqrt(d2) - Math.sqrt(d1)) * 4);
    }
  }
  TEX.leather = normalMapFromHeight(h, S, 2.2);
  return TEX.leather;
}

/** 2x2 twill carbon weave: colour (tows catch the light by direction) + normal map. */
function carbonMaps() {
  if (TEX.carbon) return TEX.carbon;
  const S = 256;
  const C = S / 8; // 8 tows per tile
  const r = rng(5);
  const fibreX = Float32Array.from({ length: S }, () => r());
  const fibreY = Float32Array.from({ length: S }, () => r());
  const c = canvas(S);
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  const d = img.data;
  const h = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (x / C) | 0;
      const j = (y / C) | 0;
      const weft = ((i + j) & 3) < 2; // over two, under two, shifted one per row
      const u = ((x % C) + 0.5) / C;
      const v = ((y % C) + 0.5) / C;
      const across = weft ? v : u;
      const along = weft ? u : v;
      const bulge = Math.sin(Math.PI * across);
      h[y * S + x] = Math.sqrt(bulge) * (0.85 + 0.15 * Math.sin(Math.PI * along));
      const fibre = weft ? fibreY[y] : fibreX[x];
      const lum = (weft ? 46 : 28) * (0.75 + 0.25 * bulge) * (0.9 + 0.2 * fibre);
      const p = (y * S + x) * 4;
      d[p] = lum;
      d[p + 1] = lum;
      d[p + 2] = lum * 1.04;
      d[p + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  TEX.carbon = { map: canvasTexture(c, true), normal: normalMapFromHeight(h, S, 1.6) };
  return TEX.carbon;
}

/** Short-pile carpet: soft noise for colour and normals. */
function carpetMaps() {
  if (TEX.carpet) return TEX.carpet;
  const S = 256;
  const r = rng(9);
  let h = Float32Array.from({ length: S * S }, () => r());
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float32Array(S * S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        let s = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += h[((y + dy + S) % S) * S + ((x + dx + S) % S)];
        o[y * S + x] = s / 9;
      }
    }
    h = o;
  }
  const c = canvas(S);
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const v = Math.max(0, Math.min(255, 170 + (h[i] - 0.5) * 520));
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  TEX.carpet = { map: canvasTexture(c, true), normal: normalMapFromHeight(h, S, 6) };
  return TEX.carpet;
}

/** A generic rev counter: dark face, white scale, red zone, needle at idle. */
function gaugeTexture() {
  if (TEX.gauge) return TEX.gauge;
  const S = 256;
  const c = canvas(S);
  const g = c.getContext('2d');
  const cx = S / 2;
  const cy = S / 2;
  g.fillStyle = '#050506';
  g.fillRect(0, 0, S, S);
  const face = g.createRadialGradient(cx, cy - 24, 8, cx, cy, S / 2);
  face.addColorStop(0, '#2a2d33');
  face.addColorStop(1, '#0a0b0d');
  g.fillStyle = face;
  g.beginPath();
  g.arc(cx, cy, S / 2 - 6, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 5;
  g.strokeStyle = '#9a9da3';
  g.stroke();
  const a0 = Math.PI * 0.75; // 0 at bottom left, clockwise over the top
  const sweep = Math.PI * 1.5;
  g.lineWidth = 9;
  g.strokeStyle = '#d0181e';
  g.beginPath();
  g.arc(cx, cy, S / 2 - 21, a0 + sweep * 0.8, a0 + sweep);
  g.stroke();
  g.strokeStyle = '#f2f2f2';
  g.fillStyle = '#f2f2f2';
  g.font = 'bold 22px Arial, Helvetica, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let t = 0; t <= 50; t++) {
    const a = a0 + sweep * (t / 50);
    const major = t % 5 === 0;
    const r1 = S / 2 - 16;
    const r2 = r1 - (major ? 16 : 8);
    g.lineWidth = major ? 3.5 : 1.5;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    g.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
    g.stroke();
    if (major) g.fillText(String(t / 5), cx + Math.cos(a) * (r2 - 17), cy + Math.sin(a) * (r2 - 17));
  }
  g.font = '13px Arial, Helvetica, sans-serif';
  g.fillStyle = '#b8bcc2';
  g.fillText('x1000 r/min', cx, cy + 46);
  const an = a0 + sweep * 0.09;
  g.strokeStyle = '#ff4a1c';
  g.lineWidth = 4;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(cx - Math.cos(an) * 14, cy - Math.sin(an) * 14);
  g.lineTo(cx + Math.cos(an) * (S / 2 - 30), cy + Math.sin(an) * (S / 2 - 30));
  g.stroke();
  g.fillStyle = '#1a1b1e';
  g.beginPath();
  g.arc(cx, cy, 11, 0, Math.PI * 2);
  g.fill();
  TEX.gauge = canvasTexture(c, true, false);
  return TEX.gauge;
}

/**
 * One texture for the small decals, so they cost one draw call: an invented Port Roggy
 * number plate (2:1) on the top two thirds, a generic badge (round and tall oval) below.
 */
const PLATE_V = [1 / 3, 1]; // v range of the plate
const BADGE_UV = { round: [0, 0, 0.25, 1 / 3], oval: [136 / 512, 0, 216 / 512, 1 / 3] }; // u0 v0 u1 v1
function decalTexture(text) {
  const key = `decals:${text}`;
  if (TEX[key]) return TEX[key];
  const W = 512;
  const H = 256;
  const c = canvas(W, 384);
  const g = c.getContext('2d');
  g.fillStyle = '#111113'; // frame
  g.fillRect(0, 0, W, H);
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#fbfbf6');
  bg.addColorStop(1, '#e2e4e0');
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(12, 12, W - 24, H - 24, 16);
  g.fill();
  g.lineWidth = 5;
  g.strokeStyle = '#1d2f6b';
  g.beginPath();
  g.roundRect(24, 24, W - 48, H - 48, 10);
  g.stroke();
  g.fillStyle = '#9a9ca0';
  for (const x of [112, W - 112]) {
    g.beginPath();
    g.arc(x, 42, 7, 0, Math.PI * 2);
    g.fill();
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#b3141c';
  g.font = 'bold 30px Arial, Helvetica, sans-serif';
  g.fillText('PORT ROGGY', W / 2, 54);
  g.fillStyle = '#1d2f6b';
  g.font = 'bold 120px "Arial Narrow", Arial, Helvetica, sans-serif';
  const sx = Math.min(1, (W - 90) / g.measureText(text).width);
  g.save();
  g.translate(W / 2, H / 2 + 16);
  g.scale(sx, 1);
  g.fillText(text, 0, 0);
  g.restore();
  g.fillStyle = '#4a4d55';
  g.font = 'bold 19px Arial, Helvetica, sans-serif';
  g.fillText('SUNSHINE ISLAND', W / 2, H - 42);
  // badges: polished ring, deep blue enamel, an R for Roggy; round, then a tall oval
  g.fillStyle = '#111113';
  g.fillRect(0, H, W, 128);
  for (const [bx, sx] of [[64, 1], [176, 40 / 64]]) {
    const by = H + 64;
    g.save();
    g.translate(bx, by);
    g.scale(sx, 1);
    let gr = g.createLinearGradient(0, -64, 0, 64);
    gr.addColorStop(0, '#f4f5f7');
    gr.addColorStop(0.5, '#868a90');
    gr.addColorStop(1, '#e6e8eb');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(0, 0, 63, 0, Math.PI * 2);
    g.fill();
    gr = g.createRadialGradient(0, -16, 6, 0, 0, 52);
    gr.addColorStop(0, '#30437c');
    gr.addColorStop(1, '#0c1330');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(0, 0, 51, 0, Math.PI * 2);
    g.fill();
    g.restore();
    g.fillStyle = '#eceff2';
    g.font = `bold ${sx < 1 ? 54 : 66}px Georgia, "Times New Roman", serif`;
    g.fillText('R', bx, by + 4);
  }
  TEX[key] = canvasTexture(c, true, false);
  return TEX[key];
}

/** Squeeze a geometry's 0..1 UVs into one rectangle of the decal texture. */
function atlasUV(g, u0, v0, u1, v1) {
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  return g;
}

// ------------------------------------------------------------------------ the library

const V2 = (v) => new THREE.Vector2(v, v);
const side = (s) => s.side ?? THREE.FrontSide;

/**
 * Finishes by part. `uv`: box-projected UVs, one texture repeat per `uv` metres (or
 * 'planar' for a single face). `lamp`: lit per car by Vehicle (head, tail or brake), at
 * `gain` times the lamp brightness. `matte`: no glossy reflections, so only normals that
 * point backwards need repairs. `trim`: keep this share of triangles (hidden detail).
 */
const PARTS = {
  // the paint keeps the model's colour and name (catalog paint regexes match on the name)
  paint: { make: (s) => boostReflections(new THREE.MeshPhysicalMaterial({ name: s.name || 'paint', color: s.color ? s.color.clone() : new THREE.Color(0.6, 0.02, 0.03), metalness: 0.05, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.03 }), 1.6) },
  glass: { make: (s) => boostReflections(new THREE.MeshPhysicalMaterial({ color: 0x10151a, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.3, depthWrite: false, side: side(s) }), 6) },
  headLamp: { lamp: 'head', make: () => boostReflections(new THREE.MeshStandardMaterial({ color: 0xdfe6ee, metalness: 0.6, roughness: 0.12, emissive: 0xfff4e6, emissiveIntensity: 0 }), 2) },
  tailLens: { lamp: 'tail', gain: 0.35, make: (s) => boostReflections(new THREE.MeshPhysicalMaterial({ color: 0xb8140e, metalness: 0, roughness: 0.08, transparent: true, opacity: 0.78, depthWrite: false, emissive: 0xff1408, emissiveIntensity: 0, side: side(s) }), 2.5) },
  tailLamp: { lamp: 'tail', make: () => new THREE.MeshStandardMaterial({ color: 0x7a0a08, roughness: 0.3, emissive: 0xff1a0a, emissiveIntensity: 0 }) },
  brakeLamp: { lamp: 'brake', make: () => new THREE.MeshStandardMaterial({ color: 0x7a0a08, roughness: 0.3, emissive: 0xff1a0a, emissiveIntensity: 0 }) },
  amber: { make: (s) => boostReflections(new THREE.MeshPhysicalMaterial({ color: 0xff8a10, metalness: 0, roughness: 0.1, transparent: true, opacity: 0.88, depthWrite: false, emissive: 0xff6a00, emissiveIntensity: 0.05, side: side(s) }), 2.5) },
  chrome: { make: () => boostReflections(new THREE.MeshStandardMaterial({ color: 0xf4f4f4, metalness: 1, roughness: 0.06 }), 2.5) },
  satinMetal: { make: () => boostReflections(new THREE.MeshStandardMaterial({ color: 0xa4a7ab, metalness: 1, roughness: 0.3 }), 1.6) },
  alloy: { make: () => boostReflections(new THREE.MeshStandardMaterial({ color: 0xb9bdc2, metalness: 1, roughness: 0.34 }), 1.5) },
  disc: { trim: 0.5, make: () => boostReflections(new THREE.MeshStandardMaterial({ color: 0x6b6d70, metalness: 1, roughness: 0.38 }), 1.2) },
  caliper: { make: () => boostReflections(new THREE.MeshPhysicalMaterial({ color: 0xa3120f, metalness: 0, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08 }), 1.5) },
  tyre: { matte: true, make: () => new THREE.MeshStandardMaterial({ color: 0x262626, metalness: 0, roughness: 0.88 }) },
  blackTrim: { make: () => boostReflections(new THREE.MeshStandardMaterial({ color: 0x1b1b1d, metalness: 0, roughness: 0.45 }), 1.2) },
  blackout: { matte: true, trim: 0.5, make: () => new THREE.MeshStandardMaterial({ color: 0x0c0c0d, metalness: 0, roughness: 0.85 }) },
  cabin: { matte: true, uv: 0.12, make: () => new THREE.MeshStandardMaterial({ color: 0x232427, metalness: 0, roughness: 0.72, normalMap: leatherGrain(), normalScale: V2(0.35) }) },
  leather: { matte: true, uv: 0.09, make: () => new THREE.MeshStandardMaterial({ color: 0x2a2a2d, metalness: 0, roughness: 0.52, normalMap: leatherGrain(), normalScale: V2(0.8) }) },
  leatherRed: { matte: true, uv: 0.09, make: () => new THREE.MeshStandardMaterial({ color: 0x7a1214, metalness: 0, roughness: 0.5, normalMap: leatherGrain(), normalScale: V2(0.8) }) },
  carpet: {
    matte: true,
    uv: 0.05,
    make: () => {
      const t = carpetMaps();
      return new THREE.MeshStandardMaterial({ color: 0x3a3b3e, map: t.map, normalMap: t.normal, roughness: 1, metalness: 0 });
    },
  },
  carbon: {
    uv: 0.032, // 4 mm tows
    make: () => {
      const t = carbonMaps();
      return boostReflections(new THREE.MeshPhysicalMaterial({ map: t.map, normalMap: t.normal, normalScale: V2(0.35), roughness: 0.5, metalness: 0.1, clearcoat: 0.8, clearcoatRoughness: 0.05 }), 0.8);
    },
  },
  gauge: { uv: 'planar', make: () => new THREE.MeshStandardMaterial({ map: gaugeTexture(), emissive: 0xffffff, emissiveMap: gaugeTexture(), emissiveIntensity: 0.55, roughness: 0.25 }) },
};

const norm = (s) => (s || '').toLowerCase().replace(/[\s.-]+/g, '_');
const matches = (key, name) => (key.endsWith('*') ? name.startsWith(key.slice(0, -1)) : name === key);

/**
 * Step 1 (before merging): give every named part its finished material. Parts that share
 * a finish share one material, so the merge still batches them into one draw call.
 */
export function finishParts(root, spec) {
  const made = new Map();
  const fin = {
    spec,
    made,
    get(part, src = {}) {
      if (!made.has(part)) {
        const def = PARTS[part];
        if (!def) throw new Error(`unknown car finish "${part}"`);
        const m = def.make(src);
        if (!m.name) m.name = `finish:${part}`;
        m.userData.part = part;
        made.set(part, m);
      }
      return made.get(part);
    },
  };
  const rules = Object.entries(spec.parts || {}).map(([k, v]) => [norm(k), v]);
  root.traverse((o) => {
    if (!o.isMesh) return;
    const own = norm(o.name);
    const base = own.replace(/_\d+$/, ''); // the loader renames repeats: tire, tire_1, tire_2...
    const parent = norm(o.parent?.name);
    const rule = rules.find(([k]) => matches(k, own)) || rules.find(([k]) => matches(k, base)) || rules.find(([k]) => matches(k, parent));
    if (!rule) return;
    const src = Array.isArray(o.material) ? o.material[0] : o.material;
    o.material = fin.get(rule[1], src || {});
  });
  return fin;
}

/**
 * Step 2 (after merging; body meshes are in car space: x left, y up, z forward).
 * Returns the paint materials, per-car lamp materials and lamp positions for the rig.
 */
export function finishMerged(car, fin) {
  const { spec } = fin;
  car.updateMatrixWorld(true);
  const body = car.children.filter((o) => o.isMesh);
  const ofPart = (part) => body.filter((o) => o.material.userData.part === part);
  const box6 = (b) => new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5]));

  // glossy finishes show every corner whose normal points the wrong way (simplified
  // downloads have many): give those corners proper normals first. Matte ones only need
  // the normals that point backwards fixed.
  car.traverse((o) => {
    if (o.isMesh) o.geometry = repairNormals(o.geometry, PARTS[o.material.userData?.part]?.matte ? 0 : 0.35);
  });

  // brand badges and lettering
  for (const [part, ...b] of spec.strip || []) {
    const box = box6(b);
    for (const o of ofPart(part)) keepTriangles(o.geometry, (c) => !box.containsPoint(c));
  }
  // parts of one lamp mesh that light differently (third brake light, cabin buttons)
  for (const [from, to, ...b] of spec.split || []) {
    const box = box6(b);
    for (const o of ofPart(from)) {
      const g = splitTriangles(o.geometry, (c) => box.containsPoint(c));
      if (!g) continue;
      const into = ofPart(to)[0];
      if (into) appendGeometry(into, g);
      else {
        const m = new THREE.Mesh(g, fin.get(to));
        m.name = `${to}_split`;
        car.add(m);
        body.push(m);
      }
    }
  }
  for (const o of body) o.geometry = compactGeometry(o.geometry);
  if (spec.plates || spec.badges) addDecals(car, body, fin, spec.plates, spec.badges);
  if (spec.calipers) addCalipers(car, fin);

  // pay for the new detail with detail nobody sees (underbody, inner panels, brake
  // discs). A geometry several meshes share (four wheels, say) is done once.
  const done = new Map();
  const once = (o, f) => {
    if (!done.has(o.geometry)) done.set(o.geometry, f(o.geometry));
    o.geometry = done.get(o.geometry);
  };
  car.traverse((o) => {
    const keep = o.isMesh && PARTS[o.material.userData?.part]?.trim;
    if (keep) once(o, (g) => compactGeometry(simplifyGeometry(g, keep, 0.006, true)));
  });

  // textured parts get UVs in metres, so every part shares one texture scale
  done.clear();
  car.traverse((o) => {
    if (!o.isMesh) return;
    const def = PARTS[o.material.userData?.part];
    if (def?.uv === 'planar') once(o, (g) => planarUV(g));
    else if (typeof def?.uv === 'number') once(o, (g) => boxUV(g, def.uv));
  });

  const lamps = { head: [], tail: [], brake: [] };
  for (const [part, m] of fin.made) {
    const def = PARTS[part];
    if (!def?.lamp) continue;
    m.userData.lampGain = def.gain ?? 1;
    lamps[def.lamp].push(m.uuid);
  }
  const front = lampCentres(ofPart('headLamp'));
  const rear = lampCentres(ofPart('tailLamp'));
  return {
    paint: fin.made.has('paint') ? [fin.made.get('paint').uuid] : [],
    lamps,
    lights: front && rear ? { front, rear } : null,
  };
}

// --------------------------------------------------------------------------- details

/**
 * Number plates on the outermost surface under their outline, on a black bracket, and
 * generic badges laid on the body where a ray hits it. All decals share one mesh.
 */
function addDecals(car, body, fin, cfg = {}, badges = []) {
  const [W, H] = cfg.size || [0.305, 0.1525];
  const solid = body.filter((o) => !o.material.transparent);
  const box = new THREE.Box3();
  for (const o of solid) {
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    box.union(o.geometry.boundingBox);
  }
  const ray = new THREE.Raycaster();
  const brackets = [];
  const decals = [];
  for (const [ox, oy, oz, dx, dy, dz, w = 0.05, h = w] of badges) {
    // rays around the rim give the surface's own tilt; t2 runs along the badge's height
    const o = new THREE.Vector3(ox, oy, oz);
    const d = new THREE.Vector3(dx, dy, dz).normalize();
    const t1 = new THREE.Vector3().crossVectors(d, Math.abs(d.y) < 0.9 ? Y_UP : Z_FWD).normalize();
    const t2 = new THREE.Vector3().crossVectors(d, t1);
    const at = (u, v) => {
      ray.set(_a.copy(o).addScaledVector(t1, u).addScaledVector(t2, v), d);
      return ray.intersectObjects(solid, false)[0]?.point || null;
    };
    const rim = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => at((Math.cos((k * Math.PI) / 4) * w) / 2, (Math.sin((k * Math.PI) / 4) * h) / 2));
    if (!rim[0] || !rim[2] || !rim[4] || !rim[6]) continue;
    const n = new THREE.Vector3().subVectors(rim[0], rim[4]).cross(_c.subVectors(rim[2], rim[6])).normalize();
    if (n.dot(d) > 0) n.negate();
    // the centre is where the ray meets the rim's plane: a removed badge can leave a hole
    // in the body there, which the new one covers
    const mid = new THREE.Vector3().add(rim[0]).add(rim[2]).add(rim[4]).add(rim[6]).multiplyScalar(0.25);
    const c = o.clone().addScaledVector(d, _a.subVectors(mid, o).dot(n) / d.dot(n));
    // sit just above the highest point under it, the letter upright (or pointing into the
    // car on a flat bonnet or boot lid) and never mirrored
    const under = [at(0, 0), ...rim].filter(Boolean);
    const lift = Math.max(0, ...under.map((p) => _a.subVectors(p, c).dot(n))) + 0.002;
    const up = Math.abs(n.y) < 0.8 ? Y_UP.clone() : new THREE.Vector3(0, 0, c.z > 0 ? -1 : 1);
    up.addScaledVector(n, -up.dot(n)).normalize();
    const right = new THREE.Vector3().crossVectors(up, n);
    const g = atlasUV(new THREE.CircleGeometry(0.5, 32).scale(w, h, 1), ...(h > w * 1.2 ? BADGE_UV.oval : BADGE_UV.round));
    g.applyMatrix4(new THREE.Matrix4().makeBasis(right, up, n).setPosition(c.addScaledVector(n, lift)));
    decals.push(g);
  }
  for (const [end, y] of [['front', cfg.front], ['rear', cfg.rear]]) {
    if (y == null) continue;
    const dir = end === 'front' ? -1 : 1; // the ray runs along z towards the car
    const z0 = end === 'front' ? box.max.z + 1 : box.min.z - 1;
    const zs = [[0, y], [-W / 2, y - H / 2], [W / 2, y - H / 2], [-W / 2, y + H / 2], [W / 2, y + H / 2]]
      .map(([x, yy]) => {
        ray.set(_a.set(x, yy, z0), _b.set(0, 0, dir));
        return ray.intersectObjects(solid, false)[0]?.point.z;
      })
      .filter((z) => z !== undefined);
    if (zs.length < 3) continue;
    const z = end === 'front' ? Math.max(...zs) : Math.min(...zs);
    const plate = atlasUV(new THREE.PlaneGeometry(W, H), 0, PLATE_V[0], 1, PLATE_V[1]);
    if (end === 'rear') plate.rotateY(Math.PI);
    plate.translate(0, y, z - dir * 0.013);
    decals.push(plate);
    const bracket = new THREE.BoxGeometry(W + 0.022, H + 0.022, 0.012);
    bracket.translate(0, y, z - dir * 0.006);
    brackets.push(bracket);
  }
  if (!decals.length) return;
  const mat = boostReflections(new THREE.MeshStandardMaterial({ name: 'finish:decals', map: decalTexture(cfg.text || 'RGY 001'), roughness: 0.35, metalness: 0.2 }), 1.2);
  mat.userData.part = 'decals';
  const mesh = new THREE.Mesh(mergeGeometries(decals, false), mat);
  mesh.name = 'decals';
  mesh.geometry.computeBoundingSphere();
  car.add(mesh);
  if (!brackets.length) return;
  const trim = body.find((o) => o.material.userData.part === 'blackTrim');
  const g = mergeGeometries(brackets, false);
  if (trim) appendGeometry(trim, g);
  else car.add(new THREE.Mesh(g, fin.get('blackTrim')));
}

/**
 * Brake calipers over each disc, towards the middle of the car. They hang on the wheel
 * pivot (they steer with the wheel but do not spin; the pivot's first child stays `spin`).
 */
function addCalipers(car, fin) {
  const mat = fin.get('caliper');
  for (const pivot of car.children.filter((o) => o.userData.isWheelPivot)) {
    let disc = null;
    pivot.traverse((o) => {
      if (o.isMesh && o.material.userData?.part === 'disc') disc = o;
    });
    if (!disc) continue;
    const b = new THREE.Box3().setFromObject(disc, true); // car space; pivots are not rotated yet
    b.min.sub(pivot.position);
    b.max.sub(pivot.position);
    const size = b.getSize(_a);
    const r = Math.max(size.y, size.z) / 2;
    const cy = (b.min.y + b.max.y) / 2;
    const cz = (b.min.z + b.max.z) / 2;
    const left = pivot.position.x > 0; // +x is the car's left
    const depth = size.x + 0.065;
    const xOut = left ? b.max.x + 0.035 : b.max.x + 0.03;
    const a = pivot.position.z > 0 ? 1.95 : 1.19; // radians from forward, over the top
    const span = 0.95;
    const s = new THREE.Shape();
    s.absarc(0, 0, r + 0.012, a - span / 2, a + span / 2, false);
    s.absarc(0, 0, r * 0.62, a + span / 2, a - span / 2, true);
    s.closePath();
    let g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 6 });
    g.deleteAttribute('uv');
    g = mergeVertices(g, 1e-5); // extrusions come unindexed: share the vertices
    // shape (u, v, extrude) -> car (x = -extrude, y = v, z = u): keeps the winding
    g.applyMatrix4(new THREE.Matrix4().set(0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1));
    g.translate(xOut, cy, cz);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.name = 'caliper';
    pivot.add(m);
  }
}

// -------------------------------------------------------------------- geometry helpers

function centroid(pos, idx, t, out) {
  _a.fromBufferAttribute(pos, idx[t]);
  _b.fromBufferAttribute(pos, idx[t + 1]);
  _c.fromBufferAttribute(pos, idx[t + 2]);
  return out.copy(_a).add(_b).add(_c).divideScalar(3);
}

const indexOf = (list, count) => new THREE.BufferAttribute(count > 65535 ? Uint32Array.from(list) : Uint16Array.from(list), 1);

/** Keep only the triangles whose centroid passes `keep`. */
function keepTriangles(g, keep) {
  ensureIndexed(g);
  const idx = g.index.array;
  const pos = g.attributes.position;
  const out = [];
  for (let t = 0; t < idx.length; t += 3) if (keep(centroid(pos, idx, t, _n))) out.push(idx[t], idx[t + 1], idx[t + 2]);
  if (out.length === idx.length) return;
  g.setIndex(indexOf(out, pos.count));
  g.computeBoundingSphere();
}

/** Move the triangles whose centroid passes `test` into a new geometry (null if none). */
function splitTriangles(g, test) {
  ensureIndexed(g);
  const idx = g.index.array;
  const pos = g.attributes.position;
  const rest = [];
  const moved = [];
  for (let t = 0; t < idx.length; t += 3) (test(centroid(pos, idx, t, _n)) ? moved : rest).push(idx[t], idx[t + 1], idx[t + 2]);
  if (!moved.length) return null;
  const out = g.clone();
  out.setIndex(indexOf(moved, pos.count));
  g.setIndex(indexOf(rest, pos.count));
  return compactGeometry(out);
}

/** Drop the vertices no triangle uses any more (after badges or lamps were cut out). */
function compactGeometry(g) {
  const idx = g.index.array;
  const pos = g.attributes.position;
  const map = new Int32Array(pos.count).fill(-1);
  let n = 0;
  for (let i = 0; i < idx.length; i++) if (map[idx[i]] < 0) map[idx[i]] = n++;
  if (n === pos.count) {
    g.computeBoundingSphere();
    return g;
  }
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(g.attributes)) {
    const s = attr.itemSize;
    const arr = new attr.array.constructor(n * s);
    for (let v = 0; v < pos.count; v++) if (map[v] >= 0) for (let j = 0; j < s; j++) arr[map[v] * s + j] = attr.array[v * s + j];
    out.setAttribute(name, new THREE.BufferAttribute(arr, s, attr.normalized));
  }
  out.setIndex(indexOf(Array.from(idx, (v) => map[v]), n));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/** Append `g` to a merged mesh (one draw call), matching its attributes. */
function appendGeometry(mesh, g) {
  const a = ensureIndexed(mesh.geometry);
  g = ensureIndexed(normalizeAttributes(g));
  for (const k of Object.keys(g.attributes)) if (!a.attributes[k]) g.deleteAttribute(k);
  for (const k of Object.keys(a.attributes)) {
    if (g.attributes[k]) continue;
    const s = a.attributes[k].itemSize;
    g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * s), s));
  }
  g.morphAttributes = {};
  g.clearGroups();
  a.clearGroups();
  const merged = mergeGeometries([a, g], false);
  if (!merged) return;
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  mesh.geometry = merged;
}

/**
 * Box-projected UVs (per triangle, along the dominant axis of its normal), in metres /
 * `tile`. Vertices are split only where neighbouring triangles project differently.
 */
function boxUV(geom, tile) {
  const g = ensureIndexed(geom);
  const pos = g.attributes.position;
  const idx = g.index.array;
  const remap = new Map();
  const from = [];
  const axis = [];
  const first = new Int8Array(pos.count).fill(-1); // the first projection each vertex got
  const out = new Uint32Array(idx.length);
  const n = [0, 0, 0];
  for (let t = 0; t < idx.length; t += 3) {
    _a.fromBufferAttribute(pos, idx[t]);
    _b.fromBufferAttribute(pos, idx[t + 1]).sub(_a);
    _c.fromBufferAttribute(pos, idx[t + 2]).sub(_a);
    _n.crossVectors(_b, _c);
    n[0] = Math.abs(_n.x);
    n[1] = Math.abs(_n.y);
    n[2] = Math.abs(_n.z);
    let k = n[0] >= n[1] && n[0] >= n[2] ? 0 : n[1] >= n[2] ? 1 : 2;
    // keep a neighbour's projection when it stretches the texture less than 1.6x: far
    // fewer seams (and split vertices) on curved parts such as seats
    for (let c = 0; c < 3; c++) {
      const f = first[idx[t + c]];
      if (f >= 0 && f !== k && n[f] >= 0.62 * n[k]) {
        k = f;
        break;
      }
    }
    for (let c = 0; c < 3; c++) {
      const v = idx[t + c];
      const key = v * 3 + k;
      let ni = remap.get(key);
      if (ni === undefined) {
        ni = from.length;
        remap.set(key, ni);
        from.push(v);
        axis.push(k);
        if (first[v] < 0) first[v] = k;
      }
      out[t + c] = ni;
    }
  }
  const count = from.length;
  const res = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(g.attributes)) {
    if (name === 'uv') continue;
    const s = attr.itemSize;
    const arr = new Float32Array(count * s);
    for (let i = 0; i < count; i++) for (let c = 0; c < s; c++) arr[i * s + c] = attr.getComponent(from[i], c);
    res.setAttribute(name, new THREE.BufferAttribute(arr, s));
  }
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const v = from[i];
    const k = axis[i];
    uv[i * 2] = (k === 0 ? pos.getZ(v) : pos.getX(v)) / tile;
    uv[i * 2 + 1] = (k === 1 ? pos.getZ(v) : pos.getY(v)) / tile;
  }
  res.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  res.setIndex(count > 65535 ? new THREE.BufferAttribute(out, 1) : indexOf(out, count));
  res.computeBoundingBox();
  res.computeBoundingSphere();
  return res;
}

/** One texture across a single face seen from behind it (-z): instrument faces. */
function planarUV(g) {
  ensureIndexed(g);
  const pos = g.attributes.position;
  const idx = g.index.array;
  const box = new THREE.Box3();
  for (let i = 0; i < idx.length; i++) box.expandByPoint(_a.fromBufferAttribute(pos, idx[i]));
  const size = box.getSize(_b);
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (box.max.x - pos.getX(i)) / (size.x || 1); // the driver's right is -x
    uv[i * 2 + 1] = (pos.getY(i) - box.min.y) / (size.y || 1);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** Area-weighted centre of a lamp on each side of the car: [left (+x), right (-x)]. */
function lampCentres(meshes) {
  const sum = [new THREE.Vector3(), new THREE.Vector3()];
  const w = [0, 0];
  for (const o of meshes) {
    const g = o.geometry;
    const pos = g.attributes.position;
    const idx = g.index.array;
    for (let t = 0; t < idx.length; t += 3) {
      centroid(pos, idx, t, _n);
      const area = _b.subVectors(_b, _a).cross(_c.sub(_a)).length() / 2;
      const s = _n.x >= 0 ? 0 : 1;
      sum[s].addScaledVector(_n, area);
      w[s] += area;
    }
  }
  if (!w[0] || !w[1]) return null;
  return [sum[0].divideScalar(w[0]), sum[1].divideScalar(w[1])];
}
