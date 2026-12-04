import * as THREE from 'three';
import { City, CURB, N, ROAD, BLOCK, PITCH, HALF, roadPos, blockCenter } from './City.js';
import { Buildings } from './Buildings.js';
import { Vegetation } from './Vegetation.js';
import { Props, StreetLights } from './Props.js';
import { Player } from './Player.js';
import { Traffic } from './Traffic.js';
import { Pedestrians } from './Pedestrians.js';
import { Vehicle } from './Vehicle.js';
import { CharacterAnimator, groundAt } from './Character.js';
import { DayNight } from '../engine/DayNight.js';
import { CameraRig } from '../engine/CameraRig.js';
import { boxOf } from '../engine/GeometryTools.js';

const SETTINGS_KEY = 'roggy.settings';
const DEFAULTS = { character: 'xbot', hour: 17.4, dayMinutes: 24, traffic: true, peds: true, sensitivity: 1, invertY: false, volume: 0.55 };
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

/** Port Roggy: builds the world, owns the gameplay systems and the scripting API. */
export class Game {
  constructor(engine) {
    this.engine = engine;
    this.settings = { ...DEFAULTS, ...this.loadSettings() };
    this.city = new City(this);
    this.buildings = new Buildings(this, this.city);
    this.vegetation = new Vegetation(this, this.city);
    this.props = new Props(this);
    this.streetLights = new StreetLights(this, this.props);
    this.traffic = null;
    this.peds = null;
    this.player = null;
    this.birds = [];
    this.npcs = [];
    this.ready = false;
    this.focus = new THREE.Vector3();
    this.cityConst = { N, ROAD, BLOCK, PITCH, HALF, CURB, roadPos, blockCenter };
  }

  loadSettings() {
    try {
      return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    } catch {
      return {};
    }
  }

  saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch { /* storage blocked */ }
  }

  toast(text, kind = 'info') {
    this.engine.events.emit('toast', text, kind);
  }

  // ------------------------------------------------------------------ boot

  async start(stage = () => {}) {
    const e = this.engine;
    const s = this.settings;
    e.input.lookSensitivity = s.sensitivity;
    e.input.invertY = s.invertY;
    e.audio.enabled = s.volume > 0;

    this.sky = e.addSystem(new DayNight({ hour: s.hour, minutesPerDay: s.dayMinutes }));
    this.focus = this.sky.focus;
    this.cameraRig = e.addSystem(new CameraRig());
    e.camera.position.set(60, 45, 120);
    e.camera.lookAt(0, 10, 0);

    stage('Building Port Roggy');
    await nextFrame();
    this.city.build();
    stage('Raising the skyline');
    await nextFrame();
    this.buildings.build();
    stage('Planting palm trees');
    await nextFrame();
    this.vegetation.build();
    this.streetLights.init();
    this.sky.applyShadowQuality();
    e.events.on('quality', () => this.sky.applyShadowQuality());
    e.addSystem(this);
    e.start(); // render the city behind the loading card while models download

    stage('Downloading your character and car (GitHub)');
    this.traffic = new Traffic(this, this.city);
    this.peds = new Pedestrians(this, this.city);
    this.traffic.enabled = s.traffic;
    this.peds.enabled = s.peds;
    this.player = new Player(this);
    const [carAsset] = await Promise.all([e.assets.load('sports-car'), this.player.spawn(new THREE.Vector3(2.5, CURB + 0.05, 44.5), s.character)]);
    this.spawnVehicle(carAsset, new THREE.Vector3(7.5, CURB + 0.35, 38), 0, { color: '#b3121a' });
    // stand in front of the parked cars, looking north over the plaza
    this.player.character.yaw = Math.PI;
    this.player.character.visual.rotation.y = Math.PI;
    this.cameraRig.yaw = 0;
    this.ready = true;
    this.installScriptApi();
    e.events.emit('game-ready', this);

    // everything else streams in while you play
    this.streaming = Promise.allSettled([
      this.props.populate(this.city, this.buildings),
      this.traffic.init(),
      this.peds.init(),
      this.decoratePlaza(),
      this.spawnBirds(),
    ]).then((r) => {
      e.events.emit('streaming-done', r);
      return r;
    });
    return this;
  }

  async decoratePlaza() {
    const { assets } = this.engine;
    const extra = [
      ['concept-car', new THREE.Vector3(2.5, CURB + 0.35, 38), '#1f5fbf'],
      ['pickup-yellow', new THREE.Vector3(-2.5, CURB + 0.35, 38), null],
      ['milk-truck', new THREE.Vector3(-8, CURB + 0.4, 38), null],
    ];
    await Promise.all(extra.map(async ([id, pos, color]) => {
      const a = await assets.load(id);
      if (!a.fallback) this.spawnVehicle(a, pos, 0, { color });
    }));
    const fountain = await assets.load('fountain');
    if (!fountain.fallback) await this.props.place('fountain', [{ x: 0, y: CURB + 0.01, z: 0, rotY: 0, scale: 1 }], { collider: 'none', maxDistance: 900 });
    const duck = await assets.load('duck');
    if (!duck.fallback) this.spawnProp(duck, new THREE.Vector3(0, 6, 0), { scale: 3.2, mass: 120 });
    // a little stack of physics boxes to knock over
    const crate = await assets.load('crate');
    if (!crate.fallback) {
      for (let k = 0; k < 6; k++) this.spawnProp(crate, new THREE.Vector3(16 + (k % 3) * 0.9, CURB + 0.5 + Math.floor(k / 3) * 0.9, 26), { mass: 25 });
    }
  }

  async spawnBirds() {
    const kinds = await Promise.all(['flamingo', 'stork', 'parrot'].map((id) => this.engine.assets.load(id)));
    const ok = kinds.filter((a) => !a.fallback && a.clips.length);
    if (!ok.length) return;
    const n = this.engine.quality.lod >= 1 ? 12 : 6;
    for (let i = 0; i < n; i++) {
      const asset = ok[i % ok.length];
      const obj = asset.instantiate();
      obj.traverse((o) => { if (o.isMesh) o.castShadow = false; });
      this.engine.scene.add(obj);
      const mixer = new THREE.AnimationMixer(obj);
      const act = mixer.clipAction(asset.clips[0]);
      act.play();
      act.time = Math.random() * asset.clips[0].duration;
      const r = 70 + Math.random() * 260;
      this.birds.push({ obj, mixer, r, h: 38 + Math.random() * 45, a: Math.random() * Math.PI * 2, w: ((7 + Math.random() * 4) / r) * (Math.random() < 0.5 ? -1 : 1), phase: Math.random() * 6, cx: (Math.random() - 0.5) * 200, cz: (Math.random() - 0.5) * 200 });
    }
  }

  // ------------------------------------------------------------------ spawning (also used by scripts / model browser)

  spawnVehicle(asset, pos, yaw = 0, opts = {}) {
    const e = this.engine.world.create(opts.name || `car-${asset.name}`, new THREE.Group());
    e.object3d.position.copy(pos);
    e.object3d.quaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
    const v = e.add(new Vehicle(this, asset, { color: opts.color || null }));
    v.controls.handbrake = true;
    return e;
  }

  /** Any static model as a real physics object (box collider from its bounds). */
  spawnProp(asset, pos, opts = {}) {
    const { physics, world } = this.engine;
    const scale = opts.scale || 1;
    const box = boxOf(asset.root);
    const size = box.getSize(new THREE.Vector3()).multiplyScalar(scale);
    const center = box.getCenter(new THREE.Vector3()).multiplyScalar(scale);
    const half = size.clone().multiplyScalar(0.5).max(new THREE.Vector3(0.05, 0.05, 0.05));
    const mass = opts.mass ?? asset.entry?.mass ?? THREE.MathUtils.clamp(size.x * size.y * size.z * 180, 2, 3000);
    const q = new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, opts.yaw || 0);
    const { body } = physics.dynamicBox(pos, q, half, mass || 10, center, { friction: 0.6, restitution: 0.15 });
    const e = world.create(opts.name || `prop-${asset.name}`, new THREE.Group());
    const visual = asset.instantiate();
    visual.scale.setScalar(scale);
    e.object3d.add(visual);
    e.setBody(body);
    e.tag('prop');
    if (asset.clips.length) {
      const mixer = new THREE.AnimationMixer(visual);
      mixer.clipAction(asset.clips[0]).play();
      e.add({ update: (dt) => mixer.update(dt) });
    }
    return e;
  }

  /** A character / animal that stands around playing one of its animations. */
  spawnNPC(asset, pos, yaw = 0, anim = null) {
    const e = this.engine.world.create(`npc-${asset.name}`, new THREE.Group());
    e.tag('npc');
    const visual = asset.instantiate();
    visual.rotation.y = yaw;
    e.object3d.add(visual);
    e.object3d.position.copy(pos);
    const animator = new CharacterAnimator(asset, visual);
    const pick = anim || ['dance', 'wave', 'idle', 'walk', 'run', 'fly'].find((k) => animator.actions[k]);
    if (pick) animator.play(pick, 0);
    else if (asset.clips.length) animator.mixer.clipAction(asset.clips[0]).play();
    e.add({ animator, update: (dt) => animator.update(dt) });
    return e;
  }

  /** Load any model (catalog id, gh:..., polyhaven:..., URL or File) and drop it next to the player. */
  async spawn(spec, opts = {}) {
    const asset = await this.engine.assets.load(spec, opts.type ? { type: opts.type, name: opts.name } : {});
    const type = asset.type;
    const p = this.player.position;
    const yaw = this.player.mode === 'drive' ? this.player.vehicle.heading() : this.player.character.yaw;
    const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const dist = opts.distance ?? (type === 'vehicle' ? 7 : type === 'building' ? 18 : 3.5);
    const pos = opts.position ? new THREE.Vector3().copy(opts.position) : p.clone().addScaledVector(fwd, dist);
    const ground = groundAt(this.engine.physics, pos.x, pos.z, pos.y + 20, 0);
    let e;
    if (type === 'vehicle') e = this.spawnVehicle(asset, pos.setY(opts.position ? pos.y : ground + 0.5), yaw + Math.PI / 2, opts);
    else if (type === 'character' || type === 'animal') e = this.spawnNPC(asset, pos.setY(opts.position ? pos.y : ground), yaw + Math.PI, opts.anim);
    else if (type === 'bird') e = this.spawnNPC(asset, pos.setY(ground + 2.5), yaw, 'fly');
    else if (type === 'building') {
      e = this.spawnNPC(asset, pos.setY(ground), yaw + Math.PI);
      const s = boxOf(asset.root).getSize(new THREE.Vector3());
      this.engine.physics.fixedBox(pos.x, ground + s.y / 2, pos.z, s.x / 2, s.y / 2, s.z / 2, yaw + Math.PI);
    } else e = this.spawnProp(asset, pos.setY(opts.position ? pos.y : ground + 0.6 + (opts.drop ?? 1.5)), opts);
    e.asset = asset;
    this.engine.events.emit('spawned', e, asset);
    if (asset.fallback) this.toast(`Could not download “${asset.name}” — using a stand-in`, 'warn');
    return e;
  }

  installScriptApi() {
    const api = this.engine.scripts.api;
    api.game = this;
    api.player = this.player;
    api.sky = this.sky;
    api.spawn = (spec, opts) => this.spawn(spec, opts);
  }

  // ------------------------------------------------------------------ frame

  fixedUpdate(dt) {
    if (!this.ready) return;
    this.traffic?.fixedUpdate(dt);
  }

  update(dt) {
    const e = this.engine;
    if (this.player?.character) {
      this.player.update(dt);
      this.focus.copy(this.player.position);
    } else {
      // attract mode while loading: slow orbit over the plaza
      const t = e.time.elapsed * 0.05;
      e.camera.position.set(Math.sin(t) * 150, 60, Math.cos(t) * 150);
      e.camera.lookAt(0, 12, 0);
    }
    this.city.update(dt);
    this.buildings.setNight(this.sky.night);
    this.vegetation.update();
    this.props.update();
    this.streetLights.update(this.sky.night);
    if (this.ready) {
      this.traffic?.update(dt);
      this.peds?.update(dt);
    }
    for (const b of this.birds) {
      b.a += b.w * dt;
      const x = b.cx + Math.cos(b.a) * b.r;
      const z = b.cz + Math.sin(b.a) * b.r;
      b.obj.position.set(x, b.h + Math.sin(e.time.elapsed * 0.4 + b.phase) * 5, z);
      const dx = -Math.sin(b.a) * Math.sign(b.w);
      const dz = Math.cos(b.a) * Math.sign(b.w);
      b.obj.rotation.y = Math.atan2(dx, dz);
      b.mixer.update(dt);
    }
  }
}
