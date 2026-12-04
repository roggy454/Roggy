import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Quality presets. Everything that costs GPU/CPU time scales from here.
export const QUALITY = {
  low: { label: 'Low', pixelRatio: 0.75, maxDpr: 1, shadows: 0, bloom: false, msaa: 0, drawDistance: 420, lights: 2, traffic: 8, peds: 10, lod: 0.6 },
  medium: { label: 'Medium', pixelRatio: 1, maxDpr: 1.25, shadows: 1024, bloom: true, msaa: 0, drawDistance: 650, lights: 4, traffic: 14, peds: 16, lod: 0.85 },
  high: { label: 'High', pixelRatio: 1, maxDpr: 1.5, shadows: 2048, bloom: true, msaa: 4, drawDistance: 950, lights: 6, traffic: 20, peds: 24, lod: 1 },
  ultra: { label: 'Ultra', pixelRatio: 1, maxDpr: 2, shadows: 4096, bloom: true, msaa: 4, drawDistance: 1500, lights: 8, traffic: 28, peds: 34, lod: 1.4 },
};

export function detectQuality() {
  const touch = matchMedia('(pointer: coarse)').matches;
  const small = Math.min(screen.width, screen.height) < 820;
  if (touch && small) return 'low';
  if (touch) return 'medium';
  return 'high';
}

export class Renderer {
  constructor(engine, canvas, qualityName) {
    this.engine = engine;
    this.canvas = canvas;
    const gl = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      logarithmicDepthBuffer: false,
    });
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.0;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.info.autoReset = false; // count draw calls over all post-processing passes
    this.gl = gl;
    this.maxAnisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    this.info = gl.info;
    this.size = new THREE.Vector2();
    this.setQuality(qualityName);
    addEventListener('resize', () => this.resize());
  }

  setQuality(name) {
    this.qualityName = QUALITY[name] ? name : 'high';
    this.q = QUALITY[this.qualityName];
    const q = this.q;
    this.gl.shadowMap.enabled = q.shadows > 0;
    this.buildComposer();
    this.resize();
    this.engine.events?.emit('quality', this.qualityName, q);
  }

  buildComposer() {
    const { gl, q } = this;
    this.composer?.dispose?.();
    const target = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      samples: q.msaa,
    });
    const composer = new EffectComposer(gl, target);
    this.renderPass = new RenderPass(this.engine.scene, this.engine.camera);
    composer.addPass(this.renderPass);
    // only genuinely bright HDR pixels (lamps, headlights, the sun) glow
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.35, 1.5);
    this.bloom.enabled = q.bloom;
    composer.addPass(this.bloom);
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  resize() {
    const w = Math.max(1, innerWidth);
    const h = Math.max(1, innerHeight);
    const dpr = Math.min(devicePixelRatio || 1, this.q.maxDpr) * this.q.pixelRatio;
    this.gl.setPixelRatio(dpr);
    this.gl.setSize(w, h, false);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    const cam = this.engine.camera;
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    this.size.set(w, h);
  }

  render() {
    this.gl.info.reset();
    this.composer.render();
  }
}
