// Procedural WebAudio sound for Nightward. No assets — everything is synthesized.

export class AudioEngine {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  musicGain: GainNode | null = null;
  sfxGain: GainNode | null = null;
  enabled = true;
  private musicTimer: any = null;
  private musicStep = 0;
  private mode: "day" | "night" = "day";

  init() {
    if (this.ctx) return;
    try {
      this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.32;
      this.musicGain.connect(this.master);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.7;
      this.sfxGain.connect(this.master);
    } catch {}
  }

  resume() { this.ctx?.resume(); }

  setVolume(v: number) { if (this.master) this.master.gain.value = v; }
  setMusicVol(v: number) { if (this.musicGain) this.musicGain.gain.value = v; }
  setSfxVol(v: number) { if (this.sfxGain) this.sfxGain.gain.value = v; }

  private now() { return this.ctx ? this.ctx.currentTime : 0; }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, slideTo?: number, dest?: GainNode) {
    if (!this.ctx || !this.enabled) return;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, this.now());
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), this.now() + dur);
    g.gain.setValueAtTime(0.0001, this.now());
    g.gain.exponentialRampToValueAtTime(gain, this.now() + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, this.now() + dur);
    o.connect(g); g.connect(dest || this.sfxGain!);
    o.start(); o.stop(this.now() + dur + 0.02);
  }

  private noise(dur: number, gain: number, lp = 1800) {
    if (!this.ctx || !this.enabled) return;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filt = this.ctx.createBiquadFilter();
    filt.type = "lowpass"; filt.frequency.value = lp;
    const g = this.ctx.createGain(); g.gain.value = gain;
    src.connect(filt); filt.connect(g); g.connect(this.sfxGain!);
    src.start();
  }

  sfx(name: string) {
    if (!this.ctx || !this.enabled) return;
    switch (name) {
      case "shoot": this.tone(880, 0.08, "square", 0.06, 500); break;
      case "arrow": this.tone(1200, 0.06, "triangle", 0.05, 700); break;
      case "cannon": this.noise(0.18, 0.5, 900); this.tone(120, 0.25, "sine", 0.25, 50); break;
      case "frost": this.tone(1400, 0.16, "sine", 0.08, 2200); break;
      case "hit": this.tone(300, 0.05, "square", 0.05, 160); break;
      case "death": this.noise(0.12, 0.3, 1400); this.tone(220, 0.14, "sawtooth", 0.12, 80); break;
      case "build": this.tone(520, 0.1, "sine", 0.18, 780); this.tone(780, 0.12, "sine", 0.12, 1040); break;
      case "levelup": this.tone(523, 0.1, "sine", 0.16); this.tone(659, 0.1, "sine", 0.16, undefined); setTimeout(() => this.tone(784, 0.16, "sine", 0.16), 90); break;
      case "gold": this.tone(987, 0.08, "sine", 0.12, 1318); break;
      case "dash": this.tone(400, 0.14, "sawtooth", 0.1, 1200); break;
      case "keepHit": this.noise(0.16, 0.4, 700); this.tone(90, 0.22, "sine", 0.3, 50); break;
      case "nightStart": this.tone(110, 0.8, "sawtooth", 0.2, 70); this.tone(165, 0.8, "sine", 0.12, 110); break;
      case "victory": [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.3, "sine", 0.2), i * 130)); break;
      case "defeat": [330, 277, 220, 165].forEach((f, i) => setTimeout(() => this.tone(f, 0.4, "sawtooth", 0.18, f * 0.7), i * 180)); break;
    }
  }

  startMusic(mode: "day" | "night") {
    this.mode = mode;
    if (!this.ctx) return;
    if (this.musicTimer) return;
    const tick = () => {
      this.musicBeat();
      this.musicTimer = setTimeout(tick, this.mode === "night" ? 300 : 440);
    };
    tick();
  }
  setMusicMode(mode: "day" | "night") { this.mode = mode; }
  stopMusic() { if (this.musicTimer) { clearTimeout(this.musicTimer); this.musicTimer = null; } }

  private musicBeat() {
    if (!this.ctx || !this.enabled || !this.musicGain) return;
    const dayScale = [220, 277, 330, 392, 440, 392, 330, 277];
    const nightScale = [146, 174, 196, 220, 174, 146, 130, 110];
    const scale = this.mode === "day" ? dayScale : nightScale;
    const i = this.musicStep % scale.length;
    const root = scale[i];
    this.tone(root, this.mode === "night" ? 0.5 : 0.7, this.mode === "night" ? "sawtooth" : "triangle", 0.05, undefined, this.musicGain);
    if (this.musicStep % 2 === 0) this.tone(root * 1.5, 0.4, "sine", 0.03, undefined, this.musicGain);
    if (this.mode === "night" && this.musicStep % 4 === 0) this.noise(0.1, 0.08, 400);
    this.musicStep++;
  }
}
