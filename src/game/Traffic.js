import * as THREE from 'three';
import { Vehicle } from './Vehicle.js';
import { N, PITCH, roadPos } from './City.js';

const _v = new THREE.Vector3();
const _l = new THREE.Vector3();
const _t = new THREE.Vector3();
const _f = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _ndc = new THREE.Vector3();

// Which real models drive around town (weights = how common they are).
export const TRAFFIC_MODELS = [
  { id: 'sports-car', weight: 3 },
  { id: 'concept-car', weight: 3 },
  { id: 'pickup-red', weight: 0.8 },
  { id: 'pickup-yellow', weight: 0.6 },
  { id: 'pickup-green', weight: 0.6 },
  { id: 'pickup-purple', weight: 0.6 },
  { id: 'milk-truck', weight: 1.2 },
];
const PAINTS = ['#c8ccd1', '#1c2733', '#efefec', '#8a1b1b', '#1b3d78', '#2c573a', '#c4a038', '#111214', '#5b6068', '#cf6119', '#5f2a5e', '#0f5c61', '#9fa9b4', '#3a3f45'];

const A_BRAKE = 4.2; // comfortable deceleration (m/s²)
const STOP_BACK = 2.1; // stop line distance before a lane's end (zebra crossing beyond it)
const clamp = THREE.MathUtils.clamp;

/** A drivable path piece: polyline with arc length. */
class Segment {
  constructor(pts, meta) {
    this.pts = pts;
    this.cum = [0];
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    this.length = this.cum[this.cum.length - 1];
    Object.assign(this, meta);
  }

  pointAt(s, out) {
    const { pts, cum } = this;
    if (s <= 0) return out.copy(pts[0]);
    if (s >= this.length) return out.copy(pts[pts.length - 1]);
    let i = 1;
    while (cum[i] < s) i++;
    const t = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
    return out.copy(pts[i - 1]).lerp(pts[i], t);
  }

  /** Arc length of the closest point to p, and squared distance to it. */
  project(p) {
    let best = 0;
    let bestD = Infinity;
    const { pts, cum } = this;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz || 1e-6;
      const t = clamp(((p.x - a.x) * abx + (p.z - a.z) * abz) / len2, 0, 1);
      const x = a.x + abx * t - p.x;
      const z = a.z + abz * t - p.z;
      const d = x * x + z * z;
      if (d < bestD) {
        bestD = d;
        best = cum[i - 1] + t * (cum[i] - cum[i - 1]);
      }
    }
    return [best, bestD];
  }
}

const dirOf = (a, b) => [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];
function turnKind(a, b, c) {
  const d1 = dirOf(a, b);
  const d2 = dirOf(b, c);
  const cross = d1[0] * d2[1] - d1[1] * d2[0];
  return cross === 0 ? 'straight' : cross > 0 ? 'right' : 'left';
}

/** Drives one car around the lane graph: route choice, pure-pursuit steering, lights, gaps. */
class TrafficAI {
  constructor(traffic, vehicle, index) {
    this.traffic = traffic;
    this.city = traffic.city;
    this.v = vehicle;
    this.index = index;
    this.cruise = 10 + Math.random() * 4;
    this.gap = Infinity;
    this.stuck = 0;
    this.reverseT = 0;
    this.shock = 0;
    this.yieldT = 0;
    const zs = vehicle.rig.wheels.map((w) => w.z);
    this.wheelbase = Math.max(1.8, Math.max(...zs) - Math.min(...zs));
    this.halfLen = vehicle.rig.length / 2;
  }

  init(a, b, lane, t) {
    this.nodes = [a, b];
    this.lanes = [lane];
    this.segs = [this.makeLane(0)];
    this.s = t * this.segs[0].length;
    this.ensure();
    this.stuck = 0;
    this.reverseT = 0;
    this.shock = 0;
    this.gap = Infinity;
  }

  node(i) {
    while (this.nodes.length <= i) this.pushNode();
    return this.nodes[i];
  }

  pushNode() {
    const n = this.nodes;
    const k = n.length;
    const prev = n[k - 2];
    const cur = n[k - 1];
    let opts = this.city.neighbors(cur[0], cur[1]).filter((o) => o[0] !== prev[0] || o[1] !== prev[1]);
    const fixed = this.lanes[k - 2];
    if (fixed !== undefined) {
      const ok = opts.filter((o) => {
        const kind = turnKind(prev, cur, o);
        return kind === 'straight' || (fixed === 1 ? kind === 'right' : kind === 'left');
      });
      if (ok.length) opts = ok;
    }
    const w = opts.map((o) => (turnKind(prev, cur, o) === 'straight' ? 2.2 : 1));
    let r = Math.random() * w.reduce((a, x) => a + x, 0);
    let pick = opts[opts.length - 1];
    for (let i = 0; i < opts.length; i++) {
      r -= w[i];
      if (r <= 0) {
        pick = opts[i];
        break;
      }
    }
    n.push(pick);
  }

  lane(k) {
    if (this.lanes[k] === undefined) {
      const kind = turnKind(this.node(k), this.node(k + 1), this.node(k + 2));
      const prev = this.lanes[k - 1];
      this.lanes[k] = kind === 'right' ? 1 : kind === 'left' ? 0 : prev !== undefined && Math.random() < 0.8 ? prev : Math.random() < 0.5 ? 0 : 1;
    }
    return this.lanes[k];
  }

  makeLane(k) {
    const L = this.city.lane(this.node(k), this.node(k + 1), this.lane(k));
    return new Segment([L.start, L.end], { type: 'lane', k, axis: L.axis, dir: L.dir, node: this.node(k + 1), nextKind: turnKind(this.node(k), this.node(k + 1), this.node(k + 2)) });
  }

  makeTurn(k) {
    const T = this.city.turn(this.node(k), this.node(k + 1), this.node(k + 2), this.lane(k), this.lane(k + 1));
    const vmax = T.kind === 'right' ? 4.6 : T.kind === 'left' ? 6.4 : 40;
    return new Segment(T.pts, { type: 'turn', k, kind: T.kind, node: this.node(k + 1), vmax });
  }

  ensure() {
    while (this.segs.length < 4) {
      const last = this.segs[this.segs.length - 1];
      this.segs.push(last.type === 'lane' ? this.makeTurn(last.k) : this.makeLane(last.k + 1));
    }
  }

  pointAhead(dist, out) {
    let s = this.s + dist;
    let i = 0;
    while (i < this.segs.length - 1 && s > this.segs[i].length) {
      s -= this.segs[i].length;
      i++;
    }
    return this.segs[i].pointAt(s, out);
  }

  /** Re-attach to the nearest lane after being shoved off the route. */
  replan() {
    const o = this.v.entity.object3d;
    const fwd = this.v.forward(_f);
    let best = null;
    let bestD = 64;
    for (let i = 0; i <= N; i++) {
      for (let j = 0; j <= N; j++) {
        for (const b of this.city.neighbors(i, j)) {
          for (const lane of [0, 1]) {
            const L = this.city.lane([i, j], b, lane);
            if (L.dir.dot(fwd) < 0.3) continue;
            const seg = new Segment([L.start, L.end], {});
            const [s, d] = seg.project(o.position);
            if (d < bestD) {
              bestD = d;
              best = { a: [i, j], b, lane, t: s / seg.length };
            }
          }
        }
      }
    }
    if (!best) return false;
    this.init(best.a, best.b, best.lane, Math.min(best.t, 0.95));
    return true;
  }

  onCrash(other, hard) {
    if (hard > 2) this.shock = Math.min(2.5, 0.6 + hard * 0.1);
  }

  /** Is there oncoming traffic we must let through before turning left? */
  oncoming(seg) {
    const B = this.city.nodePos(seg.node[0], seg.node[1], _t);
    const d = seg.dir;
    for (const o of this.traffic.vehicleInfo) {
      if (o.vehicle === this.v) continue;
      const rx = o.x - B.x;
      const rz = o.z - B.z;
      const along = rx * d.x + rz * d.z;
      if (along < -6 || along > 42) continue;
      const lateral = rx * -d.z + rz * d.x; // + = our right
      if (lateral > 0.5 || lateral < -9) continue;
      const vd = o.vx * d.x + o.vz * d.z;
      if (vd < -1.5 || (along < 8 && o.speed > 1)) return true;
    }
    return false;
  }

  scan(pos, fwd, v) {
    const range = clamp(10 + Math.abs(v) * 2.6, 16, 48);
    const samples = this.traffic.samples;
    let n = 0;
    for (let d = 1; d <= range && n < samples.length; d += 2.4) {
      this.pointAhead(d - this.halfLen * 0.3, samples[n].p);
      samples[n].d = d;
      n++;
    }
    let gap = Infinity;
    for (const o of this.traffic.obstacles) {
      if (o.owner === this.v) continue;
      const dx = o.x - pos.x;
      const dz = o.z - pos.z;
      if (dx * dx + dz * dz > (range + 6) ** 2) continue;
      if (dx * fwd.x + dz * fwd.z < 0) continue;
      const rr = (1.3 + o.r) ** 2;
      for (let j = 0; j < n; j++) {
        const s = samples[j];
        const ex = s.p.x - o.x;
        const ez = s.p.z - o.z;
        if (ex * ex + ez * ez < rr) {
          const g = s.d - this.halfLen - o.r;
          if (g < gap) gap = g;
          break;
        }
      }
    }
    this.gap = gap;
  }

  fixedUpdate(dt, stepIndex) {
    const veh = this.v;
    if (!veh.vc) return;
    const o = veh.entity.object3d;
    const pos = o.position;
    const c = veh.controls;
    const v = veh.speed();
    const fwd = veh.forward(_f);

    // --- progress along the route
    let [s, d2] = this.segs[0].project(pos);
    let guard = 0;
    while (s >= this.segs[0].length - 0.05 && guard++ < 3) {
      this.segs.shift();
      this.ensure();
      [s, d2] = this.segs[0].project(pos);
    }
    this.s = s;
    if (d2 > 7 * 7) {
      if (!this.replan()) this.traffic.recycle(this);
      return;
    }
    if ((stepIndex + this.index) % 4 === 0) this.scan(pos, fwd, v);

    // --- target speed
    let target = this.cruise;
    let ahead = -this.s;
    for (const seg of this.segs) {
      if (seg.type === 'turn') {
        const dist = Math.max(0, ahead - this.halfLen * 0.5);
        target = Math.min(target, Math.sqrt(seg.vmax * seg.vmax + 2 * A_BRAKE * dist));
      }
      ahead += seg.length;
      if (ahead > 70) break;
    }
    const seg = this.segs[0];
    if (seg.type === 'lane') {
      const dStop = seg.length - STOP_BACK - this.s - this.halfLen;
      if (dStop > -1.2) {
        const light = this.city.lightFor(seg.axis);
        let stop = light === 'red' || (light === 'yellow' && dStop > (v * v) / (2 * 5.5) + 1);
        if (!stop && seg.nextKind === 'left' && dStop < 25) {
          if (this.oncoming(seg) && this.yieldT < 7) {
            stop = true;
            if (dStop < 2) this.yieldT += dt;
          }
        } else if (dStop > 25) {
          this.yieldT = 0;
        }
        if (stop) target = dStop < 0.6 ? 0 : Math.min(target, Math.sqrt(2 * A_BRAKE * Math.max(0, dStop - 0.6)));
      }
    }
    if (this.gap < Infinity) target = this.gap < 1.6 ? 0 : Math.min(target, Math.sqrt(2 * A_BRAKE * (this.gap - 1.6)));
    if (this.shock > 0) {
      this.shock -= dt;
      target = 0;
    }

    // --- steering: pure pursuit from the rear axle
    const Ld = clamp(3.6 + Math.abs(v) * 0.55, 4.8, 14);
    this.pointAhead(Ld, _t);
    _v.copy(pos).addScaledVector(fwd, -this.wheelbase / 2);
    _l.copy(_t).sub(_v).applyQuaternion(_q.copy(o.quaternion).invert());
    const dd = Math.max(_l.x * _l.x + _l.z * _l.z, 1);
    const delta = Math.atan((this.wheelbase * 2 * _l.x) / dd);
    const maxSteer = 0.62 / (1 + Math.abs(v) / 15);
    let steer = clamp(delta / maxSteer, -1, 1);

    // --- throttle / brake
    let throttle = 0;
    let brake = 0;
    let hold = false;
    if (target < 0.3) {
      if (v > 2) brake = 1;
      else hold = true;
    } else {
      const err = target - v;
      if (err > 0) throttle = clamp(0.18 + err * 0.3, 0, 1);
      else if (err < -0.8) {
        if (v > 1.2) brake = clamp(-err * 0.2, 0.06, 1);
        else hold = true;
      }
    }

    // --- unstick: blocked while wanting to drive -> back up a bit, then give up
    if (target > 2 && Math.abs(v) < 0.4 && !hold) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt * 0.5);
    if (this.stuck > 3.5 && this.reverseT <= 0) {
      this.reverseT = 1.6;
      this.stuck = 1.5;
    }
    if (this.reverseT > 0) {
      this.reverseT -= dt;
      throttle = 0;
      brake = 0.8; // below walking pace brake = reverse
      hold = false;
      steer = -steer;
    }
    if (this.stuck > 12) this.traffic.recycle(this);

    c.throttle = throttle;
    c.brake = brake;
    c.steer = steer;
    c.hold = hold;
    c.handbrake = false;
  }
}

/** Spawns, drives, recycles and level-of-details the city traffic. */
export class Traffic {
  constructor(game, city) {
    this.game = game;
    this.engine = game.engine;
    this.city = city;
    this.cars = [];
    this.abandoned = new Set();
    this.models = [];
    this.obstacles = [];
    this.vehicleInfo = [];
    this.samples = Array.from({ length: 24 }, () => ({ p: new THREE.Vector3(), d: 0 }));
    this.step = 0;
    this.spawnT = 0;
    this.enabled = true;
    this.pending = 0;
  }

  async init() {
    const { assets } = this.engine;
    const loaded = await Promise.all(TRAFFIC_MODELS.map((m) => assets.load(m.id).then((a) => ({ ...m, asset: a }))));
    this.models = loaded.filter((m) => !m.asset.fallback);
    if (!this.models.length) this.models = loaded; // offline: procedural cars still drive
    return this.models;
  }

  get target() {
    return this.enabled ? this.engine.quality.traffic : 0;
  }

  pickModel() {
    let r = Math.random() * this.models.reduce((a, m) => a + m.weight, 0);
    for (const m of this.models) {
      r -= m.weight;
      if (r <= 0) return m;
    }
    return this.models[0];
  }

  visible(p) {
    const cam = this.engine.camera;
    _ndc.copy(p).project(cam);
    return _ndc.z < 1 && Math.abs(_ndc.x) < 1.15 && Math.abs(_ndc.y) < 1.15;
  }

  findSpot(minD, maxD, avoidView) {
    const f = this.game.focus;
    const fi = clamp(Math.round((f.x - roadPos(0)) / PITCH), 0, N);
    const fj = clamp(Math.round((f.z - roadPos(0)) / PITCH), 0, N);
    const span = Math.ceil(maxD / PITCH);
    for (let tries = 0; tries < 50; tries++) {
      const i = clamp(fi + Math.round((Math.random() * 2 - 1) * span), 0, N);
      const j = clamp(fj + Math.round((Math.random() * 2 - 1) * span), 0, N);
      const nb = this.city.neighbors(i, j);
      const b = nb[Math.floor(Math.random() * nb.length)];
      const lane = Math.random() < 0.5 ? 0 : 1;
      const L = this.city.lane([i, j], b, lane);
      const t = 0.08 + Math.random() * 0.62;
      const pos = L.start.clone().lerp(L.end, t);
      const d = Math.hypot(pos.x - f.x, pos.z - f.z);
      if (d < minD || d > maxD) continue;
      if (avoidView && d < 170 && this.visible(_v.copy(pos).setY(1))) continue;
      if (this.vehicleNear(pos, 14)) continue;
      return { a: [i, j], b, lane, t, pos, yaw: Math.atan2(L.dir.x, L.dir.z) };
    }
    return null;
  }

  vehicleNear(p, r) {
    for (const e of this.engine.world.entities) {
      if (!e.tags.has('vehicle')) continue;
      const q = e.object3d.position;
      if ((q.x - p.x) ** 2 + (q.z - p.z) ** 2 < r * r) return true;
    }
    return false;
  }

  spawnCar(spot) {
    const m = this.pickModel();
    if (!m) return null;
    const e = this.engine.world.create(`traffic-${m.id}-${this.cars.length}`, new THREE.Group());
    e.object3d.position.copy(spot.pos).setY(0.25);
    e.object3d.quaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, spot.yaw);
    const veh = e.add(new Vehicle(this.game, m.asset, { color: PAINTS[Math.floor(Math.random() * PAINTS.length)] }));
    const ai = new TrafficAI(this, veh, this.cars.length);
    veh.driver = ai;
    veh.driverModel = this.game.peds?.randomModelId();
    ai.init(spot.a, spot.b, spot.lane, spot.t);
    this.cars.push(ai);
    return ai;
  }

  /** Move a car that is far away / stuck to a fresh spot near the player. */
  recycle(ai) {
    const pos = ai.v.entity.object3d.position;
    const f = this.game.focus;
    const dist = Math.hypot(pos.x - f.x, pos.z - f.z);
    if (dist < 60 && this.visible(_v.copy(pos).setY(1))) {
      ai.stuck = 0; // don't teleport cars in front of the player's eyes
      return;
    }
    const spot = this.findSpot(90, Math.min(330, this.engine.quality.drawDistance * 0.45), true);
    if (!spot) return;
    ai.v.place(spot.pos.clone().setY(0.25), spot.yaw);
    ai.init(spot.a, spot.b, spot.lane, spot.t);
  }

  /** Player took this car: the AI lets go. */
  release(veh) {
    const i = this.cars.findIndex((a) => a.v === veh);
    if (i >= 0) this.cars.splice(i, 1);
    this.cars.forEach((a, k) => { a.index = k; });
    veh.driver = null;
  }

  abandon(veh) {
    this.abandoned.add(veh);
  }

  gatherObstacles() {
    const obs = this.obstacles;
    const info = this.vehicleInfo;
    obs.length = 0;
    info.length = 0;
    for (const e of this.engine.world.entities) {
      if (!e.tags.has('vehicle')) continue;
      const veh = e.get(Vehicle);
      if (!veh?.body) continue;
      const p = e.object3d.position;
      const f = veh.forward(_f);
      const lv = veh.body.linvel();
      const hw = veh.rig.width / 2;
      const off = Math.max(0, veh.rig.length / 2 - hw);
      info.push({ vehicle: veh, x: p.x, z: p.z, vx: lv.x, vz: lv.z, speed: Math.hypot(lv.x, lv.z) });
      for (const k of [-1, 0, 1]) obs.push({ x: p.x + f.x * off * k, z: p.z + f.z * off * k, r: hw, owner: veh });
    }
    const player = this.game.player;
    if (player?.mode === 'foot') {
      const p = player.entity.object3d.position;
      obs.push({ x: p.x, z: p.z, r: 0.5, owner: null });
    }
    for (const ped of this.game.peds?.list || []) obs.push({ x: ped.pos.x, z: ped.pos.z, r: 0.45, owner: null });
  }

  fixedUpdate(dt) {
    if (!this.cars.length) return;
    this.step++;
    this.gatherObstacles();
    for (const ai of [...this.cars]) ai.fixedUpdate(dt, this.step);
  }

  update(dt) {
    if (!this.models.length) return;
    const f = this.game.focus;
    const dd = this.engine.quality.drawDistance;

    // top up / trim the number of cars
    this.spawnT -= dt;
    if (this.cars.length < this.target && this.spawnT <= 0) {
      const initial = this.engine.time.elapsed < 8;
      const spot = this.findSpot(initial ? 25 : 110, Math.min(320, dd * 0.45), !initial);
      if (spot) this.spawnCar(spot);
      this.spawnT = initial ? 0.02 : 0.4;
    }
    if (this.cars.length > this.target) {
      const ai = this.cars.pop();
      ai.v.entity.destroy();
    }

    for (const ai of this.cars) {
      const p = ai.v.entity.object3d.position;
      const dFocus = Math.hypot(p.x - f.x, p.z - f.z);
      if (dFocus > Math.min(360, dd * 0.55) && !this.visible(_v.copy(p).setY(1))) this.recycle(ai);
    }
    for (const veh of this.abandoned) {
      if (veh.driver === 'player') continue;
      if (!veh.entity.alive) {
        this.abandoned.delete(veh);
        continue;
      }
      const p = veh.entity.object3d.position;
      if (Math.hypot(p.x - f.x, p.z - f.z) > 420) {
        veh.entity.destroy();
        this.abandoned.delete(veh);
      }
    }
  }
}
