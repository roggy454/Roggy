import * as THREE from 'three';
import { Events } from './Events.js';
import { Renderer, detectQuality } from './Renderer.js';
import { Input } from './Input.js';
import { Physics } from './Physics.js';
import { Assets } from './Assets.js';
import { World } from './World.js';
import { ScriptSystem } from './ScriptSystem.js';
import { AudioSystem } from './Audio.js';

/**
 * Roggy Engine core. Owns the scene, camera, renderer, physics, assets, entities
 * and scripts, and runs the frame loop:
 *   fixed 60 Hz:  systems.fixedUpdate -> entities.fixedUpdate -> scripts -> physics.step
 *   per frame:    interpolate bodies -> systems.update -> entities.update -> lateUpdate -> render
 */
export class Engine {
  constructor({ canvas, quality } = {}) {
    this.canvas = canvas;
    this.events = new Events();
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 3000);
    this.camera.position.set(0, 5, 10);
    this.qualityName = quality || detectQuality();
    this.time = { elapsed: 0, delta: 0, frame: 0, fixed: 1 / 60, alpha: 0, scale: 1, fps: 0 };
    this.systems = [];
    this.paused = false;
    this._acc = 0;
    this._last = 0;
    this._fpsAcc = 0;
    this._fpsFrames = 0;
    this.THREE = THREE;
  }

  async init() {
    this.renderer = new Renderer(this, this.canvas, this.qualityName);
    this.input = new Input(this.canvas);
    this.physics = await Physics.create();
    this.assets = new Assets(this);
    await this.assets.init();
    this.world = new World(this);
    this.scripts = new ScriptSystem(this);
    this.audio = new AudioSystem(this);
    return this;
  }

  get quality() {
    return this.renderer.q;
  }

  addSystem(system) {
    system.engine = this;
    this.systems.push(system);
    system.init?.();
    return system;
  }

  start() {
    this._last = performance.now();
    const loop = (now) => {
      this._raf = requestAnimationFrame(loop);
      this.frame(now);
    };
    this._raf = requestAnimationFrame(loop);
  }

  stop() {
    cancelAnimationFrame(this._raf);
  }

  /** Run a hook on every system; one failing system must not stop the frame. */
  callSystems(hook, dt, realDt) {
    for (const s of this.systems) {
      if (!s[hook]) continue;
      try {
        s[hook](dt, realDt);
      } catch (err) {
        const key = `${hook}:${err?.message}`;
        s._errors ??= new Set();
        if (!s._errors.has(key)) {
          s._errors.add(key);
          console.error(`[engine] ${s.constructor?.name}.${hook} failed`, err);
          this.events.emit('engine-error', err, s);
        }
      }
    }
  }

  frame(now) {
    const realDt = Math.min(0.1, Math.max(0, (now - this._last) / 1000));
    this._last = now;
    this._fpsAcc += realDt;
    this._fpsFrames++;
    if (this._fpsAcc >= 0.5) {
      this.time.fps = Math.round(this._fpsFrames / this._fpsAcc);
      this._fpsAcc = 0;
      this._fpsFrames = 0;
    }
    this.input.pollGamepad();

    const dt = this.paused ? 0 : realDt * this.time.scale;
    const fixed = this.time.fixed;
    this._acc += dt;
    let steps = 0;
    while (this._acc >= fixed && steps < 4) {
      this.callSystems('fixedUpdate', fixed);
      this.world.run('fixedUpdate', fixed);
      this.scripts.run('fixedUpdate', fixed);
      this.physics.step(fixed);
      this._acc -= fixed;
      steps++;
    }
    if (steps === 4) this._acc = 0; // too slow: drop time instead of spiralling
    this.time.alpha = this._acc / fixed;
    this.physics.interpolate(this.time.alpha);

    this.time.delta = dt;
    this.time.elapsed += dt;
    this.time.frame++;
    this.callSystems('update', dt, realDt);
    this.world.run('update', dt);
    this.scripts.run('update', dt);
    this.callSystems('lateUpdate', dt, realDt);
    this.world.run('lateUpdate', dt);

    this.renderer.render();
    this.input.endFrame();
  }
}
