import * as THREE from 'three';
import { Character, groundAt } from './Character.js';
import { Vehicle } from './Vehicle.js';
import { OCEAN_Y } from './City.js';
import { SOLID_QUERY } from '../engine/Physics.js';

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _side = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// upper speed (m/s) of each gear, for the engine note
const GEARS = [0, 8, 15, 23, 32, 43, 70];

/**
 * The player: walks around as a real animated character, gets in (or steals) any
 * vehicle, drives it with the same physics the traffic uses.
 */
export class Player {
  constructor(game) {
    this.game = game;
    this.engine = game.engine;
    this.mode = 'foot';
    this.vehicle = null;
    this.character = null;
    this.prompt = '';
    this.spawnPoint = new THREE.Vector3();
    this.sink = 0;
    this.hornT = 0;

    // one spot light, re-used by whatever car the player drives (never added/removed,
    // so materials don't recompile when you get in a car)
    const spot = new THREE.SpotLight(0xfff0d8, 0, 60, 0.5, 0.55, 2);
    spot.castShadow = false;
    this.engine.scene.add(spot, spot.target);
    this.headlight = spot;
  }

  async spawn(pos, characterId) {
    const asset = await this.engine.assets.load(characterId);
    const e = this.engine.world.create('player', new THREE.Group());
    e.tag('player');
    e.object3d.position.copy(pos);
    this.entity = e;
    this.character = e.add(new Character(this.game, asset));
    this.characterId = characterId;
    this.spawnPoint.copy(pos);
    this.followCharacter();
    return this;
  }

  async setCharacter(id) {
    const asset = await this.engine.assets.load(id);
    this.character.setModel(asset);
    this.characterId = id;
    this.engine.events.emit('player-model', asset);
    return asset;
  }

  followCharacter() {
    this.game.cameraRig.follow({ object3d: this.entity.object3d, height: 0.72, distance: 4.4, body: this.character.body, mode: 'follow' });
  }

  followVehicle(v) {
    const rig = v.rig;
    this.game.cameraRig.follow({
      object3d: v.entity.object3d,
      height: Math.min(2.6, rig.height * 0.75 + 0.55),
      distance: THREE.MathUtils.clamp(rig.length * 1.25 + 1.4, 5.8, 11),
      body: v.body,
      mode: 'chase',
      heading: () => v.heading(),
      speed: () => v.speed(),
    });
  }

  /** Where the player is (car or feet). */
  get position() {
    return this.mode === 'drive' && this.vehicle ? this.vehicle.entity.object3d.position : this.entity.object3d.position;
  }

  get speed() {
    return this.mode === 'drive' && this.vehicle ? this.vehicle.speed() : this.character.speedNow;
  }

  teleport(x, y, z) {
    if (this.mode === 'drive') this.vehicle.place(new THREE.Vector3(x, y + 0.3, z), this.vehicle.heading());
    else this.character.teleport({ x, y, z });
  }

  update(dt) {
    const input = this.engine.input;
    if (this.mode === 'drive') this.updateDrive(dt, input);
    else this.updateFoot(dt, input);
  }

  // ------------------------------------------------------------------ on foot

  updateFoot(dt, input) {
    const ch = this.character;
    const m = input.move();
    const { forward, right } = this.game.cameraRig.basis();
    let speed = 4.2;
    if (input.action('sprint')) speed = 7.2;
    if (input.action('walk')) speed = 1.6;
    ch.wish.set(0, 0, 0).addScaledVector(forward, m.y).addScaledVector(right, m.x).multiplyScalar(speed);
    if (input.pressed('jump')) ch.jumpRequest = true;
    this.headlight.intensity = 0;

    const feet = ch.feet();
    if (feet.y < OCEAN_Y - 0.9 && !ch.down) this.washAshore();

    const near = ch.down ? null : this.nearestVehicle(1.8);
    if (near) {
      const stolen = near.driver && near.driver !== 'player';
      this.prompt = `${stolen ? 'Steal' : 'Drive'} ${near.name}`;
      if (input.pressed('interact')) this.enter(near);
    } else {
      this.prompt = '';
    }
  }

  /** Closest vehicle whose body is within `maxGap` metres of the player. */
  nearestVehicle(maxGap) {
    const p = this.entity.object3d.position;
    let best = null;
    let bestD = maxGap;
    for (const e of this.engine.world.entities) {
      if (!e.tags.has('vehicle')) continue;
      const v = e.get(Vehicle);
      if (!v?.body) continue;
      const o = e.object3d;
      if (Math.abs(o.position.x - p.x) > 12 || Math.abs(o.position.z - p.z) > 12) continue;
      _v.copy(p).sub(o.position).applyQuaternion(_q.copy(o.quaternion).invert());
      const b = v.rig.box;
      const dx = Math.max(b.min.x - _v.x, 0, _v.x - b.max.x);
      const dz = Math.max(b.min.z - _v.z, 0, _v.z - b.max.z);
      const d = Math.hypot(dx, dz);
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    return best;
  }

  enter(v) {
    if (v.driver && v.driver !== 'player') {
      // carjack: the driver bails out of the left door and runs
      const o = v.entity.object3d;
      _side.set(1, 0, 0).applyQuaternion(o.quaternion).multiplyScalar(v.rig.width / 2 + 0.8);
      const out = o.position.clone().add(_side);
      this.game.traffic?.release(v);
      this.game.peds?.spawnFleeing(out, this.entity.object3d.position, v.driverModel);
      this.game.toast(`You stole a ${v.name}`);
    }
    v.driver = 'player';
    v.controls.hold = false;
    v.controls.handbrake = false;
    v.lightsOn = null;
    v.setDetail?.(2);
    this.vehicle = v;
    this.mode = 'drive';
    this.character.wish.set(0, 0, 0);
    this.character.setEnabled(false);
    this.character.setVisible(false);
    this.followVehicle(v);
    this.engine.events.emit('player-enter', v);
  }

  exit() {
    const v = this.vehicle;
    const o = v.entity.object3d;
    const phys = this.engine.physics;
    // try the driver's door (left, +X in model space), then the other side, then the roof
    let spot = null;
    for (const s of [1, -1]) {
      _side.set(s, 0, 0).applyQuaternion(o.quaternion);
      _side.y = 0;
      _side.normalize();
      const from = _v.copy(o.position).add({ x: 0, y: 1.0, z: 0 });
      const need = v.rig.width / 2 + 0.9;
      const hit = phys.raycast(from, _side, need + 0.4, v.body, true, SOLID_QUERY);
      if (!hit) {
        spot = from.clone().addScaledVector(_side, need);
        break;
      }
    }
    if (!spot) spot = o.position.clone().add({ x: 0, y: v.rig.height + 0.3, z: 0 });
    spot.y = groundAt(phys, spot.x, spot.z, spot.y + 1.5, o.position.y) + 0.05;

    Object.assign(v.controls, { throttle: 0, brake: 0, steer: 0, handbrake: true, hold: false });
    v.driver = null;
    v.abandonedAt = this.engine.time.elapsed;
    this.game.traffic?.abandon(v);
    this.vehicle = null;
    this.mode = 'foot';
    this.character.setEnabled(true);
    this.character.setVisible(true);
    this.character.teleport(spot);
    this.character.yaw = v.heading();
    this.character.visual.rotation.y = this.character.yaw;
    this.engine.audio.setEngine(false);
    this.engine.audio.horn(false);
    this.headlight.intensity = 0;
    this.followCharacter();
    this.game.cameraRig.yaw = v.heading() + Math.PI;
    this.engine.events.emit('player-exit', v);
  }

  washAshore() {
    if (this.mode === 'drive') this.exit();
    this.character.teleport(this.spawnPoint);
    this.game.toast('You washed up back in town');
  }

  // ------------------------------------------------------------------ driving

  updateDrive(dt, input) {
    const v = this.vehicle;
    if (!v.entity.alive || !v.vc) {
      this.mode = 'foot';
      this.vehicle = null;
      this.character.setEnabled(true);
      this.character.setVisible(true);
      this.followCharacter();
      return;
    }
    const c = input.driving();
    v.controls.throttle = c.throttle;
    v.controls.brake = c.brake;
    v.controls.steer = c.steer;
    v.controls.handbrake = c.handbrake;
    v.controls.hold = false;

    const night = this.game.sky?.night ?? 0;
    if (input.pressed('lights')) v.lightsOn = !(v.lightsOn ?? night > 0.3);
    if (input.pressed('reset')) v.flipUpright();
    const honk = input.action('horn');
    this.engine.audio.horn(honk);
    if (honk && this.engine.time.elapsed - this.hornT > 0.5) {
      this.hornT = this.engine.time.elapsed;
      this.engine.events.emit('horn', v);
    }

    // engine note from a fake gearbox
    const sp = Math.abs(v.speed());
    let g = 1;
    while (g < GEARS.length - 1 && sp > GEARS[g]) g++;
    const lo = GEARS[g - 1];
    const hi = GEARS[g];
    const rpm = THREE.MathUtils.clamp(0.18 + (0.82 * (sp - lo)) / (hi - lo), 0, 1);
    this.gear = v.speed() < -0.5 ? 'R' : sp < 0.3 && c.throttle < 0.05 ? 'N' : String(g);
    this.engine.audio.setEngine(true, c.throttle > 0.05 && sp < 1 ? 0.35 : rpm, c.throttle, v.slip);

    // headlight follows the car
    const on = v.lightsOn ?? night > 0.3;
    const o = v.entity.object3d;
    const b = v.rig.box;
    this.headlight.position.set(0, (v.rig.lights.front[0]?.y ?? 0.8) + 0.1, b.max.z + 0.2).applyMatrix4(o.matrixWorld);
    this.headlight.target.position.set(0, -1.2, b.max.z + 22).applyMatrix4(o.matrixWorld);
    this.headlight.target.updateMatrixWorld();
    this.headlight.intensity = on ? 170 * (0.3 + night * 0.7) : 0;

    // sinking
    if (o.position.y < OCEAN_Y - 0.5) this.sink += dt;
    else this.sink = 0;
    if (this.sink > 2.5) {
      this.sink = 0;
      this.washAshore();
      return;
    }

    this.prompt = '';
    if (input.pressed('interact')) this.exit();
  }

  /** Called by vehicles/traffic when a car hits the player on foot. */
  hitBy(vehicle, vel) {
    if (this.mode !== 'foot') return;
    this.character.knockDown(vel);
    this.engine.audio.thump(1.5);
    this.game.cameraRig.shake = 0.35;
  }
}

export { UP };
