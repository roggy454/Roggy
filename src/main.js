import { Engine } from './engine/Engine.js';
import { Game } from './game/Game.js';
import { HUD } from './ui/HUD.js';
import { ModelBrowser } from './ui/ModelBrowser.js';
import { ScriptEditor } from './ui/ScriptEditor.js';
import { TouchControls } from './ui/TouchControls.js';

const $ = (id) => document.getElementById(id);
const mb = (b) => `${(b / 1e6).toFixed(1)} MB`;

/** Loading card: stage text, overall progress and the live list of model downloads. */
class LoadingScreen {
  constructor(engine) {
    this.engine = engine;
    this.items = new Map();
    this.stageText = 'Starting engine';
    engine.events.on('download', (rec) => this.onDownload(rec));
  }

  stage(text) {
    this.stageText = text;
    $('ld-stage').textContent = text;
  }

  onDownload(rec) {
    if (this.finished) return;
    let li = this.items.get(rec.url);
    if (!li) {
      li = document.createElement('li');
      li.innerHTML = '<b></b><em></em><small></small>';
      li.querySelector('b').textContent = rec.name;
      li.querySelector('small').textContent = rec.label;
      $('ld-list').prepend(li);
      this.items.set(rec.url, li);
    }
    const em = li.querySelector('em');
    li.classList.toggle('failed', rec.state === 'failed');
    em.textContent = rec.state === 'failed' ? 'retrying elsewhere' : rec.state === 'done' ? (rec.cached ? 'cached' : 'done') : rec.total ? `${Math.round((rec.loaded / rec.total) * 100)}%` : mb(rec.loaded);
    const t = this.engine.assets.totals();
    $('ld-bytes').textContent = `${mb(t.loaded)}${t.total > t.loaded ? ' / ' + mb(t.total) : ''}`;
    $('ld-fill').style.width = `${Math.max(6, Math.min(100, t.total ? (t.loaded / t.total) * 100 : 10))}%`;
  }

  done() {
    this.finished = true;
    $('ld-fill').style.width = '100%';
    $('loading').classList.add('done');
    setTimeout(() => $('loading').remove(), 800);
  }

  error(err) {
    const card = document.querySelector('.ld-card');
    const box = document.createElement('div');
    box.className = 'ld-error';
    box.textContent = `Roggy could not start: ${err?.message || err}`;
    card.append(box);
  }
}

function webglAvailable() {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

async function boot() {
  if (!webglAvailable()) {
    $('ld-stage').textContent = 'This browser has no WebGL 2, which Roggy needs to draw the city.';
    return;
  }
  let quality;
  try {
    quality = JSON.parse(localStorage.getItem('roggy.settings') || '{}').quality;
  } catch { /* storage blocked */ }
  const engine = new Engine({ canvas: $('game'), quality });
  const loading = new LoadingScreen(engine);
  loading.stage('Starting physics');
  await engine.init();
  const game = new Game(engine);
  window.roggy = { engine, game }; // handy in the devtools console
  try {
    await game.start((s) => loading.stage(s));
  } catch (err) {
    console.error(err);
    loading.error(err);
    return;
  }
  const ui = $('ui');
  const hud = new HUD(game, ui);
  new ModelBrowser(game, ui, hud);
  new ScriptEditor(game, ui, hud);
  new TouchControls(engine, ui);
  loading.done();
  hud.showToast('Welcome to Port Roggy. Press F next to a car to drive it.');
  $('game').focus();
}

boot().catch((err) => {
  console.error(err);
  const s = $('ld-stage');
  if (s) s.textContent = `Roggy could not start: ${err.message}`;
});
