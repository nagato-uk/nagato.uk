import { JstParts, SolarPosition } from '../geo/astronomy';
import { WeatherState } from '../geo/weather';

/**
 * Quiet procedural Web Audio soundscape for the empty North High Literature Clubroom.
 * Strictly muted by default; synthesizes gentle room tone, Kurakuen hillside wind,
 * rain on aluminum window glass, summer Kansai cicadas, and the 1 Hz wall clock tick.
 */
export class ClubroomSoundscape {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private cicadaGain: GainNode | null = null;

  private active = false;
  private lastClockSecond = -1;

  public isPlaying(): boolean {
    return this.active;
  }

  public async toggle(): Promise<boolean> {
    if (this.active) {
      this.stop();
      return false;
    }
    await this.start();
    return true;
  }

  public async start(): Promise<void> {
    if (this.active) return;
    if (!this.ctx) {
      this.initGraph();
    }
    if (!this.ctx || !this.masterGain) return;

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(0.85, now + 0.9);
    this.active = true;
  }

  public stop(): void {
    if (!this.active || !this.ctx || !this.masterGain) {
      this.active = false;
      return;
    }
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.45);
    this.active = false;
  }

  private createNoiseBuffer(ctx: AudioContext, seconds = 4): AudioBuffer {
    const length = ctx.sampleRate * seconds;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      // Soft pink-ish spectral tilt
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.09;
    }
    return buffer;
  }

  private initGraph(): void {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;

    const ctx = new AudioCtor();
    const master = ctx.createGain();
    master.gain.value = 0.0001;
    master.connect(ctx.destination);

    const noiseBuf = this.createNoiseBuffer(ctx, 5);

    // 1. Quiet empty room air tone (very soft low-passed warmth)
    const roomSrc = ctx.createBufferSource();
    roomSrc.buffer = noiseBuf;
    roomSrc.loop = true;
    const roomFilter = ctx.createBiquadFilter();
    roomFilter.type = 'lowpass';
    roomFilter.frequency.value = 180;
    const roomGain = ctx.createGain();
    roomGain.gain.value = 0.08;
    roomSrc.connect(roomFilter).connect(roomGain).connect(master);
    roomSrc.start();

    // 2. Kurakuen hillside breeze through window sash
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 390;
    windFilter.Q.value = 1.6;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.03;
    windSrc.connect(windFilter).connect(windGain).connect(master);
    windSrc.start();

    // 3. Rain on window glass
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = noiseBuf;
    rainSrc.loop = true;
    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'bandpass';
    rainFilter.frequency.value = 1650;
    rainFilter.Q.value = 0.75;
    const rainGain = ctx.createGain();
    rainGain.gain.value = 0.0;
    rainSrc.connect(rainFilter).connect(rainGain).connect(master);
    rainSrc.start();

    // 4. Distant summer afternoon cicada shimmer (filtered high band + gentle LFO)
    const cicadaSrc = ctx.createBufferSource();
    cicadaSrc.buffer = noiseBuf;
    cicadaSrc.loop = true;
    const cicadaFilter = ctx.createBiquadFilter();
    cicadaFilter.type = 'bandpass';
    cicadaFilter.frequency.value = 4300;
    cicadaFilter.Q.value = 6.5;
    const cicadaModGain = ctx.createGain();
    cicadaModGain.gain.value = 0.5;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.4;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.35;
    lfo.connect(lfoDepth).connect(cicadaModGain.gain);
    lfo.start();

    const cicadaGain = ctx.createGain();
    cicadaGain.gain.value = 0.0;
    cicadaSrc.connect(cicadaFilter).connect(cicadaModGain).connect(cicadaGain).connect(master);
    cicadaSrc.start();

    this.ctx = ctx;
    this.masterGain = master;
    this.windGain = windGain;
    this.windFilter = windFilter;
    this.rainGain = rainGain;
    this.cicadaGain = cicadaGain;
  }

  public update(weather: WeatherState, solar: SolarPosition, jst: JstParts): void {
    if (!this.active || !this.ctx) return;
    const now = this.ctx.currentTime;

    if (this.windGain && this.windFilter) {
      const windLevel = Math.min(0.14, 0.018 + (weather.windSpeedKmh / 45) * 0.11);
      this.windGain.gain.setTargetAtTime(windLevel, now, 0.6);
      this.windFilter.frequency.setTargetAtTime(320 + weather.windSpeedKmh * 11, now, 0.8);
    }

    if (this.rainGain) {
      const targetRain = weather.condition === 'rain' ? 0.16 : 0.0;
      this.rainGain.gain.setTargetAtTime(targetRain, now, 0.8);
    }

    if (this.cicadaGain) {
      const isSummerDay =
        (jst.month === 7 || jst.month === 8) &&
        solar.altitudeDeg > 2 &&
        weather.condition !== 'rain' &&
        weather.condition !== 'snow';
      const targetCicada = isSummerDay ? 0.032 : 0.0;
      this.cicadaGain.gain.setTargetAtTime(targetCicada, now, 1.2);
    }

    // Subtle 1 Hz wall clock mechanical escapement tick
    if (jst.second !== this.lastClockSecond) {
      this.lastClockSecond = jst.second;
      this.triggerClockTick(now, jst.second % 2 === 0);
    }
  }

  private triggerClockTick(now: number, evenBeat: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(evenBeat ? 1180 : 980, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.018);

    filter.type = 'bandpass';
    filter.frequency.value = 1400;
    filter.Q.value = 2.2;

    gain.gain.setValueAtTime(0.018, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.024);

    osc.connect(filter).connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.028);
  }
}
