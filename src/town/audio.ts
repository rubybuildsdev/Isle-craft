/** Pentatonic scale (C4..A5) for warm harmonic rising-pitch pops. */
const SCALE_HZ = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0];

export class TownAudio {
    private ctx: AudioContext | null = null;
    private master: GainNode | null = null;
    private surfGain: GainNode | null = null;
    private noiseBuffer: AudioBuffer | null = null;
    private _enabled = true;
    private streak = 0;
    private lastPlaceMs = 0;

    get enabled(): boolean {
        return this._enabled;
    }

    setEnabled(on: boolean): void {
        this._enabled = on;
        if (this.master && this.ctx) {
            const t = this.ctx.currentTime;
            this.master.gain.cancelScheduledValues(t);
            this.master.gain.setTargetAtTime(on ? 0.85 : 0.0001, t, 0.04);
        }
        if (on) this.unlock();
    }

    toggle(): boolean {
        this.setEnabled(!this._enabled);
        return this._enabled;
    }

    /** Must be called from a pointer/key gesture to satisfy browser autoplay policy. */
    unlock(): void {
        if (!this._enabled) return;
        if (!this.ctx) {
            const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            if (!AudioCtor) return;
            this.ctx = new AudioCtor();
            this.master = this.ctx.createGain();
            this.master.gain.value = 0.85;
            this.master.connect(this.ctx.destination);
            this.noiseBuffer = this.createPinkNoise(this.ctx, 4);
            this.startOceanSurf(this.ctx, this.master, this.noiseBuffer);
        }
        if (this.ctx.state === 'suspended') {
            void this.ctx.resume();
        }
    }

    playPlace(level: number): void {
        if (!this._enabled) return;
        this.unlock();
        if (!this.ctx || !this.master) return;

        const nowMs = performance.now();
        this.streak = nowMs - this.lastPlaceMs < 650 ? Math.min(this.streak + 1, 5) : 0;
        this.lastPlaceMs = nowMs;

        const idx = Math.min(SCALE_HZ.length - 1, Math.max(0, level) + Math.floor(this.streak / 2));
        const freq = SCALE_HZ[idx];
        const t = this.ctx.currentTime;

        const osc = this.ctx.createOscillator();
        const over = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        over.type = 'triangle';
        osc.frequency.setValueAtTime(freq * 0.86, t);
        osc.frequency.exponentialRampToValueAtTime(freq, t + 0.035);
        over.frequency.setValueAtTime(freq * 2, t);

        const overGain = this.ctx.createGain();
        overGain.gain.setValueAtTime(0.16, t);
        overGain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.24, t + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);

        osc.connect(gain);
        over.connect(overGain).connect(gain);
        gain.connect(this.master);

        osc.start(t);
        over.start(t);
        osc.stop(t + 0.24);
        over.stop(t + 0.12);

        if (level === 0) this.playWaterPlop(t);
    }

    playRemove(level: number): void {
        if (!this._enabled) return;
        this.unlock();
        if (!this.ctx || !this.master) return;

        const t = this.ctx.currentTime;
        const freq = SCALE_HZ[Math.min(SCALE_HZ.length - 1, Math.max(0, level))];
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq * 0.9, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.52, t + 0.13);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.16, t + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);

        osc.connect(gain).connect(this.master);
        osc.start(t);
        osc.stop(t + 0.16);
    }

    playPaint(): void {
        if (!this._enabled) return;
        this.unlock();
        if (!this.ctx || !this.master) return;

        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(659.25, t);
        osc.frequency.exponentialRampToValueAtTime(880, t + 0.055);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.12, t + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);

        osc.connect(gain).connect(this.master);
        osc.start(t);
        osc.stop(t + 0.12);
    }

    private playWaterPlop(t: number): void {
        if (!this.ctx || !this.master || !this.noiseBuffer) return;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(420, t);
        filter.frequency.exponentialRampToValueAtTime(920, t + 0.09);
        filter.Q.value = 3.2;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.16, t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);

        src.connect(filter).connect(gain).connect(this.master);
        src.start(t, Math.random() * 2, 0.16);
    }

    private createPinkNoise(ctx: AudioContext, seconds: number): AudioBuffer {
        const length = Math.floor(ctx.sampleRate * seconds);
        const buf = ctx.createBuffer(1, length, ctx.sampleRate);
        const data = buf.getChannelData(0);
        let b0 = 0, b1 = 0, b2 = 0;
        for (let i = 0; i < length; i++) {
            const white = Math.random() * 2 - 1;
            b0 = 0.997 * b0 + white * 0.029;
            b1 = 0.985 * b1 + white * 0.032;
            b2 = 0.95 * b2 + white * 0.048;
            data[i] = (b0 + b1 + b2 + white * 0.015) * 0.65;
        }
        return buf;
    }

    private startOceanSurf(ctx: AudioContext, master: GainNode, buffer: AudioBuffer): void {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.loop = true;

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 280;
        filter.Q.value = 0.7;

        const surfGain = ctx.createGain();
        surfGain.gain.value = 0.045;
        this.surfGain = surfGain;

        const lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = 0.11;
        const freqMod = ctx.createGain();
        freqMod.gain.value = 110;
        const ampMod = ctx.createGain();
        ampMod.gain.value = 0.018;

        lfo.connect(freqMod).connect(filter.frequency);
        lfo.connect(ampMod).connect(surfGain.gain);
        src.connect(filter).connect(surfGain).connect(master);

        src.start();
        lfo.start();
    }

    dispose(): void {
        this.surfGain?.disconnect();
        this.master?.disconnect();
        if (this.ctx) void this.ctx.close();
        this.ctx = null;
        this.master = null;
        this.surfGain = null;
    }
}