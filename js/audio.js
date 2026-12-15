// FALCON STRIKE — procedural audio (WebAudio, no assets)
export class AudioManager {
  constructor() {
    this.ok = false;
    this.muted = false;
    this.lockState = 'none';
    this.lockBeepT = 0;
    this.rwrActive = false;
    this.rwrFast = false;
    this.rwrT = 0;
    this.rwrToggle = false;
  }

  init() {
    if (this.ok) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.actx = new AC();
      const ctxA = this.actx;
      this.master = ctxA.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(ctxA.destination);

      // white noise buffer
      const len = ctxA.sampleRate;
      this.noiseBuf = ctxA.createBuffer(1, len, ctxA.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

      // engine: 2 detuned saws → lowpass
      this.engGain = ctxA.createGain(); this.engGain.gain.value = 0;
      this.engLP = ctxA.createBiquadFilter(); this.engLP.type = 'lowpass'; this.engLP.frequency.value = 320;
      this.osc1 = ctxA.createOscillator(); this.osc1.type = 'sawtooth'; this.osc1.frequency.value = 58;
      this.osc2 = ctxA.createOscillator(); this.osc2.type = 'sawtooth'; this.osc2.frequency.value = 87; this.osc2.detune.value = 9;
      this.osc1.connect(this.engLP); this.osc2.connect(this.engLP);
      this.engLP.connect(this.engGain); this.engGain.connect(this.master);
      this.osc1.start(); this.osc2.start();

      // wind: looped noise → bandpass
      this.windGain = ctxA.createGain(); this.windGain.gain.value = 0;
      this.windBP = ctxA.createBiquadFilter(); this.windBP.type = 'bandpass'; this.windBP.frequency.value = 900; this.windBP.Q.value = 0.6;
      this.windSrc = ctxA.createBufferSource(); this.windSrc.buffer = this.noiseBuf; this.windSrc.loop = true;
      this.windSrc.connect(this.windBP); this.windBP.connect(this.windGain); this.windGain.connect(this.master);
      this.windSrc.start();

      // continuous lock tone
      this.lockOsc = ctxA.createOscillator(); this.lockOsc.type = 'square'; this.lockOsc.frequency.value = 1150;
      this.lockGain = ctxA.createGain(); this.lockGain.gain.value = 0;
      this.lockOsc.connect(this.lockGain); this.lockGain.connect(this.master);
      this.lockOsc.start();

      this.ok = true;
    } catch (err) { /* audio unavailable */ }
  }

  resume() { if (this.ok && this.actx.state === 'suspended') this.actx.resume(); }
  setMuted(m) {
    this.muted = m;
    if (this.ok) this.master.gain.value = m ? 0 : 0.55;
  }

  update(dt, state) {
    if (!this.ok) return;
    const A = this.actx;
    const playing = state === 'playing';
    // engine + wind driven by player
    const P = this._player();
    let spd01 = 0, ab = false;
    if (P && !P.dead) {
      spd01 = Math.max(0, Math.min(1, (P.speed - 120) / 500));
      ab = !!(this._input && this._input.ab);
    }
    const eng = playing && !P.dead ? 0.09 + 0.13 * spd01 + (ab ? 0.1 : 0) : state === 'menu' ? 0.05 : 0;
    this.engGain.gain.setTargetAtTime(eng, A.currentTime, 0.15);
    this.engLP.frequency.setTargetAtTime(300 + spd01 * 950 + (ab ? 550 : 0), A.currentTime, 0.1);
    this.osc1.frequency.setTargetAtTime(52 + spd01 * 36 + (ab ? 22 : 0), A.currentTime, 0.12);
    this.osc2.frequency.setTargetAtTime(78 + spd01 * 55 + (ab ? 33 : 0), A.currentTime, 0.12);
    this.windGain.gain.setTargetAtTime(playing ? spd01 * spd01 * 0.14 : 0, A.currentTime, 0.2);

    // lock beeping (only while actually playing)
    if (!playing) { this.lockState = 'none'; this.rwrActive = false; this.rwrFast = false; }
    if (this.lockState === 'locking') {
      this.lockBeepT -= dt;
      if (this.lockBeepT <= 0) {
        this.lockBeepT = 0.42 - 0.25 * (this._lockProg || 0);
        this._blip(950, 0.06, 0.12);
      }
      this.lockGain.gain.setTargetAtTime(0, A.currentTime, 0.02);
    } else if (this.lockState === 'locked') {
      this.lockGain.gain.setTargetAtTime(0.07, A.currentTime, 0.03);
      this.lockBeepT = 0;
    } else {
      this.lockGain.gain.setTargetAtTime(0, A.currentTime, 0.03);
      this.lockBeepT = 0;
    }

    // RWR tones
    if (this.rwrActive || this.rwrFast) {
      this.rwrT -= dt;
      if (this.rwrT <= 0) {
        this.rwrT = this.rwrActive ? 0.28 : 0.5;
        this.rwrToggle = !this.rwrToggle;
        const f = this.rwrActive ? (this.rwrToggle ? 1500 : 1150) : (this.rwrToggle ? 800 : 620);
        this._blip(f, this.rwrActive ? 0.1 : 0.14, this.rwrActive ? 0.16 : 0.1);
      }
    }
  }

  _player() { return this._ctxRef ? this._ctxRef.player : null; }
  bindContext(c) { this._ctxRef = c; }

  _blip(freq, dur, vol) {
    if (!this.ok || this.muted) return;
    const A = this.actx;
    const o = A.createOscillator(); o.type = 'square'; o.frequency.value = freq;
    const g = A.createGain();
    g.gain.setValueAtTime(0.0001, A.currentTime);
    g.gain.exponentialRampToValueAtTime(vol, A.currentTime + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, A.currentTime + dur);
    o.connect(g); g.connect(this.master);
    o.start(); o.stop(A.currentTime + dur + 0.02);
  }

  _noise(dur, vol, type, f0, f1, q = 1) {
    if (!this.ok || this.muted) return;
    const A = this.actx;
    const src = A.createBufferSource(); src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.7 + Math.random() * 0.5;
    const flt = A.createBiquadFilter(); flt.type = type; flt.Q.value = q;
    flt.frequency.setValueAtTime(f0, A.currentTime);
    if (f1 !== f0) flt.frequency.exponentialRampToValueAtTime(Math.max(40, f1), A.currentTime + dur);
    const g = A.createGain();
    g.gain.setValueAtTime(0.0001, A.currentTime);
    g.gain.exponentialRampToValueAtTime(vol, A.currentTime + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, A.currentTime + dur);
    src.connect(flt); flt.connect(g); g.connect(this.master);
    src.start(); src.stop(A.currentTime + dur + 0.05);
  }

  gun(enemy = false) {
    if (!this.ok || this.muted) return;
    this._noise(0.07, enemy ? 0.10 : 0.16, 'bandpass', 1700, 900, 1.2);
    const A = this.actx;
    const o = A.createOscillator(); o.type = 'square';
    o.frequency.setValueAtTime(enemy ? 130 : 170, A.currentTime);
    o.frequency.exponentialRampToValueAtTime(55, A.currentTime + 0.05);
    const g = A.createGain();
    g.gain.setValueAtTime(enemy ? 0.05 : 0.09, A.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, A.currentTime + 0.06);
    o.connect(g); g.connect(this.master);
    o.start(); o.stop(A.currentTime + 0.08);
  }

  missile(near = false) {
    if (!this.ok || this.muted) return;
    this._noise(1.1, near ? 0.3 : 0.18, 'lowpass', 2600, 220);
    const A = this.actx;
    const o = A.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(340, A.currentTime);
    o.frequency.exponentialRampToValueAtTime(70, A.currentTime + 0.9);
    const g = A.createGain();
    g.gain.setValueAtTime(0.0001, A.currentTime);
    g.gain.exponentialRampToValueAtTime(near ? 0.14 : 0.08, A.currentTime + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, A.currentTime + 1.0);
    o.connect(g); g.connect(this.master);
    o.start(); o.stop(A.currentTime + 1.05);
  }

  explosion(dist = 0) {
    if (!this.ok || this.muted) return;
    const vol = Math.max(0.04, Math.min(0.7, 1 - dist / 4500)) * 0.8;
    this._noise(1.3, vol, 'lowpass', 2800, 90);
    const A = this.actx;
    const o = A.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(62, A.currentTime);
    o.frequency.exponentialRampToValueAtTime(30, A.currentTime + 0.7);
    const g = A.createGain();
    g.gain.setValueAtTime(vol * 0.9, A.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, A.currentTime + 0.8);
    o.connect(g); g.connect(this.master);
    o.start(); o.stop(A.currentTime + 0.85);
  }

  hit() { this._noise(0.18, 0.22, 'highpass', 700, 1400); }
  hitmark() { this._blip(2100, 0.045, 0.1); }
  flare() { this._noise(0.5, 0.2, 'bandpass', 500, 2400, 0.8); }
  ui() { this._blip(700, 0.06, 0.1); }
  wave() {
    this._blip(520, 0.12, 0.14);
    setTimeout(() => this._blip(760, 0.16, 0.14), 140);
  }

  setLock(s) { this.lockState = s; }
  setRwr(inbound, locking) {
    this.rwrActive = !!inbound;
    this.rwrFast = !inbound && !!locking;
    if (!inbound && !locking) this.rwrT = 0;
  }
  setLockProgress(p) { this._lockProg = p; }
}
