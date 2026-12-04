// Procedural audio (no sound files needed): engine note that follows RPM, tyre
// screech, horn, crash thumps and a soft city ambience. Starts on first input.
export class AudioSystem {
  constructor(engine) {
    this.engine = engine;
    this.ctx = null;
    this.enabled = true;
    const unlock = () => this.unlock();
    addEventListener('pointerdown', unlock, { once: false });
    addEventListener('keydown', unlock, { once: false });
  }

  unlock() {
    if (this.ctx || !this.enabled) {
      if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
    } catch {
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(ctx.destination);

    // engine: two detuned saws through a low-pass
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 600;
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engFilter.connect(this.engGain).connect(this.master);
    this.osc = [0, 1].map((i) => {
      const o = ctx.createOscillator();
      o.type = i ? 'square' : 'sawtooth';
      o.frequency.value = 50;
      const g = ctx.createGain();
      g.gain.value = i ? 0.25 : 0.6;
      o.connect(g).connect(this.engFilter);
      o.start();
      return o;
    });

    // noise source shared by screech + ambience
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    const mkNoise = (type, freq, q) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master);
      src.start();
      return g;
    };
    this.screech = mkNoise('bandpass', 1800, 6);
    this.ambience = mkNoise('lowpass', 380, 0.5);
    this.ambience.gain.value = 0.05;
  }

  /** rpm01 0..1, load 0..1, slip 0..1, on = player is in a vehicle */
  setEngine(on, rpm01 = 0, load = 0, slip = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const f = 38 + rpm01 * 150;
    for (const o of this.osc) o.frequency.setTargetAtTime(f * (o.type === 'square' ? 0.5 : 1), t, 0.05);
    this.engFilter.frequency.setTargetAtTime(300 + rpm01 * 1400 + load * 600, t, 0.08);
    this.engGain.gain.setTargetAtTime(on ? 0.07 + load * 0.08 + rpm01 * 0.05 : 0, t, 0.12);
    this.screech.gain.setTargetAtTime(on ? Math.min(0.18, slip * 0.22) : 0, t, 0.06);
  }

  horn(on) {
    if (!this.ctx) return;
    if (on && !this.hornNodes) {
      const g = this.ctx.createGain();
      g.gain.value = 0.12;
      g.connect(this.master);
      this.hornNodes = [415, 523].map((f) => {
        const o = this.ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = f;
        o.connect(g);
        o.start();
        return o;
      });
      this.hornGain = g;
    } else if (!on && this.hornNodes) {
      for (const o of this.hornNodes) o.stop();
      this.hornGain.disconnect();
      this.hornNodes = null;
    }
  }

  thump(strength = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 220 + strength * 300;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(Math.min(0.9, 0.25 * strength), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 0.4);
  }
}
