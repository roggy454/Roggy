import * as THREE from 'three';
import { Builder } from '../engine/Builder.js';
import * as TX from '../engine/Textures.js';
import { SIDEWALK, CURB, PITCH, HALF } from './City.js';

const BAY = 3.6; // metres per window bay
const FLOOR = 3.5; // metres per storey
const SHOP_H = 4.6; // storefront ground floor
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/**
 * Generated building shells (not primitive parts): PBR facades with real window
 * reflections and lit windows at night, storefronts, setbacks, parapets. Everything is
 * merged per material per 2x2-block chunk. Returns rooftop/yard spots for real models
 * (air-con units, Kenney houses...) that the prop system instances on top.
 */
export class Buildings {
  constructor(game, city) {
    this.game = game;
    this.city = city;
    this.engine = game.engine;
    this.group = new THREE.Group();
    this.group.name = 'buildings';
    this.rand = TX.rng(20260);
    this.facadeMats = [];
    this.nightMats = [];
    this.spots = { aircon: [], houses: [], antennas: [], tanks: [] };
    this.footprints = []; // for the minimap
  }

  build() {
    const tex = this.engine.quality.lod >= 1 ? 1024 : 512;
    this.facadeMats = TX.FACADE_STYLES.map((style, k) => {
      const t = TX.facade(style, tex, k + 1);
      const m = new THREE.MeshStandardMaterial({
        name: 'facade-' + style.name,
        map: t.map,
        roughnessMap: t.orm,
        metalnessMap: t.orm,
        roughness: 1,
        metalness: 1,
        emissiveMap: t.emissive,
        emissive: 0xffffff,
        emissiveIntensity: 0,
      });
      this.nightMats.push(m);
      return m;
    });
    const sf = TX.storefront(1024, 7);
    this.shopMat = new THREE.MeshStandardMaterial({ name: 'storefront', map: sf.map, roughnessMap: sf.orm, metalnessMap: sf.orm, roughness: 1, metalness: 1, emissiveMap: sf.emissive, emissive: 0xffffff, emissiveIntensity: 0 });
    this.nightMats.push(this.shopMat);
    this.roofMat = new THREE.MeshStandardMaterial({ name: 'roof', map: TX.roofGravel(256).map, roughness: 0.95 });
    this.trimMat = new THREE.MeshStandardMaterial({ name: 'trim', color: 0xd8d2c6, roughness: 0.8 });
    this.darkMat = new THREE.MeshStandardMaterial({ name: 'dark-metal', color: 0x3a3f45, roughness: 0.5, metalness: 0.6 });
    this.beaconMat = new THREE.MeshStandardMaterial({ name: 'beacon', color: 0x330000, emissive: 0xff2020, emissiveIntensity: 2 });
    this.padMat = new THREE.MeshStandardMaterial({ name: 'helipad', color: 0x2e3338, roughness: 0.9 });

    const chunks = new Map();
    const chunkOf = (x, z) => {
      const key = `${Math.floor((x + HALF) / (PITCH * 2))},${Math.floor((z + HALF) / (PITCH * 2))}`;
      if (!chunks.has(key)) chunks.set(key, new Map());
      return chunks.get(key);
    };
    this.builderFor = (x, z, mat) => {
      const c = chunkOf(x, z);
      if (!c.has(mat)) c.set(mat, new Builder());
      return c.get(mat);
    };

    for (const b of this.city.blocks) this.buildBlock(b);

    for (const [key, mats] of chunks) {
      for (const [mat, bld] of mats) {
        if (!bld.vertexCount) continue;
        const mesh = new THREE.Mesh(bld.build(), mat);
        mesh.castShadow = mat !== this.beaconMat;
        mesh.receiveShadow = true;
        mesh.name = `bld-${key}-${mat.name}`;
        this.group.add(mesh);
      }
    }
    this.engine.scene.add(this.group);
  }

  buildBlock(b) {
    const r = this.rand;
    const lx0 = b.x0 + SIDEWALK;
    const lx1 = b.x1 - SIDEWALK;
    const lz0 = b.z0 + SIDEWALK;
    const lz1 = b.z1 - SIDEWALK;
    const W = lx1 - lx0;
    const pick = (arr) => arr[Math.floor(r() * arr.length)];
    switch (b.district) {
      case 'downtown': {
        const n = r() < 0.5 ? 2 : r() < 0.6 ? 1 : 4;
        const lots = this.split(lx0, lz0, lx1, lz1, n);
        for (const lot of lots) {
          const tall = n === 1 ? 140 + r() * 70 : n === 2 ? 90 + r() * 80 : 55 + r() * 60;
          this.tower(lot, tall, pick([0, 1, 2, 3, 0, 1]), r() < 0.6, 2.5);
        }
        break;
      }
      case 'midtown': {
        const lots = this.split(lx0, lz0, lx1, lz1, r() < 0.5 ? 4 : 6);
        for (const lot of lots) {
          if (r() < 0.12) continue; // small courtyard / parking lot
          this.tower(lot, 18 + r() * 42, pick([2, 3, 7, 1, 3]), true, 2);
        }
        break;
      }
      case 'residential':
      case 'beachfront': {
        const lots = this.split(lx0, lz0, lx1, lz1, 9);
        for (const lot of lots) {
          if (r() < 0.15) continue;
          const style = b.district === 'beachfront' ? pick([4, 5, 6]) : pick([4, 5, 6, 7, 3]);
          this.tower(lot, 9 + r() * (b.district === 'beachfront' ? 22 : 14), style, r() < 0.35, 3);
        }
        break;
      }
      case 'suburb': {
        // Kenney houses from GitHub get instanced here by the prop system
        const n = 4;
        const s = W / n;
        for (let a = 0; a < n; a++) {
          for (let c = 0; c < n; c++) {
            const cx = lx0 + s * (a + 0.5);
            const cz = lz0 + s * (c + 0.5);
            const facing = a === 0 ? -Math.PI / 2 : a === n - 1 ? Math.PI / 2 : c === 0 ? Math.PI : 0;
            this.spots.houses.push({ x: cx, y: CURB, z: cz, rotY: facing, kind: Math.floor(r() * 5) });
          }
        }
        break;
      }
      default:
        break; // parks and the plaza stay open
    }
  }

  /** Split a lot rectangle into n sub-lots with 6 m gaps. */
  split(x0, z0, x1, z1, n) {
    const cols = n === 1 ? 1 : n === 2 ? 2 : n <= 4 ? 2 : 3;
    const rows = Math.ceil(n / cols);
    const gap = 6;
    const w = (x1 - x0 - gap * (cols - 1)) / cols;
    const d = (z1 - z0 - gap * (rows - 1)) / rows;
    const out = [];
    for (let a = 0; a < cols; a++) {
      for (let c = 0; c < rows; c++) {
        if (out.length >= n) break;
        out.push({ x0: x0 + a * (w + gap), z0: z0 + c * (d + gap), x1: x0 + a * (w + gap) + w, z1: z0 + c * (d + gap) + d });
      }
    }
    return out;
  }

  tower(lot, height, styleIdx, shops, inset) {
    const r = this.rand;
    let x0 = lot.x0 + inset;
    let z0 = lot.z0 + inset;
    let x1 = lot.x1 - inset;
    let z1 = lot.z1 - inset;
    // vary footprint a little
    const sx = (x1 - x0) * r() * 0.12;
    const sz = (z1 - z0) * r() * 0.12;
    x0 += sx;
    z1 -= sz;
    const floors = Math.max(2, Math.round((height - (shops ? SHOP_H : 0)) / FLOOR));
    let y = CURB;
    const tiers = height > 90 ? 3 : height > 45 ? 2 : 1;
    let remaining = floors;
    const mat = this.facadeMats[styleIdx];
    const uOff = Math.floor(r() * 8) / 8;
    const vOff = Math.floor(r() * 8) / 8;
    this.footprints.push({ x0, z0, x1, z1, h: height });

    if (shops) {
      this.walls(x0, z0, x1, z1, y, y + SHOP_H, this.shopMat, 'shop', 0, 0);
      // awning / canopy band
      const bld = this.builderFor((x0 + x1) / 2, (z0 + z1) / 2, this.trimMat);
      bld.box(x0 - 0.6, y + SHOP_H - 0.35, z0 - 0.6, x1 + 0.6, y + SHOP_H, z1 + 0.6, { uvScale: 2, bottom: true });
      y += SHOP_H;
    }
    for (let t = 0; t < tiers; t++) {
      const f = t === tiers - 1 ? remaining : Math.max(2, Math.round(remaining * (t === 0 ? 0.55 : 0.6)));
      remaining -= f;
      const top = y + f * FLOOR;
      this.walls(x0, z0, x1, z1, y, top, mat, 'facade', uOff, vOff + (y / FLOOR) / 8);
      this.roof(x0, z0, x1, z1, top);
      this.engine.physics.fixedBox((x0 + x1) / 2, (CURB + top) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (top - CURB) / 2, (z1 - z0) / 2, 0, 0.6);
      // rooftop equipment on this tier's roof
      const area = (x1 - x0) * (z1 - z0);
      const units = Math.min(8, Math.floor(area / 160));
      for (let k = 0; k < units; k++) {
        this.spots.aircon.push({ x: THREE.MathUtils.lerp(x0 + 2, x1 - 2, r()), y: top + 0.25, z: THREE.MathUtils.lerp(z0 + 2, z1 - 2, r()), rotY: Math.floor(r() * 4) * (Math.PI / 2) });
      }
      y = top;
      if (remaining <= 0) break;
      const shrinkX = (x1 - x0) * (0.12 + r() * 0.1);
      const shrinkZ = (z1 - z0) * (0.12 + r() * 0.1);
      x0 += shrinkX;
      x1 -= shrinkX;
      z0 += shrinkZ;
      z1 -= shrinkZ;
    }
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    if (height > 120) {
      // antenna mast with an aircraft warning beacon
      this.builderFor(cx, cz, this.darkMat).box(cx - 0.25, y + 1, cz - 0.25, cx + 0.25, y + 18, cz + 0.25, { uvScale: 2 });
      this.builderFor(cx, cz, this.beaconMat).box(cx - 0.45, y + 18, cz - 0.45, cx + 0.45, y + 18.9, cz + 0.45, { uvScale: 2 });
    } else if (height > 70 && x1 - x0 > 20 && z1 - z0 > 20) {
      // helipad
      const pb = this.builderFor(cx, cz, this.padMat);
      pb.box(cx - 8, y + 1.0, cz - 8, cx + 8, y + 1.3, cz + 8, { uvScale: 4 });
      const wb = this.builderFor(cx, cz, this.trimMat);
      wb.box(cx - 3, y + 1.31, cz - 0.4, cx + 3, y + 1.33, cz + 0.4, { uvScale: 4, sides: false });
      wb.box(cx - 3, y + 1.31, cz - 4, cx - 2.2, y + 1.33, cz + 4, { uvScale: 4, sides: false });
      wb.box(cx + 2.2, y + 1.31, cz - 4, cx + 3, y + 1.33, cz + 4, { uvScale: 4, sides: false });
    } else if (height < 45 && r() < 0.5) {
      this.spots.tanks.push({ x: THREE.MathUtils.lerp(x0 + 3, x1 - 3, r()), y, z: THREE.MathUtils.lerp(z0 + 3, z1 - 3, r()) });
    }
  }

  /** Four facade quads with whole bays per face and storey-aligned v. */
  walls(x0, z0, x1, z1, y0, y1, mat, kind, uOff, vOff) {
    const bld = this.builderFor((x0 + x1) / 2, (z0 + z1) / 2, mat);
    const faces = [
      [V(x0, 0, z1), V(x1, 0, z1), V(0, 0, 1)],
      [V(x1, 0, z0), V(x0, 0, z0), V(0, 0, -1)],
      [V(x1, 0, z1), V(x1, 0, z0), V(1, 0, 0)],
      [V(x0, 0, z0), V(x0, 0, z1), V(-1, 0, 0)],
    ];
    for (const [a, b, n] of faces) {
      const w = a.distanceTo(b);
      let u1;
      let v0;
      let v1;
      if (kind === 'shop') {
        u1 = Math.max(1, Math.round(w / 6)) / 4;
        v0 = 0;
        v1 = 1;
      } else {
        u1 = Math.max(1, Math.round(w / BAY)) / 8;
        v0 = vOff;
        v1 = vOff + (y1 - y0) / FLOOR / 8;
      }
      bld.quad(V(a.x, y0, a.z), V(b.x, y0, b.z), V(b.x, y1, b.z), V(a.x, y1, a.z), n, [uOff, v0], [uOff + u1, v0], [uOff + u1, v1], [uOff, v1]);
    }
  }

  roof(x0, z0, x1, z1, y) {
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    this.builderFor(cx, cz, this.roofMat).box(x0, y - 0.01, z0, x1, y + 0.05, z1, { uvScale: 5, sides: false });
    const p = this.builderFor(cx, cz, this.trimMat);
    const t = 0.35;
    const h = 1.0;
    p.box(x0, y, z0, x1, y + h, z0 + t, { uvScale: 2 });
    p.box(x0, y, z1 - t, x1, y + h, z1, { uvScale: 2 });
    p.box(x0, y, z0 + t, x0 + t, y + h, z1 - t, { uvScale: 2 });
    p.box(x1 - t, y, z0 + t, x1, y + h, z1 - t, { uvScale: 2 });
  }

  setNight(night) {
    const k = night * 0.85;
    for (const m of this.nightMats) m.emissiveIntensity = k;
    this.beaconMat.emissiveIntensity = 0.5 + night * 4 * (Math.sin(this.engine.time.elapsed * 3) > 0.2 ? 1 : 0.15);
  }
}
