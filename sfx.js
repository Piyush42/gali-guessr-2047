// Lightweight Web Audio API sound effects (zero external audio files)
class SoundEngine {
  constructor() {
    this.muted = localStorage.getItem("gali_muted") === "1";
    this.ctx = null;
  }

  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem("gali_muted", this.muted ? "1" : "0");
    return this.muted;
  }

  tone(freq, dur = 0.09, type = "sine", vol = 0.08, delay = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  pin() {
    this.tone(520, 0.055, "triangle", 0.07);
    this.tone(760, 0.045, "sine", 0.04, 0.03);
  }

  hint() {
    this.tone(440, 0.08, "sine", 0.06);
    this.tone(554, 0.1, "sine", 0.06, 0.06);
  }

  lock() {
    this.tone(240, 0.09, "triangle", 0.09);
  }

  great() {
    this.tone(523.25, 0.12, "sine", 0.08, 0);
    this.tone(659.25, 0.14, "sine", 0.08, 0.08);
    this.tone(783.99, 0.22, "sine", 0.09, 0.16);
    this.tone(1046.5, 0.28, "triangle", 0.06, 0.24);
  }

  ok() {
    this.tone(440, 0.11, "sine", 0.07, 0);
    this.tone(554.37, 0.16, "sine", 0.07, 0.09);
  }

  miss() {
    this.tone(280, 0.14, "sawtooth", 0.05, 0);
    this.tone(210, 0.22, "sawtooth", 0.05, 0.12);
  }
}

export const sfx = new SoundEngine();
