import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

const DAY_SKY = new THREE.Color(0xa9c8e6);
const DUSK_SKY = new THREE.Color(0xe0a083);
const NIGHT_SKY = new THREE.Color(0x0b1220);
const SUN_NOON = new THREE.Color(0xfff3e0);
const SUN_LOW = new THREE.Color(0xffb070);
const MOON = new THREE.Color(0x9fb6ff);

/**
 * Time of day: sun/moon light, physical sky with clouds, image based lighting
 * (PMREM of the sky, refreshed as the sun moves), fog and stars.
 * `night` (0..1) drives street lights, windows and headlights elsewhere.
 */
export class DayNight {
  constructor({ hour = 16.5, minutesPerDay = 24 } = {}) {
    this.hour = hour;
    this.minutesPerDay = minutesPerDay; // real minutes for 24 game hours
    this.frozen = false;
    this.night = 0;
    this.sunDir = new THREE.Vector3();
    this.focus = new THREE.Vector3();
    this._envHour = -99;
  }

  init() {
    const { scene, renderer } = this.engine;
    this.sky = new Sky();
    this.sky.scale.setScalar(2400);
    this.sky.frustumCulled = false;
    const u = this.sky.material.uniforms;
    u.turbidity.value = 3.2;
    u.rayleigh.value = 1.25;
    u.mieCoefficient.value = 0.0045;
    u.mieDirectionalG.value = 0.86;
    if (u.cloudCoverage) {
      u.cloudCoverage.value = 0.38;
      u.cloudDensity.value = 0.45;
      u.cloudElevation.value = 0.55;
    }
    scene.add(this.sky);

    // separate sky (no sun disc) rendered into the environment map for reflections
    this.envSky = new Sky();
    this.envSky.scale.setScalar(100);
    for (const k of Object.keys(u)) if (this.envSky.material.uniforms[k]) this.envSky.material.uniforms[k].value = u[k].value;
    if (this.envSky.material.uniforms.showSunDisc) this.envSky.material.uniforms.showSunDisc.value = 0;
    this.envScene = new THREE.Scene();
    this.envScene.add(this.envSky);
    this.pmrem = new THREE.PMREMGenerator(renderer.gl);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    const cam = this.sun.shadow.camera;
    cam.near = 1;
    cam.far = 600;
    this.setShadowSize(70);
    scene.add(this.sun, this.sun.target);
    this.applyShadowQuality();
    this.engine.events.on('quality', () => this.applyShadowQuality());

    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5a5146, 0.6);
    scene.add(this.hemi);

    scene.fog = new THREE.Fog(DAY_SKY.clone(), 200, 900);

    // stars
    const n = 1600;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3().randomDirection();
      v.y = Math.abs(v.y) * 0.95 + 0.05;
      v.normalize().multiplyScalar(2000);
      pos.set([v.x, v.y, v.z], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    this.stars.frustumCulled = false;
    scene.add(this.stars);
    this.update(0);
    this.refreshEnv(true);
  }

  setShadowSize(half) {
    const cam = this.sun.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.updateProjectionMatrix();
    this.shadowHalf = half;
  }

  applyShadowQuality() {
    const q = this.engine.quality;
    this.sun.castShadow = q.shadows > 0;
    if (q.shadows > 0) {
      this.sun.shadow.mapSize.set(q.shadows, q.shadows);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.setShadowSize(q.shadows >= 4096 ? 110 : q.shadows >= 2048 ? 80 : 55);
    }
  }

  setHour(h) {
    this.hour = ((h % 24) + 24) % 24;
    this.update(0);
    this.refreshEnv(true);
  }

  update(dt) {
    if (!this.frozen && this.minutesPerDay > 0) this.hour = (this.hour + (dt * 24) / (this.minutesPerDay * 60)) % 24;
    const h = this.hour;
    // sun travels east (+x) -> west (-x), tilted south (+z)
    const a = ((h - 6) / 24) * Math.PI * 2;
    this.sunDir.set(Math.cos(a), Math.sin(a), 0.42).normalize();
    const elev = this.sunDir.y;
    // 0 at full day, 1 at full night; smooth through dusk/dawn
    this.night = THREE.MathUtils.smoothstep(-elev, -0.02, 0.16);
    const golden = 1 - THREE.MathUtils.smoothstep(elev, 0.02, 0.35);

    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDir);
    if (u.time) u.time.value = this.engine.time.elapsed;
    this.envSky.material.uniforms.sunPosition.value.copy(this.sunDir);

    // light: sun by day, cool moon light by night (same light, opposite side of the sky)
    const day = 1 - this.night;
    if (elev > -0.05) {
      this.sun.color.copy(SUN_NOON).lerp(SUN_LOW, golden);
      this.sun.intensity = 3.2 * THREE.MathUtils.smoothstep(elev, -0.05, 0.12);
      this.lightDir = this.sunDir;
    } else {
      this.sun.color.copy(MOON);
      this.sun.intensity = 0.6 * THREE.MathUtils.smoothstep(-elev, 0.05, 0.25);
      this.lightDir = this._moon || (this._moon = new THREE.Vector3());
      this._moon.set(-this.sunDir.x, -this.sunDir.y, this.sunDir.z * 0.5).normalize();
    }
    // moonlit blue ambience at night so streets read without washing out the lamps
    this.hemi.intensity = 0.42 - day * 0.06;
    this.hemi.color.setHSL(0.6 - day * 0.02, 0.5 - day * 0.22, 0.36 + day * 0.44);
    this.hemi.groundColor.setHSL(0.08, 0.2, 0.1 + day * 0.2);

    const fog = this.engine.scene.fog;
    fog.color.copy(DAY_SKY).lerp(DUSK_SKY, golden * day * 0.85).lerp(NIGHT_SKY, this.night);
    const dd = this.engine.quality.drawDistance;
    fog.near = dd * 0.25;
    fog.far = dd;
    this.engine.camera.far = dd * 3;
    this.stars.material.opacity = this.night * 0.9;
    this.engine.renderer.gl.toneMappingExposure = 0.9 + this.night * 0.2;
    // sunlit white walls reach ~3 in linear HDR at noon: only lamps, headlights and
    // sun glints should bloom by day, so the threshold drops as night falls
    const bloom = this.engine.renderer.bloom;
    bloom.strength = 0.16 + this.night * 0.36;
    bloom.threshold = THREE.MathUtils.lerp(4.2, 1.15, this.night);

    // follow the camera: sky box, stars, shadow frustum (snapped to texels to avoid shimmer)
    const camPos = this.engine.camera.position;
    this.sky.position.copy(camPos);
    this.stars.position.copy(camPos);
    const f = this.focus;
    const texel = (this.shadowHalf * 2) / (this.sun.shadow.mapSize.x || 1024);
    const snap = (v) => Math.round(v / texel) * texel;
    this.sun.target.position.set(snap(f.x), 0, snap(f.z));
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.lightDir, 250);
    this.sun.target.updateMatrixWorld();

    if (Math.abs(this.hour - this._envHour) > 0.25 && Math.abs(this.hour - this._envHour) < 23.75) this.refreshEnv();
  }

  refreshEnv(force) {
    if (!force && this.engine.time.frame % 2) return;
    this._envHour = this.hour;
    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 500);
    this.engine.scene.environment = this.envRT.texture;
    // the sky probe is bright and blue: keep it a fill light so the sun gives contrast
    this.engine.scene.environmentIntensity = 0.2 + (1 - this.night) * 0.05;
    old?.dispose();
  }
}
