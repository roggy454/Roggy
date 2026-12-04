#!/usr/bin/env node
/**
 * Offline model pack.
 *
 * Downloads every catalog model marked `pack: true` (from GitHub, Babylon.js, Poly Haven…)
 * into public/models/ as one self-contained, optimised .glb each and writes
 * public/models/manifest.json. When that manifest exists the engine loads catalog models
 * from it first, so the game also runs where the network is blocked (sandboxed pages,
 * offline demos, kiosks).
 *
 * Each model gets the same treatment the engine applies at load time, done once ahead:
 *   - external buffers / textures embedded (Poly Haven, Kenney), Draco decoded
 *   - simplified to the catalog's triangle budget (meshoptimizer)
 *   - textures resized to 1024 px and converted to WebP (needs the `sharp` package)
 *   - geometry quantised and meshopt-compressed (EXT_meshopt_compression)
 *
 *   npm run fetch-models                 all pack models
 *   npm run fetch-models -- xbot fox     only these ids
 *
 * Behind an HTTPS proxy, Node's fetch needs NODE_USE_ENV_PROXY=1 (Node 22.21+).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO, Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, meshopt, textureCompress, compactPrimitive } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { CATALOG, LOAD_BUDGET } from '../src/engine/ModelCatalog.js';
import { resolveSource } from '../src/engine/ModelSources.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, 'public', 'models');
const only = new Set(process.argv.slice(2));
const COMPRESSION = new Set(['KHR_draco_mesh_compression', 'EXT_meshopt_compression']);

let sharp = null;
try {
  sharp = (await import('sharp')).default;
} catch {
  console.warn('sharp is not installed: textures are kept as they are (npm i -D sharp to compress them)');
}

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.WARN)).registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
});

const mb = (n) => `${(n / 1e6).toFixed(2)} MB`;

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'roggy-engine-fetch-models' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const head = new TextDecoder().decode(bytes.slice(0, 64));
  if (head.startsWith('version https://git-lfs')) throw new Error(`Git LFS pointer at ${url}`);
  if (/^\s*<(!doctype|html)/i.test(head)) throw new Error(`HTML page instead of a model at ${url}`);
  return bytes;
}

/** Splits a .glb into its JSON and binary chunks. */
function parseGlb(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let json = null;
  let bin = null;
  for (let off = 12; off + 8 <= bytes.byteLength;) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const chunk = bytes.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === 0x004e4942) bin = chunk;
    off += 8 + len;
  }
  return { json, bin };
}

/** Downloads a plan into a gltf-transform Document (all external files embedded). */
async function readDocument(plan) {
  const bytes = await get(plan.url);
  const isGlb = new TextDecoder().decode(bytes.slice(0, 4)) === 'glTF';
  let json;
  const resources = {};
  if (isGlb) {
    const glb = parseGlb(bytes);
    json = glb.json;
    if (glb.bin) resources['@glb.bin'] = glb.bin;
  } else {
    const text = new TextDecoder().decode(bytes);
    if (!(/\.gltf(\?|#|$)/i.test(plan.url) || text.trimStart().startsWith('{'))) return null; // fbx / obj
    json = JSON.parse(text);
  }
  const uris = [...(json.buffers || []), ...(json.images || [])].map((x) => x.uri).filter((u) => u && !u.startsWith('data:'));
  for (const uri of uris) {
    // Poly Haven keeps textures elsewhere on its CDN: the plan maps relative paths to URLs
    const abs = plan.urlMap?.get(uri) ?? plan.urlMap?.get(decodeURIComponent(uri)) ?? new URL(uri, plan.url).href;
    resources[uri] = await get(abs);
  }
  const doc = await io.readJSON({ json, resources });
  for (const ext of doc.getRoot().listExtensionsUsed()) if (COMPRESSION.has(ext.extensionName)) ext.dispose();
  return doc;
}

function triangleCount(doc) {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== Primitive.Mode.TRIANGLES) continue;
      const idx = prim.getIndices();
      n += (idx ? idx.getCount() : prim.getAttribute('POSITION').getCount()) / 3;
    }
  }
  return Math.round(n);
}

/** Same strategy as GeometryTools.simplifyGeometry in the engine. */
function simplifyPrimitive(doc, prim, ratio, error, careful) {
  if (prim.getMode() !== Primitive.Mode.TRIANGLES) return;
  const pos = prim.getAttribute('POSITION');
  const count = pos.getCount();
  const positions = new Float32Array(count * 3);
  const el = [0, 0, 0];
  for (let i = 0; i < count; i++) positions.set(pos.getElement(i, el), i * 3);
  const idx = prim.getIndices();
  const indices = idx ? Uint32Array.from(idx.getArray()) : Uint32Array.from({ length: count }, (_, i) => i);
  const target = Math.max(36, Math.floor((indices.length * ratio) / 3) * 3);
  if (target >= indices.length) return;
  let [out] = MeshoptSimplifier.simplify(indices, positions, 3, target, error, careful ? [] : ['Prune']);
  if (out.length > target * 1.5) {
    const [perm] = MeshoptSimplifier.simplify(indices, positions, 3, target, error, careful ? ['Permissive'] : ['Permissive', 'Prune']);
    if (perm.length >= 3 && perm.length < out.length) out = perm;
  }
  if (!careful && out.length > target * 1.5) {
    const [sloppy] = MeshoptSimplifier.simplifySloppy(indices, positions, 3, null, target, Math.max(0.06, error * 3));
    if (sloppy.length >= 36 && sloppy.length < out.length) out = sloppy;
  }
  if (out.length < 3 || out.length >= indices.length) return;
  const buffer = doc.getRoot().listBuffers()[0];
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(count > 65535 ? out : new Uint16Array(out)).setBuffer(buffer));
  compactPrimitive(prim);
}

async function optimize(doc, entry) {
  const before = triangleCount(doc);
  const type = entry.type || 'prop';
  const budget = entry.budget ?? LOAD_BUDGET[type] ?? LOAD_BUDGET.prop;
  if (before > budget * 1.15) {
    const careful = !(type === 'prop' && entry.budget);
    const ratio = budget / before;
    const seen = new Set();
    for (const mesh of doc.getRoot().listMeshes()) {
      for (const prim of mesh.listPrimitives()) {
        if (seen.has(prim)) continue;
        seen.add(prim);
        simplifyPrimitive(doc, prim, ratio, careful ? 0.008 : 0.02, careful);
      }
    }
  }
  await doc.transform(dedup(), prune());
  if (sharp) {
    const small = type === 'prop' && entry.budget && entry.budget < 2000;
    await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: small ? [512, 512] : [1024, 1024], quality: 82 }));
  }
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  return { before, after: triangleCount(doc) };
}

await fs.mkdir(OUT, { recursive: true });
const manifestPath = path.join(OUT, 'manifest.json');
let manifest = { models: {}, credits: {} };
try {
  manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
} catch { /* first run */ }

const entries = CATALOG.filter((e) => e.pack && (!only.size || only.has(e.id)));
let total = 0;
let failed = 0;
for (const entry of entries) {
  let done = null;
  const errors = [];
  for (const src of entry.src) {
    let plans = [];
    try {
      plans = await resolveSource(src);
    } catch (err) {
      errors.push(err.message);
      continue;
    }
    for (const plan of plans) {
      try {
        const doc = await readDocument(plan);
        if (doc) {
          const tris = await optimize(doc, entry);
          done = { data: await io.writeBinary(doc), ext: 'glb', from: plan.url, tris };
        } else {
          const ext = (plan.url.match(/\.(fbx|obj)(\?|#|$)/i) || [])[1];
          if (!ext) throw new Error(`Unknown model format at ${plan.url}`);
          done = { data: await get(plan.url), ext: ext.toLowerCase(), from: plan.url };
        }
        break;
      } catch (err) {
        errors.push(err.message);
      }
    }
    if (done) break;
  }
  if (!done) {
    failed++;
    console.error(`✗ ${entry.id}: ${errors.join(' | ')}`);
    continue;
  }
  const file = `${entry.id}.${done.ext}`;
  await fs.writeFile(path.join(OUT, file), done.data);
  total += done.data.byteLength;
  manifest.models[entry.id] = `models/${file}`;
  manifest.credits[entry.id] = { name: entry.name, author: entry.author, license: entry.license, site: entry.site, source: done.from };
  const tris = done.tris ? `${done.tris.before} → ${done.tris.after} tris` : '';
  console.log(`✓ ${entry.id.padEnd(15)} ${mb(done.data.byteLength).padStart(9)}  ${tris.padEnd(24)} ${done.from}`);
}
// forget models that are no longer in the pack
const keep = new Set(CATALOG.filter((e) => e.pack).map((e) => e.id));
for (const id of Object.keys(manifest.models)) {
  if (!keep.has(id)) {
    delete manifest.models[id];
    delete manifest.credits[id];
  }
}
manifest.generated = new Date().toISOString();
await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
console.log(`\n${entries.length - failed}/${entries.length} models, ${mb(total)} → ${path.relative(ROOT, OUT)}`);
if (failed) process.exitCode = 1;
