// All sound is synthesised live with Web Audio: no audio files to licence or download.
// Style rule: lively crowd, soft kicks, real whistle; no chimes, beeps, ticks or harsh booms.

export class Sound {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.excite = 0.15;
    this.targetExcite = 0.15;
    this.chantTimer = 6;
    this.volume = 1;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9 * this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    this.master.connect(comp);
    comp.connect(ctx.destination);

    this.noise = this._noiseBuffer(3);
    this.pink = this._pinkBuffer(4);
    this._startCrowdBed();
  }

  setMuted(m) {
    this.enabled = !m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9 * this.volume, this.ctx.currentTime, 0.05);
  }

  setVolume(v) {
    this.volume = v;
    if (this.master && this.enabled) this.master.gain.setTargetAtTime(0.9 * v, this.ctx.currentTime, 0.05);
  }

  _noiseBuffer(sec) {
    const ctx = this.ctx;
    const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  _pinkBuffer(sec) {
    const ctx = this.ctx;
    const b = ctx.createBuffer(2, ctx.sampleRate * sec, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
    }
    return b;
  }

  _startCrowdBed() {
    const ctx = this.ctx;
    // low murmur
    const src = ctx.createBufferSource();
    src.buffer = this.pink;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 700;
    this.bedGain = ctx.createGain();
    this.bedGain.gain.value = 0.25;
    src.connect(lp).connect(this.bedGain).connect(this.master);
    src.start();
    // "voice" layer: formant filtered noise, opens up with excitement
    const src2 = ctx.createBufferSource();
    src2.buffer = this.pink;
    src2.loop = true;
    src2.playbackRate.value = 0.93;
    this.voiceGain = ctx.createGain();
    this.voiceGain.gain.value = 0.05;
    const merge = ctx.createGain();
    this.formants = [650, 1100, 2400].map((f, i) => {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f;
      bp.Q.value = 2.2;
      const g = ctx.createGain();
      g.gain.value = [1, 0.6, 0.25][i];
      src2.connect(bp).connect(g).connect(merge);
      return bp;
    });
    merge.connect(this.voiceGain).connect(this.master);
    src2.start();
    this.bedFilter = lp;
  }

  // Crowd energy 0..1. Called every frame.
  update(dt, excite) {
    if (!this.ctx) return;
    this.targetExcite = excite;
    this.excite += (this.targetExcite - this.excite) * Math.min(1, dt * 2.5);
    const t = this.ctx.currentTime;
    const e = this.excite;
    this.bedGain.gain.setTargetAtTime(0.22 + e * 0.25, t, 0.1);
    this.voiceGain.gain.setTargetAtTime(0.04 + e * e * 0.55, t, 0.1);
    this.bedFilter.frequency.setTargetAtTime(600 + e * 900, t, 0.2);
    this.formants[0].frequency.setTargetAtTime(600 + e * 150, t, 0.3);
    this.chantTimer -= dt;
    if (this.chantTimer <= 0) {
      this.chant();
      this.chantTimer = 14 + Math.random() * 16;
    }
  }

  _env(g, t, a, peak, dec) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }

  kick(power = 0.5) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    // soft thump
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(150 + power * 40, t);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.09);
    const g = ctx.createGain();
    this._env(g, t, 0.003, 0.35 + power * 0.35, 0.12);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.2);
    // leather slap
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 700 + power * 500;
    f.Q.value = 0.8;
    const ng = ctx.createGain();
    this._env(ng, t, 0.006, 0.12 + power * 0.26, 0.07);
    n.connect(f).connect(ng).connect(this.master);
    n.start(t, Math.random());
    n.stop(t + 0.12);
  }

  // A ball landing on grass: a soft, low thud. Small settling bounces make no sound,
  // and bounces never repeat faster than a few a second, so it can't turn into ticking.
  bounce(power = 0.3) {
    if (!this.ctx || power < 0.3) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (this.lastBounce && t - this.lastBounce < 0.22) return;
    this.lastBounce = t;
    const n = ctx.createBufferSource();
    n.buffer = this.pink;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.32 * Math.min(1, power), t + 0.012);
    g.gain.setTargetAtTime(0.0001, t + 0.02, 0.045);
    n.connect(lp).connect(g).connect(this.master);
    n.start(t, Math.random() * 2);
    n.stop(t + 0.3);
  }

  post(power = 0.6) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    // dull, short "thunk" of an aluminium post (no ringing)
    for (const [f, a] of [[240, 0.5], [517, 0.25], [893, 0.12]]) {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      const g = ctx.createGain();
      this._env(g, t, 0.002, a * power, 0.16);
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + 0.25);
    }
    this.crowdSwell(0.7, 1.6);
  }

  net(power = 0.6) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.7;
    f.frequency.setValueAtTime(3000, t);
    f.frequency.exponentialRampToValueAtTime(900, t + 0.35);
    const g = ctx.createGain();
    this._env(g, t, 0.01, 0.32 * power, 0.35);
    n.connect(f).connect(g).connect(this.master);
    n.start(t, Math.random());
    n.stop(t + 0.5);
  }

  // Referee whistle: two close tones with the pea's rattle.
  whistle(kind = 'short') {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const blasts = kind === 'end' ? [[0, 0.35], [0.5, 0.35], [1.0, 1.0]] : kind === 'long' ? [[0, 0.9]] : [[0, 0.32]];
    for (const [off, len] of blasts) {
      const t = ctx.currentTime + off;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.09, t + 0.02);
      g.gain.setValueAtTime(0.09, t + len - 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      const trem = ctx.createGain();
      trem.gain.value = 0.6;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 28;
      const lg = ctx.createGain();
      lg.gain.value = 0.4;
      lfo.connect(lg).connect(trem.gain);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 4200;
      for (const f of [2750, 2890]) {
        const o = ctx.createOscillator();
        o.frequency.value = f;
        o.connect(trem);
        o.start(t);
        o.stop(t + len + 0.05);
      }
      trem.connect(lp).connect(g).connect(this.master);
      lfo.start(t);
      lfo.stop(t + len + 0.05);
    }
  }

  // Crowd "oooh" / roar swell.
  crowdSwell(amount = 0.6, dur = 2) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.pink;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5 * amount, t + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const merge = ctx.createGain();
    for (const [f, a] of [[520, 1], [900, 0.7], [2300, 0.2]]) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(f * 0.85, t);
      bp.frequency.linearRampToValueAtTime(f, t + dur * 0.3);
      bp.Q.value = 2.5;
      const fg = ctx.createGain();
      fg.gain.value = a;
      src.connect(bp).connect(fg).connect(merge);
    }
    merge.connect(g).connect(this.master);
    src.start(t, Math.random() * 2);
    src.stop(t + dur + 0.1);
  }

  goalRoar() {
    if (!this.ctx) return;
    this.crowdSwell(1.6, 6.5);
    const ctx = this.ctx;
    const t = ctx.currentTime;
    // broad roar body
    const src = ctx.createBufferSource();
    src.buffer = this.pink;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(800, t);
    lp.frequency.linearRampToValueAtTime(3200, t + 0.6);
    lp.frequency.linearRampToValueAtTime(1400, t + 6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1.1, t + 0.35);
    g.gain.exponentialRampToValueAtTime(0.4, t + 3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 7);
    src.connect(lp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 7.2);
    setTimeout(() => this.chant(true), 2600);
  }

  // The crowd sings: a few long "oh" syllables rising and falling. Soft attacks only,
  // so it never sounds like ticking or clapping.
  chant(big = false) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.05;
    const notes = big ? [0, 0, 3, 5, 3, 0] : [0, 3, 0, 5];
    const len = 0.62;
    const vol = big ? 0.2 : 0.11;
    notes.forEach((semi, i) => {
      const t = t0 + i * len;
      const src = ctx.createBufferSource();
      src.buffer = this.pink;
      src.playbackRate.value = Math.pow(2, semi / 12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.16);
      g.gain.setTargetAtTime(0.0001, t + len * 0.75, 0.12);
      // two vowel formants make many voices singing "oh"
      for (const [f, q, a] of [[480 * Math.pow(2, semi / 12), 5, 1], [860, 4, 0.55]]) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = f;
        bp.Q.value = q;
        const fg = ctx.createGain();
        fg.gain.value = a;
        src.connect(bp).connect(fg).connect(g);
      }
      g.connect(this.master);
      src.start(t, Math.random() * 2);
      src.stop(t + len + 0.6);
    });
  }

  whoosh(power = 0.5) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(400, t);
    f.frequency.exponentialRampToValueAtTime(2200, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12 * power, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    n.connect(f).connect(g).connect(this.master);
    n.start(t, Math.random());
    n.stop(t + 0.4);
  }
}
