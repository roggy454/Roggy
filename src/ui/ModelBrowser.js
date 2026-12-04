import { CATALOG, TYPE_LABELS } from '../engine/ModelCatalog.js';
import { listGitHubModels, polyHavenModels, MODEL_EXT } from '../engine/ModelSources.js';
import { el, esc } from './HUD.js';

const REPOS = [
  ['KhronosGroup/glTF-Sample-Assets', 'Khronos sample models'],
  ['https://github.com/mrdoob/three.js/tree/dev/examples/models/gltf', 'three.js examples'],
  ['KenneyNL/Starter-Kit-City-Builder', 'Kenney city kit'],
  ['KenneyNL/Starter-Kit-Racing', 'Kenney racing kit'],
];
const mb = (bytes) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
const guessType = (path) => (/car|truck|vehicle|van|bus|taxi|jeep|buggy|kart/i.test(path) ? 'vehicle' : /man|woman|girl|boy|soldier|bot|character|person|xbot|ybot/i.test(path) ? 'character' : 'prop');

/**
 * The model browser: spawn anything from the curated catalog, list and spawn the
 * models of any public GitHub repo, search Poly Haven, paste a URL / Sketchfab link,
 * or drop your own files. "Loaded" lists every model in the scene with its credits.
 */
export class ModelBrowser {
  constructor(game, root, hud) {
    this.game = game;
    this.engine = game.engine;
    this.hud = hud;
    this.tab = 'catalog';
    this.ph = null;
    this.drawer = el('aside', 'drawer', `
      <header><h2>Models</h2><button class="x" type="button" aria-label="Close">✕</button></header>
      <nav class="tabs">${[['catalog', 'Catalog'], ['github', 'GitHub'], ['polyhaven', 'Poly Haven'], ['url', 'URL & files'], ['loaded', 'Loaded']].map(([k, l]) => `<button type="button" data-tab="${k}">${l}</button>`).join('')}</nav>
      <div class="body"></div>`);
    root.append(this.drawer);
    this.body = this.drawer.querySelector('.body');
    this.drawer.querySelector('.x').addEventListener('click', () => hud.close());
    this.drawer.querySelector('.tabs').addEventListener('click', (e) => {
      const t = e.target.closest('button')?.dataset.tab;
      if (t) this.show(t);
    });
    hud.register('models', { open: () => { this.drawer.classList.add('open'); this.show(this.tab); }, close: () => this.drawer.classList.remove('open') });
    this.bindDrop();
    this.engine.events.on('model-loaded', () => { if (this.tab === 'loaded' && this.drawer.classList.contains('open')) this.show('loaded'); });
  }

  show(tab) {
    this.tab = tab;
    for (const b of this.drawer.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
    this.body.innerHTML = '';
    this.body.scrollTop = 0;
    ({ catalog: () => this.catalog(), github: () => this.github(), polyhaven: () => this.polyhaven(), url: () => this.url(), loaded: () => this.loaded() })[tab]();
  }

  async spawn(spec, opts = {}, btn) {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Loading…';
    }
    try {
      const e = await this.game.spawn(spec, opts);
      if (!e.asset.fallback) this.hud.showToast(`Spawned ${e.asset.name} from ${e.asset.source}`);
      return e;
    } catch (err) {
      this.hud.showToast(`Could not spawn: ${err.message}`, 'warn');
      return null;
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Spawn';
      }
    }
  }

  // ------------------------------------------------------------------ tabs

  catalog() {
    const offline = this.engine.assets.pack ? '<p class="note">An offline model pack is bundled, so the catalog works without internet. GitHub, Poly Haven and URL loading need network access.</p>' : '';
    this.body.innerHTML = `${offline}<p class="note">Curated real models from public GitHub repos and model sites. Each one downloads the first time you use it.</p>`;
    for (const [type, label] of Object.entries(TYPE_LABELS)) {
      const items = CATALOG.filter((c) => c.type === type);
      if (!items.length) continue;
      this.body.append(el('div', 'group-title', label));
      const grid = el('div', 'cards');
      for (const c of items) {
        const card = el('div', 'card', `
          <h3>${esc(c.name)}</h3>
          <div class="meta"><span class="tag">${esc(c.site)}</span>${c.pack ? '<span class="tag coral">offline pack</span>' : ''}</div>
          <div class="meta">${esc(c.author)} · ${esc(c.license)} · ~${c.mb} MB</div>
          <div class="acts"></div>`);
        const acts = card.querySelector('.acts');
        const b = el('button', 'btn sm', 'Spawn');
        b.type = 'button';
        b.addEventListener('click', () => this.spawn(c.id, {}, b));
        acts.append(b);
        if (type === 'vehicle') {
          const d = el('button', 'btn sm sea', 'Drive');
          d.type = 'button';
          d.addEventListener('click', async () => {
            const e = await this.spawn(c.id, {}, d);
            d.textContent = 'Drive';
            if (e) {
              const v = e.components.find((x) => x.rig);
              const p = this.game.player;
              if (p.mode === 'drive') p.exit();
              p.enter(v);
              this.hud.close();
            }
          });
          acts.append(d);
        }
        if (type === 'character') {
          const d = el('button', 'btn sm sea', 'Play as');
          d.type = 'button';
          d.addEventListener('click', async () => {
            d.disabled = true;
            const a = await this.game.player.setCharacter(c.id);
            this.game.settings.character = c.id;
            this.game.saveSettings();
            d.disabled = false;
            this.hud.showToast(`Now playing as ${a.name}${a.fallback ? ' (stand-in)' : ''}`);
          });
          acts.append(d);
        }
        grid.append(card);
      }
      this.body.append(grid);
    }
  }

  github() {
    this.body.innerHTML = `
      <p class="note">List every .glb / .gltf / .fbx / .obj in any public GitHub repository (or a folder of it) and spawn them into the city. Big models are simplified automatically.</p>
      <form class="row" id="gh-form"><input type="text" id="gh-repo" placeholder="owner/repo, owner/repo@branch or a github.com link" aria-label="GitHub repository"><button class="btn" type="submit">List models</button></form>
      <div class="row">${REPOS.map(([r, l]) => `<button class="btn ghost sm" type="button" data-repo="${esc(r)}">${esc(l)}</button>`).join('')}</div>
      <div class="row"><input type="search" id="gh-filter" placeholder="Filter by name" aria-label="Filter"><select id="gh-type" aria-label="Spawn as"><option value="">Spawn as: guess</option><option value="prop">Prop (physics)</option><option value="vehicle">Vehicle (drivable)</option><option value="character">Character</option><option value="building">Building (static)</option></select></div>
      <div class="status" id="gh-status"></div>
      <ul class="list" id="gh-list"></ul>`;
    const $ = (id) => this.body.querySelector('#' + id);
    const status = $('gh-status');
    const list = $('gh-list');
    let files = [];
    const render = () => {
      const q = $('gh-filter').value.trim().toLowerCase();
      const shown = files.filter((f) => !q || f.path.toLowerCase().includes(q)).slice(0, 200);
      list.innerHTML = '';
      for (const f of shown) {
        const li = el('li', '', `<div class="grow">${esc(f.path.split('/').pop())}<small>${esc(f.path)}${f.size ? ' · ' + mb(f.size) : ''}</small></div>`);
        const b = el('button', 'btn sm', 'Spawn');
        b.type = 'button';
        b.addEventListener('click', () => {
          const type = $('gh-type').value || guessType(f.path);
          this.spawn(f.source, { type, name: f.path.split('/').pop().replace(MODEL_EXT, '') }, b);
        });
        li.append(b);
        list.append(li);
      }
    };
    const load = async (repo) => {
      $('gh-repo').value = repo;
      status.className = 'status';
      status.textContent = `Listing ${repo}…`;
      list.innerHTML = '';
      try {
        const r = await listGitHubModels(repo);
        files = r.files;
        status.textContent = `${r.files.length} model files in ${r.owner}/${r.repo}@${r.ref} (via ${r.via})${r.truncated ? ' — list truncated by GitHub' : ''}. Showing up to 200.`;
        render();
      } catch (err) {
        status.className = 'status err';
        status.textContent = err.message;
      }
    };
    $('gh-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = $('gh-repo').value.trim();
      if (v) load(v);
    });
    $('gh-filter').addEventListener('input', render);
    for (const b of this.body.querySelectorAll('[data-repo]')) b.addEventListener('click', () => load(b.dataset.repo));
  }

  async polyhaven() {
    this.body.innerHTML = `
      <p class="note">Poly Haven publishes photo-scanned CC0 models. Pick one and it streams in (textures included) — the street furniture in Port Roggy comes from here.</p>
      <div class="row"><input type="search" id="ph-q" placeholder="Search: chair, barrel, rock, plant…" aria-label="Search Poly Haven"></div>
      <div class="status" id="ph-status">Loading the Poly Haven catalog…</div>
      <ul class="list" id="ph-list"></ul>`;
    const $ = (id) => this.body.querySelector('#' + id);
    const status = $('ph-status');
    try {
      this.ph ??= await polyHavenModels();
    } catch (err) {
      status.className = 'status err';
      status.textContent = `${err.message}. Poly Haven needs network access.`;
      return;
    }
    const render = () => {
      const q = $('ph-q').value.trim().toLowerCase();
      const items = this.ph.filter((m) => !q || m.name.toLowerCase().includes(q) || m.tags.some((t) => t.includes(q)) || m.categories.some((t) => t.includes(q)));
      status.className = 'status';
      status.textContent = `${items.length} of ${this.ph.length} models`;
      const list = $('ph-list');
      list.innerHTML = '';
      for (const m of items.slice(0, 120)) {
        const li = el('li', '', `<div class="grow">${esc(m.name)}<small>${esc(m.categories.join(', '))}${m.polycount ? ' · ' + m.polycount.toLocaleString() + ' tris' : ''} · ${esc(m.authors)}</small></div>`);
        const b = el('button', 'btn sm', 'Spawn');
        b.type = 'button';
        b.addEventListener('click', () => this.spawn(`polyhaven:${m.id}`, { type: 'prop', name: m.name }, b));
        li.append(b);
        list.append(li);
      }
    };
    $('ph-q').addEventListener('input', render);
    render();
  }

  url() {
    const assets = this.engine.assets;
    this.body.innerHTML = `
      <p class="note">Paste a link to a .glb / .gltf / .fbx / .obj file: GitHub file links (blob, raw or <code>gh:owner/repo@ref/path</code>), jsDelivr, Poly Haven (<code>polyhaven:asset_id</code>), Sketchfab model pages, or any server that allows cross-origin downloads.</p>
      <form id="u-form"><div class="row"><input type="text" id="u-src" placeholder="https://github.com/…/model.glb" aria-label="Model URL"></div>
      <div class="row"><select id="u-type" aria-label="Spawn as"><option value="prop">Prop (physics)</option><option value="vehicle">Vehicle (drivable)</option><option value="character">Character</option><option value="building">Building (static)</option></select><button class="btn" type="submit">Spawn</button></div></form>
      <div class="status" id="u-status"></div>
      <h3 class="group-title">Your own files</h3>
      <label class="drop" id="u-drop">Drop model files anywhere on the page, or <u>choose files</u><input type="file" id="u-file" accept=".glb,.gltf,.fbx,.obj" multiple hidden></label>
      <h3 class="group-title">Sketchfab</h3>
      <p class="note">Downloadable Sketchfab models need your personal API token (Sketchfab → Settings → Password &amp; API). It stays in this browser only.</p>
      <div class="row"><input type="password" id="u-token" placeholder="Sketchfab API token" aria-label="Sketchfab API token" autocomplete="off"><button class="btn ghost" type="button" id="u-save">Save token</button></div>`;
    const $ = (id) => this.body.querySelector('#' + id);
    $('u-token').value = assets.sketchfabToken || '';
    $('u-save').addEventListener('click', () => {
      assets.sketchfabToken = $('u-token').value.trim();
      try {
        localStorage.setItem('roggy.sketchfabToken', assets.sketchfabToken);
      } catch { /* storage blocked */ }
      this.hud.showToast('Sketchfab token saved in this browser');
    });
    $('u-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const src = $('u-src').value.trim();
      if (!src) return;
      const st = $('u-status');
      st.className = 'status';
      st.textContent = 'Downloading…';
      const ent = await this.spawn(src, { type: $('u-type').value });
      if (ent?.asset?.fallback) {
        st.className = 'status err';
        st.textContent = `Failed: ${(ent.asset.errors || []).join(' · ')}`;
      } else if (ent) {
        st.textContent = `Loaded ${ent.asset.name} · ${ent.asset.triangles.toLocaleString()} triangles · ${mb(ent.asset.bytes)}`;
      }
    });
    $('u-file').addEventListener('change', (e) => this.files([...e.target.files], $('u-type').value));
  }

  loaded() {
    const all = [...this.engine.assets.models.values()];
    this.body.innerHTML = `<p class="note">Every model this session has loaded, where it came from and who made it.</p><div class="status">Resolving…</div><ul class="list credits"></ul>`;
    Promise.all(all.map((p) => p.catch(() => null))).then((list) => {
      const ul = this.body.querySelector('.credits');
      if (!ul) return;
      this.body.querySelector('.status').textContent = `${list.filter(Boolean).length} models`;
      for (const a of list.filter(Boolean).sort((x, y) => x.name.localeCompare(y.name))) {
        const e = a.entry || {};
        const li = el('li', '', `<div class="grow"><b>${esc(a.name)}</b> ${a.fallback ? '<span class="tag coral">stand-in</span>' : ''}<small>${a.fallback ? esc((a.errors || []).slice(-1)[0] || 'download failed') : `${esc(a.source)} · ${a.triangles.toLocaleString()} tris · ${mb(a.bytes || 0)}`}${e.author ? ` · ${esc(e.author)}` : ''}${e.license ? ` · ${esc(e.license)}` : ''}</small></div>`);
        ul.append(li);
      }
    });
  }

  // ------------------------------------------------------------------ files

  async files(list, type = 'prop') {
    const models = list.filter((f) => MODEL_EXT.test(f.name));
    if (!models.length) {
      this.hud.showToast('Drop .glb, .gltf, .fbx or .obj files', 'warn');
      return;
    }
    for (const f of models) {
      if (/\.gltf$/i.test(f.name)) this.hud.showToast('Tip: a .gltf with separate textures/bin works best as a single .glb', 'info');
      await this.spawn(f, { type: type || guessType(f.name), name: f.name.replace(MODEL_EXT, '') });
    }
  }

  bindDrop() {
    let depth = 0;
    const zone = () => this.body.querySelector('#u-drop');
    addEventListener('dragenter', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      depth++;
      zone()?.classList.add('over');
    });
    addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (!depth) zone()?.classList.remove('over');
    });
    addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    });
    addEventListener('drop', (e) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      depth = 0;
      zone()?.classList.remove('over');
      const type = this.body.querySelector('#u-type')?.value;
      this.files([...e.dataTransfer.files], type);
    });
  }
}
