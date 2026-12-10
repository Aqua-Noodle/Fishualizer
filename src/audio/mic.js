// Mikrofon als Quelle für den Visualizer (nur wenn keine Musik läuft).
// Automatische Verstärkung: auch leises Sprechen erzeugt sichtbare Wellen.
export class MicInput {
  constructor() {
    this.active = false;
    this.live = { energy: 0, bass: 0, mid: 0, treble: 0, beat: false, beatStrength: 0 };
    this.peak = 0.05;
    this.avg = 0;
    this.lastBeat = 0;
  }

  async start() {
    if (this.active || this.starting) return this.active;
    this.starting = true;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true },
      });
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.5;
      this.freq = new Uint8Array(this.analyser.frequencyBinCount);
      src.connect(this.analyser);
      this.active = true;
    } catch (e) {
      this.error = e;
      this.active = false;
    }
    this.starting = false;
    return this.active;
  }

  stop() {
    this.active = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.stream = null;
    this.ctx = null;
  }

  features() {
    const L = this.live;
    if (!this.active) {
      L.energy *= 0.9;
      L.bass *= 0.9;
      L.mid *= 0.9;
      L.treble *= 0.9;
      L.beat = false;
      return L;
    }
    this.analyser.getByteFrequencyData(this.freq);
    const f = this.freq;
    const avg = (a, b) => {
      let s = 0;
      for (let i = a; i < b; i++) s += f[i];
      return s / ((b - a) * 255);
    };
    // Stimme liegt vor allem in den Mitten -> Bänder etwas anders gewichtet als bei Musik
    const low = avg(2, 12), mid = avg(12, 70), high = avg(70, 260);
    const raw = low * 0.4 + mid * 0.8 + high * 0.5;
    this.peak = Math.max(raw, this.peak * 0.997, 0.04);
    const g = 1 / this.peak;
    L.bass = Math.min(1, low * g * 0.9);
    L.mid = Math.min(1, mid * g * 0.8);
    L.treble = Math.min(1, high * g * 1.2);
    L.energy = Math.min(1, raw * g * 0.85);
    const now = performance.now();
    const flux = L.energy - this.avg;
    this.avg += (L.energy - this.avg) * 0.1;
    L.beat = false;
    if (flux > 0.22 && L.energy > 0.35 && now - this.lastBeat > 250) {
      L.beat = true;
      L.beatStrength = Math.min(1, 0.4 + flux * 1.5);
      this.lastBeat = now;
    }
    return L;
  }
}
