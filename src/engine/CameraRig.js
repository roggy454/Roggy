import * as THREE from 'three';
import { SOLID_QUERY } from './Physics.js';

const _pivot = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _want = new THREE.Vector3();

/**
 * Third-person camera. 'follow' orbits a character with the mouse/stick, 'chase'
 * swings in behind a vehicle when you stop steering the camera. Collides with
 * the world (physics raycast) so it never ends up inside a building.
 */
export class CameraRig {
  constructor() {
    this.yaw = Math.PI;
    this.pitch = 0.28;
    this.distance = 4.2;
    this.target = null; // { object3d, height, distance, body, heading() }
    this.mode = 'follow';
    this.lastManual = -10;
    this.speed = 0;
    this.shake = 0;
    this.currentDist = 4;
    this.view = 0; // 0 normal, 1 far, 2 close
  }

  follow(target) {
    this.target = target;
    this.mode = target.mode || 'follow';
    this.distance = target.distance || 4.2;
    this.currentDist = this.distance;
    if (target.heading) this.yaw = target.heading() + Math.PI;
  }

  cycleView() {
    this.view = (this.view + 1) % 3;
  }

  lateUpdate(dt, realDt) {
    const t = this.target;
    if (!t) return;
    const input = this.engine.input;
    const look = input.look();
    const sens = 0.0032;
    if (look.dx || look.dy) this.lastManual = this.engine.time.elapsed;
    this.yaw -= look.dx * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch + look.dy * sens, -0.45, 1.25);
    if (input.mouse.wheel) this.distance = THREE.MathUtils.clamp(this.distance * (1 + input.mouse.wheel * 0.1), 1.6, 30);
    if (input.pressed('camera')) this.cycleView();

    const k = 1 - Math.exp(-(realDt || dt) * 3.2);
    if (this.mode === 'chase' && t.heading) {
      // swing in behind the car unless the player is looking around
      const idle = this.engine.time.elapsed - this.lastManual > 1.4;
      const v = t.speed ? Math.abs(t.speed()) : 0;
      if (idle && v > 1.5) {
        let back = t.heading() + Math.PI;
        if (t.speed() < -1) back += Math.PI; // reversing: look forward
        let d = back - this.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        this.yaw += d * k;
        this.pitch += (0.2 - this.pitch) * k * 0.5;
      }
      this.speed = v;
    }

    const viewMul = [1, 1.7, 0.6][this.view];
    const wantDist = this.distance * viewMul + (this.mode === 'chase' ? Math.min(this.speed * 0.04, 2.5) : 0);
    _pivot.copy(t.object3d.position);
    _pivot.y += t.height ?? 1.5;
    _dir.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));

    // collide with buildings etc.
    let d = wantDist;
    const hit = this.engine.physics.raycast(_pivot, _dir, wantDist + 0.3, t.body || null, true, SOLID_QUERY);
    if (hit) d = Math.max(0.8, hit.distance - 0.3);
    // ease out when the way clears, snap in when blocked
    this.currentDist = d < this.currentDist ? d : this.currentDist + (d - this.currentDist) * k;

    const cam = this.engine.camera;
    _want.copy(_pivot).addScaledVector(_dir, this.currentDist);
    if (_want.y < 0.3) _want.y = 0.3;
    cam.position.copy(_want);
    if (this.shake > 0) {
      cam.position.x += (Math.random() - 0.5) * this.shake;
      cam.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 2);
    }
    cam.lookAt(_pivot);
    const fov = 62 + (this.mode === 'chase' ? Math.min(this.speed * 0.28, 16) : 0);
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov += (fov - cam.fov) * k;
      cam.updateProjectionMatrix();
    }
  }

  /** Unit vectors on the ground plane for camera-relative movement. */
  basis() {
    return {
      forward: new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)),
      right: new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)),
    };
  }
}
