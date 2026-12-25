/**
 * Tutorial Audio Engine (Zero-dependency Web Audio API + Smart Voice Fallback)
 *
 * - Subtle procedural ambient lo-fi synth pad (auto-ducked softly beneath speech)
 * - Crisp filtered-noise transition whoosh between chapter beats
 * - Warm reveal tick & course-complete chord
 * - Natural browser voice picker fallback when no MP3 audio is present
 */

export class TutorialSoundBed {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private oscA: OscillatorNode | null = null;
  private oscB: OscillatorNode | null = null;
  private pulseGain: GainNode | null = null;
  private pulseTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private ducked = false;

  public start(): void {
    if (this.running || typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const master = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      filter.Q.value = 0.7;

      master.gain.value = 0.0001;
      filter.connect(master);
      master.connect(ctx.destination);

      // Warm ambient fifth chord (A2 + E3 softly detuned)
      const oscA = ctx.createOscillator();
      oscA.type = 'triangle';
      oscA.frequency.value = 110;
      const gA = ctx.createGain();
      gA.gain.value = 0.45;
      oscA.connect(gA);
      gA.connect(filter);

      const oscB = ctx.createOscillator();
      oscB.type = 'sine';
      oscB.frequency.value = 164.81;
      const gB = ctx.createGain();
      gB.gain.value = 0.3;
      oscB.connect(gB);
      gB.connect(filter);

      // Subtle rhythmic pulse gain for modern fintech energy
      const pulse = ctx.createGain();
      pulse.gain.value = 0.75;
      filter.disconnect();
      filter.connect(pulse);
      pulse.connect(master);

      oscA.start();
      oscB.start();

      // Slow harmonic drift every 4 seconds
      const roots = [110, 98, 130.81, 110];
      let step = 0;
      this.pulseTimer = setInterval(() => {
        if (!this.ctx || !this.oscA || !this.oscB || this.ctx.state !== 'running') return;
        step = (step + 1) % roots.length;
        const t = this.ctx.currentTime;
        this.oscA.frequency.setTargetAtTime(roots[step], t, 0.5);
        this.oscB.frequency.setTargetAtTime(roots[step] * 1.498, t, 0.5);
      }, 4000);

      this.ctx = ctx;
      this.masterGain = master;
      this.oscA = oscA;
      this.oscB = oscB;
      this.pulseGain = pulse;
      this.running = true;
      this.applyGain();
    } catch {
      // Ignore autoplay restrictions gracefully
    }
  }

  public setDucked(ducked: boolean): void {
    this.ducked = ducked;
    this.applyGain();
  }

  private applyGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const target = this.ducked ? 0.024 : 0.055;
    this.masterGain.gain.cancelScheduledValues(t);
    this.masterGain.gain.setTargetAtTime(target, t, 0.25);
  }

  public stop(): void {
    if (this.pulseTimer) {
      clearInterval(this.pulseTimer);
      this.pulseTimer = null;
    }
    try {
      this.oscA?.stop();
      this.oscB?.stop();
      this.ctx?.close().catch(() => {});
    } catch {
      // ignore
    }
    this.ctx = null;
    this.masterGain = null;
    this.oscA = null;
    this.oscB = null;
    this.pulseGain = null;
    this.running = false;
  }
}

export function playTutorialSfx(kind: 'whoosh' | 'tick' | 'complete'): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    if (kind === 'whoosh') {
      const len = Math.floor(ctx.sampleRate * 0.24);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(320, now);
      filt.frequency.exponentialRampToValueAtTime(1600, now + 0.14);
      filt.Q.value = 1.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.06, now + 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.23);
      src.connect(filt);
      filt.connect(g);
      g.connect(ctx.destination);
      src.start(now);
    } else if (kind === 'tick') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.05);
      g.gain.setValueAtTime(0.03, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.065);
    } else {
      const freqs = [440, 554.37, 659.25];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, now + idx * 0.055);
        g.gain.setValueAtTime(0.001, now + idx * 0.055);
        g.gain.linearRampToValueAtTime(0.035, now + idx * 0.055 + 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.055 + 0.48);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + idx * 0.055);
        osc.stop(now + idx * 0.055 + 0.5);
      });
    }

    setTimeout(() => ctx.close().catch(() => {}), 700);
  } catch {
    // ignore autoplay restrictions
  }
}

export function pickBestNaturalVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;
  const score = (v: SpeechSynthesisVoice) => {
    const n = v.name.toLowerCase();
    const l = v.lang.toLowerCase();
    let s = 0;
    if (l.startsWith('en-in')) s += 30;
    else if (l.startsWith('en-us') || l.startsWith('en-gb')) s += 20;
    else if (l.startsWith('en')) s += 10;
    else return -100;
    if (/natural|neural|expressive|online/i.test(n)) s += 50;
    if (/google|andrew|aria|jenny|neerja|prabhat|samantha|daniel|ava/i.test(n)) s += 30;
    if (/david|zira|espeak|compact/i.test(n)) s -= 40;
    return s;
  };
  const ranked = [...voices].sort((a, b) => score(b) - score(a));
  return score(ranked[0]) > 0 ? ranked[0] : voices[0];
}
