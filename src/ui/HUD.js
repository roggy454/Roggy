import { CATALOG } from '../engine/ModelCatalog.js';
import { QUALITY } from '../engine/Renderer.js';
import { N, ROAD, HALF, roadPos } from '../game/City.js';
import { Vehicle } from '../game/Vehicle.js';

const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MAP_EXTENT = 560; // metres from the centre covered by the radar texture
const MAP_SCALE = 2; // metres per texture pixel

/**
 * Heads-up display: clock, radar minimap, speedometer, prompts, toasts, plus the
 * settings and help sheets. Also routes the panel hotkeys.
 */
export class HUD {
  constructor(game, root) {
    this.game = game;
    this.engine = game.engine;
    this.root = root;
    this.panels = new Map();
    this.touch = matchMedia('(pointer: coarse)').matches;
    this.build();
    this.bind();
    this.engine.addSystem(this);
  }

  build() {
    const r = this.root;
    this.tl = el('div', 'hud-tl', `<div class="brand">PORT <span>ROGGY</span></div><div class="chips"><span class="chip clock">--:--</span><span class="chip fps" hidden></span><span class="chip sea stream" hidden></span></div>`);
    this.tr = el('div', 'hud-tr');
    const btn = (id, label, key) => {
      const b = el('button', 'tbtn', `${label}${key ? ` <kbd>${key}</kbd>` : ''}`);
      b.type = 'button';
      b.dataset.panel = id;
      b.addEventListener('click', () => this.toggle(id));
      this.tr.append(b);
      return b;
    };
    btn('models', 'Models', 'B');
    btn('scripts', 'Scripts', 'K');
    btn('settings', 'Settings', 'P');
    btn('help', 'Help', '?');

    this.radar = el('div', 'radar', '<canvas width="392" height="392" aria-label="Minimap"></canvas>');
    this.radarCtx = this.radar.firstChild.getContext('2d');
    this.speedo = el('div', 'speedo', `<div><span class="v">0</span><span class="u">KM/H</span><span class="g">N</span></div><div class="car"></div><div class="hp"><i></i></div>`);
    this.speedo.hidden = true;
    this.prompt = el('div', 'prompt hide', `<kbd>${this.touch ? 'ENTER' : 'F'}</kbd><span></span>`);
    this.toasts = el('div', 'toasts');
    this.hint = el('div', 'hint', 'WASD move · Mouse look · Shift sprint · Space jump / handbrake · F enter or steal a car · V camera · H horn · L lights · R flip');
    r.append(this.tl, this.tr, this.radar, this.speedo, this.prompt, this.toasts, this.hint);
    setTimeout(() => this.hint.remove(), 30000);
    if (this.touch) document.body.classList.add('touch-on');

    this.buildSettings();
    this.buildHelp();
    this.clock = this.tl.querySelector('.clock');
    this.fps = this.tl.querySelector('.fps');
    this.stream = this.tl.querySelector('.stream');
    this.speedV = this.speedo.querySelector('.v');
    this.speedG = this.speedo.querySelector('.g');
    this.speedCar = this.speedo.querySelector('.car');
    this.speedHp = this.speedo.querySelector('.hp i');
    this.promptText = this.prompt.querySelector('span');
  }

  bind() {
    const ev = this.engine.events;
    ev.on('toast', (text, kind) => this.showToast(text, kind));
    let failed = 0;
    let failTimer = null;
    ev.on('model-failed', () => {
      failed++;
      clearTimeout(failTimer);
      failTimer = setTimeout(() => {
        this.showToast(`${failed} model${failed > 1 ? 's' : ''} could not be downloaded here, so stand-ins are used. Open Models → Loaded for details.`, 'warn');
        failed = 0;
      }, 2500);
    });
    ev.on('script-error', (err, who) => {
      if (who && who.name && this.engine.scripts.active) this.showToast(`Script “${who.name}” stopped: ${err?.message || err}`, 'warn');
    });
    addEventListener('keydown', (e) => {
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) {
        if (e.code === 'Escape') t.blur();
        return;
      }
      const map = { KeyB: 'models', KeyK: 'scripts', Backquote: 'scripts', KeyP: 'settings', Slash: 'help', F1: 'help' };
      if (map[e.code]) {
        e.preventDefault();
        this.toggle(map[e.code]);
      } else if (e.code === 'Escape') {
        if (this.openName) this.close();
        else this.toggle('settings');
      }
    });
  }

  register(name, panel) {
    this.panels.set(name, panel);
  }

  toggle(name) {
    if (this.openName === name) this.close();
    else this.open(name);
  }

  open(name) {
    this.close();
    const p = this.panels.get(name);
    if (!p) return;
    this.openName = name;
    p.open();
    this.engine.input.unlock();
    if (p.pauses) this.engine.paused = true;
    for (const b of this.tr.children) b.classList.toggle('on', b.dataset.panel === name);
  }

  close() {
    if (!this.openName) return;
    const p = this.panels.get(this.openName);
    p?.close();
    this.openName = null;
    this.engine.paused = false;
    for (const b of this.tr.children) b.classList.remove('on');
    this.engine.canvas.focus();
  }

  showToast(text, kind = 'info') {
    const t = el('div', `toast ${kind === 'warn' ? 'warn' : ''}`);
    t.textContent = text;
    this.toasts.prepend(t);
    while (this.toasts.children.length > 4) this.toasts.lastChild.remove();
    setTimeout(() => t.classList.add('out'), 3800);
    setTimeout(() => t.remove(), 4300);
  }

  // ------------------------------------------------------------------ sheets

  sheet(name, title, html, pauses) {
    const m = el('div', 'modal', `<div class="sheet" role="dialog" aria-label="${esc(title)}"><h2>${esc(title)} <button class="x" type="button" aria-label="Close">✕</button></h2>${html}</div>`);
    m.addEventListener('click', (e) => {
      if (e.target === m) this.close();
    });
    m.querySelector('.x').addEventListener('click', () => this.close());
    this.root.append(m);
    this.register(name, { open: () => m.classList.add('open'), close: () => m.classList.remove('open'), pauses });
    return m;
  }

  buildSettings() {
    const g = this.game;
    const s = g.settings;
    const chars = CATALOG.filter((c) => c.type === 'character');
    const m = this.sheet('settings', 'Settings', `
      <div class="grid2">
        <label class="field">Graphics quality<select id="set-q">${Object.entries(QUALITY).map(([k, q]) => `<option value="${k}">${q.label}</option>`).join('')}</select></label>
        <label class="field">Play as<select id="set-char">${chars.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
        <label class="field">Time of day <span id="set-hour-v"></span><input id="set-hour" type="range" min="0" max="24" step="0.25"></label>
        <label class="field">Length of a day<select id="set-day"><option value="0">Clock stopped</option><option value="8">8 minutes</option><option value="24">24 minutes</option><option value="60">1 hour</option></select></label>
        <label class="field">Mouse sensitivity<input id="set-sens" type="range" min="0.3" max="2.5" step="0.1"></label>
        <label class="field">Volume<input id="set-vol" type="range" min="0" max="1" step="0.05"></label>
        <label class="field inline"><input id="set-traffic" type="checkbox"> Traffic</label>
        <label class="field inline"><input id="set-peds" type="checkbox"> Pedestrians</label>
        <label class="field inline"><input id="set-inv" type="checkbox"> Invert look up/down</label>
        <label class="field inline"><input id="set-fps" type="checkbox"> Show FPS</label>
      </div>
      <div class="row" style="margin-top:16px">
        <button class="btn ghost" id="set-home" type="button">Back to the plaza</button>
        <button class="btn" id="set-resume" type="button">Resume</button>
      </div>
      <p class="note">The game is paused while this sheet is open.</p>`, true);
    const $ = (id) => m.querySelector('#' + id);
    const save = () => g.saveSettings();
    $('set-q').value = this.engine.renderer.qualityName;
    $('set-q').addEventListener('change', (e) => {
      this.engine.renderer.setQuality(e.target.value);
      s.quality = e.target.value;
      save();
    });
    $('set-char').value = s.character;
    $('set-char').addEventListener('change', async (e) => {
      s.character = e.target.value;
      save();
      const a = await g.player.setCharacter(e.target.value);
      this.showToast(`Now playing as ${a.name}${a.fallback ? ' (stand-in: download failed)' : ''}`);
    });
    const hourV = $('set-hour-v');
    const fmtHour = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
    $('set-hour').addEventListener('input', (e) => {
      g.sky.setHour(+e.target.value);
      hourV.textContent = fmtHour(+e.target.value);
      s.hour = +e.target.value;
      save();
    });
    $('set-day').value = String(s.dayMinutes);
    $('set-day').addEventListener('change', (e) => {
      const v = +e.target.value;
      g.sky.frozen = v === 0;
      if (v) g.sky.minutesPerDay = v;
      s.dayMinutes = v;
      save();
    });
    if (s.dayMinutes === 0) g.sky.frozen = true;
    $('set-sens').value = s.sensitivity;
    $('set-sens').addEventListener('input', (e) => {
      this.engine.input.lookSensitivity = s.sensitivity = +e.target.value;
      save();
    });
    $('set-vol').value = s.volume;
    $('set-vol').addEventListener('input', (e) => {
      s.volume = +e.target.value;
      const a = this.engine.audio;
      a.enabled = s.volume > 0;
      if (a.master) a.master.gain.value = s.volume;
      save();
    });
    $('set-traffic').checked = s.traffic;
    $('set-traffic').addEventListener('change', (e) => {
      s.traffic = g.traffic.enabled = e.target.checked;
      save();
    });
    $('set-peds').checked = s.peds;
    $('set-peds').addEventListener('change', (e) => {
      s.peds = g.peds.enabled = e.target.checked;
      save();
    });
    $('set-inv').checked = s.invertY;
    $('set-inv').addEventListener('change', (e) => {
      this.engine.input.invertY = s.invertY = e.target.checked;
      save();
    });
    $('set-fps').checked = !!s.showFps;
    $('set-fps').addEventListener('change', (e) => {
      s.showFps = e.target.checked;
      save();
    });
    $('set-home').addEventListener('click', () => {
      const p = g.player;
      if (p.mode === 'drive') p.exit();
      p.character.teleport(p.spawnPoint);
      this.close();
    });
    $('set-resume').addEventListener('click', () => this.close());
    this.settingsSheet = m;
    // keep the clock slider in sync whenever the sheet opens
    const panel = this.panels.get('settings');
    const open = panel.open;
    panel.open = () => {
      $('set-hour').value = g.sky.hour;
      hourV.textContent = fmtHour(g.sky.hour);
      $('set-q').value = this.engine.renderer.qualityName;
      open();
    };
  }

  buildHelp() {
    this.sheet('help', 'How to play', `
      <dl class="keys">
        <dt><kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd></dt><dd>Walk / drive (arrow keys work too)</dd>
        <dt>Mouse · drag</dt><dd>Look around (click the game to capture the mouse, Esc to release)</dd>
        <dt><kbd>Shift</kbd> / <kbd>Alt</kbd></dt><dd>Sprint / walk slowly</dd>
        <dt><kbd>Space</kbd></dt><dd>Jump · handbrake when driving</dd>
        <dt><kbd>F</kbd> or <kbd>E</kbd></dt><dd>Get in, steal or leave a vehicle</dd>
        <dt><kbd>H</kbd> <kbd>L</kbd> <kbd>R</kbd></dt><dd>Horn · headlights · flip the car upright</dd>
        <dt><kbd>V</kbd> · wheel</dt><dd>Camera distance</dd>
        <dt><kbd>B</kbd> <kbd>K</kbd> <kbd>P</kbd></dt><dd>Model browser · script editor · settings</dd>
        <dt>Gamepad</dt><dd>Sticks move & look, RT/LT throttle & brake, A jump, Y enter/exit, X lights</dd>
      </dl>
      <h3>What is real here</h3>
      <p class="note">Every character, car and street prop is a real 3D model streamed at runtime from GitHub (three.js, Khronos, Kenney), Babylon.js and Poly Haven — no primitive “parts”. Cars run on a ray-cast vehicle with suspension and tyre friction, people on a character controller, and everything collides in a Rapier physics world at 60 Hz. Drop your own .glb/.gltf/.fbx/.obj file or paste a GitHub link in <b>Models</b>, and change the world live from <b>Scripts</b>.</p>
      <h3>Credits</h3>
      <p class="note">Model authors and licenses are listed in Models → Loaded. City, buildings, trees and textures are generated by script.</p>`, true);
  }

  // ------------------------------------------------------------------ radar

  buildMap() {
    const size = (MAP_EXTENT * 2) / MAP_SCALE;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const city = this.game.city;
    const W = (x) => (x + MAP_EXTENT) / MAP_SCALE;
    g.fillStyle = '#0f4a57';
    g.fillRect(0, 0, size, size);
    // island from the terrain function
    for (let y = 0; y < size; y += 2) {
      for (let x = 0; x < size; x += 2) {
        const h = city.terrainHeight(x * MAP_SCALE - MAP_EXTENT, y * MAP_SCALE - MAP_EXTENT);
        if (h > -0.75) {
          g.fillStyle = h < -0.05 ? '#9c8b62' : '#33454b';
          g.fillRect(x, y, 2, 2);
        }
      }
    }
    const colors = { park: '#2f5d3a', plaza: '#7c6f58', suburb: '#3c4b46', beachfront: '#3e4a4d' };
    for (const b of city.blocks) {
      g.fillStyle = colors[b.district] || '#3a4a50';
      g.fillRect(W(b.x0), W(b.z0), (b.x1 - b.x0) / MAP_SCALE, (b.z1 - b.z0) / MAP_SCALE);
    }
    g.fillStyle = '#1c2529';
    for (const f of this.game.buildings.footprints) g.fillRect(W(f.x0), W(f.z0), (f.x1 - f.x0) / MAP_SCALE, (f.z1 - f.z0) / MAP_SCALE);
    for (const h of this.game.buildings.spots.houses) g.fillRect(W(h.x) - 4, W(h.z) - 4, 8, 8);
    g.fillStyle = '#9aa3a8';
    for (let i = 0; i <= N; i++) {
      const r = roadPos(i);
      g.fillRect(W(-HALF), W(r - ROAD / 2), (HALF * 2) / MAP_SCALE, ROAD / MAP_SCALE);
      g.fillRect(W(r - ROAD / 2), W(-HALF), ROAD / MAP_SCALE, (HALF * 2) / MAP_SCALE);
    }
    this.map = c;
  }

  drawRadar() {
    const g = this.radarCtx;
    const player = this.game.player;
    if (!player?.character) return;
    if (!this.map || this.engine.time.frame % 600 === 0) this.buildMap();
    const S = g.canvas.width;
    const p = player.position;
    const yaw = this.game.cameraRig.yaw;
    const speed = Math.abs(player.speed || 0);
    const range = 150 + Math.min(speed * 4, 120); // metres from centre to edge
    const k = S / 2 / range;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#0f4a57';
    g.fillRect(0, 0, S, S);
    g.translate(S / 2, S / 2);
    g.rotate(yaw);
    g.scale(k, k);
    g.imageSmoothingEnabled = true;
    g.drawImage(this.map, -MAP_EXTENT - p.x, -MAP_EXTENT - p.z, MAP_EXTENT * 2, MAP_EXTENT * 2);
    // vehicles
    for (const e of this.engine.world.entities) {
      if (!e.tags.has('vehicle')) continue;
      const v = e.get(Vehicle);
      if (!v || v.driver === 'player') continue;
      const dx = e.object3d.position.x - p.x;
      const dz = e.object3d.position.z - p.z;
      if (Math.abs(dx) > range * 1.5 || Math.abs(dz) > range * 1.5) continue;
      g.save();
      g.translate(dx, dz);
      g.rotate(-v.heading());
      g.fillStyle = v.driver ? '#e9e5dc' : '#22b8a6';
      const w = Math.max(2.2, 5 / k);
      g.fillRect(-w / 2, -w, w, w * 2);
      g.restore();
    }
    // player arrow
    const h = player.mode === 'drive' ? player.vehicle.heading() : player.character.yaw;
    g.rotate(-h);
    const a = 9 / k;
    g.beginPath();
    g.moveTo(0, a * 1.3);
    g.lineTo(a * 0.85, -a);
    g.lineTo(0, -a * 0.45);
    g.lineTo(-a * 0.85, -a);
    g.closePath();
    g.fillStyle = '#ff5d4a';
    g.strokeStyle = '#fff';
    g.lineWidth = 2 / k;
    g.fill();
    g.stroke();
    // north marker on the rim
    g.setTransform(1, 0, 0, 1, 0, 0);
    // world north (-Z) after the map rotation
    const nx = S / 2 + Math.sin(yaw) * (S / 2 - 18);
    const ny = S / 2 - Math.cos(yaw) * (S / 2 - 18);
    g.fillStyle = 'rgba(15,20,24,.85)';
    g.beginPath();
    g.arc(nx, ny, 15, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f2d7a3';
    g.font = '700 20px "Barlow Condensed", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('N', nx, ny + 1);
  }

  // ------------------------------------------------------------------ per frame

  lateUpdate() {
    const g = this.game;
    const e = this.engine;
    if (!g.player?.character) return;
    const h = g.sky.hour;
    if (e.time.frame % 10 === 0) {
      this.clock.textContent = `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
      this.fps.hidden = !g.settings.showFps;
      if (g.settings.showFps) this.fps.textContent = `${e.time.fps} FPS · ${e.renderer.info.render.calls} draws`;
      const t = e.assets.totals();
      this.stream.hidden = t.active === 0;
      if (t.active) this.stream.textContent = `Streaming ${t.active} model${t.active > 1 ? 's' : ''} · ${(t.loaded / 1e6).toFixed(1)} MB`;
    }
    const p = g.player;
    const driving = p.mode === 'drive' && p.vehicle;
    this.speedo.hidden = !driving;
    if (driving) {
      const v = p.vehicle;
      this.speedV.textContent = Math.round(Math.abs(v.speed()) * 3.6);
      this.speedG.textContent = p.gear || 'N';
      this.speedCar.textContent = v.name;
      this.speedHp.style.width = `${Math.round(v.health * 100)}%`;
    }
    const prompt = p.prompt;
    this.prompt.classList.toggle('hide', !prompt);
    if (prompt && this.promptText.textContent !== prompt) this.promptText.textContent = prompt;
    if (e.time.frame % 2 === 0) this.drawRadar();
  }
}

export { el, esc };
