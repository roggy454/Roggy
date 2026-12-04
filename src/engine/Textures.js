import * as THREE from 'three';

// Procedural, tileable PBR textures drawn on canvases at startup (no downloads needed).

export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Periodic value noise in [0,1], wraps every `period` cells. */
function makeNoise(seed, period) {
  const r = rng(seed);
  const grid = new Float32Array(period * period).map(() => r());
  const at = (x, y) => grid[((y % period) + period) % period * period + (((x % period) + period) % period)];
  const s = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = s(x - xi);
    const yf = s(y - yi);
    const a = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * xf;
    const b = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * xf;
    return a + (b - a) * yf;
  };
}

function fbm(noises, x, y) {
  let v = 0;
  let amp = 0.5;
  let f = 1;
  for (const n of noises) {
    v += n(x * f, y * f) * amp;
    amp *= 0.5;
    f *= 2;
  }
  return v / (1 - amp * 2) ;
}

function tex(c, { srgb = true, repeat = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** Fills a canvas pixel-by-pixel from fn(u, v) -> [r, g, b] (0..255). */
function paint(size, fn) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = fn(x / size, y / size, x, y);
      const i = (y * size + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = g;
      img.data[i + 2] = b;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function noiseSet(seed, base, octaves) {
  return Array.from({ length: octaves }, (_, i) => makeNoise(seed + i * 101, base << i));
}

export function asphalt(size = 512) {
  const ns = noiseSet(11, 8, 5);
  const r = rng(5);
  const c = paint(size, (u, v) => {
    const n = fbm(ns, u * 8, v * 8);
    const speck = r() < 0.06 ? (r() - 0.5) * 50 : 0;
    const g = 52 + n * 34 + speck;
    return [g, g + 1, g + 4];
  });
  const rough = paint(size / 2, (u, v) => {
    const n = fbm(ns, u * 8, v * 8);
    return [0, 200 + n * 50, 0];
  });
  return { map: tex(c), roughnessMap: tex(rough, { srgb: false }), bumpMap: tex(c, { srgb: false }) };
}

export function concreteTiles(size = 512, tiles = 4, seed = 21, tint = [182, 178, 170]) {
  const ns = noiseSet(seed, 8, 4);
  const c = paint(size, (u, v) => {
    const n = fbm(ns, u * 8, v * 8);
    const fu = (u * tiles) % 1;
    const fv = (v * tiles) % 1;
    const joint = fu < 0.025 || fv < 0.025 ? -38 : 0;
    const k = (n - 0.5) * 30 + joint;
    return [tint[0] + k, tint[1] + k, tint[2] + k];
  });
  return { map: tex(c), bumpMap: tex(c, { srgb: false }) };
}

export function grass(size = 512) {
  const ns = noiseSet(31, 8, 5);
  const r = rng(9);
  const c = paint(size, (u, v) => {
    const n = fbm(ns, u * 8, v * 8);
    const blade = (r() - 0.5) * 22;
    return [58 + n * 40 + blade * 0.5, 96 + n * 52 + blade, 38 + n * 22];
  });
  return { map: tex(c) };
}

export function sand(size = 512) {
  const ns = noiseSet(41, 8, 5);
  const r = rng(3);
  const c = paint(size, (u, v) => {
    const n = fbm(ns, u * 8, v * 8);
    const g = (r() - 0.5) * 18;
    return [212 + n * 26 + g, 192 + n * 24 + g, 150 + n * 20 + g];
  });
  return { map: tex(c), bumpMap: tex(c, { srgb: false }) };
}

export function roofGravel(size = 256) {
  const ns = noiseSet(51, 8, 4);
  const r = rng(13);
  const c = paint(size, (u, v) => {
    const n = fbm(ns, u * 8, v * 8);
    const g = 92 + n * 40 + (r() - 0.5) * 30;
    return [g, g - 2, g - 6];
  });
  return { map: tex(c) };
}

/** Water normal map (tileable) for the ocean shader. */
export function waterNormals(size = 256) {
  const ns = noiseSet(61, 4, 5);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = fbm(ns, (x / size) * 4, (y / size) * 4);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  const c = paint(size, (u, v, x, y) => {
    const dx = (at(x + 1, y) - at(x - 1, y)) * 6;
    const dy = (at(x, y + 1) - at(x, y - 1)) * 6;
    const n = new THREE.Vector3(-dx, -dy, 1).normalize();
    return [(n.x * 0.5 + 0.5) * 255, (n.y * 0.5 + 0.5) * 255, (n.z * 0.5 + 0.5) * 255];
  });
  return tex(c, { srgb: false });
}

// ---------------------------------------------------------------- facades

export const FACADE_STYLES = [
  // glass curtain wall towers
  { name: 'glass-blue', wall: '#9aa6b2', glass: ['#3c5a78', '#2a4560', '#4b6d8c'], frame: 0.04, winW: 0.96, winH: 0.9, metal: 0.85, band: false },
  { name: 'glass-green', wall: '#7f8e86', glass: ['#355a52', '#2b4a44', '#47706a'], frame: 0.05, winW: 0.94, winH: 0.86, metal: 0.8, band: false },
  // office with horizontal bands
  { name: 'office-band', wall: '#d9d4c7', glass: ['#2f3d4c', '#3a4a5c', '#27323f'], frame: 0.03, winW: 1.0, winH: 0.55, metal: 0.5, band: true },
  // punched windows, concrete
  { name: 'concrete', wall: '#c9c3b8', glass: ['#2b3440', '#36414f', '#222a35'], frame: 0.06, winW: 0.55, winH: 0.6, metal: 0.35, band: false },
  // pastel coastal apartments
  { name: 'pastel-pink', wall: '#e8b4a8', glass: ['#33414e', '#2c3844'], frame: 0.06, winW: 0.5, winH: 0.58, metal: 0.3, band: false, shutters: '#f4efe6' },
  { name: 'pastel-mint', wall: '#a9d6c4', glass: ['#33414e', '#2c3844'], frame: 0.06, winW: 0.5, winH: 0.58, metal: 0.3, band: false, shutters: '#f4efe6' },
  { name: 'pastel-cream', wall: '#efe2c4', glass: ['#33414e', '#2c3844'], frame: 0.06, winW: 0.52, winH: 0.6, metal: 0.3, band: false, shutters: '#ffffff' },
  // brick
  { name: 'brick', wall: '#8e4f3e', glass: ['#2a333d', '#323c47'], frame: 0.07, winW: 0.5, winH: 0.62, metal: 0.3, band: false, brick: true },
];

/**
 * One facade texture set = 8 bays x 8 floors. Returns { map, orm, emissive } where orm
 * packs roughness (G) and metalness (B); emissive holds randomly lit windows for night.
 */
export function facade(style, size = 1024, seed = 1) {
  const r = rng(seed * 977 + 7);
  const bays = 8;
  const cell = size / bays;
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const orm = canvas(size / 2);
  const octx = orm.getContext('2d');
  const em = canvas(size / 2);
  const ectx = em.getContext('2d');
  const sc = 0.5;

  ctx.fillStyle = style.wall;
  ctx.fillRect(0, 0, size, size);
  // wall grain
  for (let i = 0; i < size * 6; i++) {
    ctx.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${0.03 + r() * 0.04})`;
    ctx.fillRect(r() * size, r() * size, 2 + r() * 3, 2 + r() * 3);
  }
  if (style.brick) {
    ctx.strokeStyle = 'rgba(40,20,15,0.35)';
    ctx.lineWidth = 1;
    for (let y = 0; y < size; y += 8) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
      for (let x = (y / 8) % 2 ? 0 : 8; x < size; x += 16) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 8);
        ctx.stroke();
      }
    }
  }
  octx.fillStyle = 'rgb(0,225,0)'; // rough walls, no metal
  octx.fillRect(0, 0, size / 2, size / 2);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, size / 2, size / 2);

  const fw = cell * style.winW;
  const fh = cell * style.winH;
  for (let fy = 0; fy < bays; fy++) {
    if (style.band) {
      // dark ribbon window band across the floor
      ctx.fillStyle = style.glass[fy % style.glass.length];
      ctx.fillRect(0, fy * cell + (cell - fh) / 2, size, fh);
    }
    for (let bx = 0; bx < bays; bx++) {
      const x = bx * cell + (cell - fw) / 2;
      const y = fy * cell + (cell - fh) / 2 + cell * 0.05;
      const glass = style.glass[Math.floor(r() * style.glass.length)];
      const grd = ctx.createLinearGradient(0, y, 0, y + fh);
      grd.addColorStop(0, shade(glass, 18));
      grd.addColorStop(1, shade(glass, -12));
      ctx.fillStyle = grd;
      ctx.fillRect(x, y, fw, fh);
      // blinds / curtains
      if (r() < 0.45) {
        ctx.fillStyle = `rgba(235,228,210,${0.25 + r() * 0.35})`;
        ctx.fillRect(x, y, fw, fh * (0.15 + r() * 0.5));
      }
      // frames + mullions
      const fr = Math.max(2, cell * style.frame);
      ctx.fillStyle = style.band ? '#c9c6bd' : shade(style.wall, -35);
      ctx.fillRect(x, y, fw, fr * 0.6);
      ctx.fillRect(x, y + fh - fr * 0.6, fw, fr * 0.6);
      ctx.fillRect(x, y, fr * 0.6, fh);
      ctx.fillRect(x + fw - fr * 0.6, y, fr * 0.6, fh);
      if (fw > cell * 0.7) ctx.fillRect(x + fw / 2 - fr * 0.3, y, fr * 0.6, fh);
      if (style.shutters) {
        ctx.fillStyle = style.shutters;
        ctx.fillRect(x - fw * 0.22, y, fw * 0.18, fh);
        ctx.fillRect(x + fw * 1.04, y, fw * 0.18, fh);
        ctx.fillRect(x - fw * 0.1, y + fh, fw * 1.2, cell * 0.04);
      }
      // ORM: glass smooth + metallic so it reflects the sky
      octx.fillStyle = `rgb(0,${Math.floor(18 + r() * 25)},${Math.floor(style.metal * 255)})`;
      octx.fillRect(x * sc, y * sc, fw * sc, fh * sc);
      // night: some windows lit, warm or cool
      if (r() < 0.42) {
        const warm = r() < 0.75;
        const k = 0.55 + r() * 0.45;
        ectx.fillStyle = warm ? `rgb(${255 * k},${196 * k},${120 * k})` : `rgb(${190 * k},${215 * k},${255 * k})`;
        ectx.fillRect((x + 2) * sc, (y + 2) * sc, (fw - 4) * sc, (fh - 4) * sc);
      }
    }
    // floor slab line
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(0, fy * cell, size, 3);
  }
  const map = tex(c);
  const ormT = tex(orm, { srgb: false });
  const emissive = tex(em);
  return { map, orm: ormT, emissive, bays };
}

export function storefront(size = 1024, seed = 3) {
  const r = rng(seed);
  const w = size;
  const h = size / 4;
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  const em = canvas(w / 2, h / 2);
  const ectx = em.getContext('2d');
  const orm = canvas(w / 2, h / 2);
  const octx = orm.getContext('2d');
  const awnings = ['#c0392b', '#1f6f8b', '#2f7d4f', '#d68a1a', '#7a3e8e', '#33373d'];
  ctx.fillStyle = '#3b3631';
  ctx.fillRect(0, 0, w, h);
  octx.fillStyle = 'rgb(0,200,0)';
  octx.fillRect(0, 0, w / 2, h / 2);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, w / 2, h / 2);
  const shops = 4;
  const sw = w / shops;
  for (let i = 0; i < shops; i++) {
    const x = i * sw;
    ctx.fillStyle = awnings[Math.floor(r() * awnings.length)];
    ctx.fillRect(x + 4, 6, sw - 8, h * 0.16); // sign band
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let k = 0; k < 6; k++) ctx.fillRect(x + sw * 0.2 + k * sw * 0.1, 6 + h * 0.05, sw * 0.06, h * 0.06); // "lettering"
    const gx = x + 10;
    const gy = h * 0.26;
    const gw = sw - 20;
    const gh = h * 0.7;
    const g = ctx.createLinearGradient(0, gy, 0, gy + gh);
    g.addColorStop(0, '#5b6670');
    g.addColorStop(1, '#262c31');
    ctx.fillStyle = g;
    ctx.fillRect(gx, gy, gw, gh);
    ctx.fillStyle = '#1d1f22';
    ctx.fillRect(gx + gw * 0.42, gy + gh * 0.1, 3, gh * 0.9);
    ctx.fillStyle = 'rgba(255,230,180,0.18)';
    ctx.fillRect(gx + 6, gy + gh * 0.55, gw - 12, gh * 0.12); // shelves
    octx.fillStyle = 'rgb(0,20,90)';
    octx.fillRect(gx / 2, gy / 2, gw / 2, gh / 2);
    ectx.fillStyle = r() < 0.8 ? `rgb(${230 + r() * 25},${190 + r() * 40},${130 + r() * 60})` : 'rgb(140,200,255)';
    ectx.fillRect(gx / 2, gy / 2, gw / 2, gh / 2);
    ectx.fillStyle = 'rgb(255,255,255)';
    ectx.fillRect((x + sw * 0.2) / 2, (6 + h * 0.05) / 2, (sw * 0.6) / 2, (h * 0.06) / 2);
  }
  return { map: tex(c), orm: tex(orm, { srgb: false }), emissive: tex(em) };
}

// ---------------------------------------------------------------- vegetation

export function palmFrond(w = 128, h = 512) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  const r = rng(77);
  // rib
  ctx.strokeStyle = '#5d6b2c';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(w / 2, 0);
  ctx.lineTo(w / 2, h);
  ctx.stroke();
  // leaflets
  for (let y = 8; y < h - 4; y += 5) {
    const t = y / h;
    const len = (w / 2) * Math.sin(Math.PI * Math.min(1, t * 1.15)) * (0.85 + r() * 0.15);
    for (const side of [-1, 1]) {
      const g = 90 + r() * 50;
      ctx.strokeStyle = `rgb(${40 + r() * 30},${g},${30 + r() * 20})`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(w / 2, y);
      ctx.quadraticCurveTo(w / 2 + side * len * 0.6, y + 6, w / 2 + side * len, y + 18 + t * 10);
      ctx.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function bark(size = 128) {
  const r = rng(91);
  const c = paint(size, (u, v) => {
    const ring = Math.sin(v * Math.PI * 2 * 10) * 0.5 + 0.5;
    const n = (r() - 0.5) * 18;
    const g = 105 + ring * 30 + n;
    return [g, g * 0.86, g * 0.68];
  });
  return tex(c);
}

export function leafBlob(size = 256) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const r = rng(17);
  ctx.clearRect(0, 0, size, size);
  for (let i = 0; i < 900; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * size * 0.45;
    const x = size / 2 + Math.cos(a) * d;
    const y = size / 2 + Math.sin(a) * d;
    const g = 70 + r() * 70;
    ctx.fillStyle = `rgb(${30 + r() * 30},${g},${25 + r() * 20})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 4 + r() * 6, 2 + r() * 3, r() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function shade(hex, amt) {
  // works in sRGB (canvas) space
  const h = hex.replace('#', '');
  const v = [0, 2, 4].map((i) => Math.max(0, Math.min(255, parseInt(h.slice(i, i + 2), 16) + amt)));
  return `rgb(${v[0]},${v[1]},${v[2]})`;
}
