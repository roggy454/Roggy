import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as TX from '../engine/Textures.js';
import { ChunkedInstances } from '../engine/Instancing.js';
import { HALF, SIDEWALK, CURB, N, blockCenter } from './City.js';

// Script-generated trees (curved tapered trunks, drooping alpha-textured fronds),
// instanced across the island. Each variant is a real mesh, not stacked primitives.

function trunkGeometry(curve, segments, radial, r0, r1) {
  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  const frames = curve.computeFrenetFrames(segments, false);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const p = curve.getPointAt(t);
    const N1 = frames.normals[i];
    const B = frames.binormals[i];
    const r = THREE.MathUtils.lerp(r0, r1, t) * (1 + 0.06 * Math.sin(t * 40)); // ring bulges
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const n = new THREE.Vector3().addScaledVector(N1, Math.cos(a)).addScaledVector(B, Math.sin(a)).normalize();
      pos.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r);
      nor.push(n.x, n.y, n.z);
      uv.push(j / radial, t * 6);
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function frondGeometry(length, width, droop) {
  const g = new THREE.PlaneGeometry(width, length, 2, 10);
  g.translate(0, length / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const x = p.getX(i);
    const t = y / length;
    // arc outward then droop; fold the leaflets into a shallow V
    const ang = t * droop;
    const reach = Math.sin(ang) * length * 0.9;
    const fall = (1 - Math.cos(ang)) * length * 0.75;
    p.setXYZ(i, x * (1 - t * 0.3), reach * 0.25 - fall + Math.abs(x) * 0.35, reach);
  }
  g.computeVertexNormals();
  return g;
}

function makePalm(seed) {
  const r = TX.rng(seed);
  const h = 7 + r() * 5;
  const lean = new THREE.Vector3((r() - 0.5) * 2.2, 0, (r() - 0.5) * 2.2);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(lean.x * 0.2, h * 0.35, lean.z * 0.2),
    new THREE.Vector3(lean.x * 0.6, h * 0.7, lean.z * 0.6),
    new THREE.Vector3(lean.x, h, lean.z),
  ]);
  const trunk = trunkGeometry(curve, 14, 8, 0.26, 0.16);
  const top = curve.getPointAt(1);
  const fronds = [];
  const n = 11 + Math.floor(r() * 4);
  for (let k = 0; k < n; k++) {
    const f = frondGeometry(3.6 + r() * 1.4, 1.5, 1.6 + r() * 0.6);
    f.rotateX(-0.25 - r() * 0.35);
    f.rotateY((k / n) * Math.PI * 2 + r() * 0.3);
    f.translate(top.x, top.y - 0.1, top.z);
    fronds.push(f);
  }
  const nuts = [];
  for (let k = 0; k < 4; k++) {
    const s = new THREE.SphereGeometry(0.13, 8, 6);
    const a = r() * Math.PI * 2;
    s.translate(top.x + Math.cos(a) * 0.25, top.y - 0.35, top.z + Math.sin(a) * 0.25);
    nuts.push(s);
  }
  // coconuts share the trunk's draw call (bark-brown suits them)
  return { trunk: mergeGeometries([trunk, ...nuts]), crown: mergeGeometries(fronds), height: h };
}

function makeRoundTree(seed) {
  const r = TX.rng(seed);
  const h = 3.2 + r() * 1.6;
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3((r() - 0.5) * 0.4, h * 0.5, (r() - 0.5) * 0.4),
    new THREE.Vector3((r() - 0.5) * 0.6, h, (r() - 0.5) * 0.6),
  ]);
  const trunk = trunkGeometry(curve, 6, 7, 0.24, 0.14);
  const top = curve.getPointAt(1);
  const blobs = [];
  const n = 5 + Math.floor(r() * 3);
  for (let k = 0; k < n; k++) {
    const rad = 1.4 + r() * 1.2;
    const g = new THREE.IcosahedronGeometry(rad, 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(p, i);
      v.multiplyScalar(1 + (Math.sin(v.x * 3.1 + seed) + Math.cos(v.z * 2.7 + v.y * 2.1)) * 0.07);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    const a = (k / n) * Math.PI * 2;
    const d = k === 0 ? 0 : 1.3 + r() * 0.6;
    g.translate(top.x + Math.cos(a) * d, top.y + 1.2 + (k === 0 ? 1.0 : r() * 0.8), top.z + Math.sin(a) * d);
    blobs.push(g.index ? g.toNonIndexed() : g);
  }
  const crown = mergeGeometries(blobs);
  crown.computeVertexNormals();
  // per-vertex colour variation
  const col = new Float32Array(crown.attributes.position.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < crown.attributes.position.count; i++) {
    c.setHSL(0.27 + r() * 0.05, 0.45 + r() * 0.15, 0.22 + r() * 0.1);
    col.set([c.r, c.g, c.b], i * 3);
  }
  crown.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return { trunk, crown, height: h };
}

export class Vegetation {
  constructor(game, city) {
    this.game = game;
    this.city = city;
    this.engine = game.engine;
    this.sets = [];
  }

  build() {
    const { scene, physics } = this.engine;
    const barkMat = new THREE.MeshStandardMaterial({ map: TX.bark(128), roughness: 0.95 });
    const frondMat = new THREE.MeshStandardMaterial({ map: TX.palmFrond(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.75 });
    const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
    const maxD = this.engine.quality.drawDistance * 0.75;

    const palms = [0, 1, 2, 3].map((k) => makePalm(100 + k));
    const trees = [0, 1, 2].map((k) => makeRoundTree(300 + k));
    const palmSpots = palms.map(() => []);
    const treeSpots = trees.map(() => []);
    const rand = TX.rng(4242);
    const addPalm = (x, z, y = CURB) => palmSpots[Math.floor(rand() * palms.length)].push({ x, y, z, rotY: rand() * Math.PI * 2, scale: 0.85 + rand() * 0.3 });
    const addTree = (x, z, y = CURB) => treeSpots[Math.floor(rand() * trees.length)].push({ x, y, z, rotY: rand() * Math.PI * 2, scale: 0.85 + rand() * 0.35 });

    for (const b of this.city.blocks) {
      // sidewalk palms, offset from the street lamps
      const inset = 1.3;
      for (let t = 12 + 8; t < 96 - 12; t += 26) {
        if (b.district === 'downtown' && rand() < 0.5) continue;
        addPalm(b.x0 + t, b.z0 + inset);
        addPalm(b.x0 + t, b.z1 - inset);
        addPalm(b.x0 + inset, b.z0 + t);
        addPalm(b.x1 - inset, b.z0 + t);
      }
      if (b.district === 'park') {
        for (let k = 0; k < 28; k++) addTree(THREE.MathUtils.lerp(b.x0 + 10, b.x1 - 10, rand()), THREE.MathUtils.lerp(b.z0 + 10, b.z1 - 10, rand()), CURB + 0.02);
      }
      if (b.district === 'plaza') {
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2;
          addPalm(b.cx + Math.cos(a) * 30, b.cz + Math.sin(a) * 30);
        }
      }
      if (b.district === 'suburb') {
        for (let k = 0; k < 10; k++) addTree(THREE.MathUtils.lerp(b.x0 + 8, b.x1 - 8, rand()), THREE.MathUtils.lerp(b.z0 + 8, b.z1 - 8, rand()), CURB + 0.02);
      }
    }
    // beach palms and island woods outside the grid
    for (let k = 0; k < 520; k++) {
      const x = (rand() - 0.5) * 1200;
      const z = (rand() - 0.5) * 1100;
      if (Math.abs(x) < HALF + 12 && Math.abs(z) < HALF + 12) continue;
      const h = this.city.terrainHeight(x, z);
      if (h < -0.15) continue;
      if (x > HALF + 30 || rand() < 0.5) addPalm(x, z, h - 0.1);
      else addTree(x, z, h - 0.1);
    }

    palms.forEach((p, k) => {
      const set = new ChunkedInstances(scene, [
        { geometry: p.trunk, material: barkMat },
        { geometry: p.crown, material: frondMat },
      ], { name: `palm-${k}`, maxDistance: maxD });
      set.set(palmSpots[k]);
      this.sets.push(set);
    });
    trees.forEach((t, k) => {
      const set = new ChunkedInstances(scene, [
        { geometry: t.trunk, material: barkMat },
        { geometry: t.crown, material: leafMat },
      ], { name: `tree-${k}`, maxDistance: maxD });
      set.set(treeSpots[k]);
      this.sets.push(set);
    });
    // trunk colliders
    for (const list of [...palmSpots, ...treeSpots]) {
      for (const s of list) physics.fixedBox(s.x, s.y + 1.5, s.z, 0.22, 1.5, 0.22);
    }
    this.count = [...palmSpots, ...treeSpots].reduce((a, l) => a + l.length, 0);
  }

  update() {
    const cam = this.engine.camera.position;
    for (const s of this.sets) s.update(cam);
  }
}

export { N, SIDEWALK, blockCenter };
