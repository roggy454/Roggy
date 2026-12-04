import * as THREE from 'three';
import { RAPIER, GROUP, groups, SOLID_QUERY } from '../engine/Physics.js';

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _yawQ = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * A person sent flying by a car: a temporary dynamic capsule that tumbles and slides
 * (real physics), then reports when it has come to rest so the person can get up.
 */
export class Tumble {
  constructor(physics, pos, vel, half, radius) {
    this.physics = physics;
    const w = physics.world;
    this.body = w.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y, pos.z)
        .setLinvel(vel.x, vel.y, vel.z)
        .setAngvel({ x: (Math.random() - 0.5) * 10, y: (Math.random() - 0.5) * 6, z: (Math.random() - 0.5) * 10 })
        .setLinearDamping(0.25)
        .setAngularDamping(0.9)
        .setCcdEnabled(true),
    );
    w.createCollider(
      RAPIER.ColliderDesc.capsule(half, radius)
        .setMass(75)
        .setFriction(0.9)
        .setRestitution(0.15)
        .setCollisionGroups(groups(GROUP.DEBRIS, GROUP.WORLD | GROUP.VEHICLE | GROUP.DEBRIS)),
      this.body,
    );
    this.t = 0;
  }

  step(dt) {
    this.t += dt;
  }

  get settled() {
    const v = this.body.linvel();
    return this.t > 2.2 && Math.hypot(v.x, v.y, v.z) < 0.6;
  }

  dispose() {
    this.physics.world.removeRigidBody(this.body);
    this.body = null;
  }
}

/** Ground height under a point (static world only), or `fallback`. */
export function groundAt(physics, x, z, fromY = 30, fallback = 0) {
  const hit = physics.raycast(_v.set(x, fromY, z), new THREE.Vector3(0, -1, 0), fromY + 20, null, true, SOLID_QUERY);
  return hit ? hit.point.y : fallback;
}

/**
 * Removes forward drift from root bones so any downloaded walk/run clip plays in place
 * (the physics capsule moves the character, not the animation). Vertical bob is kept.
 */
export function inPlaceClips(asset) {
  if (asset.cache.has('inplace')) return asset.cache.get('inplace');
  const clips = asset.clips.map((clip) => {
    const c = clip.clone();
    c.tracks = c.tracks.map((t) => {
      if (!t.name.endsWith('.position') || !/hips|pelvis|root|armature|torso|spine$|_0$/i.test(t.name)) return t;
      const v = t.values;
      const n = v.length / 3;
      if (n < 2) return t;
      const nt = t.clone();
      const out = nt.values;
      for (let k = 0; k < 3; k++) {
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < n; i++) {
          min = Math.min(min, v[i * 3 + k]);
          max = Math.max(max, v[i * 3 + k]);
        }
        const range = max - min;
        const drift = Math.abs(v[(n - 1) * 3 + k] - v[k]);
        if (range > 1e-4 && drift > range * 0.5) for (let i = 0; i < n; i++) out[i * 3 + k] = v[k];
      }
      return nt;
    });
    return c;
  });
  asset.cache.set('inplace', clips);
  return clips;
}

/** Plays idle/walk/run/jump/dance from whatever clips the model shipped with. */
export class CharacterAnimator {
  constructor(asset, object3d) {
    this.asset = asset;
    this.mixer = new THREE.AnimationMixer(object3d);
    const clips = inPlaceClips(asset);
    const find = (alias) => {
      const c = asset.clip(alias);
      return c ? clips[asset.clips.indexOf(c)] : null;
    };
    this.actions = {};
    for (const k of ['idle', 'walk', 'run', 'jump', 'dance', 'wave', 'fly']) {
      const clip = find(k);
      if (clip) this.actions[k] = this.mixer.clipAction(clip);
    }
    // sensible substitutes when a model lacks some clips
    this.actions.walk ??= this.actions.run;
    this.actions.run ??= this.actions.walk;
    this.actions.idle ??= null;
    this.current = null;
    // natural speed (m/s) of the clips, scaled by model height
    this.walkRef = asset.entry?.walkRef || 1.45;
    this.runRef = asset.entry?.runRef || 4.6;
  }

  play(name, fade = 0.22) {
    const a = this.actions[name] ?? null;
    if (a === this.current) return a;
    if (a) {
      // a clip that is still fading out keeps its phase, so switching back does not restart the cycle
      const keep = a.isRunning() && a.getEffectiveWeight() > 0.01 && name !== 'jump';
      const t = a.time;
      a.enabled = true;
      a.reset().setEffectiveWeight(1).fadeIn(fade).play();
      if (keep) a.time = t;
      if (name === 'jump') {
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
      }
    }
    if (this.current) this.current.fadeOut(fade);
    this.current = a;
    this.currentName = name;
    return a;
  }

  /** Pick a clip from ground speed and keep the feet roughly in sync. */
  locomote(speed, grounded = true) {
    if (!grounded && this.actions.jump) {
      this.play('jump', 0.12);
      return;
    }
    if (speed < 0.25) {
      this.smoothSpeed = 0;
      if (this.actions.idle) this.play('idle');
      else if (this.current) this.current.timeScale = 0;
      return;
    }
    if (this.current && this.current.timeScale === 0 && !this.actions.idle) {
      this.current.timeScale = 1; // was paused while standing still (model has no idle clip)
    }
    // smooth the measured speed and switch walk/run with hysteresis: kerbs and small bumps make the
    // physics speed dip for a frame, which used to restart the clips over and over while sprinting
    this.smoothSpeed = (this.smoothSpeed ?? speed) + (speed - (this.smoothSpeed ?? speed)) * 0.15;
    speed = this.smoothSpeed;
    const running = this.currentName === 'run' ? speed > 2.4 : speed > 3.2;
    if (!running || !this.actions.run || this.actions.run === this.actions.walk) {
      const a = this.play('walk');
      if (a) a.timeScale = THREE.MathUtils.clamp(speed / this.walkRef, 0.4, 2.6);
    } else {
      const a = this.play('run');
      if (a) a.timeScale = THREE.MathUtils.clamp(speed / this.runRef, 0.6, 1.8);
    }
  }

  update(dt) {
    this.mixer.update(dt);
  }
}

/**
 * Player-controllable humanoid: Rapier kinematic capsule + character controller
 * (auto-steps kerbs, slides on steep slopes, pushes physics props) + model animation.
 */
export class Character {
  constructor(game, asset) {
    this.game = game;
    this.engine = game.engine;
    this.asset = asset;
    this.height = 1.8;
    this.radius = 0.3;
    this.vel = new THREE.Vector3();
    this.wish = new THREE.Vector3(); // desired horizontal velocity (set by Player)
    this.jumpRequest = false;
    this.grounded = false;
    this.yaw = 0;
    this.speedNow = 0;
  }

  start() {
    const e = this.entity;
    const { physics } = this.engine;
    const half = this.height / 2 - this.radius;
    this.centerY = this.height / 2;
    const p = e.object3d.position;
    const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(p.x, p.y + this.centerY, p.z));
    this.half = half;
    this.collider = physics.world.createCollider(
      RAPIER.ColliderDesc.capsule(half, this.radius).setFriction(0.2).setCollisionGroups(groups(GROUP.PLAYER, GROUP.ALL)),
      body,
    );
    e.setBody(body);
    this.body = body;
    const cc = physics.world.createCharacterController(0.03);
    cc.enableAutostep(0.42, 0.18, false);
    cc.enableSnapToGround(0.45);
    cc.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    cc.setMinSlopeSlideAngle((60 * Math.PI) / 180);
    cc.setApplyImpulsesToDynamicBodies(true);
    cc.setCharacterMass(85);
    cc.setSlideEnabled(true);
    this.cc = cc;
    this.setModel(this.asset);
  }

  setModel(asset) {
    this.asset = asset;
    if (this.visual) this.visual.removeFromParent();
    this.visual = asset.instantiate();
    this.visual.position.y = -this.centerY;
    this.visual.rotation.y = this.yaw;
    this.entity.object3d.add(this.visual);
    this.anim = new CharacterAnimator(asset, this.visual);
    this.anim.locomote(0);
  }

  setVisible(v) {
    this.entity.object3d.visible = v;
  }

  setEnabled(on) {
    this.enabled = on;
    this.collider.setEnabled(on);
  }

  teleport(pos) {
    this.body.setNextKinematicTranslation({ x: pos.x, y: pos.y + this.centerY, z: pos.z });
    this.body.setTranslation({ x: pos.x, y: pos.y + this.centerY, z: pos.z }, true);
    this.vel.set(0, 0, 0);
    this.entity.binding?.snap();
  }

  feet() {
    const t = this.body.translation();
    return _v.set(t.x, t.y - this.centerY, t.z);
  }

  /** Hit by a car: become a tumbling physics body for a couple of seconds. */
  knockDown(vel) {
    if (this.down || this.enabled === false) return;
    const t = this.body.translation();
    this.down = new Tumble(this.engine.physics, t, vel, this.half, this.radius);
    this.collider.setEnabled(false);
    this.anim.mixer.timeScale = 0.12;
    this.engine.events.emit('knocked-down', this.entity);
  }

  getUp() {
    const p = this.down.body.translation();
    this.down.dispose();
    this.down = null;
    const y = groundAt(this.engine.physics, p.x, p.z, p.y + 2, p.y - 0.5);
    this.collider.setEnabled(true);
    this.teleport({ x: p.x, y: y + 0.05, z: p.z });
    this.visual.position.set(0, -this.centerY, 0);
    this.visual.quaternion.setFromAxisAngle(UP, this.yaw);
    this.anim.mixer.timeScale = 1;
  }

  fixedUpdate(dt) {
    if (this.down) {
      // the kinematic body just follows the tumbling one (camera & entity stay attached)
      this.down.step(dt);
      const p = this.down.body.translation();
      this.body.setNextKinematicTranslation(p);
      if (this.down.settled) this.getUp();
      return;
    }
    if (this.enabled === false) return;
    const ground = this.grounded;
    // accelerate towards the wished velocity
    const accel = ground ? 28 : 5;
    const dx = this.wish.x - this.vel.x;
    const dz = this.wish.z - this.vel.z;
    const len = Math.hypot(dx, dz);
    const step = Math.min(len, accel * dt);
    if (len > 1e-5) {
      this.vel.x += (dx / len) * step;
      this.vel.z += (dz / len) * step;
    }
    const g = this.engine.physics.world.gravity.y * 2.2;
    if (ground && this.vel.y <= 0) this.vel.y = -1.5;
    else this.vel.y += g * dt;
    if (this.jumpRequest && ground) {
      this.vel.y = 7.2;
      this.jumpTime = this.engine.time.elapsed;
    }
    this.jumpRequest = false;

    const desired = { x: this.vel.x * dt, y: this.vel.y * dt, z: this.vel.z * dt };
    this.cc.computeColliderMovement(this.collider, desired);
    const mv = this.cc.computedMovement();
    this.grounded = this.cc.computedGrounded();
    const t = this.body.translation();
    let ny = t.y + mv.y;
    if (ny < -20) ny = 3; // fell out of the world
    this.body.setNextKinematicTranslation({ x: t.x + mv.x, y: ny, z: t.z + mv.z });
    // actual horizontal speed (walls stop you)
    // smoothed over ~0.1 s of game time: one blocked step (kerb, ground seam, small prop) must
    // not read as standing still, or the animation snaps to idle and restarts the run cycle
    const raw = Math.hypot(mv.x, mv.z) / dt;
    this.speedNow += (raw - this.speedNow) * (1 - Math.exp(-dt / 0.1));
    if (this.grounded && this.vel.y < 0) this.vel.y = -1.5;
  }

  update(dt) {
    if (!this.visual) return;
    if (this.down?.body) {
      const r = this.down.body.rotation();
      _q.set(r.x, r.y, r.z, r.w).multiply(_yawQ.setFromAxisAngle(UP, this.yaw));
      this.visual.quaternion.copy(_q);
      this.visual.position.set(0, -this.centerY, 0).applyQuaternion(_q.set(r.x, r.y, r.z, r.w));
      this.anim.update(dt);
      return;
    }
    const hs = Math.hypot(this.wish.x, this.wish.z);
    if (hs > 0.2) {
      const target = Math.atan2(this.wish.x, this.wish.z);
      let d = target - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * Math.min(1, dt * 12);
      this.visual.rotation.y = this.yaw;
    }
    const airborne = !this.grounded && this.engine.time.elapsed - (this.jumpTime || -9) < 1.2;
    this.anim.locomote(Math.min(this.speedNow, hs + 0.5), !airborne);
    this.anim.update(dt);
  }

  onDestroy() {
    this.down?.dispose();
    this.engine.physics.world.removeCharacterController(this.cc);
  }
}
