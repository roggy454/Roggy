import * as THREE from 'three';
import { RAPIER, GROUP, groups, SOLID_QUERY } from '../engine/Physics.js';
import { rigVehicle } from '../engine/VehicleRig.js';
import { cloneFinish } from '../engine/CarFinish.js';

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _f = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.75)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

/** Light a car's own lamp materials (CarFinish): each has its own gain. */
function lightLamps(list, v) {
  for (const m of list) m.emissiveIntensity = v * (m.userData.lampGain ?? 1);
}

const SUSPENSION = { rest: 0.3, stiffness: 38, compression: 2.6, relaxation: 3.4, travel: 0.25, friction: 1.55 };

/**
 * Drivable vehicle built from ANY rigged model (see VehicleRig). Physics is a Rapier
 * ray-cast vehicle: per-wheel suspension springs, tyre friction, engine & brakes,
 * computed every 1/60 s. `controls` is written by the player or the traffic AI.
 */
export class Vehicle {
  constructor(game, asset, { color = null, name } = {}) {
    this.game = game;
    this.engine = game.engine;
    this.asset = asset;
    this.rig = rigVehicle(asset);
    this.name = name || asset.name;
    this.color = color;
    this.controls = { throttle: 0, brake: 0, steer: 0, handbrake: false, hold: false };
    this.driver = null; // 'player' | TrafficAI
    this.steer = 0;
    this.spin = [];
    this.upsideDown = 0;
    this.lightsOn = null; // null = automatic (night)
    this.braking = false;
    this.slip = 0;
    this.health = 1;
  }

  start() {
    const e = this.entity;
    const rig = this.rig;
    const { physics } = this.engine;
    e.tag('vehicle');
    const visual = rig.template.clone(true);
    visual.name = 'visual';
    e.object3d.add(visual);
    this.visual = visual;

    // per-car paint colour
    if (this.color && rig.paint.length) {
      const swap = new Map();
      visual.traverse((o) => {
        if (!o.isMesh) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const out = mats.map((m) => {
          if (!rig.paint.includes(m.uuid)) return m;
          if (!swap.has(m.uuid)) {
            const c = cloneFinish(m);
            c.color = new THREE.Color(this.color);
            if (c.map && c.color) c.map = null; // solid paint
            swap.set(m.uuid, c);
          }
          return swap.get(m.uuid);
        });
        o.material = Array.isArray(o.material) ? out : out[0];
      });
      this.paintMats = [...swap.values()];
    }

    // own lamp materials, so every car lights up and brakes on its own
    if (rig.lamps) {
      const kind = new Map();
      for (const k of ['head', 'tail', 'brake']) for (const u of rig.lamps[k]) kind.set(u, k);
      const swap = new Map();
      this.lamps = { head: [], tail: [], brake: [] };
      visual.traverse((o) => {
        if (!o.isMesh || Array.isArray(o.material)) return;
        const k = kind.get(o.material.uuid);
        if (!k) return;
        if (!swap.has(o.material.uuid)) {
          const c = cloneFinish(o.material);
          swap.set(o.material.uuid, c);
          this.lamps[k].push(c);
        }
        o.material = swap.get(o.material.uuid);
      });
    }

    visual.traverse((o) => {
      if (o.isMesh) o.userData.shadow = o.castShadow;
    });

    // far-distance proxy (1-2 draw calls instead of 15-40)
    const px = rig.proxy;
    if (px && (px.other || px.paint)) {
      const g = new THREE.Group();
      g.name = 'proxy';
      g.visible = false;
      if (px.other) g.add(new THREE.Mesh(px.other, px.material));
      if (px.paint) {
        const pm = new THREE.MeshStandardMaterial({ color: this.color ? new THREE.Color(this.color) : px.paintColor, roughness: 0.35, metalness: 0.25 });
        g.add(new THREE.Mesh(px.paint, pm));
        this.proxyPaint = pm;
      }
      for (const m of g.children) {
        m.castShadow = false;
        m.receiveShadow = false;
      }
      e.object3d.add(g);
      this.proxy = g;
    }

    // wheels -> pivots in the cloned visual
    this.wheels = rig.wheels.map((w) => ({ ...w, node: w.visual ? visual.getObjectByName(w.visual) : null }));
    for (const w of this.wheels) w.spinNode = w.node?.children[0] || null;

    // ---- physics body
    const box = rig.box;
    const minR = Math.min(...this.wheels.map((w) => w.radius));
    const bottom = Math.max(box.min.y + 0.05, minR * 0.85);
    const top = Math.max(bottom + 0.4, box.max.y * 0.92);
    const hx = (rig.width / 2) * 0.92;
    const hz = (rig.length / 2) * 0.96;
    const hy = (top - bottom) / 2;
    const cy = (top + bottom) / 2;
    const cz = (box.min.z + box.max.z) / 2;
    const m = rig.mass;
    this.mass = m;
    const I = { x: (m / 12) * ((2 * hy) ** 2 + (2 * hz) ** 2), y: (m / 12) * ((2 * hx) ** 2 + (2 * hz) ** 2), z: (m / 12) * ((2 * hx) ** 2 + (2 * hy) ** 2) };
    const p = e.object3d.position;
    _q.copy(e.object3d.quaternion);
    const body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }).setAngularDamping(0.25).setLinearDamping(0.02).setCcdEnabled(true),
    );
    const col = physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(0, cy, cz)
        // centre of mass is given in the collider's frame (which already sits at cy/cz):
        // keep it low, just above the floor pan, like a real car
        .setMassProperties(m, { x: 0, y: bottom + 0.12 - cy, z: 0 }, I, { w: 1, x: 0, y: 0, z: 0 })
        .setFriction(0.35)
        .setRestitution(0.12)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(m * 9)
        // people are handled by the knock-down check, not by rigid contacts
        .setCollisionGroups(groups(GROUP.VEHICLE, GROUP.ALL & ~(GROUP.PLAYER | GROUP.PED))),
      body,
    );
    this.collider = col;
    e.setBody(body);
    this.body = body;

    // ---- ray-cast vehicle
    const vc = physics.world.createVehicleController(body);
    // our rigs face +Z (Rapier defaults to +X), which matters for currentVehicleSpeed()
    vc.indexUpAxis = 1;
    vc.setIndexForwardAxis = 2;
    this.vc = vc;
    const S = SUSPENSION;
    this.wheels.forEach((w, i) => {
      w.connY = w.y + S.rest * 0.8;
      vc.addWheel({ x: w.x, y: w.connY, z: w.z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, S.rest, w.radius);
      vc.setWheelSuspensionStiffness(i, S.stiffness);
      vc.setWheelSuspensionCompression(i, S.compression);
      vc.setWheelSuspensionRelaxation(i, S.relaxation);
      vc.setWheelMaxSuspensionTravel(i, S.travel);
      vc.setWheelMaxSuspensionForce(i, m * 60);
      vc.setWheelFrictionSlip(i, S.friction);
      vc.setWheelSideFrictionStiffness(i, 1.0);
      this.spin[i] = 0;
    });
    this.driven = this.wheels.map((w, i) => (!w.front ? i : -1)).filter((i) => i >= 0);
    if (!this.driven.length) this.driven = this.wheels.map((_, i) => i);
    const power = this.asset.entry?.power || 1;
    this.maxForce = 5 * m * power;
    this.topSpeed = 34 + 24 * Math.min(1.4, power);
    this.brakeImpulse = (9.5 * m) / (this.wheels.length * 60);

    this.buildLights();
  }

  buildLights() {
    const tex = glowTexture();
    const mk = (pos, color, size) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
      s.position.copy(pos);
      s.scale.setScalar(size);
      this.entity.object3d.add(s); // not in the visual: far proxies keep their lights
      return s;
    };
    // a finished car's own lamps glow, so its halo only needs to be small
    const head = this.rig.lamps ? 0.22 : 0.34;
    this.headGlows = this.rig.lights.front.map((p) => mk(p.clone().add(_v.set(0, 0, 0.08)), 0xfff2d8, head));
    this.tailGlows = this.rig.lights.rear.map((p) => mk(p.clone().add(_v.set(0, 0, -0.1)), 0xff2a1a, 0.32));
  }

  speed() {
    return this.vc ? this.vc.currentVehicleSpeed() : 0;
  }

  heading() {
    const q = this.entity.object3d.quaternion;
    _f.set(0, 0, 1).applyQuaternion(q);
    return Math.atan2(_f.x, _f.z);
  }

  forward(out = new THREE.Vector3()) {
    return out.set(0, 0, 1).applyQuaternion(this.entity.object3d.quaternion);
  }

  /** Teleport upright at a position + yaw. */
  place(pos, yaw) {
    _q.setFromAxisAngle(UP, yaw);
    this.body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
    this.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.entity.binding?.snap();
  }

  flipUpright() {
    const t = this.body.translation();
    this.place(new THREE.Vector3(t.x, Math.max(t.y, 0) + 1.2, t.z), this.heading());
  }

  fixedUpdate(dt) {
    const vc = this.vc;
    const body = this.body;
    if (!vc) return;
    const c = this.controls;
    const v = vc.currentVehicleSpeed();
    if (c.throttle > 0.01 || c.brake > 0.01 || Math.abs(c.steer) > 0.01 || c.handbrake) body.wakeUp();

    // steering (smoothed, less lock at speed)
    const maxSteer = 0.62 / (1 + Math.abs(v) / 15);
    const target = THREE.MathUtils.clamp(c.steer, -1, 1) * maxSteer;
    const rate = 2.6 * dt;
    this.steer += THREE.MathUtils.clamp(target - this.steer, -rate, rate);

    let engineF = 0;
    let brake = 0;
    if (c.hold) {
      // stopped by the AI: no engine force at all
    } else if (c.throttle > 0.01) {
      if (v < -0.8) brake = c.throttle;
      else engineF = c.throttle * this.maxForce * Math.max(0, 1 - v / this.topSpeed);
    }
    if (c.brake > 0.01 && !c.hold) {
      if (v > 0.8) brake = Math.max(brake, c.brake);
      else engineF = -c.brake * this.maxForce * 0.55 * Math.max(0, 1 + v / 13);
    }
    this.braking = brake > 0.05 || c.hold || (c.brake > 0.01 && v > 0.8);
    const idle = c.throttle < 0.01 && c.brake < 0.01;
    this.wheels.forEach((w, i) => {
      const driven = this.driven.includes(i);
      vc.setWheelEngineForce(i, driven && !c.handbrake ? engineF / this.driven.length : 0);
      let b = brake * this.brakeImpulse * (w.front ? 1.15 : 0.85);
      if (idle) b = this.brakeImpulse * 0.04;
      if (c.handbrake && !w.front) b = this.brakeImpulse * 2.2;
      if (c.hold) b = this.brakeImpulse * 1.2; // AI waiting at a light
      vc.setWheelBrake(i, b);
      vc.setWheelFrictionSlip(i, c.handbrake && !w.front ? 0.95 : SUSPENSION.friction);
      if (w.front) vc.setWheelSteering(i, this.steer); // axle-pair visuals can't turn, but their physics wheels do
    });

    // aerodynamic drag + downforce
    const lv = body.linvel();
    const sp = Math.hypot(lv.x, lv.y, lv.z);
    body.resetForces(false);
    if (sp > 0.5) {
      const k = 0.42 * sp;
      body.addForce({ x: -lv.x * k, y: -lv.y * k - sp * sp * 1.1, z: -lv.z * k }, false);
    }
    vc.updateVehicle(dt, undefined, SOLID_QUERY);

    // lateral slip for tyre audio
    this.forward(_f);
    const lat = Math.abs(_f.x * lv.z - _f.z * lv.x);
    this.slip = THREE.MathUtils.clamp((lat - 2.5) / 6, 0, 1);

    // auto-recover when stuck on the roof/side
    const upY = _v.set(0, 1, 0).applyQuaternion(this.entity.object3d.quaternion).y;
    if (upY < 0.35 && sp < 2) this.upsideDown += dt;
    else this.upsideDown = 0;
    if (this.upsideDown > 2.5) {
      this.upsideDown = 0;
      this.flipUpright();
    }
  }

  update(dt) {
    const vc = this.vc;
    if (!vc) return;
    const v = vc.currentVehicleSpeed();

    // distance LOD: full model + shadows close up, full model, then the baked proxy
    const d = this.entity.object3d.position.distanceTo(this.engine.camera.position);
    const h = this.detail === undefined ? 0 : 4; // hysteresis
    let level = 0;
    if (this.driver === 'player' || d < 38 + (this.detail === 2 ? h : -h)) level = 2;
    else if (d < 70 + (this.detail >= 1 ? h : -h) || !this.proxy) level = 1;
    this.setDetail(level);
    this.entity.object3d.visible = d < this.engine.quality.drawDistance * 0.8;

    // far away (detail 0) there is no point animating wheels nobody can see
    if (this.detail !== 0) this.wheels.forEach((w, i) => {
      if (!w.node) return;
      const len = vc.wheelSuspensionLength(i) ?? SUSPENSION.rest;
      w.node.position.y = w.connY - len;
      if (w.front && !w.axlePair) w.node.rotation.y = vc.wheelSteering(i) || 0;
      // wheel spin follows ground speed (locks up under handbrake)
      const locked = this.controls.handbrake && !w.front && Math.abs(v) > 1;
      if (!locked) this.spin[i] += (v * dt) / w.radius;
      if (w.spinNode) w.spinNode.rotation.x = this.spin[i];
    });
    const night = this.game.sky?.night ?? 0;
    const on = this.lightsOn ?? (night > 0.3 && !!this.driver); // parked cars stay dark
    // lamps only glow towards where they point (no headlights seen through the boot)
    const o = this.entity.object3d;
    this.forward(_f);
    _v.copy(this.engine.camera.position).sub(o.position).normalize();
    const facing = _f.dot(_v);
    const head = on ? THREE.MathUtils.smoothstep(facing, -0.15, 0.35) : 0;
    for (const s of this.headGlows) s.material.opacity = head * 0.8;
    if (this.lamps) {
      // tail lamps glow softly at night and brightly only when braking (tone mapping turns
      // strong red orange); the third brake light is for braking only
      lightLamps(this.lamps.head, on ? 2.4 : 0);
      lightLamps(this.lamps.tail, this.braking ? 2.6 : on ? 0.55 : 0);
      lightLamps(this.lamps.brake, this.braking ? 2.6 : 0);
    }
    const tail = (this.braking ? 1 : on ? 0.45 : 0) * THREE.MathUtils.smoothstep(-facing, -0.15, 0.35);
    for (const s of this.tailGlows) {
      s.material.opacity = tail;
      s.scale.setScalar(this.braking ? 0.42 : 0.32);
    }
  }

  /**
   * Distance LOD. 2: full model, big parts cast shadows. 1: full model, no shadows.
   * 0: the baked proxy (and wheels stop animating).
   */
  setDetail(level) {
    if (this.detail === level) return;
    this.detail = level;
    this.visual.visible = level > 0 || !this.proxy;
    if (this.proxy) this.proxy.visible = !this.visual.visible;
    this.visual.traverse((o) => {
      if (o.isMesh) o.castShadow = level === 2 && o.userData.shadow;
    });
  }

  onContactForce(other, force) {
    const hard = force / (this.mass * 9.81);
    if (hard < 1.2) return;
    const near = this.entity.object3d.position.distanceTo(this.engine.camera.position) < 60;
    if (near) this.engine.audio.thump(Math.min(3, hard / 4));
    if (this.driver === 'player') {
      this.game.cameraRig.shake = Math.min(0.5, hard / 30);
      this.health = Math.max(0, this.health - Math.min(0.2, hard / 400));
    }
    if (this.driver && this.driver !== 'player') this.driver.onCrash?.(other, hard);
  }

  onDestroy() {
    if (this.vc) this.engine.physics.world.removeVehicleController(this.vc);
    this.vc = null;
  }
}
