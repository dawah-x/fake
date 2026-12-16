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
    this._prevMach = 0;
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

      // ground rollout rumble (wheels on the runway)
      this.grndGain = ctxA.createGain(); this.grndGain.gain.value = 0;
      this.grndLP = ctxA.createBiquadFilter(); this.grndLP.type = 'lowpass'; this.grndLP.frequency.value = 170; this.grndLP.Q.value = 1.4;
      this.grndSrc = ctxA.createBufferSource(); this.grndSrc.buffer = this.noiseBuf; this.grndSrc.loop = true;
      this.grndSrc.connect(this.grndLP); this.grndLP.connect(this.grndGain); this.grndGain.connect(this.master);
      this.grndSrc.start();

      // continuous lock tone
      this.lockOsc = ctxA.createOscillator(); this.lockOsc.type = 'square'; this.lockOsc.frequency.value = 1150;
      this.lockGain = ctxA.createGain(); this.lockGain.gain.value = 0;
      this.lockOsc.connect(this.lockGain); this.lockGain.connect(this.master);
      this.lockOsc.start();

      // ambient combat pad: dark low drone (tension bed)
      this.padGain = ctxA.createGain(); this.padGain.gain.value = 0;
      this.padLP = ctxA.createBiquadFilter(); this.padLP.type = 'lowpass'; this.padLP.frequency.value = 240;
      this.pad1 = ctxA.createOscillator(); this.pad1.type = 'triangle'; this.pad1.frequency.value = 55;
      this.pad2 = ctxA.createOscillator(); this.pad2.type = 'triangle'; this.pad2.frequency.value = 82.5; this.pad2.detune.value = -7;
      this.pad1.connect(this.padLP); this.pad2.connect(this.padLP);
      this.padLP.connect(this.padGain); this.padGain.connect(this.master);
      this.pad1.start(); this.pad2.start();

      // stall horn / pull-up warning tone
      this.warnOsc = ctxA.createOscillator(); this.warnOsc.type = 'square'; this.warnOsc.frequency.value = 800;
      this.warnGain = ctxA.createGain(); this.warnGain.gain.value = 0;
      this.warnOsc.connect(this.warnGain); this.warnGain.connect(this.master);
      this.warnOsc.start();

      this.ok = true;
    } catch (err) { /* audio unavailable */ }
  }

  /* StereoPanner placed by world coords relative to the camera (null if unknown) */
  _spatial(x, y, z) {
    const cam = this._ctxRef && this._ctxRef.camera;
    if (!cam || typeof x !== 'number') return null;
    const dx = x - cam.position.x, dy = y - cam.position.y, dz = z - cam.position.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    const e = cam.matrixWorld.elements; // camera right = basis X
    const pan = Math.max(-1, Math.min(1, (dx * e[0] + dy * e[1] + dz * e[2]) / d));
    const p = this.actx.createStereoPanner();
    p.pan.value = pan;
    p.connect(this.master);
    return p;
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
    const eng = playing && P && !P.dead ? 0.09 + 0.13 * spd01 + (ab ? 0.1 : 0) : state === 'menu' ? 0.05 : 0;
    this.engGain.gain.setTargetAtTime(eng, A.currentTime, 0.15);
    this.engLP.frequency.setTargetAtTime(300 + spd01 * 950 + (ab ? 550 : 0), A.currentTime, 0.1);
    this.osc1.frequency.setTargetAtTime(52 + spd01 * 36 + (ab ? 22 : 0), A.currentTime, 0.12);
    this.osc2.frequency.setTargetAtTime(78 + spd01 * 55 + (ab ? 33 : 0), A.currentTime, 0.12);
    this.windGain.gain.setTargetAtTime(playing ? spd01 * spd01 * 0.14 : 0, A.currentTime, 0.2);

    // ground rollout rumble while rolling on the wheels
    let gr = 0;
    if (playing && P && !P.dead && P.fm && P.fm.onGround) gr = Math.min(0.14, P.speed / 480);
    this.grndGain.gain.setTargetAtTime(gr, A.currentTime, 0.1);

    // landing-gear warning horn: low + slow + gear up on approach power
    if (playing && P && !P.dead && !P.gearDown && P.fm) {
      const gw = this._ctxRef && this._ctxRef.world;
      const aglG = gw ? P.pos.y - Math.max(gw.height(P.pos.x, P.pos.z), 0) : 9999;
      const onApproach = P.throttle < 0.45 || P.fm.vel.y < -3;
      if (aglG < 300 && P.speed < 150 && P.speed > 25 && onApproach) {
        this._gearT = (this._gearT || 0) - dt;
        if (this._gearT <= 0) {
          this._gearT = 0.75;
          this._blip(720, 0.16, 0.09);
          setTimeout(() => this._blip(560, 0.16, 0.09), 190);
        }
      } else this._gearT = 0;
    }

    // G-strain breathing above 6.5 G (pilot grunts under load)
    if (playing && P && !P.dead && P.gLoad > 6.5) {
      this._gT = (this._gT || 0) - dt;
      if (this._gT <= 0) {
        this._gT = 1.15;
        this._noise(0.55, 0.12, 'bandpass', 480, 260, 1.6);
      }
    } else this._gT = 0.2;

    // tire screech under hard braking on the runway
    if (playing && P && !P.dead && P.fm && P.fm.onGround &&
        this._input && this._input.brake && P.speed > 35) {
      this._scT = (this._scT || 0) - dt;
      if (this._scT <= 0) {
        this._scT = 0.3;
        this._noise(0.32, 0.09, 'bandpass', 2300, 1700, 3.5);
      }
    } else this._scT = 0;

    // ambient combat pad (tension bed while bandits are in the sky)
    const engaged = playing && this._ctxRef && this._ctxRef.enemies && this._ctxRef.enemies.list.length > 0;
    this.padGain.gain.setTargetAtTime(engaged ? 0.03 : (playing ? 0.012 : 0.006), A.currentTime, 0.8);

    // stall horn / pull-up ground-warning
    let warnF = 0, warnV = 0;
    if (playing && P && !P.dead && P.fm) {
      if (P.stalled) { warnF = 760; warnV = 0.05; }
      else {
        const w = this._ctxRef && this._ctxRef.world;
        if (w) {
          const agl = P.pos.y - Math.max(w.height(P.pos.x, P.pos.z), 0);
          if (agl < 230 && P.fm.vel.y < -6) { warnF = 620; warnV = 0.06; }
        }
      }
    }
    this.warnGain.gain.setTargetAtTime(warnV, A.currentTime, 0.04);
    if (warnF) this.warnOsc.frequency.setTargetAtTime(warnF, A.currentTime, 0.05);

    // sonic boom when breaking the sound barrier
    if (P && !P.dead) {
      const m = P.mach;
      if (this._prevMach < 1 && m >= 1) {
        this._noise(0.5, 0.4, 'lowpass', 500, 70);
        this._blip(48, 0.35, 0.26);
      }
      this._prevMach = m;
    }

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

  _blip(freq, dur, vol, dest = null) {
    if (!this.ok || this.muted) return;
    const A = this.actx;
    const o = A.createOscillator(); o.type = 'square'; o.frequency.value = freq;
    const g = A.createGain();
    g.gain.setValueAtTime(0.0001, A.currentTime);
    g.gain.exponentialRampToValueAtTime(vol, A.currentTime + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, A.currentTime + dur);
    o.connect(g); g.connect(dest || this.master);
    o.start(); o.stop(A.currentTime + dur + 0.02);
  }

  _noise(dur, vol, type, f0, f1, q = 1, dest = null) {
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
    src.connect(flt); flt.connect(g); g.connect(dest || this.master);
    src.start(); src.stop(A.currentTime + dur + 0.05);
  }

  gun(enemy = false, x, y, z) {
    if (!this.ok || this.muted) return;
    const dest = (enemy && x !== undefined) ? this._spatial(x, y, z) : null;
    this._noise(0.07, enemy ? 0.10 : 0.16, 'bandpass', 1700, 900, 1.2, dest);
    const A = this.actx;
    const o = A.createOscillator(); o.type = 'square';
    o.frequency.setValueAtTime(enemy ? 130 : 170, A.currentTime);
    o.frequency.exponentialRampToValueAtTime(55, A.currentTime + 0.05);
    const g = A.createGain();
    g.gain.setValueAtTime(enemy ? 0.05 : 0.09, A.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, A.currentTime + 0.06);
    o.connect(g); g.connect(dest || this.master);
    o.start(); o.stop(A.currentTime + 0.08);
    if (dest) setTimeout(() => { try { dest.disconnect(); } catch { /* ok */ } }, 300);
  }

  missile(near = false, x, y, z) {
    if (!this.ok || this.muted) return;
    const dest = (x !== undefined) ? this._spatial(x, y, z) : null;
    this._noise(1.1, near ? 0.3 : 0.18, 'lowpass', 2600, 220, 1, dest);
    const A = this.actx;
    const o = A.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(340, A.currentTime);
    o.frequency.exponentialRampToValueAtTime(70, A.currentTime + 0.9);
    const g = A.createGain();
    g.gain.setValueAtTime(0.0001, A.currentTime);
    g.gain.exponentialRampToValueAtTime(near ? 0.14 : 0.08, A.currentTime + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, A.currentTime + 1.0);
    o.connect(g); g.connect(dest || this.master);
    o.start(); o.stop(A.currentTime + 1.05);
    if (dest) setTimeout(() => { try { dest.disconnect(); } catch { /* ok */ } }, 1400);
  }

  /* accepts either explosion(distance) or explosion(x, y, z) */
  explosion(a = 0, b, c) {
    if (!this.ok || this.muted) return;
    let dist = a, dest = null;
    if (b !== undefined && c !== undefined && this._ctxRef && this._ctxRef.camera) {
      const cam = this._ctxRef.camera;
      dist = Math.hypot(a - cam.position.x, b - cam.position.y, c - cam.position.z);
      dest = this._spatial(a, b, c);
    }
    const vol = Math.max(0.04, Math.min(0.7, 1 - dist / 4500)) * 0.8;
    this._noise(1.3, vol, 'lowpass', 2800, 90, 1, dest);
    const A = this.actx;
    const o = A.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(62, A.currentTime);
    o.frequency.exponentialRampToValueAtTime(30, A.currentTime + 0.7);
    const g = A.createGain();
    g.gain.setValueAtTime(vol * 0.9, A.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, A.currentTime + 0.8);
    o.connect(g); g.connect(dest || this.master);
    o.start(); o.stop(A.currentTime + 0.85);
    if (dest) setTimeout(() => { try { dest.disconnect(); } catch { /* ok */ } }, 1800);
  }

  /* radio chatter callout after a kill (text-independent squelch + syllables) */
  say(_text) {
    if (!this.ok || this.muted) return;
    const A = this.actx;
    this._noise(0.05, 0.12, 'bandpass', 2400, 1500, 2);
    const n = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const t0 = 0.07 + i * (0.09 + Math.random() * 0.05);
      setTimeout(() => {
        if (!this.ok || this.muted) return;
        const src = A.createBufferSource(); src.buffer = this.noiseBuf;
        src.playbackRate.value = 0.9 + Math.random() * 0.5;
        const flt = A.createBiquadFilter(); flt.type = 'bandpass'; flt.Q.value = 3.2;
        flt.frequency.value = 700 + Math.random() * 900;
        const g = A.createGain();
        g.gain.setValueAtTime(0.0001, A.currentTime);
        g.gain.exponentialRampToValueAtTime(0.09, A.currentTime + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, A.currentTime + 0.08);
        src.connect(flt); flt.connect(g); g.connect(this.master);
        src.start(); src.stop(A.currentTime + 0.1);
      }, t0 * 1000);
    }
    setTimeout(() => this._noise(0.04, 0.1, 'bandpass', 1800, 2600, 2), (0.12 + n * 0.13) * 1000);
  }

  hit() { this._noise(0.18, 0.22, 'highpass', 700, 1400); }
  hitmark() { this._blip(2100, 0.045, 0.1); }
  flare() { this._noise(0.5, 0.2, 'bandpass', 500, 2400, 0.8); }
  /* landing gear actuator: hydraulic whine + end clunk */
  gearMotor() {
    this._noise(0.55, 0.09, 'bandpass', 520, 300, 2.4);
    setTimeout(() => { this._noise(0.09, 0.16, 'lowpass', 420, 180, 1); this._blip(160, 0.06, 0.1); }, 540);
  }
  /* touchdown: tire chirp + airframe thump */
  tireThump() {
    this._noise(0.14, 0.3, 'bandpass', 1900, 700, 1.2);
    this._noise(0.22, 0.34, 'lowpass', 260, 80, 1);
    this._blip(64, 0.1, 0.22);
  }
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
