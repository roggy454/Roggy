import * as THREE from 'three';

let nextId = 1;

/**
 * Live scripting. A script is plain JavaScript that runs inside the engine with these
 * names in scope:
 *
 *   engine, world, THREE, game, player, spawn, log, input, time, sky, physics, assets,
 *   after(seconds, fn), every(seconds, fn), on(eventName, fn), entity (if attached)
 *
 * It may `return { update(dt) {}, fixedUpdate(dt) {}, stop() {} }` to run every frame.
 * Scripts can be started/stopped at runtime from the in-game editor (hot reload).
 */
export class ScriptSystem {
  constructor(engine) {
    this.engine = engine;
    this.active = [];
    this.api = {}; // filled by the game: game, player, spawn...
    this.supported = true;
    try {
      // eslint-disable-next-line no-new-func
      new Function('return 1')();
    } catch {
      this.supported = false; // strict CSP (no eval): built-in scripts still run, editor is read-only
    }
  }

  names() {
    return ['engine', 'world', 'THREE', 'game', 'player', 'spawn', 'log', 'input', 'time', 'sky', 'physics', 'assets', 'after', 'every', 'on', 'entity'];
  }

  /**
   * Start a script from source text or a function(scope) { ... } (functions work even
   * when the page forbids eval).
   */
  start(code, { name = 'script', entity = null } = {}) {
    const script = { id: nextId++, name, code, entity, hooks: {}, timers: [], offs: [], running: true, error: null };
    const scope = this.scopeFor(script);
    try {
      let hooks;
      if (typeof code === 'function') {
        hooks = code(scope);
      } else {
        if (!this.supported) throw new Error('This page blocks eval(), so edited scripts cannot run here (the built-in examples still can). Run Roggy from GitHub Pages or `npm run dev` to write your own.');
        const src = `//# sourceURL=roggy-script-${script.id}-${name.replace(/\W+/g, '_')}.js`;
        if (/^\s*export\s+default\s+/m.test(code)) {
          // module style: export default function ({ spawn, player, ... }) { ... }
          // eslint-disable-next-line no-new-func
          const mod = new Function(`"use strict";\n${code.replace(/^\s*export\s+default\s+/m, 'return ')}\n${src}`)();
          hooks = mod(scope);
        } else {
          // body style: plain statements with engine, spawn, player... in scope
          // eslint-disable-next-line no-new-func
          const fn = new Function(...this.names(), `"use strict";\n${code}\n${src}`);
          hooks = fn(...this.names().map((n) => scope[n]));
        }
      }
      if (hooks && typeof hooks.then === 'function') {
        // async scripts: hooks arrive when the promise resolves
        script.hooks = {};
        hooks.then((h) => {
          if (script.running && h && typeof h === 'object') script.hooks = h;
        }).catch((err) => {
          this.report(script, err);
          this.stop(script);
        });
      } else {
        script.hooks = hooks && typeof hooks === 'object' ? hooks : {};
      }
      this.active.push(script);
      this.engine.events.emit('script-started', script);
    } catch (err) {
      script.running = false;
      script.error = err;
      this.report(script, err);
    }
    return script;
  }

  scopeFor(script) {
    const engine = this.engine;
    const log = (...args) => engine.events.emit('script-log', script, args.map(fmt).join(' '));
    const after = (sec, fn) => script.timers.push({ at: engine.time.elapsed + sec, fn, every: 0 });
    const every = (sec, fn) => script.timers.push({ at: engine.time.elapsed + sec, fn, every: sec });
    const on = (name, fn) => script.offs.push(engine.events.on(name, fn));
    return {
      engine,
      world: engine.world,
      THREE,
      game: this.api.game,
      player: this.api.player,
      spawn: this.api.spawn,
      log,
      input: engine.input,
      time: engine.time,
      sky: this.api.sky,
      physics: engine.physics,
      assets: engine.assets,
      after,
      every,
      on,
      entity: script.entity,
    };
  }

  stop(script) {
    if (!script || !script.running) return;
    script.running = false;
    try {
      script.hooks.stop?.();
    } catch (err) {
      this.report(script, err);
    }
    for (const off of script.offs) off();
    this.active = this.active.filter((s) => s !== script);
    this.engine.events.emit('script-stopped', script);
  }

  stopAll() {
    for (const s of [...this.active]) this.stop(s);
  }

  report(script, err) {
    console.error(`[script ${script.name}]`, err);
    this.engine.events.emit('script-error', err, script);
  }

  run(hook, dt) {
    const now = this.engine.time.elapsed;
    for (const s of this.active) {
      if (!s.running) continue;
      try {
        if (hook === 'update' && s.timers.length) {
          for (const t of [...s.timers]) {
            if (now < t.at) continue;
            t.fn();
            if (t.every) t.at = now + t.every;
            else s.timers.splice(s.timers.indexOf(t), 1);
          }
        }
        s.hooks[hook]?.(dt);
      } catch (err) {
        this.report(s, err);
        this.stop(s);
      }
    }
  }
}

function fmt(v) {
  if (typeof v === 'string') return v;
  if (v instanceof THREE.Vector3) return `(${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)})`;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}
