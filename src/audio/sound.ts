/**
 * Procedural WebAudio soundscape for Crease & Blade:
 * woodblock hits, katana swishes, crisp paper-fold dashes, koto chimes,
 * taiko boss drums, and dramatic polygon SNAP-SHING detonations.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  public muted = false;
  private ambientTimer = 0;

  private ensureCtx(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 1.2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  public unlock(): void {
    this.ensureCtx();
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  /** Crisp katana slash swoosh, slightly higher pitch across combo steps 0..2 */
  public playSlash(comboIndex: number): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    // Bandpass noise swoosh
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const baseFreq = 1150 + comboIndex * 340;
    filter.frequency.setValueAtTime(baseFreq * 1.6, now);
    filter.frequency.exponentialRampToValueAtTime(baseFreq * 0.45, now + 0.14);
    filter.Q.value = 2.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.17);

    // Subtle steel ring on 3rd combo hit
    if (comboIndex === 2) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(2100, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.18);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.09, now);
      og.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      osc.connect(og).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.2);
    }
  }

  /** Crisp origami paper-fold + wind dart on Fold-Dash */
  public playDash(creaseCount: number): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    // Sharp paper crease tear/snap
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2400, now);
    hp.frequency.exponentialRampToValueAtTime(750, now + 0.12);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.26, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    src.connect(hp).connect(g).connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.15);

    // Rising koto string pluck indicating crease chain 1 -> 2 -> 3
    const pentatonic = [523.25, 659.25, 783.99, 1046.5, 1174.66];
    const freq = pentatonic[Math.min(creaseCount, pentatonic.length - 1)];
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.99, now + 0.22);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.11, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(og).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  /** Signature SNAP finisher: sharp woodblock clack + tearing paper + resonant steel chord */
  public playSnap(isPolygon: boolean, hits: number): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    // Hyoshigi wooden clack impact
    const clack = ctx.createOscillator();
    clack.type = 'square';
    clack.frequency.setValueAtTime(isPolygon ? 1480 : 1120, now);
    clack.frequency.exponentialRampToValueAtTime(320, now + 0.055);
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(isPolygon ? 0.25 : 0.16, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    clack.connect(cg).connect(ctx.destination);
    clack.start(now);
    clack.stop(now + 0.07);

    // Crisp paper slice burst
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isPolygon ? 3400 : 2200, now);
    bp.frequency.exponentialRampToValueAtTime(600, now + 0.24);
    bp.Q.value = 1.4;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(isPolygon ? 0.34 : 0.22, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    src.connect(bp).connect(ng).connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.27);

    // Deep taiko sub punch if polygon sealed or multi-hit
    if (isPolygon || hits >= 2) {
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(145, now);
      sub.frequency.exponentialRampToValueAtTime(42, now + 0.28);
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.35, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      sub.connect(sg).connect(ctx.destination);
      sub.start(now);
      sub.stop(now + 0.34);

      // Dramatic shamisen/steel fifth chord
      const chord = [587.33, 880.0, 1174.66];
      chord.forEach((f, idx) => {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(3200, now + idx * 0.02);
        lp.frequency.exponentialRampToValueAtTime(450, now + 0.45);
        o.frequency.setValueAtTime(f, now + idx * 0.02);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.065, now + idx * 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
        o.connect(lp).connect(g).connect(ctx.destination);
        o.start(now + idx * 0.02);
        o.stop(now + 0.5);
      });
    }
  }

  /** Kinetic ground slide swoosh + stone grit scrape */
  public playSlide(): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1450, now);
    bp.frequency.exponentialRampToValueAtTime(420, now + 0.28);
    bp.Q.value = 1.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
    src.connect(bp).connect(g).connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.32);
  }

  /** Crisp shinobi martial arts kick / wall-kick / enemy vault-kick */
  public playKick(heavy = false): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(heavy ? 260 : 340, now);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 58 : 88, now + (heavy ? 0.14 : 0.095));
    const g = ctx.createGain();
    g.gain.setValueAtTime(heavy ? 0.32 : 0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.16 : 0.105));
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);

    if (this.noiseBuffer) {
      const snap = ctx.createBufferSource();
      snap.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(heavy ? 1100 : 1650, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(heavy ? 0.20 : 0.14, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      snap.connect(hp).connect(ng).connect(ctx.destination);
      snap.start(now);
      snap.stop(now + 0.085);
    }
  }

  /** Satisfying meaty impact crunch when hitting an enemy */
  public playHit(heavy = false): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(heavy ? 210 : 320, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + (heavy ? 0.13 : 0.08));
    const g = ctx.createGain();
    g.gain.setValueAtTime(heavy ? 0.26 : 0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.14 : 0.09));
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  /** Enemy paper-burst kill pop */
  public playKill(): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1900, now);
    bp.Q.value = 1.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(bp).connect(g).connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.17);
  }

  /** Heavy Oni/Shogun taiko ground slam */
  public playTaikoSlam(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.34);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.36, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.4);
  }

  /** Player took damage */
  public playPlayerHurt(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.linearRampToValueAtTime(72, now + 0.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  /** Pentatonic koto arpeggio on wave clear / upgrade pick */
  public playUpgradeChime(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [440, 523.25, 659.25, 880];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(f, now + i * 0.065);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now + i * 0.065);
      g.gain.linearRampToValueAtTime(0.13, now + i * 0.065 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.065 + 0.42);
      o.connect(g).connect(ctx.destination);
      o.start(now + i * 0.065);
      o.stop(now + i * 0.065 + 0.45);
    });
  }

  /** Subtle taiko + bamboo chime wave start */
  public playWaveStart(isBoss = false): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const strikes = isBoss ? [0, 0.18, 0.36] : [0, 0.16];
    strikes.forEach((off, i) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(isBoss ? 95 - i * 8 : 130, now + off);
      o.frequency.exponentialRampToValueAtTime(38, now + off + 0.26);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.28, now + off);
      g.gain.exponentialRampToValueAtTime(0.001, now + off + 0.3);
      o.connect(g).connect(ctx.destination);
      o.start(now + off);
      o.stop(now + off + 0.32);
    });
  }

  /** Gentle ambient koto pluck every few seconds during play */
  public tickAmbient(dt: number, inCombat: boolean): void {
    if (!inCombat || this.muted || !this.ctx || this.ctx.state !== 'running') return;
    this.ambientTimer -= dt;
    if (this.ambientTimer <= 0) {
      this.ambientTimer = 2.6 + Math.random() * 2.2;
      const scale = [293.66, 329.63, 440.0, 493.88, 587.33, 659.25];
      const f = scale[Math.floor(Math.random() * scale.length)];
      const now = this.ctx.currentTime;
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(f, now);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.025, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0005, now + 1.2);
      o.connect(g).connect(this.ctx.destination);
      o.start(now);
      o.stop(now + 1.25);
    }
  }
}
