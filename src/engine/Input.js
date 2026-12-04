// Unified input: keyboard, mouse (pointer lock or drag-to-look), wheel, gamepad and
// on-screen touch controls all feed the same actions and axes.

const BINDINGS = {
  forward: ['KeyW', 'ArrowUp', 'KeyZ'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft', 'KeyQ'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  handbrake: ['Space'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  walk: ['AltLeft', 'ControlLeft'],
  interact: ['KeyF', 'KeyE', 'Enter'],
  horn: ['KeyH'],
  camera: ['KeyV'],
  lights: ['KeyL'],
  reset: ['KeyR'],
  map: ['KeyM'],
};

// Standard gamepad layout indices
const PAD = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, back: 8, start: 9, ls: 10, rs: 11 };
const PAD_ACTIONS = {
  jump: [PAD.a], handbrake: [PAD.a, PAD.rb], interact: [PAD.y], sprint: [PAD.ls, PAD.b], horn: [PAD.rs],
  camera: [PAD.back], lights: [PAD.x], reset: [PAD.start],
};

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.down = new Set();
    this.pressedNow = new Set();
    this.mouse = { dx: 0, dy: 0, wheel: 0, buttons: 0, locked: false, dragging: false };
    this.touch = { moveX: 0, moveY: 0, lookDX: 0, lookDY: 0, actions: new Set(), pressed: new Set(), active: false };
    this.pad = null;
    this.padPrev = [];
    this.enabled = true; // false while typing in UI panels
    this.lookSensitivity = 1;
    this.invertY = false;

    addEventListener('keydown', (e) => {
      if (this.isTyping(e)) return;
      if (!this.down.has(e.code)) this.pressedNow.add(e.code);
      this.down.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());

    canvas.addEventListener('mousedown', (e) => {
      this.mouse.buttons = e.buttons;
      this.mouse.dragging = true;
      canvas.focus();
      if (!this.mouse.locked && this.wantPointerLock && e.button === 0) this.requestLock();
    });
    addEventListener('mouseup', (e) => {
      this.mouse.buttons = e.buttons;
      this.mouse.dragging = false;
    });
    addEventListener('mousemove', (e) => {
      if (this.mouse.locked || (this.mouse.dragging && this.mouse.buttons)) {
        this.mouse.dx += e.movementX || 0;
        this.mouse.dy += e.movementY || 0;
      }
    });
    canvas.addEventListener('wheel', (e) => {
      this.mouse.wheel += Math.sign(e.deltaY);
      e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.mouse.locked = document.pointerLockElement === canvas;
    });
    this.wantPointerLock = !matchMedia('(pointer: coarse)').matches;
  }

  isTyping(e) {
    const t = e.target;
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  }

  requestLock() {
    try {
      const p = this.canvas.requestPointerLock?.();
      if (p && p.catch) p.catch(() => { this.wantPointerLock = false; });
    } catch {
      this.wantPointerLock = false; // sandboxed frames may refuse; drag-to-look still works
    }
  }

  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  pollGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    this.pad = null;
    for (const p of pads) if (p && p.connected) { this.pad = p; break; }
  }

  padButton(i) {
    return !!this.pad?.buttons[i]?.pressed;
  }

  padValue(i) {
    return this.pad?.buttons[i]?.value || 0;
  }

  padAxis(i) {
    const v = this.pad?.axes[i] || 0;
    return Math.abs(v) < 0.15 ? 0 : v;
  }

  /** True while the action is held. */
  action(name) {
    if (!this.enabled) return false;
    for (const code of BINDINGS[name] || []) if (this.down.has(code)) return true;
    for (const b of PAD_ACTIONS[name] || []) if (this.padButton(b)) return true;
    return this.touch.actions.has(name);
  }

  /** True only on the frame the action was pressed. */
  pressed(name) {
    if (!this.enabled) return false;
    for (const code of BINDINGS[name] || []) if (this.pressedNow.has(code)) return true;
    for (const b of PAD_ACTIONS[name] || []) if (this.padButton(b) && !this.padPrev[b]) return true;
    return this.touch.pressed.has(name);
  }

  key(code) {
    return this.enabled && this.down.has(code);
  }

  keyPressed(code) {
    return this.enabled && this.pressedNow.has(code);
  }

  /** Movement axes in [-1, 1]: x = right, y = forward. */
  move() {
    let x = 0;
    let y = 0;
    if (this.enabled) {
      if (this.action('forward')) y += 1;
      if (this.action('back')) y -= 1;
      if (this.action('right')) x += 1;
      if (this.action('left')) x -= 1;
      x += this.padAxis(0);
      y -= this.padAxis(1);
      x += this.touch.moveX;
      y += this.touch.moveY;
    }
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    return { x, y };
  }

  /** Vehicle controls: throttle/brake from triggers or keys, steer from stick or keys. */
  driving() {
    const m = this.move();
    let throttle = Math.max(0, m.y);
    let brake = Math.max(0, -m.y);
    if (this.pad) {
      throttle = Math.max(throttle, this.padValue(PAD.rt));
      brake = Math.max(brake, this.padValue(PAD.lt));
    }
    return { throttle, brake, steer: -m.x, handbrake: this.action('handbrake') };
  }

  /** Camera look delta in pixels-equivalent. */
  look() {
    let dx = this.mouse.dx + this.touch.lookDX;
    let dy = this.mouse.dy + this.touch.lookDY;
    dx += this.padAxis(2) * 14;
    dy += this.padAxis(3) * 10;
    if (!this.enabled) { dx = 0; dy = 0; }
    return { dx: dx * this.lookSensitivity, dy: dy * this.lookSensitivity * (this.invertY ? -1 : 1) };
  }

  endFrame() {
    this.pressedNow.clear();
    this.mouse.dx = 0;
    this.mouse.dy = 0;
    this.mouse.wheel = 0;
    this.touch.lookDX = 0;
    this.touch.lookDY = 0;
    this.touch.pressed.clear();
    this.padPrev = this.pad ? this.pad.buttons.map((b) => b.pressed) : [];
  }
}
