import { el } from './HUD.js';

/**
 * On-screen controls for phones and tablets: a move stick on the left, action
 * buttons on the right, and drag anywhere else to look around. Everything feeds
 * engine.input.touch, so gameplay code does not care where input comes from.
 */
export class TouchControls {
  constructor(engine, root) {
    this.engine = engine;
    const t = engine.input.touch;
    this.box = el('div', 'touch', `
      <div class="stick" aria-hidden="true"><i></i></div>
      <div class="tbtns">
        <button class="tb" data-a="horn" type="button">HORN</button>
        <button class="tb" data-a="camera" type="button">CAM</button>
        <button class="tb" data-a="lights" type="button">LIGHT</button>
        <button class="tb" data-a="sprint" type="button">RUN</button>
        <button class="tb" data-a="jump" type="button">JUMP</button>
        <button class="tb main" data-a="interact" type="button">ENTER</button>
      </div>`);
    root.append(this.box);
    const on = () => {
      this.box.classList.add('on');
      t.active = true;
    };
    if (matchMedia('(pointer: coarse)').matches) on();
    addEventListener('touchstart', on, { once: true, passive: true });

    // ---- stick
    const stick = this.box.querySelector('.stick');
    const knob = stick.firstElementChild;
    let sid = null;
    const R = 60;
    const moveStick = (e) => {
      const r = stick.getBoundingClientRect();
      let x = e.clientX - (r.left + r.width / 2);
      let y = e.clientY - (r.top + r.height / 2);
      const len = Math.hypot(x, y);
      if (len > R) {
        x *= R / len;
        y *= R / len;
      }
      knob.style.transform = `translate(${x}px, ${y}px)`;
      t.moveX = x / R;
      t.moveY = -y / R;
      // pushing the stick far forward sprints
      if (-y / R > 0.95) t.actions.add('sprint');
      else if (!this.sprintHeld) t.actions.delete('sprint');
    };
    stick.addEventListener('pointerdown', (e) => {
      sid = e.pointerId;
      stick.setPointerCapture(sid);
      moveStick(e);
    });
    stick.addEventListener('pointermove', (e) => { if (e.pointerId === sid) moveStick(e); });
    const endStick = (e) => {
      if (e.pointerId !== sid) return;
      sid = null;
      knob.style.transform = '';
      t.moveX = 0;
      t.moveY = 0;
      if (!this.sprintHeld) t.actions.delete('sprint');
    };
    stick.addEventListener('pointerup', endStick);
    stick.addEventListener('pointercancel', endStick);

    // ---- buttons (jump doubles as handbrake while driving)
    for (const b of this.box.querySelectorAll('.tb')) {
      const a = b.dataset.a;
      const names = a === 'jump' ? ['jump', 'handbrake'] : [a];
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        b.classList.add('down');
        for (const n of names) {
          t.actions.add(n);
          t.pressed.add(n);
        }
        if (a === 'sprint') this.sprintHeld = true;
        engine.audio.unlock();
      });
      const up = () => {
        b.classList.remove('down');
        for (const n of names) t.actions.delete(n);
        if (a === 'sprint') this.sprintHeld = false;
      };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
    }

    // ---- look: drag on the canvas
    const canvas = engine.canvas;
    let lid = null;
    let lx = 0;
    let ly = 0;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || lid !== null) return;
      lid = e.pointerId;
      lx = e.clientX;
      ly = e.clientY;
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lid) return;
      t.lookDX += (e.clientX - lx) * 1.6;
      t.lookDY += (e.clientY - ly) * 1.6;
      lx = e.clientX;
      ly = e.clientY;
    });
    const endLook = (e) => { if (e.pointerId === lid) lid = null; };
    canvas.addEventListener('pointerup', endLook);
    canvas.addEventListener('pointercancel', endLook);
  }
}
