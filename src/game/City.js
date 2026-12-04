import * as THREE from 'three';
import { Builder } from '../engine/Builder.js';
import * as TX from '../engine/Textures.js';

// Port Roggy: a 7x7 block coastal city on an island.
//  - roads every 112 m (16 m wide, 4 lanes, right-hand traffic)
//  - blocks 96 m with 5 m raised sidewalks
//  - districts: plaza (centre), downtown towers, midtown, beachfront, suburbs
//  - traffic lights at every intersection on a shared cycle
export const N = 7;
export const BLOCK = 96;
export const ROAD = 16;
export const PITCH = BLOCK + ROAD;
export const HALF = (N * BLOCK + (N + 1) * ROAD) / 2; // 400
export const SIDEWALK = 5;
export const CURB = 0.15;
export const LANE_W = 3.7;
export const OCEAN_Y = -0.75;

export const roadPos = (i) => -HALF + ROAD / 2 + i * PITCH;
export const blockCenter = (j) => roadPos(j) + PITCH / 2;

const LIGHT_CYCLE = [
  // [phase, seconds]: ns = cars moving along Z, ew = along X
  ['ns-green', 13], ['ns-yellow', 3], ['all-red', 1.5], ['ew-green', 13], ['ew-yellow', 3], ['all-red', 1.5],
];
const CYCLE_LEN = LIGHT_CYCLE.reduce((a, [, s]) => a + s, 0);

export class City {
  constructor(game) {
    this.game = game;
    this.engine = game.engine;
    this.group = new THREE.Group();
    this.group.name = 'city';
    this.blocks = [];
    this.lightTime = 0;
    this.materials = {};
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const cx = blockCenter(i);
        const cz = blockCenter(j);
        this.blocks.push({ i, j, cx, cz, x0: cx - BLOCK / 2, x1: cx + BLOCK / 2, z0: cz - BLOCK / 2, z1: cz + BLOCK / 2, district: this.district(i, j) });
      }
    }
  }

  district(i, j) {
    const c = (N - 1) / 2;
    const d = Math.max(Math.abs(i - c), Math.abs(j - c));
    if (d === 0) return 'plaza';
    if (d === 1) return 'downtown';
    if (d === 2) return (i + j) % 5 === 0 ? 'park' : 'midtown';
    if (i === N - 1) return 'beachfront';
    if (i === 0) return 'suburb';
    return 'residential';
  }

  /** Island terrain height (city is flat at y = 0, beaches slope into the sea). */
  terrainHeight(x, z) {
    const p = 4;
    // the island extends further east (beach) than west
    const ex = x > 0 ? x / 1.18 : x;
    const r = (Math.abs(ex) ** p + Math.abs(z) ** p) ** (1 / p);
    const n = Math.sin(x * 0.013) * 9 + Math.cos(z * 0.017) * 7 + Math.sin((x + z) * 0.031) * 4;
    const shore = 472 + n;
    if (r < shore) return 0;
    const t = (r - shore) / 90;
    return -Math.min(9, t * 3.2 + t * t * 2.5);
  }

  build() {
    const { scene, physics } = this.engine;
    scene.add(this.group);
    const tx = (this.textures = {
      asphalt: TX.asphalt(512),
      sidewalk: TX.concreteTiles(512, 4, 21, [176, 172, 165]),
      plaza: TX.concreteTiles(512, 8, 27, [196, 186, 168]),
      grass: TX.grass(512),
      sand: TX.sand(512),
    });

    // ---------------- terrain (island) ----------------
    const size = 2600;
    const seg = 180;
    const tg = new THREE.PlaneGeometry(size, size, seg, seg).rotateX(-Math.PI / 2);
    const pos = tg.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const grassC = new THREE.Color(0x8fb070);
    const sandC = new THREE.Color(0xf0dcae);
    const wetC = new THREE.Color(0xa99877);
    const c = new THREE.Color();
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k);
      const z = pos.getZ(k);
      const inside = Math.abs(x) < HALF - 1 && Math.abs(z) < HALF - 1;
      const h = inside ? -0.3 : this.terrainHeight(x, z);
      pos.setY(k, h);
      // grass near the city, sand towards the sea
      const ex = x > 0 ? x / 1.18 : x;
      const r = (Math.abs(ex) ** 4 + Math.abs(z) ** 4) ** 0.25;
      const sandT = THREE.MathUtils.smoothstep(r, 418, 452);
      c.copy(grassC).lerp(sandC, sandT);
      if (h < OCEAN_Y + 0.4) c.lerp(wetC, THREE.MathUtils.clamp((OCEAN_Y + 0.4 - h) / 1.5, 0, 1));
      col.set([c.r, c.g, c.b], k * 3);
    }
    tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    tg.computeVertexNormals();
    const uv = tg.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, pos.getX(k) / 10, pos.getZ(k) / 10);
    const groundTex = TX.sand(512).map; // neutral grain, tinted by vertex colours
    const terrain = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ map: groundTex, vertexColors: true, roughness: 0.95 }));
    terrain.receiveShadow = true;
    terrain.name = 'terrain';
    this.group.add(terrain);
    physics.fixedHeightfield(size, 130, (x, z) => (Math.abs(x) < HALF && Math.abs(z) < HALF ? -0.3 : this.terrainHeight(x, z)), 0.9);
    // city ground slab (exactly y = 0)
    physics.fixedBox(0, -0.5, 0, HALF, 0.5, HALF, 0, 1.0);

    // ---------------- asphalt ----------------
    const ag = new THREE.PlaneGeometry(HALF * 2, HALF * 2).rotateX(-Math.PI / 2);
    ag.attributes.uv.array.forEach((v, k, arr) => { arr[k] = v * (HALF * 2) / 9; });
    const asphaltMat = new THREE.MeshStandardMaterial({ map: tx.asphalt.map, roughnessMap: tx.asphalt.roughnessMap, bumpMap: tx.asphalt.bumpMap, bumpScale: 0.6, roughness: 1, metalness: 0 });
    const asphalt = new THREE.Mesh(ag, asphaltMat);
    asphalt.receiveShadow = true;
    asphalt.name = 'asphalt';
    this.group.add(asphalt);
    this.materials.asphalt = asphaltMat;

    // ---------------- blocks: raised sidewalks + lot surfaces ----------------
    const sideB = new Builder();
    const grassB = new Builder();
    const plazaB = new Builder();
    for (const b of this.blocks) {
      sideB.box(b.x0, 0, b.z0, b.x1, CURB, b.z1, { uvScale: 6 });
      physics.fixedBox(b.cx, CURB / 2, b.cz, BLOCK / 2, CURB / 2, BLOCK / 2, 0, 0.9);
      const inset = SIDEWALK;
      const lx0 = b.x0 + inset;
      const lx1 = b.x1 - inset;
      const lz0 = b.z0 + inset;
      const lz1 = b.z1 - inset;
      if (b.district === 'plaza') plazaB.box(lx0, CURB, lz0, lx1, CURB + 0.02, lz1, { uvScale: 10, sides: false });
      else grassB.box(lx0, CURB, lz0, lx1, CURB + 0.015, lz1, { uvScale: 10, sides: false });
    }
    const sidewalkMat = new THREE.MeshStandardMaterial({ map: tx.sidewalk.map, bumpMap: tx.sidewalk.bumpMap, bumpScale: 0.4, roughness: 0.9 });
    const grassMat = new THREE.MeshStandardMaterial({ map: tx.grass.map, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const plazaMat = new THREE.MeshStandardMaterial({ map: tx.plaza.map, bumpMap: tx.plaza.bumpMap, bumpScale: 0.3, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    for (const [bld, mat, name] of [[sideB, sidewalkMat, 'sidewalks'], [grassB, grassMat, 'lawns'], [plazaB, plazaMat, 'plaza']]) {
      const m = new THREE.Mesh(bld.build(), mat);
      m.receiveShadow = true;
      m.name = name;
      this.group.add(m);
    }
    this.materials.grass = grassMat;

    this.buildMarkings();
    this.buildTrafficLights();
    this.buildOcean();
  }

  buildMarkings() {
    const white = new Builder();
    const yellow = new Builder();
    const y = 0.012;
    const segLen = BLOCK; // between intersection boxes
    for (let i = 0; i <= N; i++) {
      const r = roadPos(i);
      for (let j = 0; j < N; j++) {
        const mid = blockCenter(j);
        for (const axis of ['x', 'z']) {
          // axis 'x': road runs along X at z = r ; 'z': road runs along Z at x = r
          const put = (b, off, along, w, l) => {
            if (axis === 'x') b.flatRect(mid + along, y, r + off, l, w);
            else b.flatRect(r + off, y, mid + along, w, l);
          };
          // double yellow centre line
          put(yellow, 0.16, 0, 0.12, segLen - 2);
          put(yellow, -0.16, 0, 0.12, segLen - 2);
          // dashed lane dividers
          for (let d = -segLen / 2 + 4; d < segLen / 2 - 4; d += 9) {
            put(white, LANE_W, d + 1.5, 0.13, 3);
            put(white, -LANE_W, d + 1.5, 0.13, 3);
          }
          // edge lines
          put(white, ROAD / 2 - 0.45, 0, 0.14, segLen - 2);
          put(white, -(ROAD / 2 - 0.45), 0, 0.14, segLen - 2);
          // stop lines + zebra crossings at both ends (only on the incoming half)
          for (const end of [-1, 1]) {
            const e = end * (segLen / 2 - 3.6);
            for (let k = -6; k <= 6; k++) put(white, k * 1.15, end * (segLen / 2 - 1.6), 0.55, 2.6);
            // stop line spans the lanes that drive towards this end
            const side = axis === 'x' ? end : -end;
            const sideOff = (side * (ROAD / 2 - 0.4)) / 2;
            if (axis === 'x') white.flatRect(mid + e, y, r + sideOff, 0.45, ROAD / 2 - 0.4);
            else white.flatRect(r + sideOff, y, mid + e, ROAD / 2 - 0.4, 0.45);
          }
        }
      }
    }
    const mk = (b, color) => {
      const m = new THREE.Mesh(b.build(), new THREE.MeshStandardMaterial({ color, roughness: 0.65, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      m.receiveShadow = true;
      m.name = 'road-markings';
      this.group.add(m);
    };
    mk(white, 0xe9e9e4);
    mk(yellow, 0xe0b12a);
  }

  // ---------------- traffic lights ----------------

  buildTrafficLights() {
    const metal = new THREE.MeshStandardMaterial({ color: 0x2c3136, roughness: 0.5, metalness: 0.7 });
    const housing = new THREE.MeshStandardMaterial({ color: 0x1b1e21, roughness: 0.6, metalness: 0.3 });
    const lamp = (hex) => new THREE.MeshStandardMaterial({ color: 0x111111, emissive: new THREE.Color(hex), emissiveIntensity: 0, roughness: 0.3 });
    this.lampMats = {
      ns: { red: lamp(0xff2a1a), yellow: lamp(0xffb21a), green: lamp(0x2bff6a) },
      ew: { red: lamp(0xff2a1a), yellow: lamp(0xffb21a), green: lamp(0x2bff6a) },
    };
    const poles = new Builder();
    const boxes = new Builder();
    const lamps = { ns: { red: new Builder(), yellow: new Builder(), green: new Builder() }, ew: { red: new Builder(), yellow: new Builder(), green: new Builder() } };
    const physics = this.engine.physics;
    for (let i = 0; i <= N; i++) {
      for (let j = 0; j <= N; j++) {
        const x = roadPos(i);
        const z = roadPos(j);
        // one pole on the near-right corner of each approach; the arm reaches over the lanes
        const approaches = [
          { dir: new THREE.Vector3(1, 0, 0), axis: 'ew' },
          { dir: new THREE.Vector3(-1, 0, 0), axis: 'ew' },
          { dir: new THREE.Vector3(0, 0, 1), axis: 'ns' },
          { dir: new THREE.Vector3(0, 0, -1), axis: 'ns' },
        ];
        for (const a of approaches) {
          const d = a.dir;
          const right = new THREE.Vector3(-d.z, 0, d.x);
          // skip approaches coming from outside the city
          const fromX = x - d.x * PITCH;
          const fromZ = z - d.z * PITCH;
          if (Math.abs(fromX) > HALF || Math.abs(fromZ) > HALF) continue;
          const base = new THREE.Vector3(x, 0, z).addScaledVector(d, -(ROAD / 2 + 1.2)).addScaledVector(right, ROAD / 2 + 1.0);
          poles.box(base.x - 0.13, CURB, base.z - 0.13, base.x + 0.13, 6.2, base.z + 0.13, { uvScale: 1 });
          physics.fixedBox(base.x, 3.1, base.z, 0.15, 3.1, 0.15);
          // arm over the road
          const armEnd = base.clone().addScaledVector(right, -6.2);
          const ax0 = Math.min(base.x, armEnd.x) - 0.08;
          const ax1 = Math.max(base.x, armEnd.x) + 0.08;
          const az0 = Math.min(base.z, armEnd.z) - 0.08;
          const az1 = Math.max(base.z, armEnd.z) + 0.08;
          poles.box(ax0, 5.95, az0, ax1, 6.12, az1, { uvScale: 1 });
          // signal head facing oncoming traffic (towards -d)
          const head = base.clone().addScaledVector(right, -4.6);
          const hw = 0.22;
          const fx = Math.abs(d.x) > 0.5;
          if (fx) boxes.box(head.x - 0.18, 4.75, head.z - hw, head.x + 0.18, 5.95, head.z + hw, { uvScale: 1 });
          else boxes.box(head.x - hw, 4.75, head.z - 0.18, head.x + hw, 5.95, head.z + 0.18, { uvScale: 1 });
          const face = head.clone().addScaledVector(d, -0.19);
          const ys = { red: 5.68, yellow: 5.35, green: 5.02 };
          for (const [k, yy] of Object.entries(ys)) {
            const n = d.clone().negate();
            const s = 0.12;
            const p = (u, v) => new THREE.Vector3(face.x + (fx ? 0 : u), yy + v, face.z + (fx ? u : 0));
            lamps[a.axis][k].quad(p(-s, -s), p(s, -s), p(s, s), p(-s, s), n, [0, 0], [1, 0], [1, 1], [0, 1]);
          }
        }
      }
    }
    const add = (b, m, name) => {
      const mesh = new THREE.Mesh(b.build(), m);
      mesh.castShadow = true;
      mesh.name = name;
      this.group.add(mesh);
    };
    add(poles, metal, 'signal-poles');
    add(boxes, housing, 'signal-heads');
    for (const axis of ['ns', 'ew']) for (const k of ['red', 'yellow', 'green']) add(lamps[axis][k], this.lampMats[axis][k], `signal-${axis}-${k}`);
    this.updateLights(0);
  }

  /** 'green' | 'yellow' | 'red' for traffic moving along the given axis ('ns' = along Z). */
  lightFor(axis) {
    const phase = this.phase;
    if (phase === 'all-red') return 'red';
    if (phase.startsWith(axis)) return phase.endsWith('green') ? 'green' : 'yellow';
    return 'red';
  }

  /**
   * May a pedestrian START crossing a road whose cars run along `roadAxis`?
   * Only early in the cross street's green, so they are over before it changes.
   */
  walkSignal(roadAxis) {
    const other = roadAxis === 'ns' ? 'ew' : 'ns';
    return this.phase === `${other}-green` && this.phaseTime < 5;
  }

  updateLights(dt) {
    this.lightTime = (this.lightTime + dt) % CYCLE_LEN;
    let t = this.lightTime;
    for (const [p, s] of LIGHT_CYCLE) {
      if (t < s) {
        this.phase = p;
        this.phaseTime = t;
        this.phaseLen = s;
        break;
      }
      t -= s;
    }
    for (const axis of ['ns', 'ew']) {
      const state = this.lightFor(axis);
      for (const k of ['red', 'yellow', 'green']) this.lampMats[axis][k].emissiveIntensity = state === k ? 3.2 : 0.04;
    }
  }

  // ---------------- ocean ----------------

  buildOcean() {
    const normals = TX.waterNormals(256);
    normals.repeat.set(60, 60);
    const mat = new THREE.MeshStandardMaterial({ color: 0x0e5a6b, roughness: 0.06, metalness: 0.0, normalMap: normals, normalScale: new THREE.Vector2(0.45, 0.45), transparent: true, opacity: 0.94 });
    this.waterTime = { value: 0 };
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.waterTime;
      shader.fragmentShader = 'uniform float uTime;\n' + shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          vec3 mapN1 = texture2D( normalMap, vNormalMapUv + vec2( uTime * 0.011, uTime * 0.007 ) ).xyz * 2.0 - 1.0;
          vec3 mapN2 = texture2D( normalMap, vNormalMapUv * 1.83 + vec2( -uTime * 0.008, uTime * 0.012 ) ).xyz * 2.0 - 1.0;
          vec3 mapN = normalize( vec3( mapN1.xy + mapN2.xy, mapN1.z * mapN2.z ) );
          mapN.xy *= normalScale;
          normal = normalize( tbn * mapN );
        #endif`,
      );
    };
    const ocean = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), mat);
    ocean.position.y = OCEAN_Y;
    ocean.receiveShadow = true;
    ocean.name = 'ocean';
    this.group.add(ocean);
    this.ocean = ocean;
  }

  update(dt) {
    this.updateLights(dt);
    if (this.waterTime) this.waterTime.value += dt;
    // keep the ocean centred on the camera so it never ends
    const cam = this.engine.camera.position;
    this.ocean.position.x = Math.round(cam.x / 100) * 100;
    this.ocean.position.z = Math.round(cam.z / 100) * 100;
  }

  // ---------------- road network helpers (traffic AI, spawning, minimap) ----------------

  nodePos(i, j, out = new THREE.Vector3()) {
    return out.set(roadPos(i), 0, roadPos(j));
  }

  neighbors(i, j) {
    const out = [];
    if (i > 0) out.push([i - 1, j]);
    if (i < N) out.push([i + 1, j]);
    if (j > 0) out.push([i, j - 1]);
    if (j < N) out.push([i, j + 1]);
    return out;
  }

  /** Lane centre-line from intersection a to b (lane 0 = inner, 1 = outer). */
  lane(a, b, lane) {
    const A = this.nodePos(a[0], a[1]);
    const B = this.nodePos(b[0], b[1]);
    const d = B.clone().sub(A).normalize();
    const right = new THREE.Vector3(-d.z, 0, d.x);
    const off = LANE_W / 2 + 0.15 + lane * LANE_W;
    const start = A.clone().addScaledVector(d, ROAD / 2 + 0.5).addScaledVector(right, off);
    const end = B.clone().addScaledVector(d, -(ROAD / 2 + 1.5)).addScaledVector(right, off);
    return { start, end, dir: d, right, axis: Math.abs(d.x) > 0.5 ? 'ew' : 'ns' };
  }

  /** Points of a turn through intersection b, from lane (a->b) into lane (b->c). */
  turn(a, b, c, laneIn, laneOut) {
    const L1 = this.lane(a, b, laneIn);
    const L2 = this.lane(b, c, laneOut);
    const B = this.nodePos(b[0], b[1]);
    const cross = L1.dir.x * L2.dir.z - L1.dir.z * L2.dir.x;
    let ctrl;
    if (Math.abs(cross) < 0.5) ctrl = L1.end.clone().lerp(L2.start, 0.5);
    else ctrl = B.clone().addScaledVector(L1.right, LANE_W / 2 + 0.15 + laneIn * LANE_W).addScaledVector(L2.right, LANE_W / 2 + 0.15 + laneOut * LANE_W);
    const pts = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const p = new THREE.Vector3()
        .addScaledVector(L1.end, (1 - t) * (1 - t))
        .addScaledVector(ctrl, 2 * (1 - t) * t)
        .addScaledVector(L2.start, t * t);
      pts.push(p);
    }
    return { pts, kind: Math.abs(cross) < 0.5 ? 'straight' : cross > 0 ? 'right' : 'left' };
  }

  /** Sidewalk loop around a block (walkers stay 2.4 m from the curb). */
  sidewalkLoop(block) {
    const m = 2.4;
    return [
      new THREE.Vector3(block.x0 + m, CURB, block.z0 + m),
      new THREE.Vector3(block.x1 - m, CURB, block.z0 + m),
      new THREE.Vector3(block.x1 - m, CURB, block.z1 - m),
      new THREE.Vector3(block.x0 + m, CURB, block.z1 - m),
    ];
  }

  blockAt(x, z) {
    for (const b of this.blocks) if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1) return b;
    return null;
  }
}
