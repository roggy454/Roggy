import * as THREE from 'three';

let nextId = 1;

/**
 * An Entity is a THREE.Object3D plus optional physics body plus components.
 * Components are plain objects/classes with optional hooks:
 *   start(), fixedUpdate(dt), update(dt), lateUpdate(dt), onDestroy(),
 *   onCollision(otherOwner, started), onContactForce(otherOwner, force)
 */
export class Entity {
  constructor(world, name, object3d) {
    this.id = nextId++;
    this.world = world;
    this.engine = world.engine;
    this.name = name;
    this.object3d = object3d || new THREE.Group();
    this.object3d.userData.entity = this;
    this.components = [];
    this.tags = new Set();
    this.body = null;
    this.binding = null;
    this.alive = true;
  }

  add(component) {
    component.entity = this;
    component.engine = this.engine;
    this.components.push(component);
    if (component.start) {
      try {
        component.start();
      } catch (err) {
        this.engine.events.emit('script-error', err, component);
        console.error(err);
      }
    }
    return component;
  }

  remove(component) {
    const i = this.components.indexOf(component);
    if (i >= 0) {
      this.components.splice(i, 1);
      component.onDestroy?.();
    }
  }

  get(Type) {
    return this.components.find((c) => c instanceof Type);
  }

  tag(...tags) {
    for (const t of tags) this.tags.add(t);
    return this;
  }

  get position() {
    return this.object3d.position;
  }

  /** Attach a Rapier body; the object follows it (interpolated) every frame. */
  setBody(body, visualOffset) {
    this.body = body;
    if (this.binding) this.engine.physics.unbind(this.binding);
    this.binding = body ? this.engine.physics.bind(body, this.object3d, visualOffset) : null;
    if (body) {
      for (let i = 0; i < body.numColliders(); i++) this.engine.physics.setOwner(body.collider(i), this);
    }
  }

  // collision events are forwarded to every component that wants them
  onCollision(other, started) {
    for (const c of this.components) c.onCollision?.(other, started);
  }

  onContactForce(other, force, ev) {
    for (const c of this.components) c.onContactForce?.(other, force, ev);
  }

  destroy() {
    this.world.remove(this);
  }
}

export class World {
  constructor(engine) {
    this.engine = engine;
    this.entities = [];
    this.byName = new Map();
  }

  create(name, object3d, parent) {
    const e = new Entity(this, name, object3d);
    (parent || this.engine.scene).add(e.object3d);
    this.entities.push(e);
    this.byName.set(name, e);
    this.engine.events.emit('entity-created', e);
    return e;
  }

  remove(e) {
    if (!e.alive) return;
    e.alive = false;
    for (const c of [...e.components]) c.onDestroy?.();
    if (e.binding) this.engine.physics.unbind(e.binding);
    if (e.body) this.engine.physics.removeBody(e.body);
    e.object3d.removeFromParent();
    const i = this.entities.indexOf(e);
    if (i >= 0) this.entities.splice(i, 1);
    if (this.byName.get(e.name) === e) this.byName.delete(e.name);
    this.engine.events.emit('entity-removed', e);
  }

  find(name) {
    return this.byName.get(name) || this.entities.find((e) => e.name === name) || null;
  }

  withTag(tag) {
    return this.entities.filter((e) => e.tags.has(tag));
  }

  nearest(position, filter, maxDist = Infinity) {
    let best = null;
    let bestD = maxDist * maxDist;
    for (const e of this.entities) {
      if (filter && !filter(e)) continue;
      const d = e.object3d.position.distanceToSquared(position);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  run(hook, dt) {
    const list = this.entities;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive) continue;
      const comps = e.components;
      for (let j = 0; j < comps.length; j++) {
        const c = comps[j];
        const fn = c[hook];
        if (!fn || c.enabled === false) continue;
        try {
          fn.call(c, dt);
        } catch (err) {
          c.enabled = false; // one broken script must not kill the frame
          console.error(`[world] ${hook} failed on ${e.name}`, err);
          this.engine.events.emit('script-error', err, c);
        }
      }
    }
  }
}
