import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader, DRACO_GLTF_CONFIG } from 'three/addons/loaders/DRACOLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { CATALOG, CATALOG_BY_ID, LOAD_BUDGET } from './ModelCatalog.js';
import { resolveSource, hostLabel } from './ModelSources.js';
import { triangleCount, mergeByMaterial, simplifyToBudget, dedupeMaterials, initSimplifier, boxOf } from './GeometryTools.js';

import { makeFallback } from './Fallbacks.js';

const CACHE_NAME = 'roggy-models-v1';
const _box = new THREE.Box3();
const _v = new THREE.Vector3();

/** A loaded, normalized model template. Instantiate it as many times as you like. */
export class ModelAsset {
  constructor(key, entry) {
    this.key = key;
    this.entry = entry;
    this.name = entry?.name || key;
    this.type = entry?.type || 'prop';
    this.root = null; // normalized template (feet/wheels on y=0, facing +Z)
    this.clips = [];
    this.skinned = false;
    this.url = '';
    this.source = '';
    this.bytes = 0;
    this.triangles = 0;
    this.fallback = false;
    this.cache = new Map(); // derived data (vehicle rig, instancing parts...)
  }

  instantiate() {
    const o = this.skinned ? SkeletonUtils.clone(this.root) : this.root.clone(true);
    o.userData.asset = this;
    return o;
  }

  /** Find an animation clip by catalog alias (walk/run...), exact name, regex or index. */
  clip(alias) {
    const map = this.entry?.anims || {};
    const want = alias in map ? map[alias] : alias;
    if (typeof want === 'number') return this.clips[want] || null;
    if (want == null) return null;
    const exact = this.clips.find((c) => c.name === want);
    if (exact) return exact;
    const re = want instanceof RegExp ? want : new RegExp(`(^|[^a-z])${String(want)}`, 'i');
    return this.clips.find((c) => re.test(c.name)) || null;
  }

  get size() {
    return boxOf(this.root).getSize(new THREE.Vector3());
  }
}

export class Assets {
  constructor(engine) {
    this.engine = engine;
    this.catalog = CATALOG;
    this.models = new Map(); // key -> Promise<ModelAsset>
    this.downloads = new Map(); // url -> record
    this.pack = null;
    this.sketchfabToken = '';
    this.textureLoader = new THREE.TextureLoader();

    // decoder files ship with three.js; Vite bundles them next to the app
    this.draco = new DRACOLoader();
    this.draco.setDecoderPath(DRACO_GLTF_CONFIG);
  }

  async init() {
    await initSimplifier(); // WASM, needed synchronously once models arrive
    try {
      const r = await fetch('./models/manifest.json', { cache: 'no-cache' });
      if (r.ok) {
        this.pack = await r.json();
        console.info(`[assets] offline model pack found: ${Object.keys(this.pack.models || {}).length} models`);
      }
    } catch {
      this.pack = null;
    }
    try {
      this.sketchfabToken = localStorage.getItem('roggy.sketchfabToken') || '';
    } catch { /* storage unavailable */ }
  }

  gltfLoader(manager) {
    const l = new GLTFLoader(manager);
    l.setDRACOLoader(this.draco);
    l.setMeshoptDecoder(MeshoptDecoder);
    return l;
  }

  // ------------------------------------------------------------------ downloads

  track(url, name, label, total = 0) {
    const rec = { url, name, label, loaded: 0, total, state: 'loading', started: performance.now() };
    this.downloads.set(url, rec);
    this.engine.events.emit('download', rec);
    return rec;
  }

  async openCache() {
    try {
      return await caches.open(CACHE_NAME);
    } catch {
      return null; // sandboxed or private mode
    }
  }

  /** Fetch bytes with progress, Cache Storage for repeat visits, and Git-LFS detection. */
  async fetchBytes(url, rec) {
    const cache = /^https?:/.test(url) && !url.startsWith(location.origin) ? await this.openCache() : null;
    if (cache) {
      try {
        const hit = await cache.match(url);
        if (hit) {
          const buf = await hit.arrayBuffer();
          rec.loaded = rec.total = buf.byteLength;
          rec.cached = true;
          return buf;
        }
      } catch { /* ignore */ }
    }
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    rec.total = +res.headers.get('content-length') || rec.total || 0;
    let buf;
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader();
      const chunks = [];
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        n += value.byteLength;
        rec.loaded = n;
        this.engine.events.emit('download', rec);
      }
      const out = new Uint8Array(n);
      let o = 0;
      for (const c of chunks) {
        out.set(c, o);
        o += c.byteLength;
      }
      buf = out.buffer;
    } else {
      buf = await res.arrayBuffer();
    }
    rec.loaded = buf.byteLength;
    if (!rec.total) rec.total = buf.byteLength;
    const head = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(64, buf.byteLength)));
    if (head.startsWith('version https://git-lfs')) throw new Error('Git LFS pointer (trying LFS mirror)');
    if (/^\s*<(!doctype|html)/i.test(head)) throw new Error('got an HTML page instead of a model');
    if (cache) cache.put(url, new Response(buf.slice(0), { headers: { 'content-type': 'application/octet-stream' } })).catch(() => {});
    return buf;
  }

  // ------------------------------------------------------------------ loading

  /**
   * Load a model by catalog id, source string (gh:/polyhaven:/URL) or File.
   * Always resolves: if every source fails you get a procedural fallback (asset.fallback = true).
   */
  load(idOrSpec, opts = {}) {
    const isFile = idOrSpec instanceof File || idOrSpec instanceof Blob;
    const key = isFile ? `file:${idOrSpec.name}:${idOrSpec.size}:${idOrSpec.lastModified}` : String(idOrSpec) + (opts.type ? '|' + opts.type : '');
    if (!this.models.has(key)) this.models.set(key, this._load(key, idOrSpec, opts));
    return this.models.get(key);
  }

  async _load(key, idOrSpec, opts) {
    const entry = (!opts.type && typeof idOrSpec === 'string' && CATALOG_BY_ID.get(idOrSpec)) || null;
    const meta = entry || {
      id: key,
      name: opts.name || (idOrSpec.name ?? String(idOrSpec).split(/[/:]/).pop()),
      type: opts.type || 'prop',
      src: [idOrSpec],
      ...opts,
    };
    const asset = new ModelAsset(key, meta);
    const errors = [];
    const packed = entry && this.pack?.models?.[entry.id];
    const sketchfabToken = this.sketchfabToken;
    // Candidates in order: the offline pack, then each source's mirrors. Sources resolve
    // lazily, so a model found in the pack never calls the Poly Haven or Sketchfab APIs.
    async function* plans() {
      if (packed) yield { url: new URL(packed, location.href).href, label: 'offline pack', name: entry.name };
      for (const src of meta.src || []) {
        let list = [];
        try {
          list = await resolveSource(src, { sketchfabToken });
        } catch (err) {
          errors.push(err.message);
        }
        yield* list;
      }
    }

    for await (const plan of plans()) {
      const rec = this.track(plan.url, meta.name, plan.label || hostLabel(plan.url), (meta.mb || 0) * 1e6);
      try {
        const { root, clips } = await this.parsePlan(plan, rec);
        asset.url = plan.url;
        asset.source = plan.label || hostLabel(plan.url);
        asset.bytes = rec.loaded;
        this.finish(asset, root, clips);
        rec.state = 'done';
        this.engine.events.emit('download', rec);
        this.engine.events.emit('model-loaded', asset);
        return asset;
      } catch (err) {
        rec.state = 'failed';
        rec.error = err.message;
        this.engine.events.emit('download', rec);
        errors.push(`${plan.label}: ${err.message}`);
        console.warn(`[assets] ${meta.name} from ${plan.url} failed:`, err);
      }
    }

    // everything failed -> procedural stand-in so the game keeps working offline
    asset.fallback = true;
    asset.source = 'procedural fallback';
    asset.errors = errors;
    const fb = makeFallback(meta);
    this.finish(asset, fb.root, fb.clips);
    this.engine.events.emit('model-failed', asset, errors);
    return asset;
  }

  async parsePlan(plan, rec) {
    const bytes = plan.file ? await plan.file.arrayBuffer() : await this.fetchBytes(plan.url, rec);
    if (plan.file) rec.loaded = rec.total = bytes.byteLength;
    const head = new Uint8Array(bytes, 0, Math.min(32, bytes.byteLength));
    const magic = new TextDecoder().decode(head);
    const name = (plan.name || plan.url).toLowerCase();
    const base = plan.file ? '' : THREE.LoaderUtils.extractUrlBase(plan.url);

    const manager = new THREE.LoadingManager();
    if (plan.urlMap) {
      manager.setURLModifier((u) => {
        for (const [rel, abs] of plan.urlMap) if (u.endsWith(rel) || u.endsWith(encodeURI(rel))) return abs;
        return u;
      });
    }

    if (magic.startsWith('glTF') || magic.trimStart().startsWith('{') || /\.gl(b|tf)$/.test(name)) {
      const data = magic.startsWith('glTF') ? bytes : new TextDecoder().decode(bytes);
      const gltf = await this.gltfLoader(manager).parseAsync(data, base);
      return { root: gltf.scene || gltf.scenes[0], clips: gltf.animations || [] };
    }
    if (magic.startsWith('Kaydara FBX') || magic.startsWith('; FBX') || name.endsWith('.fbx')) {
      const group = new FBXLoader(manager).parse(bytes, base);
      return { root: group, clips: group.animations || [] };
    }
    const text = new TextDecoder().decode(bytes);
    if (/^(v|o|g|#|mtllib|vn|vt|f|s) /m.test(text.slice(0, 4000)) || name.endsWith('.obj')) {
      return { root: new OBJLoader(manager).parse(text), clips: [] };
    }
    throw new Error('Unknown model format (supported: .glb .gltf .fbx .obj)');
  }

  finish(asset, root, clips) {
    asset.clips = clips;
    this.prepare(root);
    asset.root = this.normalize(root, asset.entry, clips);
    let skinned = false;
    asset.root.traverse((o) => { if (o.isSkinnedMesh) skinned = true; });
    asset.skinned = skinned;
    asset.triangles = asset.sourceTriangles = triangleCount(asset.root);
    // runtime triangle budget: photo-scanned and film-quality downloads are often
    // 200k-2M triangles. Careful (topology-preserving) simplification keeps the look.
    const type = asset.entry?.type || 'prop';
    const budget = asset.entry?.budget ?? LOAD_BUDGET[type] ?? LOAD_BUDGET.prop;
    if (asset.triangles > budget * 1.15) {
      const careful = !(type === 'prop' && asset.entry?.budget);
      asset.triangles = simplifyToBudget(asset.root, budget, { error: careful ? 0.008 : 0.02, careful });
    }
  }

  /** Material/shadow fix-ups that make arbitrary downloaded models render well in the city. */
  prepare(root) {
    const aniso = this.engine.renderer?.maxAnisotropy || 4;
    const remove = [];
    root.traverse((o) => {
      if (o.isLight || o.isCamera) remove.push(o);
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.isSkinnedMesh) o.frustumCulled = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const out = mats.map((m) => this.fixMaterial(m, aniso));
      o.material = Array.isArray(o.material) ? out : out[0];
      if (out.every((m) => m.transparent && m.opacity < 0.6)) o.castShadow = false;
    });
    for (const o of remove) o.removeFromParent();
  }

  fixMaterial(m, aniso) {
    if (!m) return new THREE.MeshStandardMaterial({ color: 0x999999, roughness: 0.7 });
    if (m.userData.roggy) return m;
    // Phong/Lambert from FBX/OBJ -> PBR so everything reacts to the sky light the same way
    if (m.isMeshPhongMaterial || m.isMeshLambertMaterial || m.isMeshBasicMaterial) {
      const s = new THREE.MeshStandardMaterial({
        name: m.name, color: m.color, map: m.map, normalMap: m.normalMap || null, emissive: m.emissive || new THREE.Color(0),
        emissiveMap: m.emissiveMap || null, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest,
        side: m.side, roughness: m.isMeshPhongMaterial ? THREE.MathUtils.clamp(1 - (m.shininess || 30) / 120, 0.25, 0.9) : 0.8, metalness: 0,
        vertexColors: m.vertexColors,
      });
      m = s;
    }
    if (m.transmission > 0) {
      // glass via transmission needs an extra full-scene render per frame: use fast glass instead
      m.transmission = 0;
      m.transparent = true;
      m.opacity = Math.min(m.opacity, 0.32);
      m.depthWrite = false;
      m.roughness = Math.min(m.roughness ?? 0.1, 0.08);
      m.metalness = 0.1;
    }
    for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
      if (m[k]) m[k].anisotropy = aniso;
    }
    m.userData.roggy = true;
    return m;
  }

  /**
   * Wrap the raw model so the template root sits on y=0, is centered on x/z,
   * faces +Z, and has a sensible real-world size.
   */
  normalize(raw, entry = {}, clips = []) {
    const root = new THREE.Group();
    root.name = (entry.name || 'model') + ' (normalized)';
    const orient = new THREE.Group();
    orient.name = 'orient';
    root.add(orient);
    orient.add(raw);
    const fwd = entry.forward || '+z';
    orient.rotation.y = { '+z': 0, '-z': Math.PI, '+x': -Math.PI / 2, '-x': Math.PI / 2 }[fwd] ?? 0;

    root.updateMatrixWorld(true);
    _box.setFromObject(orient, true);
    if (_box.isEmpty()) return root;
    const size = _box.getSize(_v);
    let s = 1;
    const type = entry.type || 'prop';
    if (entry.scale) s = entry.scale;
    else if (entry.height) s = entry.height / size.y;
    else if (entry.length && type !== 'vehicle') s = entry.length / Math.max(size.x, size.z);
    else if (entry.maxDim) s = entry.maxDim / Math.max(size.x, size.y, size.z);
    else if (type === 'character') s = 1.8 / size.y;
    else if (type === 'vehicle') s = 1; // VehicleRig scales from the wheelbase
    else {
      const m = Math.max(size.x, size.y, size.z);
      if (m > 60) s = m > 600 ? 0.01 : 4 / m; // centimetre exports / huge scenes
      else if (m < 0.05) s = 1 / m;
    }
    orient.scale.setScalar(s);
    root.updateMatrixWorld(true);
    _box.setFromObject(orient, true);
    const c = _box.getCenter(_v);
    orient.position.set(-c.x, -_box.min.y, -c.z);
    root.updateMatrixWorld(true);
    return root;
  }

  // ------------------------------------------------------------------ derived data

  /**
   * Static model -> list of { geometry, material } in template space, merged per material
   * and simplified to the entry's triangle budget. Used for GPU instancing of city props.
   */
  async instancingParts(asset, budgetOverride) {
    const key = 'parts:' + (budgetOverride || '');
    if (asset.cache.has(key)) return asset.cache.get(key);
    const p = (async () => {
      const copy = asset.root.clone(true);
      const budget = budgetOverride || asset.entry?.budget || 6000;
      await initSimplifier();
      dedupeMaterials(copy);
      simplifyToBudget(copy, budget);
      mergeByMaterial(copy);
      copy.updateMatrixWorld(true);
      const parts = [];
      copy.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
        g.computeBoundingSphere();
        parts.push({ geometry: g, material: o.material, castShadow: o.castShadow });
      });
      const box = boxOf(copy);
      return { parts, box, triangles: triangleCount(copy) };
    })();
    asset.cache.set(key, p);
    return p;
  }

  /** Loads several catalog models in parallel; resolves when all settled. */
  loadAll(ids, opts) {
    return Promise.all(ids.map((id) => this.load(id, opts)));
  }

  totals() {
    let loaded = 0;
    let total = 0;
    let active = 0;
    for (const r of this.downloads.values()) {
      loaded += r.loaded;
      total += Math.max(r.total, r.loaded);
      if (r.state === 'loading') active++;
    }
    return { loaded, total, active };
  }
}
