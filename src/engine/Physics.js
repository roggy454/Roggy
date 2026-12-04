import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

// Collision layers. Rapier packs them as (memberships << 16) | filter.
export const GROUP = { WORLD: 0x0001, PLAYER: 0x0002, PED: 0x0004, DEBRIS: 0x0008, VEHICLE: 0x0010, ALL: 0xffff };
export const groups = (member, filter) => ((member & 0xffff) << 16) | (filter & 0xffff);
// What wheels and the camera "see": the static world and other vehicles, never people.
export const SOLID_QUERY = groups(GROUP.WORLD, GROUP.WORLD | GROUP.VEHICLE);

/**
 * Keeps a THREE.Object3D in sync with a Rapier body. Physics runs at a fixed 60 Hz;
 * the render frame interpolates between the last two physics states so motion is
 * smooth on 120/144 Hz screens.
 */
class Binding {
  constructor(body, object, offset) {
    this.body = body;
    this.object = object;
    this.offset = offset || null; // local offset of the visual relative to the body
    this.prevP = new THREE.Vector3();
    this.prevQ = new THREE.Quaternion();
    this.currP = new THREE.Vector3();
    this.currQ = new THREE.Quaternion();
    this.captureCurr();
    this.prevP.copy(this.currP);
    this.prevQ.copy(this.currQ);
  }

  capturePrev() {
    this.prevP.copy(this.currP);
    this.prevQ.copy(this.currQ);
  }

  captureCurr() {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.currP.set(t.x, t.y, t.z);
    this.currQ.set(r.x, r.y, r.z, r.w);
  }

  /** Teleports: no interpolation smear on the next frame. */
  snap() {
    this.captureCurr();
    this.prevP.copy(this.currP);
    this.prevQ.copy(this.currQ);
  }

  apply(alpha) {
    const o = this.object;
    o.position.lerpVectors(this.prevP, this.currP, alpha);
    o.quaternion.slerpQuaternions(this.prevQ, this.currQ, alpha);
    if (this.offset) {
      _v.copy(this.offset).applyQuaternion(o.quaternion);
      o.position.add(_v);
    }
  }
}

export class Physics {
  static async create() {
    await RAPIER.init();
    return new Physics();
  }

  constructor() {
    this.R = RAPIER;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / 60;
    this.events = new RAPIER.EventQueue(true);
    this.bindings = new Set();
    this.owners = new Map(); // collider handle -> owner { entity, onContactForce?, onCollision? }
    this.beforeStep = new Set(); // callbacks run every fixed step before world.step (vehicles, controllers)
    this.stepCount = 0;
  }

  get gravity() {
    return this.world.gravity;
  }

  set gravity(g) {
    this.world.gravity = { x: g.x ?? 0, y: g.y ?? -9.81, z: g.z ?? 0 };
  }

  step(dt) {
    this.world.timestep = dt;
    for (const fn of this.beforeStep) fn(dt);
    for (const b of this.bindings) b.capturePrev();
    this.world.step(this.events);
    for (const b of this.bindings) b.captureCurr();
    this.stepCount++;

    this.events.drainContactForceEvents((ev) => {
      const a = this.owners.get(ev.collider1());
      const b = this.owners.get(ev.collider2());
      const force = ev.totalForceMagnitude();
      if (a?.onContactForce) a.onContactForce(b, force, ev);
      if (b?.onContactForce) b.onContactForce(a, force, ev);
    });
    this.events.drainCollisionEvents((h1, h2, started) => {
      const a = this.owners.get(h1);
      const b = this.owners.get(h2);
      if (a?.onCollision) a.onCollision(b, started);
      if (b?.onCollision) b.onCollision(a, started);
    });
  }

  interpolate(alpha) {
    for (const b of this.bindings) b.apply(alpha);
  }

  bind(body, object, offset) {
    const b = new Binding(body, object, offset);
    this.bindings.add(b);
    return b;
  }

  unbind(binding) {
    this.bindings.delete(binding);
  }

  setOwner(collider, owner) {
    this.owners.set(collider.handle, owner);
  }

  removeBody(body) {
    if (!body) return;
    for (let i = 0; i < body.numColliders(); i++) this.owners.delete(body.collider(i).handle);
    this.world.removeRigidBody(body);
  }

  // ---------- creation helpers ----------

  fixedBox(cx, cy, cz, hx, hy, hz, rotY = 0, friction = 0.8) {
    const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz).setFriction(friction);
    if (rotY) {
      _q.setFromAxisAngle(_v.set(0, 1, 0), rotY);
      desc.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
    }
    return this.world.createCollider(desc);
  }

  /** Static triangle-mesh collider built from any THREE geometry (world matrix applied). */
  fixedTrimesh(geometry, matrix) {
    const g = geometry.index ? geometry : geometry.clone().setIndex([...Array(geometry.attributes.position.count).keys()]);
    const pos = g.attributes.position;
    const verts = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      _v.fromBufferAttribute(pos, i);
      if (matrix) _v.applyMatrix4(matrix);
      verts[i * 3] = _v.x;
      verts[i * 3 + 1] = _v.y;
      verts[i * 3 + 2] = _v.z;
    }
    const idx = new Uint32Array(g.index.array);
    return this.world.createCollider(RAPIER.ColliderDesc.trimesh(verts, idx));
  }

  /**
   * Heightfield: fn(x, z) -> height. Covers [-size/2, size/2] in X and Z.
   * Rapier layout: row i runs along Z, column j along X, column-major storage.
   */
  fixedHeightfield(size, cells, fn, friction = 0.9) {
    const n = cells;
    const h = new Float32Array((n + 1) * (n + 1));
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const x = -size / 2 + (j * size) / n;
        const z = -size / 2 + (i * size) / n;
        h[i + j * (n + 1)] = fn(x, z);
      }
    }
    return this.world.createCollider(RAPIER.ColliderDesc.heightfield(n, n, h, { x: size, y: 1, z: size }).setFriction(friction));
  }

  /** Dynamic body with a box collider sized from a Box3 (in the object's local space). */
  dynamicBox(position, quaternion, halfExtents, mass, centerOffset = null, opts = {}) {
    const bd = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation({ x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w })
      .setLinearDamping(opts.linearDamping ?? 0.05)
      .setAngularDamping(opts.angularDamping ?? 0.2)
      .setCcdEnabled(!!opts.ccd);
    const body = this.world.createRigidBody(bd);
    const cd = RAPIER.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z)
      .setMass(mass)
      .setFriction(opts.friction ?? 0.7)
      .setRestitution(opts.restitution ?? 0.1);
    if (centerOffset) cd.setTranslation(centerOffset.x, centerOffset.y, centerOffset.z);
    if (opts.contactEvents) cd.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(opts.contactThreshold ?? 2000);
    const collider = this.world.createCollider(cd, body);
    return { body, collider };
  }

  /** Raycast against the world. Returns {point, normal, distance, collider} or null. */
  raycast(origin, dir, maxDist, excludeBody = null, solid = true, queryGroups = undefined) {
    const ray = new RAPIER.Ray({ x: origin.x, y: origin.y, z: origin.z }, { x: dir.x, y: dir.y, z: dir.z });
    const hit = this.world.castRayAndGetNormal(ray, maxDist, solid, undefined, queryGroups, undefined, excludeBody || undefined);
    if (!hit) return null;
    const d = hit.timeOfImpact;
    return {
      distance: d,
      point: new THREE.Vector3(origin.x + dir.x * d, origin.y + dir.y * d, origin.z + dir.z * d),
      normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      collider: hit.collider,
      owner: this.owners.get(hit.collider.handle),
    };
  }
}

export { RAPIER };
