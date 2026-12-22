// Tiny synthesized sound kit (no audio files). Browsers only allow audio after a user gesture,
// so the first click/keypress on the page unlocks it (OBS browser sources are allowed to autoplay).
export class Sfx {
  constructor() {
    this.ctx = null; this.humNodes = null; this.crackleTimer = null; this.muted = false;
    const unlock = () => this.unlock();
    addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
  }
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      this.ctx = new AC(); this.master = this.ctx.createGain(); this.master.gain.value = 0.55; this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 1.5; this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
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
  doorOpen() { this.noise(0.05, { type: 'highpass', freq: 2500, gain: 0.25 }); this.tone(180, 90, 0.18, { gain: 0.18, delay: 0.03 }); }
  doorClose() { this.tone(120, 45, 0.22, { gain: 0.45 }); this.noise(0.04, { type: 'highpass', freq: 3000, gain: 0.2 }); }
  thud(v = 1) { this.tone(130, 45, 0.16, { gain: 0.35 * v }); }
  beep() { this.tone(1500, 1500, 0.09, { type: 'square', gain: 0.07 }); }
  ding() { this.tone(1760, 1750, 1.1, { gain: 0.28 }); this.tone(2349, 2340, 0.9, { gain: 0.14, delay: 0.01 }); this.tone(1760, 1750, 1.1, { gain: 0.2, delay: 0.34 }); }
  pop() { this.noise(0.06, { type: 'bandpass', freq: 1400, q: 1.2, gain: 0.5 }); this.tone(520, 160, 0.09, { gain: 0.25 }); }
  boom() { this.noise(1.1, { freq: 420, gain: 0.9 }); this.tone(90, 28, 0.9, { gain: 0.7 }); this.noise(0.12, { type: 'highpass', freq: 1800, gain: 0.5 }); }
  poof() { this.noise(0.35, { freq: 1800, gain: 0.25 }); this.tone(700, 1500, 0.2, { type: 'triangle', gain: 0.07 }); }
  zap() { this.noise(0.05, { type: 'bandpass', freq: 3500, q: 2, gain: 0.35 }); }
  crackle(on) {
    clearInterval(this.crackleTimer);
    if (on) this.crackleTimer = setInterval(() => this.noise(0.03, { type: 'highpass', freq: 2000 + Math.random() * 3000, gain: 0.05 + Math.random() * 0.1 }), 70);
  }
  hum(on) {
    if (!this.ok) return;
    if (on && !this.humNodes) {
      const t = this.ctx.currentTime, g = this.ctx.createGain(), f = this.ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 420; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.07, t + 0.5);
      const o1 = this.ctx.createOscillator(), o2 = this.ctx.createOscillator(); o1.type = 'sawtooth'; o2.type = 'square'; o1.frequency.value = 100; o2.frequency.value = 50.5;
      o1.connect(f); o2.connect(f); f.connect(g).connect(this.master); o1.start(); o2.start(); this.humNodes = { g, o1, o2 };
    } else if (!on && this.humNodes) {
      const { g, o1, o2 } = this.humNodes, t = this.ctx.currentTime; g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      o1.stop(t + 0.3); o2.stop(t + 0.3); this.humNodes = null;
    }
  }
}
