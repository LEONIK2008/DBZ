class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private chargeOsc: OscillatorNode | null = null;
  private chargeOsc2: OscillatorNode | null = null;
  private chargeFilter: BiquadFilterNode | null = null;
  private chargeGain: GainNode | null = null;
  private chargeNoiseGain: GainNode | null = null;
  private chargeNoiseFilter: BiquadFilterNode | null = null;
  private flightNoiseGain: GainNode | null = null;
  private flightNoiseFilter: BiquadFilterNode | null = null;
  private flightShearGain: GainNode | null = null;
  private flightShearFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private driveCurve: Float32Array<ArrayBuffer> | null = null;
  private muted = false;
  private sfxVolume = 0.72;
  private ambientVolume = 0.34;
  private initialized = false;
  private lastZapTime = 0;
  private beamLoopGain: GainNode | null = null;
  private beamLoopOsc: OscillatorNode | null = null;
  private beamLoopFilter: BiquadFilterNode | null = null;

  private makeDriveCurve(amount: number): Float32Array<ArrayBuffer> {
    const n = 256;
    const curve = new Float32Array(new ArrayBuffer(n * 4));
    const k = amount;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  public unlock() {
    if (this.initialized) {
      if (this.ctx?.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    if (typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.driveCurve = this.makeDriveCurve(18);

      // Gentle master limiter via DynamicsCompressor so explosive anime SFX never clip
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 14;
      comp.ratio.value = 6;
      comp.attack.value = 0.004;
      comp.release.value = 0.14;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 1;
      this.masterGain.connect(comp);
      comp.connect(this.ctx.destination);

      // Shared white noise buffer (2 seconds)
      const length = this.ctx.sampleRate * 2;
      this.noiseBuffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      // Ambient wind loop
      const wind = this.ctx.createBufferSource();
      wind.buffer = this.noiseBuffer;
      wind.loop = true;
      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 320;
      this.windFilter.Q.value = 0.7;
      this.ambientGain = this.ctx.createGain();
      this.ambientGain.gain.value = this.ambientVolume * 0.13;
      wind.connect(this.windFilter);
      this.windFilter.connect(this.ambientGain);
      this.ambientGain.connect(this.masterGain);
      wind.start();

      // Clean open-sky dual-layer wind rush (no car-like engine oscillator hum)
      const flightNoise = this.ctx.createBufferSource();
      flightNoise.buffer = this.noiseBuffer;
      flightNoise.loop = true;
      this.flightNoiseFilter = this.ctx.createBiquadFilter();
      this.flightNoiseFilter.type = 'bandpass';
      this.flightNoiseFilter.frequency.value = 380;
      this.flightNoiseFilter.Q.value = 0.6;
      this.flightNoiseGain = this.ctx.createGain();
      this.flightNoiseGain.gain.value = 0;
      flightNoise.connect(this.flightNoiseFilter);
      this.flightNoiseFilter.connect(this.flightNoiseGain);
      this.flightNoiseGain.connect(this.masterGain);
      flightNoise.start();

      // Gentle high-altitude breeze layer
      const flightShear = this.ctx.createBufferSource();
      flightShear.buffer = this.noiseBuffer;
      flightShear.loop = true;
      this.flightShearFilter = this.ctx.createBiquadFilter();
      this.flightShearFilter.type = 'bandpass';
      this.flightShearFilter.frequency.value = 880;
      this.flightShearFilter.Q.value = 0.85;
      this.flightShearGain = this.ctx.createGain();
      this.flightShearGain.gain.value = 0;
      flightShear.connect(this.flightShearFilter);
      this.flightShearFilter.connect(this.flightShearGain);
      this.flightShearGain.connect(this.masterGain);
      flightShear.start();

      // Continuous anime Ki charge bed: dual detuned roaring saws + rushing aura wind
      this.chargeOsc = this.ctx.createOscillator();
      this.chargeOsc.type = 'sawtooth';
      this.chargeOsc.frequency.value = 110;
      this.chargeOsc2 = this.ctx.createOscillator();
      this.chargeOsc2.type = 'sawtooth';
      this.chargeOsc2.frequency.value = 165.4;
      this.chargeFilter = this.ctx.createBiquadFilter();
      this.chargeFilter.type = 'lowpass';
      this.chargeFilter.frequency.value = 620;
      this.chargeFilter.Q.value = 4.2;
      this.chargeGain = this.ctx.createGain();
      this.chargeGain.gain.value = 0;
      this.chargeOsc.connect(this.chargeFilter);
      this.chargeOsc2.connect(this.chargeFilter);
      this.chargeFilter.connect(this.chargeGain);
      this.chargeGain.connect(this.masterGain);
      this.chargeOsc.start();
      this.chargeOsc2.start();

      const chargeNoise = this.ctx.createBufferSource();
      chargeNoise.buffer = this.noiseBuffer;
      chargeNoise.loop = true;
      this.chargeNoiseFilter = this.ctx.createBiquadFilter();
      this.chargeNoiseFilter.type = 'bandpass';
      this.chargeNoiseFilter.frequency.value = 920;
      this.chargeNoiseFilter.Q.value = 1.4;
      this.chargeNoiseGain = this.ctx.createGain();
      this.chargeNoiseGain.gain.value = 0;
      chargeNoise.connect(this.chargeNoiseFilter);
      this.chargeNoiseFilter.connect(this.chargeNoiseGain);
      this.chargeNoiseGain.connect(this.masterGain);
      chargeNoise.start();

      // Continuous beam plasma roar bed (smooth low-pass filtered harmonic hum)
      this.beamLoopOsc = this.ctx.createOscillator();
      this.beamLoopOsc.type = 'sawtooth';
      this.beamLoopOsc.frequency.value = 148;
      this.beamLoopFilter = this.ctx.createBiquadFilter();
      this.beamLoopFilter.type = 'lowpass';
      this.beamLoopFilter.frequency.value = 900;
      this.beamLoopFilter.Q.value = 2.1;
      this.beamLoopGain = this.ctx.createGain();
      this.beamLoopGain.gain.value = 0;
      this.beamLoopOsc.connect(this.beamLoopFilter);
      this.beamLoopFilter.connect(this.beamLoopGain);
      this.beamLoopGain.connect(this.masterGain);
      this.beamLoopOsc.start();

      this.initialized = true;
    } catch {
      // Ignore if AudioContext blocked
    }
  }

  public setMuted(m: boolean) {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.04);
    }
  }

  public setVolumes(sfx: number, ambient: number) {
    this.sfxVolume = Math.max(0, Math.min(1, sfx));
    this.ambientVolume = Math.max(0, Math.min(1, ambient));
    if (this.ambientGain && this.ctx) {
      this.ambientGain.gain.setTargetAtTime(this.ambientVolume * 0.13, this.ctx.currentTime, 0.1);
    }
  }

  public updateContinuous(
    speedRatio: number,
    flying: boolean,
    charging: boolean,
    weather: string,
    transformed = false,
    boosting = false
  ) {
    if (
      !this.ctx ||
      !this.flightNoiseGain ||
      !this.flightNoiseFilter ||
      !this.flightShearGain ||
      !this.flightShearFilter ||
      !this.chargeGain ||
      !this.chargeOsc ||
      !this.chargeOsc2 ||
      !this.chargeFilter ||
      !this.chargeNoiseGain ||
      !this.chargeNoiseFilter ||
      !this.windFilter
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    const windFreq =
      weather === 'sandstorm' ? 680 : weather === 'snow' ? 460 : 280 + speedRatio * 680;
    this.windFilter.frequency.setTargetAtTime(windFreq, now, 0.15);

    const boostAdd = flying && boosting ? 1 : 0;

    // Clean dual-layer sky wind rush (zero engine/motor drone)
    const flightRush = flying
      ? Math.min(0.16, 0.022 + speedRatio * 0.095 + boostAdd * 0.042) * this.sfxVolume
      : speedRatio > 0.45
      ? (speedRatio - 0.45) * 0.06 * this.sfxVolume
      : 0;
    this.flightNoiseGain.gain.setTargetAtTime(flightRush, now, 0.08);
    this.flightNoiseFilter.frequency.setTargetAtTime(
      260 + speedRatio * 740 + boostAdd * 320,
      now,
      0.09
    );

    const shearGain = flying
      ? Math.min(0.085, 0.008 + speedRatio * 0.048 + boostAdd * 0.028) * this.sfxVolume
      : 0;
    this.flightShearGain.gain.setTargetAtTime(shearGain, now, 0.08);
    this.flightShearFilter.frequency.setTargetAtTime(
      680 + speedRatio * 820 + boostAdd * 350,
      now,
      0.09
    );

    const auraLevel = charging ? 1.0 : transformed ? 0.24 : 0;
    this.chargeGain.gain.setTargetAtTime(auraLevel * 0.095 * this.sfxVolume, now, 0.06);
    this.chargeNoiseGain.gain.setTargetAtTime(auraLevel * 0.115 * this.sfxVolume, now, 0.06);

    if (charging || transformed) {
      const wob = Math.sin(now * 24) * (charging ? 26 : 10) + Math.sin(now * 57) * 9;
      const baseFreq = charging ? 128 : 96;
      this.chargeOsc.frequency.setTargetAtTime(baseFreq + wob, now, 0.03);
      this.chargeOsc2.frequency.setTargetAtTime((baseFreq + wob) * 1.504, now, 0.03);
      this.chargeFilter.frequency.setTargetAtTime(charging ? 1150 + wob * 18 : 520, now, 0.05);
      this.chargeNoiseFilter.frequency.setTargetAtTime(
        charging ? 1050 + Math.sin(now * 19) * 320 : 640,
        now,
        0.05
      );

      // Subtle periodic lightning crackles during power charge or transformation
      const zapInterval = charging ? 0.22 : 0.72;
      if (!this.muted && now - this.lastZapTime > zapInterval + Math.random() * 0.24) {
        this.lastZapTime = now;
        this.playLightning(charging ? 0.55 : 0.26);
      }
    }
  }

  /** Crisp martial arts impact + sub-bass sonic boom on heavy blows */
  public playHit(heavy = false) {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Punch body sub-bass boom
    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = heavy ? 'sawtooth' : 'triangle';
    sub.frequency.setValueAtTime(heavy ? 195 : 260, now);
    sub.frequency.exponentialRampToValueAtTime(heavy ? 32 : 48, now + (heavy ? 0.28 : 0.11));
    subG.gain.setValueAtTime((heavy ? 0.34 : 0.21) * this.sfxVolume, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.31 : 0.13));

    if (heavy && this.driveCurve) {
      const shaper = this.ctx.createWaveShaper();
      shaper.curve = this.driveCurve;
      sub.connect(shaper);
      shaper.connect(subG);
    } else {
      sub.connect(subG);
    }
    subG.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + (heavy ? 0.33 : 0.15));

    // Anime shockwave slap transient
    if (heavy) {
      const shock = this.ctx.createOscillator();
      const sg = this.ctx.createGain();
      shock.type = 'sine';
      shock.frequency.setValueAtTime(520, now);
      shock.frequency.exponentialRampToValueAtTime(88, now + 0.14);
      sg.gain.setValueAtTime(0.18 * this.sfxVolume, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      shock.connect(sg);
      sg.connect(this.masterGain);
      shock.start(now);
      shock.stop(now + 0.18);
    }

    // Crisp martial arts snap/air-crack noise
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filt = this.ctx.createBiquadFilter();
      filt.type = heavy ? 'bandpass' : 'highpass';
      filt.frequency.setValueAtTime(heavy ? 1200 : 1850, now);
      if (heavy) filt.frequency.exponentialRampToValueAtTime(260, now + 0.22);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime((heavy ? 0.3 : 0.15) * this.sfxVolume, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.23 : 0.065));
      src.connect(filt);
      filt.connect(ng);
      ng.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.26);
    }
  }

  /** Tight martial arts air-slice whoosh */
  public playSwing(heavy = false) {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.Q.value = 1.6;
    filt.frequency.setValueAtTime(heavy ? 680 : 1200, now);
    filt.frequency.exponentialRampToValueAtTime(heavy ? 180 : 280, now + (heavy ? 0.18 : 0.11));
    const g = this.ctx.createGain();
    g.gain.setValueAtTime((heavy ? 0.14 : 0.095) * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.19 : 0.12));
    src.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.21);
  }

  /** Iconic rapid-fire anime Ki blast "pew-pew" volley */
  public playKiBlast() {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    const startF = 1120 + Math.random() * 190;
    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.16);

    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(startF * 1.1, now);
    filt.frequency.exponentialRampToValueAtTime(420, now + 0.17);
    filt.Q.value = 2.0;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.2 * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    osc.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);

    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const nf = this.ctx.createBiquadFilter();
      nf.type = 'highpass';
      nf.frequency.value = 1600;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.11 * this.sfxVolume, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      n.connect(nf);
      nf.connect(ng);
      ng.connect(this.masterGain);
      n.start(now);
      n.stop(now + 0.09);
    }
  }

  /** Signature rising energy beam charge chime + roaring plasma blast */
  public playBeam(isUltimate = false) {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const dur = isUltimate ? 1.25 : 0.78;

    // Brief unmistakable rising anime whine right before the blast
    const chime = this.ctx.createOscillator();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(isUltimate ? 480 : 620, now);
    chime.frequency.exponentialRampToValueAtTime(isUltimate ? 1960 : 1640, now + 0.11);
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.001, now);
    cg.gain.linearRampToValueAtTime(0.16 * this.sfxVolume, now + 0.05);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    chime.connect(cg);
    cg.connect(this.masterGain);
    chime.start(now);
    chime.stop(now + 0.22);

    // Blazing twin-oscillator energy beam core roar
    const freqs = isUltimate ? [110, 165, 332] : [165, 248];
    freqs.forEach((f, idx) => {
      const osc = this.ctx!.createOscillator();
      osc.type = idx === 0 ? 'sawtooth' : 'square';
      osc.frequency.setValueAtTime(f * 2.1, now + 0.06);
      osc.frequency.exponentialRampToValueAtTime(f * 0.72, now + dur);

      const filt = this.ctx!.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(isUltimate ? 3200 : 2400, now + 0.06);
      filt.frequency.exponentialRampToValueAtTime(340, now + dur);

      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.001, now + 0.05);
      g.gain.linearRampToValueAtTime((isUltimate ? 0.15 : 0.12) * this.sfxVolume, now + 0.11);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur + 0.05);

      osc.connect(filt);
      filt.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + 0.05);
      osc.stop(now + dur + 0.08);
    });

    // Roaring plasma fire noise
    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const nf = this.ctx.createBiquadFilter();
      nf.type = 'bandpass';
      nf.Q.value = 0.8;
      nf.frequency.setValueAtTime(isUltimate ? 1600 : 1200, now + 0.06);
      nf.frequency.exponentialRampToValueAtTime(220, now + dur + 0.12);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, now + 0.05);
      ng.gain.linearRampToValueAtTime((isUltimate ? 0.34 : 0.24) * this.sfxVolume, now + 0.11);
      ng.gain.exponentialRampToValueAtTime(0.001, now + dur + 0.16);
      n.connect(nf);
      nf.connect(ng);
      ng.connect(this.masterGain);
      n.start(now + 0.05);
      n.stop(now + dur + 0.2);
    }

    // Sub-bass pressure wave drop
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(isUltimate ? 120 : 140, now + 0.06);
    sub.frequency.exponentialRampToValueAtTime(30, now + dur * 0.85);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime((isUltimate ? 0.3 : 0.2) * this.sfxVolume, now + 0.06);
    subG.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.9);
    sub.connect(subG);
    subG.connect(this.masterGain);
    sub.start(now + 0.06);
    sub.stop(now + dur);
  }

  /** Deep seismic anime detonation / KO explosion */
  public playExplosion(scale = 1.0) {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const dur = 0.55 + 0.32 * Math.min(1.6, scale);

    // Sub-bass shockwave
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + dur * 0.85);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(Math.min(0.42, 0.3 * scale) * this.sfxVolume, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.9);
    sub.connect(sg);
    sg.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + dur);

    // Roaring fire debris noise
    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const nf = this.ctx.createBiquadFilter();
      nf.type = 'lowpass';
      nf.frequency.setValueAtTime(2100, now);
      nf.frequency.exponentialRampToValueAtTime(160, now + dur);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(Math.min(0.38, 0.28 * scale) * this.sfxVolume, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + dur);
      n.connect(nf);
      nf.connect(ng);
      ng.connect(this.masterGain);
      n.start(now);
      n.stop(now + dur + 0.05);
    }

    this.playLightning(0.5 * Math.min(1.2, scale));
  }

  /** Iconic Z-Vanish / Instant Transmission teleport snap */
  public playTeleport() {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Signature sharp double pitch-snap chirp
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1850, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.055);
    osc.frequency.exponentialRampToValueAtTime(2420, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.16);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.2 * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.19);

    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const nf = this.ctx.createBiquadFilter();
      nf.type = 'bandpass';
      nf.frequency.setValueAtTime(2600, now);
      nf.frequency.exponentialRampToValueAtTime(320, now + 0.11);
      nf.Q.value = 1.8;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.18 * this.sfxVolume, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      n.connect(nf);
      nf.connect(ng);
      ng.connect(this.masterGain);
      n.start(now);
      n.stop(now + 0.13);
    }
  }

  /** Dramatic aura ignition + ascending golden harmony + crackling lightning */
  public playTransform() {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Bass pressure drop
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(140, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.65);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.32 * this.sfxVolume, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    sub.connect(sg);
    sg.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.75);

    // Soaring anime harmonic power-up sweep
    [130.8, 196.0, 261.6, 392.0, 523.25].forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      osc.type = idx % 2 === 0 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq * 0.7, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 2.02, now + 0.65);
      const filt = this.ctx!.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(600, now);
      filt.frequency.exponentialRampToValueAtTime(3400, now + 0.55);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.095 * this.sfxVolume, now + 0.16);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.05);
      osc.connect(filt);
      filt.connect(g);
      g.connect(this.masterGain!);
      osc.start(now);
      osc.stop(now + 1.1);
    });

    // Blazing wind burst
    this.playPowerAuraBurst(1.0);
    // Double electric crackle
    this.playLightning(0.75);
    window.setTimeout(() => {
      this.playLightning(0.55);
    }, 180);
  }

  /** Blazing aura wind flare when bursting energy or taking flight */
  public playPowerAuraBurst(intensity = 0.8) {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const nf = this.ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.Q.value = 0.9;
    nf.frequency.setValueAtTime(220, now);
    nf.frequency.exponentialRampToValueAtTime(1600, now + 0.12);
    nf.frequency.exponentialRampToValueAtTime(260, now + 0.62);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.linearRampToValueAtTime(0.24 * intensity * this.sfxVolume, now + 0.08);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    n.connect(nf);
    nf.connect(ng);
    ng.connect(this.masterGain);
    n.start(now);
    n.stop(now + 0.7);
  }

  /** Sharp branching electric arc crackle */
  public playLightning(intensity = 0.6) {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    const base = 1400 + Math.random() * 1400;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.setValueAtTime(base * 0.45, now + 0.02);
    osc.frequency.setValueAtTime(base * 1.4, now + 0.04);
    osc.frequency.exponentialRampToValueAtTime(260, now + 0.085);
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.value = 1100;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.095 * intensity * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  /** Clean airy sonic pulse + wind burst when boost flight kicks in */
  public playBoostStart() {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Smooth sub-sine air-break pop (no harsh sawtooth buzz)
    const pop = this.ctx.createOscillator();
    const pg = this.ctx.createGain();
    pop.type = 'sine';
    pop.frequency.setValueAtTime(140, now);
    pop.frequency.exponentialRampToValueAtTime(48, now + 0.18);
    pg.gain.setValueAtTime(0.18 * this.sfxVolume, now);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    pop.connect(pg);
    pg.connect(this.masterGain);
    pop.start(now);
    pop.stop(now + 0.22);

    // Crisp sweeping wind whoosh flare
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.Q.value = 0.85;
    filt.frequency.setValueAtTime(320, now);
    filt.frequency.exponentialRampToValueAtTime(1750, now + 0.11);
    filt.frequency.exponentialRampToValueAtTime(420, now + 0.38);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.2 * this.sfxVolume, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.42);
  }

  /** Sonic air-rush dash */
  public playDash() {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.Q.value = 1.2;
    filt.frequency.setValueAtTime(1650, now);
    filt.frequency.exponentialRampToValueAtTime(280, now + 0.22);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.18 * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.26);
  }

  /** Energy guard clang when blocking attacks */
  public playBlock() {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [620, 930].forEach((f) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.68, now + 0.16);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.14 * this.sfxVolume, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now);
      osc.stop(now + 0.2);
    });
  }

  /** Scouter-style target lock double beep */
  public playLockOn() {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [1320, 1760].forEach((f, i) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'square';
      osc.frequency.value = f;
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.055 * this.sfxVolume, now + i * 0.045);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.045 + 0.04);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + i * 0.045);
      osc.stop(now + i * 0.045 + 0.048);
    });
  }

  /** Ground landing impact thud + dust crunch */
  public playLand(intensity = 0.7) {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.18);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(Math.min(0.26, 0.18 * intensity) * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.22);

    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const nf = this.ctx.createBiquadFilter();
      nf.type = 'lowpass';
      nf.frequency.value = 420;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(Math.min(0.16, 0.11 * intensity) * this.sfxVolume, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      n.connect(nf);
      nf.connect(ng);
      ng.connect(this.masterGain);
      n.start(now);
      n.stop(now + 0.14);
    }
  }

  /** Clean harmonic reward / heal chime */
  public playChime() {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.001, now + i * 0.045);
      g.gain.linearRampToValueAtTime(0.1 * this.sfxVolume, now + i * 0.045 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.045 + 0.3);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + i * 0.045);
      osc.stop(now + i * 0.045 + 0.32);
    });
  }

  public playUiClick() {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(490, now + 0.045);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.05 * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playFootstep() {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 340 + Math.random() * 140;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.045 * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.065);
  }

  public setContinuousBeam(active: boolean, intensity = 1.0) {
    if (!this.ctx || !this.beamLoopGain || !this.beamLoopOsc || !this.beamLoopFilter) return;
    const now = this.ctx.currentTime;
    const target = active && !this.muted ? 0.14 * this.sfxVolume * Math.max(0.4, Math.min(1.5, intensity)) : 0;
    this.beamLoopGain.gain.setTargetAtTime(target, now, active ? 0.06 : 0.12);
    if (active) {
      this.beamLoopOsc.frequency.setTargetAtTime(142 + Math.sin(now * 28) * 14 + intensity * 24, now, 0.04);
      this.beamLoopFilter.frequency.setTargetAtTime(760 + intensity * 620, now, 0.05);
    }
  }

  public playFootstepSurface(surface: 'grass' | 'mud' | 'dirt' | 'sand' | 'rock' | 'water') {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    if (surface === 'mud') {
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(280 + Math.random() * 90, now);
      filt.Q.value = 2.4;
      g.gain.setValueAtTime(0.09 * this.sfxVolume, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    } else if (surface === 'water') {
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(1100 + Math.random() * 450, now);
      filt.Q.value = 1.2;
      g.gain.setValueAtTime(0.08 * this.sfxVolume, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    } else if (surface === 'rock') {
      filt.type = 'highpass';
      filt.frequency.value = 820 + Math.random() * 220;
      g.gain.setValueAtTime(0.065 * this.sfxVolume, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    } else if (surface === 'sand') {
      filt.type = 'bandpass';
      filt.frequency.value = 650 + Math.random() * 180;
      filt.Q.value = 0.8;
      g.gain.setValueAtTime(0.06 * this.sfxVolume, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    } else if (surface === 'dirt') {
      filt.type = 'lowpass';
      filt.frequency.value = 460 + Math.random() * 140;
      g.gain.setValueAtTime(0.055 * this.sfxVolume, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    } else {
      filt.type = 'lowpass';
      filt.frequency.value = 340 + Math.random() * 130;
      g.gain.setValueAtTime(0.042 * this.sfxVolume, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    }

    src.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.12);
  }

  public playGroundRush(surface: 'grass' | 'mud' | 'dirt' | 'sand' | 'rock' | 'water') {
    this.playDash();
    this.playFootstepSurface(surface);
  }

  public playInstinctVision() {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [392, 587.3, 880, 1174.7].forEach((f, idx) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f * 0.92, now + idx * 0.055);
      osc.frequency.exponentialRampToValueAtTime(f * 1.06, now + idx * 0.055 + 0.34);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.001, now + idx * 0.055);
      g.gain.linearRampToValueAtTime(0.09 * this.sfxVolume, now + idx * 0.055 + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.055 + 0.45);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + idx * 0.055);
      osc.stop(now + idx * 0.055 + 0.48);
    });
  }

  public playDestructibleBreak(kind: 'boulder' | 'tree' | 'mountain_section' | 'ruin_prop' | 'crate' | 'metal_prop') {
    if (kind === 'mountain_section') {
      this.playExplosion(1.3);
      return;
    }
    this.playHit(true);
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    if (kind === 'tree') {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.36);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.16 * this.sfxVolume, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.4);
    } else if (kind === 'metal_prop') {
      [540, 810, 1260].forEach((freq, i) => {
        const osc = this.ctx!.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + 0.32 + i * 0.08);
        const g = this.ctx!.createGain();
        g.gain.setValueAtTime((0.12 / (i + 1)) * this.sfxVolume, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.34 + i * 0.08);
        osc.connect(g);
        g.connect(this.masterGain!);
        osc.start(now);
        osc.stop(now + 0.36 + i * 0.08);
      });
    }
  }

  public playMaterialImpact(material: 'rock' | 'soil' | 'mud' | 'grass' | 'wood' | 'water' | 'metal', intensity = 1.0) {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const vol = Math.min(1.0, Math.max(0.25, intensity)) * this.sfxVolume;
    const now = this.ctx.currentTime;
    if (material === 'metal') {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(620 + Math.random() * 160, now);
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.19);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.14 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.22);
    } else if (material === 'water') {
      this.playFootstepSurface('water');
    } else if (material === 'mud') {
      this.playFootstepSurface('mud');
    } else if (material === 'rock') {
      this.playHit(intensity >= 0.85);
    } else if (material === 'wood') {
      const osc = this.ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(165, now);
      osc.frequency.exponentialRampToValueAtTime(68, now + 0.14);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.09 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.18);
    } else if (material === 'grass') {
      this.playFootstepSurface('grass');
    } else {
      this.playFootstepSurface('dirt');
    }
  }

  public playComboHit(stage: number) {
    this.playHit(stage >= 4);
    if (!this.ctx || !this.masterGain || this.muted || stage < 3) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const base = 320 + stage * 85;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.45, now + 0.09);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.075 * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playThunder(intensity = 0.7) {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const vol = Math.max(0.15, Math.min(1, intensity)) * this.sfxVolume;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(520, now);
    filt.frequency.exponentialRampToValueAtTime(75, now + 1.4);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32 * vol, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.65);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 1.75);
  }

  /** Colossal sub-bass + resonant guttural dragon roar for Shenron entry and attacks */
  public playDragonRoar(intensity = 1.0) {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const vol = Math.max(0.2, Math.min(1.2, intensity)) * this.sfxVolume;

    const sub = this.ctx.createOscillator();
    sub.type = 'sawtooth';
    sub.frequency.setValueAtTime(108, now);
    sub.frequency.exponentialRampToValueAtTime(64, now + 0.55);
    sub.frequency.exponentialRampToValueAtTime(38, now + 2.1);

    const sub2 = this.ctx.createOscillator();
    sub2.type = 'triangle';
    sub2.frequency.setValueAtTime(162, now);
    sub2.frequency.exponentialRampToValueAtTime(52, now + 2.0);

    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.Q.value = 1.3;
    filt.frequency.setValueAtTime(380, now);
    filt.frequency.exponentialRampToValueAtTime(165, now + 2.1);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28 * vol, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.25);

    sub.connect(filt);
    sub2.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    sub.start(now);
    sub2.start(now);
    sub.stop(now + 2.35);
    sub2.stop(now + 2.35);

    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const nf = this.ctx.createBiquadFilter();
      nf.type = 'bandpass';
      nf.Q.value = 0.9;
      nf.frequency.setValueAtTime(420, now);
      nf.frequency.exponentialRampToValueAtTime(130, now + 2.1);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.24 * vol, now + 0.18);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 2.25);
      n.connect(nf);
      nf.connect(ng);
      ng.connect(this.masterGain);
      n.start(now);
      n.stop(now + 2.35);
    }
  }
}

export const sound = new SoundEngine();
