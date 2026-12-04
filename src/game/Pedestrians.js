import * as THREE from 'three';
import { RAPIER, GROUP, groups } from '../engine/Physics.js';
import { CharacterAnimator, Tumble, groundAt } from './Character.js';
import { Vehicle } from './Vehicle.js';
import { CURB, N } from './City.js';

const _v = new THREE.Vector3();
const _l = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _yawQ = new THREE.Quaternion();
const _ndc = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// Real rigged characters downloaded from GitHub / Babylon.js assets.
export const PED_MODELS = ['xbot', 'hvgirl', 'robot', 'cesium-man', 'soldier'];

const M = 2.4; // walkers keep this far from the kerb
// block corner order (sign of x, sign of z) -> loop index
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const cornerIndex = (sx, sz) => CORNERS.findIndex((c) => c[0] === sx && c[1] === sz);
function cornerAt(block, k, side = 0, out = new THREE.Vector3()) {
  const [sx, sz] = CORNERS[k];
  const inset = M + side * 0.5;
  return out.set(sx < 0 ? block.x0 + inset : block.x1 - inset, CURB, sz < 0 ? block.z0 + inset : block.z1 - inset);
}

/** One pedestrian: animated real model + kinematic capsule (so you bump into them). */
class Ped {
  constructor(peds, asset, pos) {
    this.peds = peds;
    this.engine = peds.engine;
    this.city = peds.city;
    this.asset = asset;
    this.pos = pos.clone();
    this.yaw = Math.random() * Math.PI * 2;
    this.walkSpeed = 1.2 + Math.random() * 0.45;
    this.speedNow = 0;
    this.route = [];
    this.state = 'walk';
    this.stateT = 0;
    this.side = (Math.random() - 0.5) * 1.4; // lateral offset on the pavement
    this.dirSign = Math.random() < 0.5 ? 1 : -1;
    this.frame = Math.floor(Math.random() * 4);

    const e = this.engine.world.create('ped', new THREE.Group());
    e.tag('ped');
    this.entity = e;
    this.visual = asset.instantiate();
    this.tint(this.visual);
    e.object3d.add(this.visual);
    e.object3d.position.copy(this.pos);
    this.anim = new CharacterAnimator(asset, this.visual);
    this.anim.locomote(0);

    const w = this.engine.physics.world;
    this.body = w.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y + 0.85, pos.z));
    this.collider = w.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.28).setCollisionGroups(groups(GROUP.PED, GROUP.PLAYER)), this.body);
    e.add(this); // component hooks: update, onDestroy
  }

  tint(root) {
    const hue = Math.random();
    const swap = new Map();
    root.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const out = mats.map((m) => {
        if (!swap.has(m)) {
          const c = m.clone();
          if (c.color) {
            const t = new THREE.Color().setHSL((hue + swap.size * 0.31) % 1, 0.35 + Math.random() * 0.3, 0.55 + Math.random() * 0.3);
            if (c.map) c.color.lerp(t, 0.35);
            else c.color.multiply(t).lerp(t, 0.5);
          }
          swap.set(m, c);
        }
        return swap.get(m);
      });
      o.material = Array.isArray(o.material) ? out : out[0];
    });
  }

  // ------------------------------------------------------------ routes

  setBlock(block, corner) {
    this.block = block;
    this.corner = corner;
  }

  cornerPos(block, k, out = new THREE.Vector3()) {
    return cornerAt(block, k, this.side, out);
  }

  /** Next leg: walk to the next corner, or cross the street at the zebra. */
  plan() {
    const b = this.block;
    if (!b) return this.rejoin();
    const k = this.corner;
    const [sx, sz] = CORNERS[k];
    if (Math.random() < 0.35) {
      // cross: along x (over a road with N-S traffic) or along z (E-W traffic)
      const alongX = Math.random() < 0.5;
      const ni = alongX ? b.i + sx : b.i;
      const nj = alongX ? b.j : b.j + sz;
      if (ni >= 0 && ni < N && nj >= 0 && nj < N) {
        const nb = this.city.blocks[nj * N + ni];
        const edgeX = sx < 0 ? b.x0 : b.x1;
        const edgeZ = sz < 0 ? b.z0 : b.z1;
        let from;
        let to;
        if (alongX) {
          const z = edgeZ - sz * 1.6;
          from = new THREE.Vector3(edgeX - sx * 0.45, CURB, z);
          to = new THREE.Vector3(edgeX + sx * 16.45, CURB, z);
        } else {
          const x = edgeX - sx * 1.6;
          from = new THREE.Vector3(x, CURB, edgeZ - sz * 0.45);
          to = new THREE.Vector3(x, CURB, edgeZ + sz * 16.45);
        }
        const nk = alongX ? cornerIndex(-sx, sz) : cornerIndex(sx, -sz);
        this.route.push({ p: from }, { p: to, wait: alongX ? 'ns' : 'ew' }, { p: this.cornerPos(nb, nk) });
        this.block = nb;
        this.corner = nk;
        return;
      }
    }
    const nk = (k + this.dirSign + 4) % 4;
    this.route.push({ p: this.cornerPos(b, nk) });
    this.corner = nk;
  }

  /** Find the nearest pavement corner again (after fleeing, getting up...). */
  rejoin() {
    let best = null;
    let bestD = Infinity;
    for (const b of this.city.blocks) {
      for (let k = 0; k < 4; k++) {
        const c = this.cornerPos(b, k, _v);
        const d = c.distanceToSquared(this.pos);
        if (d < bestD) {
          bestD = d;
          best = [b, k];
        }
      }
    }
    this.block = best[0];
    this.corner = best[1];
    this.route = [{ p: this.cornerPos(best[0], best[1]) }];
  }

  // ------------------------------------------------------------ behaviour

  flee(from, time = 6) {
    if (this.state === 'down') return;
    this.state = 'flee';
    this.stateT = time;
    this.fleeDir = new THREE.Vector3(this.pos.x - from.x, 0, this.pos.z - from.z);
    if (this.fleeDir.lengthSq() < 0.01) this.fleeDir.set(Math.random() - 0.5, 0, Math.random() - 0.5);
    this.fleeDir.normalize();
    this.route.length = 0;
  }

  knockDown(vel) {
    if (this.state === 'down') return;
    this.state = 'down';
    this.collider.setEnabled(false);
    this.tumble = new Tumble(this.engine.physics, { x: this.pos.x, y: this.pos.y + 0.9, z: this.pos.z }, vel, 0.55, 0.28);
    this.anim.mixer.timeScale = 0.1;
    this.engine.events.emit('ped-hit', this);
  }

  getUp() {
    const p = this.tumble.body.translation();
    this.tumble.dispose();
    this.tumble = null;
    this.pos.set(p.x, groundAt(this.engine.physics, p.x, p.z, p.y + 2, 0), p.z);
    this.visual.position.set(0, 0, 0);
    this.visual.quaternion.setFromAxisAngle(UP, this.yaw);
    this.collider.setEnabled(true);
    this.anim.mixer.timeScale = 1;
    this.state = 'walk';
    this.flee(_v.set(this.pos.x + Math.random() - 0.5, 0, this.pos.z + Math.random() - 0.5), 5);
  }

  update(dt) {
    const cam = this.engine.camera.position;
    const dCam = this.pos.distanceTo(cam);
    if (this.state === 'down') {
      this.tumble.step(dt);
      const p = this.tumble.body.translation();
      const r = this.tumble.body.rotation();
      this.pos.set(p.x, p.y - 0.9, p.z);
      _q.set(r.x, r.y, r.z, r.w);
      this.entity.object3d.position.set(p.x, p.y, p.z);
      this.visual.quaternion.copy(_q).multiply(_yawQ.setFromAxisAngle(UP, this.yaw));
      this.visual.position.set(0, -0.9, 0).applyQuaternion(_q);
      this.anim.update(dt);
      if (this.tumble.settled) this.getUp();
      return;
    }

    let speed = 0;
    let dir = null;
    if (this.state === 'flee') {
      this.stateT -= dt;
      speed = 4.6;
      dir = this.fleeDir;
      if (this.stateT <= 0) {
        this.state = 'walk';
        this.rejoin();
      }
    } else if (this.state === 'idle') {
      this.stateT -= dt;
      if (this.stateT <= 0) this.state = 'walk';
    } else {
      if (!this.route.length) this.plan();
      const wp = this.route[0];
      _v.set(wp.p.x - this.pos.x, 0, wp.p.z - this.pos.z);
      const d = _v.length();
      if (wp.wait && !wp.go) {
        // standing at the kerb until the cross street gets green
        if (this.city.walkSignal(wp.wait)) wp.go = true;
        else {
          speed = 0;
          dir = _v.normalize();
        }
      }
      if (!wp.wait || wp.go) {
        if (d < 0.35) {
          this.route.shift();
          if (!wp.wait && Math.random() < 0.06) {
            this.state = 'idle';
            this.stateT = 2 + Math.random() * 4;
          }
        } else {
          speed = this.walkSpeed;
          dir = _v.multiplyScalar(1 / d);
        }
      }
    }

    if (dir && speed > 0) {
      this.pos.x += dir.x * speed * dt;
      this.pos.z += dir.z * speed * dt;
    }
    if (dir) {
      const target = Math.atan2(dir.x, dir.z);
      let dy = target - this.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.yaw += dy * Math.min(1, dt * 8);
    }
    // step down onto the road / up onto the pavement
    const onWalk = this.city.blockAt(this.pos.x, this.pos.z) ? CURB : 0;
    this.pos.y += (onWalk - this.pos.y) * Math.min(1, dt * 12);
    this.speedNow = speed;

    const o = this.entity.object3d;
    o.position.copy(this.pos);
    this.visual.rotation.set(0, this.yaw, 0);
    this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + 0.85, z: this.pos.z });

    // animation level of detail
    const visible = dCam < this.peds.viewDistance;
    o.visible = visible;
    if (!visible) return;
    this.anim.locomote(speed);
    this.frame++;
    const every = dCam < 45 ? 1 : dCam < 100 ? 2 : 4;
    this.animDt = (this.animDt || 0) + dt;
    if (this.frame % every === 0) {
      this.anim.update(this.animDt);
      this.animDt = 0;
    }
  }

  onDestroy() {
    this.tumble?.dispose();
    this.engine.physics.world.removeRigidBody(this.body);
    const i = this.peds.list.indexOf(this);
    if (i >= 0) this.peds.list.splice(i, 1);
  }
}

/** Spawns people on the pavements around the player and knocks them over when hit. */
export class Pedestrians {
  constructor(game, city) {
    this.game = game;
    this.engine = game.engine;
    this.city = city;
    this.list = [];
    this.models = [];
    this.spawnT = 0;
    this.enabled = true;
    this.viewDistance = 170;
    this.engine.events.on('horn', (veh) => this.scare(veh.entity.object3d.position, 16));
  }

  async init() {
    const loaded = await Promise.all(PED_MODELS.map((id) => this.engine.assets.load(id)));
    this.models = loaded.filter((a) => !a.fallback && a.clips.length);
    if (!this.models.length) this.models = loaded;
    return this.models;
  }

  randomModelId() {
    const m = this.models[Math.floor(Math.random() * this.models.length)];
    return m?.entry?.id;
  }

  get target() {
    return this.enabled ? this.engine.quality.peds : 0;
  }

  visible(p) {
    _ndc.copy(p).project(this.engine.camera);
    return _ndc.z < 1 && Math.abs(_ndc.x) < 1.1 && Math.abs(_ndc.y) < 1.1;
  }

  spawn(initial) {
    if (!this.models.length) return null;
    const f = this.game.focus;
    for (let tries = 0; tries < 20; tries++) {
      const b = this.city.blocks[Math.floor(Math.random() * this.city.blocks.length)];
      const d = Math.hypot(b.cx - f.x, b.cz - f.z);
      if (d > 230) continue;
      const k = Math.floor(Math.random() * 4);
      const p = cornerAt(b, k).lerp(cornerAt(b, (k + 1) % 4, 0, _l), Math.random());
      const dist = Math.hypot(p.x - f.x, p.z - f.z);
      if (dist > 200 || (!initial && dist < 70 && this.visible(_v.copy(p).setY(1)))) continue;
      const asset = this.models[Math.floor(Math.random() * this.models.length)];
      const ped = new Ped(this, asset, p);
      ped.setBlock(b, (k + 1) % 4);
      ped.dirSign = 1;
      ped.route.push({ p: ped.cornerPos(b, (k + 1) % 4) });
      this.list.push(ped);
      return ped;
    }
    return null;
  }

  /** Carjacked drivers jump out and run. */
  spawnFleeing(pos, from, modelId) {
    const asset = this.models.find((m) => m.entry?.id === modelId) || this.models[Math.floor(Math.random() * this.models.length)];
    if (!asset) return null;
    const ped = new Ped(this, asset, pos);
    ped.pos.y = groundAt(this.engine.physics, pos.x, pos.z, pos.y + 2, 0);
    this.list.push(ped);
    ped.flee(from, 7);
    return ped;
  }

  scare(at, radius) {
    for (const p of this.list) if (p.pos.distanceTo(at) < radius && p.state !== 'down') p.flee(at, 3 + Math.random() * 2);
  }

  /** Cars vs people: knock-downs and last-second dives. */
  impacts() {
    const player = this.game.player;
    for (const e of this.engine.world.entities) {
      if (!e.tags.has('vehicle')) continue;
      const veh = e.get(Vehicle);
      if (!veh?.body) continue;
      const lv = veh.body.linvel();
      const sp = Math.hypot(lv.x, lv.z);
      if (sp < 3) continue;
      const o = e.object3d;
      const box = veh.rig.box;
      const reach = veh.rig.length / 2 + 2.5;
      _q.copy(o.quaternion).invert();
      const test = (pos) => {
        if (Math.abs(pos.x - o.position.x) > reach || Math.abs(pos.z - o.position.z) > reach) return false;
        _l.copy(pos).sub(o.position).applyQuaternion(_q);
        return _l.x > box.min.x - 0.3 && _l.x < box.max.x + 0.3 && _l.z > box.min.z - 0.3 && _l.z < box.max.z + 0.3 && _l.y > -1 && _l.y < box.max.y + 0.5;
      };
      const fling = () => new THREE.Vector3(lv.x * 0.95 + (Math.random() - 0.5) * 2, 2.2 + sp * 0.18, lv.z * 0.95 + (Math.random() - 0.5) * 2);
      for (const ped of this.list) {
        if (ped.state === 'down') continue;
        if (test(_v.copy(ped.pos).setY(ped.pos.y + 0.9))) {
          ped.knockDown(fling());
          veh.body.applyImpulse({ x: -lv.x * 40, y: 0, z: -lv.z * 40 }, true);
          if (veh.driver === 'player') this.game.cameraRig.shake = 0.25;
        } else if (sp > 7) {
          // dodge: will this car pass within 2.5 m in the next second?
          const rx = ped.pos.x - o.position.x;
          const rz = ped.pos.z - o.position.z;
          const t = (rx * lv.x + rz * lv.z) / (sp * sp);
          if (t > 0 && t < 1.1) {
            const cx = rx - lv.x * t;
            const cz = rz - lv.z * t;
            if (cx * cx + cz * cz < 6.25 && ped.state !== 'flee') ped.flee(_v.set(o.position.x + lv.x * t, 0, o.position.z + lv.z * t), 2.5);
          }
        }
      }
      if (player?.mode === 'foot' && veh.driver !== 'player' && !player.character.down) {
        const pp = player.entity.object3d.position;
        if (sp > 4 && test(pp)) player.hitBy(veh, fling());
      } else if (player?.mode === 'foot' && veh.driver === 'player') {
        // can't run yourself over
      }
    }
  }

  update(dt) {
    if (!this.models.length) return;
    const f = this.game.focus;
    this.viewDistance = Math.min(130, this.engine.quality.drawDistance * 0.3);
    this.spawnT -= dt;
    if (this.list.length < this.target && this.spawnT <= 0) {
      const initial = this.engine.time.elapsed < 10;
      this.spawn(initial);
      this.spawnT = initial ? 0.02 : 0.5;
    }
    for (const ped of [...this.list]) {
      const d = Math.hypot(ped.pos.x - f.x, ped.pos.z - f.z);
      if ((d > 260 || this.list.length > this.target + 4) && ped.state !== 'down' && !this.visible(_v.copy(ped.pos).setY(1))) ped.entity.destroy();
    }
    this.impacts();
  }
}
