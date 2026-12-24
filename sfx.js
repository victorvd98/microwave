// Tiny synthesized sound kit (no audio files). Browsers only allow audio after a user gesture,
// so the first click/keypress on the page unlocks it (OBS browser sources are allowed to autoplay).
export class Sfx {
  constructor() {
    this.ctx = null; this.humNodes = null; this.pumpNodes = null; this.crackleTimer = null; this.muted = false;
    this.musicOn = !/[?&]music=0/.test(location.search); this.musicTimer = null; this.step = 0; this.nextT = 0;
    const unlock = () => this.unlock();
    addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
  }
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      this.ctx = new AC(); this.master = this.ctx.createGain(); this.master.gain.value = 0.55;
      const lim = this.ctx.createDynamicsCompressor(); lim.threshold.value = -10; lim.knee.value = 8; lim.ratio.value = 12; lim.attack.value = 0.003; lim.release.value = 0.15;   // limiter: stacked sounds used to clip
      this.master.connect(lim); lim.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 1.5; this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.initMusicBus();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    if (this.musicOn) this.startMusic();
  }
  get ok() { return this.ctx && this.ctx.state === 'running' && !this.muted; }
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : 0.55; }
  tone(f0, f1, dur, { type = 'sine', gain = 0.3, delay = 0 } = {}) {
    if (!this.ok) return; const t = this.ctx.currentTime + delay, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  noise(dur, { type = 'lowpass', freq = 1000, q = 0.7, gain = 0.3, delay = 0 } = {}) {
    if (!this.ok) return; const t = this.ctx.currentTime + delay, s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(f).connect(g).connect(this.master); s.start(t, Math.random()); s.stop(t + dur + 0.02);
  }

  // ---- elevator music: a looping lounge/bossa groove, synthesized live (no audio files, no licensing) ----
  initMusicBus() {
    const c = this.ctx; this.musicBus = c.createGain(); this.musicBus.gain.value = 0.5;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200; lp.Q.value = 0.3;   // soft, "through the speaker" tone
    const dl = c.createDelay(1); dl.delayTime.value = 0.375; const fb = c.createGain(); fb.gain.value = 0.15; const wet = c.createGain(); wet.gain.value = 0.1;
    this.musicBus.connect(lp); lp.connect(this.master); lp.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(wet); wet.connect(this.master);
  }
  setMusic(on) { this.musicOn = on; if (on) this.startMusic(); else this.stopMusic(); }
  duck(to = 0.15, sec = 2) { if (!this.musicBus) return; const g = this.musicBus.gain, t = this.ctx.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(to, t + 0.05); g.linearRampToValueAtTime(0.5, t + sec); }
  startMusic() {
    if (!this.ctx || this.musicTimer) return;
    this.step = 0; this.nextT = this.ctx.currentTime + 0.2;
    // generous look-ahead so a throttled background tab (timers fire ~1/s) still plays gap-free
    this.musicTimer = setInterval(() => this.pump(), 250);
    this.pump();
  }
  stopMusic() { clearInterval(this.musicTimer); this.musicTimer = null; }
  mnote(m, t, dur, { gain = 0.1, kind = 'ep' } = {}) {
    const c = this.ctx, f = 440 * Math.pow(2, (m - 69) / 12), g = c.createGain();
    if (kind === 'bass') {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      o.connect(g).connect(this.musicBus); o.start(t); o.stop(t + dur + 0.05); return;
    }
    // electric piano: a sine plus a quick-decaying bell partial one octave+fifth up
    const o1 = c.createOscillator(), o2 = c.createOscillator(), g2 = c.createGain();
    o1.type = 'sine'; o2.type = 'sine'; o1.frequency.value = f; o2.frequency.value = f * 3;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    g2.gain.setValueAtTime(gain * 0.5, t); g2.gain.exponentialRampToValueAtTime(0.0008, t + Math.min(dur, 0.25));
    o1.connect(g).connect(this.musicBus); o2.connect(g2).connect(this.musicBus);
    o1.start(t); o2.start(t); o1.stop(t + dur + 0.05); o2.stop(t + dur + 0.05);
  }
  pump() {
    const c = this.ctx; if (!c || c.state !== 'running') { if (c) this.nextT = Math.max(this.nextT, c.currentTime + 0.1); return; }
    const BPM = 92, eighth = 60 / BPM / 2;
    if (this.nextT < c.currentTime - 0.5) this.nextT = c.currentTime + 0.1;   // fell behind (tab was frozen): resync
    while (this.nextT < c.currentTime + 1.5) { this.playStep(this.step, this.nextT, eighth); this.step++; this.nextT += eighth; }
  }
  playStep(n, t, e) {
    // 8 bars x 8 eighth-notes. Each chord: bass root, voicing (mid-register), melody pool.
    const CH = [
      { r: 36, v: [59, 64, 67, 71], m: [72, 74, 76, 79, 83] },   // Cmaj9-ish
      { r: 33, v: [55, 60, 64, 67], m: [72, 76, 79, 81] },       // Am7
      { r: 38, v: [57, 60, 64, 69], m: [72, 74, 77, 81] },       // Dm9
      { r: 31, v: [53, 59, 62, 65], m: [71, 74, 77, 79] },       // G7
      { r: 40, v: [55, 59, 62, 66], m: [71, 74, 76, 79] },       // Em7
      { r: 33, v: [55, 60, 64, 67], m: [72, 76, 79, 81] },       // Am7
      { r: 41, v: [57, 60, 64, 69], m: [72, 76, 77, 81] },       // Fmaj7
      { r: 31, v: [53, 59, 62, 65], m: [71, 74, 77, 79] },       // G7
    ];
    const bar = Math.floor(n / 8) % CH.length, k = n % 8, ch = CH[bar];
    // bossa-ish bass: root on 1, fifth on "2 and"
    if (k === 0) this.mnote(ch.r, t, e * 2.6, { kind: 'bass', gain: 0.22 });
    if (k === 3) this.mnote(ch.r + 7, t, e * 2.2, { kind: 'bass', gain: 0.16 });
    if (k === 4 + 2) this.mnote(ch.r, t, e * 1.5, { kind: 'bass', gain: 0.12 });
    // chord comping on 1, "2 and", and "4"
    if (k === 0 || k === 3 || k === 6) ch.v.forEach((m, i) => this.mnote(m, t + i * 0.012, e * (k === 0 ? 3 : 1.6), { gain: k === 0 ? 0.045 : 0.032 }));
    // lazy melody on the off-beats
    if ((k === 2 || k === 4 || k === 5 || k === 7) && Math.random() < 0.62) this.mnote(ch.m[Math.floor(Math.random() * ch.m.length)], t, e * (1.4 + Math.random() * 2), { gain: 0.05 });
    // brushed hat
    if (this.noiseBuf) {
      const s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
      s.buffer = this.noiseBuf; f.type = 'highpass'; f.frequency.value = 6500;
      g.gain.setValueAtTime(k % 2 ? 0.035 : 0.018, t); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.05);
      s.connect(f).connect(g).connect(this.musicBus); s.start(t, Math.random()); s.stop(t + 0.06);
    }
  }
  doorOpen() { this.noise(0.05, { type: 'highpass', freq: 2500, gain: 0.25 }); this.tone(180, 90, 0.18, { gain: 0.18, delay: 0.03 }); }
  doorClose() { this.tone(120, 45, 0.22, { gain: 0.45 }); this.noise(0.04, { type: 'highpass', freq: 3000, gain: 0.2 }); }
  thud(v = 1) { this.tone(130, 45, 0.16, { gain: 0.35 * v }); }
  beep() { this.tone(1500, 1500, 0.09, { type: 'square', gain: 0.07 }); }
  ding() { this.tone(1760, 1750, 1.1, { gain: 0.28 }); this.tone(2349, 2340, 0.9, { gain: 0.14, delay: 0.01 }); this.tone(1760, 1750, 1.1, { gain: 0.2, delay: 0.34 }); }
  pop() { this.noise(0.06, { type: 'bandpass', freq: 1400, q: 1.2, gain: 0.5 }); this.tone(520, 160, 0.09, { gain: 0.25 }); }
  boom() { this.duck(0.12, 2.5); this.noise(1.1, { freq: 420, gain: 0.9 }); this.tone(90, 28, 0.9, { gain: 0.7 }); this.noise(0.12, { type: 'highpass', freq: 1800, gain: 0.5 }); }
  poof() { this.noise(0.35, { freq: 1800, gain: 0.25 }); this.tone(700, 1500, 0.2, { type: 'triangle', gain: 0.07 }); }
  zap() { this.noise(0.05, { type: 'bandpass', freq: 3500, q: 2, gain: 0.35 }); }
  crackle(on) {
    clearInterval(this.crackleTimer); this.crackleTimer = null;
    if (on) this.crackleTimer = setInterval(() => this.noise(0.03, { type: 'highpass', freq: 2000 + Math.random() * 3000, gain: 0.05 + Math.random() * 0.1 }), 70);
  }
  // ---- hydraulic press sounds ----
  hiss() { this.noise(0.7, { type: 'highpass', freq: 3500, gain: 0.16 }); }
  crunch() { this.noise(0.09, { type: 'bandpass', freq: 900 + Math.random() * 900, q: 1.4, gain: 0.55 }); this.tone(220 + Math.random() * 120, 70, 0.1, { type: 'square', gain: 0.1 }); this.noise(0.05, { type: 'highpass', freq: 3500, gain: 0.25, delay: 0.03 }); }
  crack() { this.noise(0.05, { type: 'highpass', freq: 2500, gain: 0.8 }); this.noise(0.5, { type: 'bandpass', freq: 3000, q: 0.8, gain: 0.45, delay: 0.02 }); this.tone(180, 60, 0.15, { gain: 0.4 }); for (let i = 0; i < 7; i++) this.noise(0.04, { type: 'highpass', freq: 3000 + Math.random() * 3000, gain: 0.3, delay: 0.05 + Math.random() * 0.4 }); }
  splat() { this.noise(0.25, { type: 'lowpass', freq: 700, gain: 0.8 }); this.tone(140, 55, 0.2, { gain: 0.5 }); this.noise(0.12, { type: 'bandpass', freq: 2000, q: 1, gain: 0.4, delay: 0.04 }); }
  squish() { this.noise(0.16, { type: 'lowpass', freq: 500 + Math.random() * 300, gain: 0.25 }); }
  groan() { this.tone(70 + Math.random() * 20, 38, 0.7, { type: 'sawtooth', gain: 0.22 }); this.tone(105, 55, 0.6, { type: 'square', gain: 0.07, delay: 0.05 }); this.noise(0.5, { type: 'bandpass', freq: 300, q: 2, gain: 0.2 }); }
  /** hydraulic pump motor: on/off, and pumpLoad(0..1) raises pitch and volume as the press strains */
  pump(on) {
    if (!this.ctx) return;
    if (on && this.ok && !this.pumpNodes) {
      const t = this.ctx.currentTime, g = this.ctx.createGain(), f = this.ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 380; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.01);
      const o1 = this.ctx.createOscillator(), o2 = this.ctx.createOscillator(); o1.type = 'sawtooth'; o2.type = 'square'; o1.frequency.value = 46; o2.frequency.value = 92.7;
      o1.connect(f); o2.connect(f); f.connect(g).connect(this.master); o1.start(); o2.start(); this.pumpNodes = { g, o1, o2, f };
    } else if (!on && this.pumpNodes) {
      const { g, o1, o2 } = this.pumpNodes, t = this.ctx.currentTime; g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(Math.max(g.gain.value, 0.0001), t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o1.stop(t + 0.35); o2.stop(t + 0.35); this.pumpNodes = null;
    }
  }
  pumpLoad(v) {
    if (!this.pumpNodes) return;
    const { g, o1, o2, f } = this.pumpNodes, t = this.ctx.currentTime;
    const base = 46 + 34 * v; o1.frequency.setTargetAtTime(base, t, 0.1); o2.frequency.setTargetAtTime(base * 2.015, t, 0.1);
    f.frequency.setTargetAtTime(300 + 700 * v, t, 0.1); g.gain.setTargetAtTime(v < 0.01 ? 0.0001 : 0.05 + 0.09 * v, t, 0.12);
  }
  /** hard stop for everything looping (hum, crackle, pump) - called after every show so nothing can ring on */
  silence() { this.crackle(false); this.hum(false); this.pump(false); }
  hum(on) {
    if (!this.ctx) return;
    if (on && !this.ok) return;
    if (on && !this.humNodes) {
      const t = this.ctx.currentTime, g = this.ctx.createGain(), f = this.ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 420; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.07, t + 0.5);
      const o1 = this.ctx.createOscillator(), o2 = this.ctx.createOscillator(); o1.type = 'sawtooth'; o2.type = 'square'; o1.frequency.value = 100; o2.frequency.value = 50.5;
      o1.connect(f); o2.connect(f); f.connect(g).connect(this.master); o1.start(); o2.start(); this.humNodes = { g, o1, o2 };
    } else if (!on && this.humNodes) {
      const { g, o1, o2 } = this.humNodes, t = this.ctx.currentTime; g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o1.stop(t + 0.2); o2.stop(t + 0.2); this.humNodes = null;
    }
  }
}
