import { EXAMPLES } from '../scripts/examples/index.js';
import { el, esc } from './HUD.js';

const DRAFT_KEY = 'roggy.scriptDraft';
const STARTER = `// Scripts run inside the live game. In scope: spawn, player, game, sky, world,
// physics, assets, THREE, input, time, log, after, every, on.
// Return { update(dt) {}, stop() {} } to run every frame. Ctrl+Enter runs.

const box = await spawn('crate', { scale: 2 });
log('Spawned', box.name, 'at', box.position);

let t = 0;
return {
  update(dt) {
    t += dt;
    sky.setHour(17 + Math.sin(t * 0.2) * 2); // swing the sun back and forth
  },
};
`;

/**
 * Live script editor: write JavaScript against the engine API and hot-run it, stop
 * running scripts, load the examples, and read their log output.
 */
export class ScriptEditor {
  constructor(game, root, hud) {
    this.game = game;
    this.engine = game.engine;
    this.hud = hud;
    const sys = this.engine.scripts;
    this.drawer = el('aside', 'drawer', `
      <header><h2>Scripts</h2><button class="x" type="button" aria-label="Close">✕</button></header>
      <div class="body">
        ${sys.supported ? '' : '<p class="note warn">This page forbids eval(), so edited code cannot run here. The examples below still run (they are built in). Use the GitHub Pages build or <code>npm run dev</code> to run your own scripts.</p>'}
        <div class="row"><select id="sc-ex" aria-label="Examples"><option value="">Examples…</option>${EXAMPLES.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select>
          <button class="btn sea" type="button" id="sc-run-ex">Run example</button></div>
        <textarea class="code" id="sc-code" spellcheck="false" aria-label="Script code"></textarea>
        <div class="row" style="margin-top:10px"><button class="btn" type="button" id="sc-run">Run <kbd>Ctrl ↵</kbd></button><button class="btn ghost" type="button" id="sc-stop">Stop all</button><button class="btn ghost" type="button" id="sc-clear">Clear log</button></div>
        <div class="running" id="sc-running"></div>
        <div class="console" id="sc-log" aria-live="polite"></div>
      </div>`);
    root.append(this.drawer);
    const $ = (id) => this.drawer.querySelector('#' + id);
    this.$ = $;
    this.drawer.querySelector('.x').addEventListener('click', () => hud.close());
    hud.register('scripts', { open: () => { this.drawer.classList.add('open'); $('sc-code').focus({ preventScroll: true }); }, close: () => this.drawer.classList.remove('open') });

    const code = $('sc-code');
    let draft = null;
    try {
      draft = localStorage.getItem(DRAFT_KEY);
    } catch { /* storage blocked */ }
    code.value = draft || STARTER;
    code.addEventListener('input', () => {
      try {
        localStorage.setItem(DRAFT_KEY, code.value);
      } catch { /* storage blocked */ }
    });
    code.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = code.selectionStart;
        code.setRangeText('  ', s, code.selectionEnd, 'end');
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        this.run();
      }
    });
    $('sc-run').addEventListener('click', () => this.run());
    $('sc-stop').addEventListener('click', () => {
      sys.stopAll();
      this.print('All scripts stopped.', 'ok');
    });
    $('sc-clear').addEventListener('click', () => { $('sc-log').innerHTML = ''; });
    $('sc-ex').addEventListener('change', (e) => {
      const ex = EXAMPLES.find((x) => x.id === e.target.value);
      if (ex) code.value = ex.code;
    });
    $('sc-run-ex').addEventListener('click', () => {
      const ex = EXAMPLES.find((x) => x.id === $('sc-ex').value) || EXAMPLES[0];
      $('sc-ex').value = ex.id;
      code.value = ex.code;
      // built-in examples run as real functions, so they work even without eval()
      this.started(sys.start(ex.fn, { name: ex.name }));
    });

    const ev = this.engine.events;
    ev.on('script-log', (script, text) => this.print(`[${script.name}] ${text}`));
    ev.on('script-error', (err, script) => this.print(`[${script?.name || 'script'}] ${err?.stack?.split('\n').slice(0, 3).join('\n') || err}`, 'err'));
    ev.on('script-started', () => this.renderRunning());
    ev.on('script-stopped', () => this.renderRunning());
  }

  run() {
    const src = this.$('sc-code').value;
    // allow top-level await by wrapping body-style scripts in an async function
    const needsAsync = /\bawait\b/.test(src) && !/^\s*export\s+default/m.test(src);
    const code = needsAsync ? `return (async () => {\n${src}\n})();` : src;
    this.started(this.engine.scripts.start(code, { name: `script ${this.engine.scripts.active.length + 1}` }));
  }

  started(script) {
    if (script.running) this.print(`▶ ${script.name} started`, 'ok');
  }

  print(text, cls = '') {
    const log = this.$('sc-log');
    const line = el('div', cls);
    line.textContent = text;
    log.append(line);
    while (log.children.length > 200) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
  }

  renderRunning() {
    const box = this.$('sc-running');
    box.innerHTML = '';
    for (const s of this.engine.scripts.active) {
      const b = el('button', 'btn ghost sm', `■ ${esc(s.name)}`);
      b.type = 'button';
      b.title = 'Stop this script';
      b.addEventListener('click', () => this.engine.scripts.stop(s));
      box.append(b);
    }
  }
}
