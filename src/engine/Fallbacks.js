import * as THREE from 'three';

// Procedural stand-ins used only when a model cannot be downloaded (offline, CORS,
// dead link). They keep the expected structure (wheel names, size) so gameplay works.

const mat = (color, rough = 0.6, metal = 0) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });

export function makeFallback(entry = {}) {
  const type = entry.type || 'prop';
  if (type === 'vehicle') return { root: fallbackCar(entry), clips: [] };
  if (type === 'character') return { root: fallbackPerson(entry), clips: [] };
  const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat(0x8a8f99));
  box.position.y = 0.5;
  const g = new THREE.Group();
  g.add(box);
  return { root: g, clips: [] };
}

function fallbackCar(entry) {
  const g = new THREE.Group();
  const L = entry.length || 4.4;
  const paint = mat(new THREE.Color().setHSL(Math.random(), 0.6, 0.45), 0.35, 0.4);
  paint.name = 'Paint';
  const lower = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.6, L), paint);
  lower.position.y = 0.65;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, L * 0.5), mat(0x223344, 0.1, 0.2));
  cabin.position.set(0, 1.2, -0.15);
  g.add(lower, cabin);
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.26, 20).rotateZ(Math.PI / 2);
  const tire = mat(0x151515, 0.9);
  for (const [n, x, z] of [['wheel_fl', 0.82, L * 0.32], ['wheel_fr', -0.82, L * 0.32], ['wheel_rl', 0.82, -L * 0.32], ['wheel_rr', -0.82, -L * 0.32]]) {
    const w = new THREE.Group();
    w.name = n;
    w.position.set(x, 0.34, z);
    w.add(new THREE.Mesh(wheelGeo, tire));
    g.add(w);
  }
  return g;
}

function fallbackPerson() {
  const g = new THREE.Group();
  const skin = mat(0xc99a7a, 0.7);
  const cloth = mat(new THREE.Color().setHSL(Math.random(), 0.4, 0.4), 0.8);
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.7, 6, 12), cloth);
  body.position.y = 1.0;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), skin);
  head.position.y = 1.62;
  const legs = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.5, 6, 10), mat(0x2b2f3a, 0.8));
  legs.position.y = 0.42;
  g.add(body, head, legs);
  return g;
}
