import * as THREE from 'three';
import { ChunkedInstances } from '../engine/Instancing.js';
import { RAPIER } from '../engine/Physics.js';
import { rng } from '../engine/Textures.js';
import { CURB, SIDEWALK } from './City.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Real downloaded models placed around the city with GPU instancing. Every placed
 * prop has a collider; breakable ones become physics bodies when a car hits them.
 */
export class Props {
  constructor(game) {
    this.game = game;
    this.engine = game.engine;
    this.sets = new Map();
    this.dynamic = [];
    this.lampHeads = [];
    this.rand = rng(777);
    this.ready = new Map();
  }

  /** Analyse a lamp-like model: where is the pole base and where does the light hang? */
  analyse(asset) {
    const box = new THREE.Box3().setFromObject(asset.root);
    const h = box.max.y - box.min.y;
    const top = new THREE.Vector3();
    const base = new THREE.Vector3();
    let nt = 0;
    let nb = 0;
    asset.root.updateMatrixWorld(true);
    asset.root.traverse((o) => {
      if (!o.isMesh) return;
      const p = o.geometry.attributes.position;
      const step = Math.max(1, Math.floor(p.count / 4000));
      for (let i = 0; i < p.count; i += step) {
        _p.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
        if (_p.y > box.min.y + h * 0.82) { top.add(_p); nt++; }
        if (_p.y < box.min.y + h * 0.12) { base.add(_p); nb++; }
      }
    });
    top.divideScalar(nt || 1);
    base.divideScalar(nb || 1);
    return { top, base, arm: new THREE.Vector3(top.x - base.x, 0, top.z - base.z) };
  }

  /**
   * Place a catalog model at many spots. opts:
   *  collider: 'box' | 'pole' | 'none', breakable, maxDistance, budget, faceRoad
   */
  async place(id, spots, opts = {}) {
    if (!spots.length) return null;
    const { assets, scene, physics } = this.engine;
    const asset = await assets.load(id);
    if (asset.fallback && opts.skipIfMissing !== false) return null;
    const { parts, box } = await assets.instancingParts(asset, opts.budget);
    const entry = asset.entry;
    let info = null;
    if (opts.collider === 'pole' || opts.lamp) {
      info = this.analyse(asset);
      if (opts.lamp && info.arm.lengthSq() > 0.0001) {
        // rotate every lamp so its arm points over the road (spot.rotY is the road direction)
        const armYaw = Math.atan2(info.arm.x, info.arm.z);
        for (const s of spots) s.rotY = (s.rotY || 0) - armYaw;
      }
    }
    const set = new ChunkedInstances(scene, parts, { name: id, maxDistance: opts.maxDistance || this.engine.quality.drawDistance * 0.55, castShadow: opts.castShadow !== false });
    const items = set.set(spots);
    this.sets.set(id, set);

    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    for (const it of items) {
      const sc = it.scale || 1;
      _q.setFromAxisAngle(UP, it.rotY || 0);
      if (opts.lamp && info) {
        const head = info.top.clone().multiplyScalar(sc).applyQuaternion(_q).add(_p.set(it.x, it.y, it.z));
        this.lampHeads.push(head);
      }
      if (opts.collider === 'none') continue;
      let half;
      let off;
      if (opts.collider === 'pole' && info) {
        half = new THREE.Vector3(0.16 * sc, (size.y * sc) / 2, 0.16 * sc);
        off = new THREE.Vector3(info.base.x * sc, (size.y * sc) / 2, info.base.z * sc);
      } else {
        half = size.clone().multiplyScalar(sc / 2).max(new THREE.Vector3(0.05, 0.05, 0.05));
        off = center.clone().multiplyScalar(sc);
      }
      const rec = { set, item: it, id, half, off, mass: entry.mass || 50, breakable: opts.breakable ?? !!entry.mass, body: null, collider: null };
      const worldOff = off.clone().applyQuaternion(_q);
      const desc = RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z)
        .setTranslation(it.x + worldOff.x, it.y + worldOff.y, it.z + worldOff.z)
        .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
        .setFriction(0.7);
      rec.collider = physics.world.createCollider(desc);
      physics.setOwner(rec.collider, {
        kind: 'prop',
        rec,
        onContactForce: (other, force) => this.hit(rec, other, force),
      });
    }
    this.ready.set(id, set);
    return set;
  }

  hit(rec, other, force) {
    if (!rec.breakable || rec.body) return;
    const threshold = rec.mass * 40 + 1500;
    if (force < threshold) return;
    this.makeDynamic(rec);
  }

  makeDynamic(rec) {
    const { physics } = this.engine;
    const it = rec.item;
    _q.setFromAxisAngle(UP, it.rotY || 0);
    physics.owners.delete(rec.collider.handle);
    physics.world.removeCollider(rec.collider, false);
    const body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(it.x, it.y + 0.02, it.z).setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }).setLinearDamping(0.1).setAngularDamping(0.3),
    );
    const col = physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(rec.half.x, rec.half.y, rec.half.z).setTranslation(rec.off.x, rec.off.y, rec.off.z).setMass(rec.mass).setFriction(0.6).setRestitution(0.15),
      body,
    );
    physics.setOwner(col, { kind: 'prop', rec });
    rec.body = body;
    rec.collider = col;
    this.dynamic.push(rec);
    if (this.dynamic.length > 120) {
      // freeze the oldest knocked-over prop to keep physics cheap
      const old = this.dynamic.shift();
      old.body.setBodyType(RAPIER.RigidBodyType.Fixed, false);
    }
    this.engine.events.emit('prop-broken', rec);
  }

  update() {
    const cam = this.engine.camera.position;
    for (const set of this.sets.values()) set.update(cam);
    for (const rec of this.dynamic) {
      const b = rec.body;
      if (!b || b.isSleeping() || b.isFixed()) continue;
      const t = b.translation();
      const r = b.rotation();
      _m.compose(_p.set(t.x, t.y, t.z), _q.set(r.x, r.y, r.z, r.w), _s.setScalar(rec.item.scale || 1));
      rec.set.setMatrix(rec.item, _m);
    }
  }

  // ------------------------------------------------------------ city layout

  /** Generates spots for street furniture along every block, then places the real models. */
  populate(city, buildings) {
    const r = this.rand;
    const lamps = [];
    const hydrants = [];
    const bins = [];
    const benches = [];
    const boxes = [];
    const bags = [];
    const covered = [];
    const barriers = [];
    const cones = [];
    for (const b of city.blocks) {
      const edges = [
        // [start, dirAlong, normal towards road, yaw facing road]
        { x: b.x0, z: b.z0, dx: 1, dz: 0, nx: 0, nz: -1 },
        { x: b.x1, z: b.z1, dx: -1, dz: 0, nx: 0, nz: 1 },
        { x: b.x1, z: b.z0, dx: 0, dz: 1, nx: 1, nz: 0 },
        { x: b.x0, z: b.z1, dx: 0, dz: -1, nx: -1, nz: 0 },
      ];
      for (const e of edges) {
        const roadYaw = Math.atan2(e.nx, e.nz); // +Z of the model faces the road
        const at = (t, inset) => ({ x: e.x + e.dx * t - e.nx * inset, y: CURB, z: e.z + e.dz * t - e.nz * inset });
        for (let t = 14; t < 96 - 8; t += 30) lamps.push({ ...at(t, 0.75), rotY: roadYaw, scale: 1 });
        if (r() < 0.75) hydrants.push({ ...at(20 + r() * 50, 0.7), rotY: roadYaw + Math.PI / 2 });
        if (r() < 0.8) bins.push({ ...at(8 + r() * 6, 1.1), rotY: roadYaw });
        if (b.district !== 'suburb' && r() < 0.6) benches.push({ ...at(40 + r() * 14, SIDEWALK - 0.9), rotY: roadYaw });
        if ((b.district === 'midtown' || b.district === 'residential') && r() < 0.5) {
          const p = at(30 + r() * 40, SIDEWALK + 1.0);
          for (let k = 0; k < 3; k++) bags.push({ x: p.x + (r() - 0.5) * 1.6, y: CURB, z: p.z + (r() - 0.5) * 1.6, rotY: r() * 6.28 });
          boxes.push({ x: p.x + e.dx * 1.6, y: CURB, z: p.z + e.dz * 1.6, rotY: r() * 6.28 });
        }
        if ((b.district === 'residential' || b.district === 'suburb' || b.district === 'beachfront') && r() < 0.35) {
          // covered car parked on the lot just behind the sidewalk
          const p = at(25 + r() * 45, SIDEWALK + 2.6);
          covered.push({ ...p, y: CURB, rotY: Math.atan2(e.dx, e.dz) });
        }
      }
      if (b.district === 'midtown' && r() < 0.25) {
        // little roadworks: barriers + cones on the sidewalk corner
        const x = b.x0 + 3;
        const z = b.z0 + 12;
        for (let k = 0; k < 3; k++) barriers.push({ x, y: CURB, z: z + k * 1.7, rotY: 0 });
        for (let k = 0; k < 4; k++) cones.push({ x: x + 1.5, y: CURB, z: z - 1.5 + k * 1.6, rotY: r() * 6.28 });
      }
    }
    // keep the spawn spot (player + starter cars on the plaza's south side) clear
    const clear = (list) => list.filter((p) => !(p.x > -14 && p.x < 18 && p.z > 30 && p.z < 54));
    for (const list of [lamps, hydrants, bins, benches, boxes, bags, covered, barriers, cones]) list.splice(0, list.length, ...clear(list));
    const tasks = [
      this.place('street-lamp', lamps, { collider: 'pole', lamp: true, breakable: true, budget: 1500, maxDistance: this.engine.quality.drawDistance * 0.42 }),
      // small street furniture: cheap, no shadow casting, culled sooner
      this.place('fire-hydrant', hydrants, { breakable: true, budget: 900, castShadow: false, maxDistance: 220 }),
      this.place('trash-can', bins, { breakable: true, budget: 1000, castShadow: false, maxDistance: 260 }),
      this.place('bench', benches, { breakable: true, budget: 1200, maxDistance: 260 }),
      this.place('trash-bag', bags, { breakable: true, budget: 500, castShadow: false, maxDistance: 180 }),
      this.place('cardboard-box', boxes, { breakable: true, budget: 300, castShadow: false, maxDistance: 180 }),
      this.place('covered-car', covered, { breakable: true, budget: 2500, maxDistance: 420 }),
      this.place('road-barrier', barriers, { breakable: true, budget: 800, castShadow: false, maxDistance: 260 }),
      this.place('traffic-cone', cones, { breakable: true, budget: 400, castShadow: false, maxDistance: 220 }),
      this.place('aircon', buildings.spots.aircon, { collider: 'box', breakable: false, budget: 500, castShadow: false, maxDistance: 350 }),
    ];
    // Kenney houses (GitHub) in the suburbs
    const kinds = ['house-a', 'house-b', 'house-c', 'house-d', 'garage'];
    for (let k = 0; k < kinds.length; k++) {
      const spots = buildings.spots.houses.filter((h) => h.kind === k).map((h) => ({ ...h, scale: 1 }));
      tasks.push(this.place(kinds[k], spots, { collider: 'box', breakable: false, maxDistance: 900 }));
    }
    return Promise.allSettled(tasks);
  }
}

/** Real lights for the nearest street lamps at night + emissive glows on all of them. */
export class StreetLights {
  constructor(game, props) {
    this.game = game;
    this.engine = game.engine;
    this.props = props;
    this.pool = [];
    this.glow = null;
  }

  init() {
    const n = this.engine.quality.lights;
    for (let i = 0; i < 8; i++) {
      const l = new THREE.PointLight(0xffc98a, 0, 34, 2);
      l.visible = i < n;
      this.engine.scene.add(l);
      this.pool.push(l);
    }
  }

  buildGlows() {
    const heads = this.props.lampHeads;
    if (!heads.length || this.glow) return;
    const g = new THREE.SphereGeometry(0.18, 10, 8);
    const m = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffd9a0, emissiveIntensity: 0 });
    const im = new THREE.InstancedMesh(g, m, heads.length);
    heads.forEach((h, i) => im.setMatrixAt(i, _m.makeTranslation(h.x, h.y - 0.12, h.z)));
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    im.name = 'lamp-glows';
    this.engine.scene.add(im);
    this.glow = im;
    this.glowMat = m;

    // warm pools of light on the pavement under every lamp (one draw call for the city;
    // only the nearest few lamps are real lights)
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g2 = c.getContext('2d');
    const grd = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.35, 'rgba(255,255,255,0.5)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g2.fillStyle = grd;
    g2.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    const pm = new THREE.MeshBasicMaterial({ map: tex, color: 0xffb466, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const pg = new THREE.PlaneGeometry(15, 15).rotateX(-Math.PI / 2);
    const pools = new THREE.InstancedMesh(pg, pm, heads.length);
    heads.forEach((h, i) => pools.setMatrixAt(i, _m.makeTranslation(h.x, 0.17, h.z)));
    pools.instanceMatrix.needsUpdate = true;
    pools.computeBoundingSphere();
    pools.name = 'lamp-pools';
    pools.renderOrder = 1;
    this.engine.scene.add(pools);
    this.poolMat = pm;
  }

  update(night) {
    if (!this.glow && this.props.lampHeads.length) this.buildGlows();
    if (this.glowMat) this.glowMat.emissiveIntensity = night * 4;
    if (this.poolMat) {
      this.poolMat.opacity = night * 0.32;
      this.poolMat.visible = night > 0.02;
    }
    const n = Math.min(this.engine.quality.lights, this.pool.length);
    if (night < 0.05) {
      for (const l of this.pool) l.intensity = 0;
      return;
    }
    // every few frames pick the lamps nearest the camera focus
    if (this.engine.time.frame % 15 === 0) {
      const f = this.game.focus;
      this.nearest = [...this.props.lampHeads]
        .map((h) => [h, (h.x - f.x) ** 2 + (h.z - f.z) ** 2])
        .sort((a, b) => a[1] - b[1])
        .slice(0, n)
        .map((a) => a[0]);
    }
    this.pool.forEach((l, i) => {
      const h = this.nearest?.[i];
      l.visible = i < n;
      if (!h) { l.intensity = 0; return; }
      l.position.set(h.x, h.y - 0.4, h.z);
      l.intensity = night * 38;
    });
  }
}
