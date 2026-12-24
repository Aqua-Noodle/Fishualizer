// Mikrofon als Quelle für den Visualizer (nur wenn keine Musik läuft).
// Automatische Verstärkung: auch leises Sprechen erzeugt sichtbare Wellen.
export class MicInput {
  constructor() {
    this.active = false;
    this.live = { energy: 0, bass: 0, mid: 0, treble: 0, beat: false, beatStrength: 0 };
    this.floor = null; // Grundrauschen des Raums
    this.peak = 0.15;
    this.avg = 0;
    this.lastBeat = 0;
  }

  async start() {
    if (this.active || this.starting) return this.active;
    this.starting = true;
    this.cancelled = false;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (this.cancelled) throw new Error('abgebrochen');
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.5;
      this.freq = new Uint8Array(this.analyser.frequencyBinCount);
      src.connect(this.analyser);
      this.active = true;
      this.denied = false;
      this.floor = null;
    } catch (e) {
      this.denied = !this.cancelled;
      this.stop();
    }
    this.starting = false;
    return this.active;
  }

  stop() {
    this.cancelled = true;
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
    // Grundrauschen lernen: sinkt schnell, steigt nur langsam. Nur was klar darüber
    // liegt, macht Wellen – bei Stille bleibt das Wasser glatt.
    if (this.floor === null) this.floor = raw;
    this.floor += (raw - this.floor) * (raw < this.floor ? 0.1 : 0.0004);
    const gate = this.floor * 1.25 + 0.015;
    const loud = Math.max(0, raw - gate);
    this.peak = Math.max(loud, this.peak * 0.998, 0.12);
    const level = Math.min(1, loud / this.peak);
    const sum = low + mid + high + 1e-6;
    L.bass = Math.min(1, level * (0.35 + (low / sum) * 1.1));
    L.mid = Math.min(1, level * (0.35 + (mid / sum) * 1.1));
    L.treble = Math.min(1, level * (0.15 + (high / sum) * 1.6));
    L.energy = level;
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
