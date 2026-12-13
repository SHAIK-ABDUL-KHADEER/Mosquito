/**
 * Synthesised mosquito wing whine (no sample files needed). Two detuned
 * sawtooth oscillators around 480–620 Hz, band-limited, with a slow
 * vibrato and random amplitude flutter: the classic "eeeeee".
 */
export class Buzz {
  private ctx?: AudioContext;
  private gain?: GainNode;
  private oscA?: OscillatorNode;
  private oscB?: OscillatorNode;
  private filter?: BiquadFilterNode;
  private flutter?: GainNode;
  muted = false;
  private out?: GainNode;
  private wingsOut?: GainNode;
  private fxOut?: GainNode;
  private othersOut?: GainNode;
  private vol = { master: 0.8, wings: 1, effects: 1, others: 1 };

  /** Mixer levels 0..1 (from settings). */
  setVolumes(v: { master: number; wings: number; effects: number; others: number }): void {
    this.vol = { ...v };
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.out) return;
    const t = this.ctx.currentTime;
    // perceptual curve: slider 0.5 ≈ half as loud
    const c = (x: number) => x * x;
    this.out.gain.setTargetAtTime(c(this.vol.master) * 1.25, t, 0.03);
    this.wingsOut!.gain.setTargetAtTime(c(this.vol.wings), t, 0.03);
    this.fxOut!.gain.setTargetAtTime(c(this.vol.effects), t, 0.03);
    this.othersOut!.gain.setTargetAtTime(c(this.vol.others), t, 0.03);
  }

  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    // mixing desk: master ← my wings / effects / other mosquitoes
    this.out = ctx.createGain();
    this.out.connect(ctx.destination);
    this.wingsOut = ctx.createGain();
    this.fxOut = ctx.createGain();
    this.othersOut = ctx.createGain();
    for (const g of [this.wingsOut, this.fxOut, this.othersOut]) g.connect(this.out);
    this.applyVolumes();

    const master = ctx.createGain();
    master.gain.value = 0;
    this.gain = master;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 300;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    lp.Q.value = 0.8;
    this.filter = lp;

    const mkOsc = (f: number) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      return o;
    };
    this.oscA = mkOsc(520);
    this.oscB = mkOsc(527);

    // vibrato
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.5;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 9;
    lfo.connect(lfoGain);
    lfoGain.connect(this.oscA.frequency);
    lfoGain.connect(this.oscB.frequency);

    // amplitude flutter
    const flutter = ctx.createGain();
    flutter.gain.value = 1;
    this.flutter = flutter;

    this.oscA.connect(hp);
    this.oscB.connect(hp);
    hp.connect(lp);
    lp.connect(flutter);
    flutter.connect(master);
    master.connect(this.wingsOut);
    this.oscA.start();
    this.oscB.start();
    lfo.start();
  }

  /** intensity 0..1 (0 = wings still), speed in cm/s, boosting adds pitch. */
  update(intensity: number, speed: number, boosting: boolean): void {
    if (!this.ctx || !this.gain || !this.oscA || !this.oscB || !this.filter || !this.flutter) return;
    const now = this.ctx.currentTime;
    const vol = this.muted ? 0 : intensity * 0.05;
    this.gain.gain.setTargetAtTime(vol, now, 0.04);
    const f = 500 + Math.min(speed, 250) * 0.35 + (boosting ? 70 : 0);
    this.oscA.frequency.setTargetAtTime(f, now, 0.08);
    this.oscB.frequency.setTargetAtTime(f * 1.013, now, 0.08);
    this.filter.frequency.setTargetAtTime(2200 + speed * 4, now, 0.1);
    this.flutter.gain.setTargetAtTime(0.85 + Math.random() * 0.3, now, 0.02);
  }

  /** Short click when bumping into something. */
  bump(strength: number): void {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const len = 0.04;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = Math.min(0.25, strength / 800);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 3200;
    src.connect(f);
    f.connect(g);
    g.connect(this.fxOut!);
    src.start();
  }

  private noise(len: number, shape: (t: number) => number): AudioBufferSourceNode {
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * len)), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * shape(i / d.length);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    return src;
  }

  private chain(src: AudioNode, gain: number, ...nodes: AudioNode[]): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = gain;
    let last: AudioNode = src;
    for (const n of nodes) {
      last.connect(n);
      last = n;
    }
    last.connect(g);
    g.connect(this.fxOut!);
  }

  private filt(type: BiquadFilterType, f: number, q = 0.7): BiquadFilterNode {
    const n = this.ctx!.createBiquadFilter();
    n.type = type;
    n.frequency.value = f;
    n.Q.value = q;
    return n;
  }

  /** One-shot world sounds, synthesised. gain is already distance-attenuated. */
  sfx(kind: 'slap' | 'clap' | 'swish' | 'zap' | 'click' | 'grunt' | 'slurp' | 'bank' | 'death', gain = 1): void {
    if (!this.ctx || this.muted || gain < 0.01) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    switch (kind) {
      case 'slap':
      case 'clap': {
        // skin-on-skin: a sharp broadband crack plus a dull body thump
        const crack = this.noise(0.09, (t) => Math.pow(1 - t, 6));
        this.chain(crack, 0.9 * gain, this.filt('bandpass', kind === 'clap' ? 1900 : 1300, 0.9));
        crack.start(now);
        const thump = ctx.createOscillator();
        thump.frequency.setValueAtTime(kind === 'clap' ? 190 : 140, now);
        thump.frequency.exponentialRampToValueAtTime(60, now + 0.08);
        const tg = ctx.createGain();
        tg.gain.setValueAtTime(0.5 * gain, now);
        tg.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        thump.connect(tg);
        tg.connect(this.fxOut!);
        thump.start(now);
        thump.stop(now + 0.12);
        break;
      }
      case 'swish': {
        const n = this.noise(0.28, (t) => Math.sin(t * Math.PI) ** 2);
        const f = this.filt('bandpass', 600, 1.2);
        f.frequency.setValueAtTime(400, now);
        f.frequency.exponentialRampToValueAtTime(2400, now + 0.25);
        this.chain(n, 0.35 * gain, f);
        n.start(now);
        break;
      }
      case 'zap': {
        // electric racket: a loud crackling snap with a mains-hum tail
        const n = this.noise(0.35, (t) => (Math.random() < 0.35 ? 1 : 0.15) * Math.pow(1 - t, 2));
        this.chain(n, 0.8 * gain, this.filt('highpass', 1500));
        n.start(now);
        const o = ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = 100;
        const og = ctx.createGain();
        og.gain.setValueAtTime(0.12 * gain, now);
        og.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
        o.connect(this.filt('lowpass', 900)).connect(og).connect(this.fxOut!);
        o.start(now);
        o.stop(now + 0.42);
        break;
      }
      case 'click': {
        const n = this.noise(0.025, (t) => Math.pow(1 - t, 4));
        this.chain(n, 0.6 * gain, this.filt('bandpass', 2600, 2));
        n.start(now);
        break;
      }
      case 'grunt': {
        // a sleepy "mmh": low voiced hum through a vowel formant
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(118, now);
        o.frequency.linearRampToValueAtTime(96, now + 0.5);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.22 * gain, now + 0.08);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);
        o.connect(this.filt('bandpass', 420, 3)).connect(this.filt('lowpass', 900)).connect(g).connect(this.fxOut!);
        o.start(now);
        o.stop(now + 0.62);
        break;
      }
      case 'slurp': {
        const n = this.noise(0.12, (t) => Math.sin(t * Math.PI));
        const f = this.filt('bandpass', 700, 6);
        f.frequency.setValueAtTime(500 + Math.random() * 300, now);
        f.frequency.exponentialRampToValueAtTime(1300, now + 0.1);
        this.chain(n, 0.12 * gain, f);
        n.start(now);
        break;
      }
      case 'bank': {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(380, now);
        o.frequency.exponentialRampToValueAtTime(900, now + 0.12);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.12 * gain, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        o.connect(g).connect(this.fxOut!);
        o.start(now);
        o.stop(now + 0.18);
        break;
      }
      case 'death': {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(620, now);
        o.frequency.exponentialRampToValueAtTime(90, now + 0.5);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.06 * gain, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
        o.connect(this.filt('lowpass', 1800)).connect(g).connect(this.fxOut!);
        o.start(now);
        o.stop(now + 0.6);
        break;
      }
    }
  }

  /** Where the ears are (the camera), for other mosquitoes' positional whine. */
  listener(pos: { x: number; y: number; z: number }, fwd: { x: number; y: number; z: number }, up: { x: number; y: number; z: number }): void {
    const L = this.ctx?.listener;
    if (!L || !this.ctx) return;
    const t = this.ctx.currentTime;
    if (L.positionX) {
      L.positionX.setTargetAtTime(pos.x, t, 0.02); L.positionY.setTargetAtTime(pos.y, t, 0.02); L.positionZ.setTargetAtTime(pos.z, t, 0.02);
      L.forwardX.setTargetAtTime(fwd.x, t, 0.02); L.forwardY.setTargetAtTime(fwd.y, t, 0.02); L.forwardZ.setTargetAtTime(fwd.z, t, 0.02);
      L.upX.setTargetAtTime(up.x, t, 0.02); L.upY.setTargetAtTime(up.y, t, 0.02); L.upZ.setTargetAtTime(up.z, t, 0.02);
    }
  }

  /** A whine coming from somewhere in the room (another player). */
  voice(): BuzzVoice | null {
    return this.ctx ? new BuzzVoice(this.ctx, () => this.muted, this.othersOut!) : null;
  }

  suspend(): void {
    void this.ctx?.suspend();
  }
}

export class BuzzVoice {
  private a: OscillatorNode;
  private b: OscillatorNode;
  private gain: GainNode;
  private filter: BiquadFilterNode;
  private panner: PannerNode;
  private pitch = 480 + Math.random() * 90;

  constructor(private ctx: AudioContext, private muted: () => boolean, out: AudioNode) {
    this.a = ctx.createOscillator();
    this.b = ctx.createOscillator();
    this.a.type = this.b.type = 'sawtooth';
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'bandpass';
    this.filter.frequency.value = 1400;
    this.filter.Q.value = 0.6;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.panner = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 15, rolloffFactor: 1, maxDistance: 3000 });
    this.a.connect(this.filter);
    this.b.connect(this.filter);
    this.filter.connect(this.gain).connect(this.panner).connect(out);
    this.a.start();
    this.b.start();
  }

  update(pos: { x: number; y: number; z: number }, intensity: number, speed: number, boosting: boolean): void {
    const t = this.ctx.currentTime;
    this.panner.positionX.setTargetAtTime(pos.x, t, 0.03);
    this.panner.positionY.setTargetAtTime(pos.y, t, 0.03);
    this.panner.positionZ.setTargetAtTime(pos.z, t, 0.03);
    this.gain.gain.setTargetAtTime(this.muted() ? 0 : intensity * 0.07, t, 0.05);
    const f = this.pitch + Math.min(speed, 250) * 0.35 + (boosting ? 70 : 0);
    this.a.frequency.setTargetAtTime(f, t, 0.08);
    this.b.frequency.setTargetAtTime(f * 1.012, t, 0.08);
  }

  dispose(): void {
    this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
    const stop = this.ctx.currentTime + 0.1;
    this.a.stop(stop);
    this.b.stop(stop);
  }
}
