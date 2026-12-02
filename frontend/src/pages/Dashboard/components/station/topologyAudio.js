/**
 * Procedural Web Audio API soundscape engine for Full-Screen Topology View.
 * Synthesizes wind rumble, howling gusts, proximity generator hum, and UI feedback.
 */
export class TopologyAudioEngine {
    constructor() {
        this.ctx = null;
        this.masterGain = null;
        this.rumbleFilter = null;
        this.rumbleGain = null;
        this.howlFilter = null;
        this.howlGain = null;
        this.genGain = null;
        this.isInitialized = false;
        this.isMuted = true;
        this.volume = 0.6;
        this.nodes = [];
    }

    init() {
        if (this.isInitialized) return true;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return false;

        try {
            this.ctx = new AudioCtx();
            this.masterGain = this.ctx.createGain();
            this.masterGain.gain.value = this.isMuted ? 0 : this.volume;
            this.masterGain.connect(this.ctx.destination);

            // Create 3-second seamless noise buffer
            const bufferSize = this.ctx.sampleRate * 3;
            const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
            const data = noiseBuffer.getChannelData(0);
            let lastOut = 0.0;
            for (let i = 0; i < bufferSize; i++) {
                const white = Math.random() * 2 - 1;
                data[i] = (lastOut + 0.04 * white) / 1.04;
                lastOut = data[i];
                data[i] *= 2.8;
            }

            // 1. Sub-bass wind rumble
            const rumbleSrc = this.ctx.createBufferSource();
            rumbleSrc.buffer = noiseBuffer;
            rumbleSrc.loop = true;
            this.rumbleFilter = this.ctx.createBiquadFilter();
            this.rumbleFilter.type = "lowpass";
            this.rumbleFilter.frequency.value = 110;
            this.rumbleGain = this.ctx.createGain();
            this.rumbleGain.gain.value = 0.05;
            rumbleSrc.connect(this.rumbleFilter);
            this.rumbleFilter.connect(this.rumbleGain);
            this.rumbleGain.connect(this.masterGain);
            rumbleSrc.start();

            // 2. High-frequency howling gusts
            const howlSrc = this.ctx.createBufferSource();
            howlSrc.buffer = noiseBuffer;
            howlSrc.loop = true;
            this.howlFilter = this.ctx.createBiquadFilter();
            this.howlFilter.type = "bandpass";
            this.howlFilter.frequency.value = 420;
            this.howlFilter.Q.value = 5.5;
            this.howlGain = this.ctx.createGain();
            this.howlGain.gain.value = 0.0;

            const lfo = this.ctx.createOscillator();
            lfo.frequency.value = 0.22;
            const lfoGain = this.ctx.createGain();
            lfoGain.gain.value = 140;
            lfo.connect(lfoGain);
            lfoGain.connect(this.howlFilter.frequency);
            lfo.start();

            howlSrc.connect(this.howlFilter);
            this.howlFilter.connect(this.howlGain);
            this.howlGain.connect(this.masterGain);
            howlSrc.start();

            // 3. Ambient station generator hum (60Hz + 120Hz)
            const genOsc1 = this.ctx.createOscillator();
            genOsc1.type = "triangle";
            genOsc1.frequency.value = 60;
            const genOsc2 = this.ctx.createOscillator();
            genOsc2.type = "sine";
            genOsc2.frequency.value = 120;
            const genFilter = this.ctx.createBiquadFilter();
            genFilter.type = "lowpass";
            genFilter.frequency.value = 220;
            this.genGain = this.ctx.createGain();
            this.genGain.gain.value = 0.0;

            genOsc1.connect(genFilter);
            genOsc2.connect(genFilter);
            genFilter.connect(this.genGain);
            this.genGain.connect(this.masterGain);
            genOsc1.start();
            genOsc2.start();

            this.nodes.push(rumbleSrc, howlSrc, lfo, genOsc1, genOsc2);
            this.isInitialized = true;
            return true;
        } catch {
            return false;
        }
    }

    setMuted(muted) {
        this.isMuted = muted;
        if (!muted && !this.isInitialized) {
            this.init();
        }
        if (this.ctx && this.ctx.state === "suspended" && !muted) {
            this.ctx.resume().catch(() => {});
        }
        if (this.masterGain && this.ctx) {
            this.masterGain.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.06);
        }
    }

    setVolume(vol) {
        this.volume = Math.max(0, Math.min(1, vol));
        if (this.masterGain && this.ctx && !this.isMuted) {
            this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
        }
    }

    update({ windSpeed = 0, cameraDistance = 20 }) {
        if (!this.isInitialized || !this.ctx || this.isMuted) return;
        const now = this.ctx.currentTime;
        const windNorm = Math.max(0, Math.min(1, (Number(windSpeed) || 0) / 150));

        // Sub-bass rumble scales with wind speed
        if (this.rumbleFilter && this.rumbleGain) {
            this.rumbleFilter.frequency.setTargetAtTime(85 + windNorm * 320, now, 0.15);
            this.rumbleGain.gain.setTargetAtTime(0.06 + windNorm * 0.55, now, 0.15);
        }

        // Howling gusts kick in above gentle breeze
        if (this.howlFilter && this.howlGain) {
            this.howlFilter.frequency.setTargetAtTime(300 + windNorm * 950, now, 0.2);
            const howlLevel = windNorm > 0.12 ? Math.pow((windNorm - 0.12) / 0.88, 1.3) * 0.24 : 0.0;
            this.howlGain.gain.setTargetAtTime(howlLevel, now, 0.2);
        }

        // Station generator hum scales up when camera zooms close (< 24 units)
        if (this.genGain) {
            const prox = Math.max(0, Math.min(1, (24 - cameraDistance) / 18));
            this.genGain.gain.setTargetAtTime(prox * 0.14, now, 0.15);
        }
    }

    playClick() {
        if (this.isMuted) return;
        if (!this.isInitialized) this.init();
        if (!this.ctx || !this.masterGain) return;
        if (this.ctx.state === "suspended") {
            this.ctx.resume().catch(() => {});
        }
        try {
            const now = this.ctx.currentTime;
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(720, now);
            osc.frequency.exponentialRampToValueAtTime(380, now + 0.045);
            gain.gain.setValueAtTime(0.14, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
            osc.connect(gain);
            gain.connect(this.masterGain);
            osc.start(now);
            osc.stop(now + 0.055);
        } catch {
            // Ignore audio scheduling errors
        }
    }

    dispose() {
        this.nodes.forEach((n) => {
            try {
                n.stop();
                n.disconnect();
            } catch {
                // Already stopped
            }
        });
        this.nodes = [];
        if (this.ctx) {
            this.ctx.close().catch(() => {});
            this.ctx = null;
        }
        this.isInitialized = false;
    }
}
