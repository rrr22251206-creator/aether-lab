/**
 * Procedural Ambient WebAudio Synthesizer.
 *
 * Generates a subtle harmonic drone modulated by live simulation kinetic energy
 * plus crystalline pentatonic chimes when interacting with the canvas.
 * Zero external audio assets required.
 */
export class AmbientSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private oscA: OscillatorNode | null = null;
  private oscB: OscillatorNode | null = null;
  private enabled = false;
  private lastPingAt = 0;

  // D minor pentatonic across two octaves (Hz)
  private readonly scale = [293.66, 349.23, 392.0, 440.0, 523.25, 587.33, 698.46, 783.99, 880.0];

  public isEnabled(): boolean {
    return this.enabled;
  }

  public toggle(): boolean {
    if (this.enabled) {
      this.disable();
    } else {
      this.enable();
    }
    return this.enabled;
  }

  public enable(): void {
    if (this.enabled) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.0001;
      this.masterGain.connect(this.ctx.destination);

      this.filter = this.ctx.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.filter.frequency.value = 420;
      this.filter.Q.value = 2.5;

      this.droneGain = this.ctx.createGain();
      this.droneGain.gain.value = 0.08;

      this.oscA = this.ctx.createOscillator();
      this.oscA.type = 'sine';
      this.oscA.frequency.value = 146.83; // D3

      this.oscB = this.ctx.createOscillator();
      this.oscB.type = 'triangle';
      this.oscB.frequency.value = 220.0; // A3

      this.oscA.connect(this.filter);
      this.oscB.connect(this.filter);
      this.filter.connect(this.droneGain);
      this.droneGain.connect(this.masterGain);

      this.oscA.start();
      this.oscB.start();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    const now = this.ctx.currentTime;
    this.masterGain?.gain.cancelScheduledValues(now);
    this.masterGain?.gain.linearRampToValueAtTime(0.35, now + 0.35);
    this.enabled = true;
  }

  public disable(): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.2);
    this.enabled = false;
  }

  public updateEnergy(energy: number): void {
    if (!this.enabled || !this.ctx || !this.filter || !this.droneGain) return;
    const clamped = Math.max(0, Math.min(1, energy));
    const now = this.ctx.currentTime;
    this.filter.frequency.setTargetAtTime(240 + clamped * 950, now, 0.12);
    this.droneGain.gain.setTargetAtTime(0.05 + clamped * 0.09, now, 0.12);
  }

  public triggerChime(normX: number, normY: number): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastPingAt < 85) return;
    this.lastPingAt = nowMs;

    const noteIdx = Math.min(
      this.scale.length - 1,
      Math.max(0, Math.floor((1 - normY) * this.scale.length)),
    );
    const freq = this.scale[noteIdx];
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = normX > 0.5 ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(freq, now);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.11, now + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.6);
  }
}
