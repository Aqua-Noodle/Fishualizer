// Audio-Engine: spielt Dateien über ein <audio>-Element ab und leitet den Ton
// durch eine Web-Audio-Effektkette. Tempo läuft über playbackRate:
// preservesPitch = true -> nur schneller/langsamer, false -> "Vinyl" (Tonhöhe geht mit).

export const EFFECTS = [
  { id: 'underwater', name: 'Unterwasser', icon: '🫧', default: 0.75 },
  { id: 'echo', name: 'Echo', icon: '📣', default: 0.6 },
  { id: 'radio', name: 'Radio', icon: '📻', default: 0.8 },
  { id: 'hall', name: 'Halle', icon: '⛪', default: 0.6 },
];

function makeImpulse(ctx, seconds, decay) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

function softClipCurve(amount) {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return curve;
}

export class AudioEngine extends EventTarget {
  constructor() {
    super();
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.audio.preservesPitch = true;
    this.ctx = null;
    this.url = null;
    this.amounts = Object.fromEntries(EFFECTS.map((e) => [e.id, e.default]));
    this.active = Object.fromEntries(EFFECTS.map((e) => [e.id, false]));
    this.tempo = 1;
    this.vinyl = false;
    this.live = { energy: 0, bass: 0, mid: 0, treble: 0, beat: false, beatStrength: 0 };
    this.bassAvg = 0;
    this.lastBeat = 0;

    for (const ev of ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'error']) {
      this.audio.addEventListener(ev, () => this.dispatchEvent(new Event(ev)));
    }
  }

  // Muss nach einer Nutzer-Geste aufgerufen werden (Autoplay-Regeln).
  ensureContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    const src = ctx.createMediaElementSource(this.audio);

    // 1) Unterwasser: resonanter Tiefpass
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = 20000;
    this.lp.Q.value = 0.7;

    // 2) Radio: Bandpass + Sättigung, mit Dry/Wet-Überblendung
    const radioIn = ctx.createGain();
    this.radioDry = ctx.createGain();
    this.radioWet = ctx.createGain();
    this.radioWet.gain.value = 0;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1700;
    bp.Q.value = 0.9;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 450;
    const shaper = ctx.createWaveShaper();
    shaper.curve = softClipCurve(4);
    shaper.oversample = '2x';
    const radioOut = ctx.createGain();
    radioIn.connect(this.radioDry).connect(radioOut);
    radioIn.connect(hp).connect(bp).connect(shaper).connect(this.radioWet).connect(radioOut);

    // 3) Echo + 4) Halle als Sends
    this.master = ctx.createGain();
    this.echoSend = ctx.createGain();
    this.echoSend.gain.value = 0;
    this.delay = ctx.createDelay(2);
    this.delay.delayTime.value = 0.36;
    const fb = ctx.createGain();
    fb.gain.value = 0.42;
    const echoTone = ctx.createBiquadFilter();
    echoTone.type = 'lowpass';
    echoTone.frequency.value = 3500;
    this.echoSend.connect(this.delay).connect(echoTone).connect(fb).connect(this.delay);
    echoTone.connect(this.master);

    this.hallSend = ctx.createGain();
    this.hallSend.gain.value = 0;
    const conv = ctx.createConvolver();
    conv.buffer = makeImpulse(ctx, 3.2, 2.6);
    this.hallSend.connect(conv).connect(this.master);

    src.connect(this.lp).connect(radioIn);
    radioOut.connect(this.master);
    radioOut.connect(this.echoSend);
    radioOut.connect(this.hallSend);

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.55;
    this.freq = new Uint8Array(this.analyser.frequencyBinCount);
    this.master.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    this.applyEffects(true);
    return ctx;
  }

  async load(blob, autoplay = true) {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(blob);
    this.audio.src = this.url;
    this.audio.playbackRate = this.tempo;
    this.audio.preservesPitch = !this.vinyl;
    if (autoplay) await this.play();
  }

  async play() {
    this.ensureContext();
    try {
      await this.audio.play();
    } catch (e) {
      console.warn('play failed', e);
    }
  }

  pause() {
    this.audio.pause();
  }

  toggle() {
    if (this.audio.paused) return this.play();
    this.pause();
  }

  seek(t) {
    if (Number.isFinite(t)) this.audio.currentTime = Math.max(0, Math.min(t, this.duration || t));
  }

  get duration() {
    return Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
  }

  get currentTime() {
    return this.audio.currentTime || 0;
  }

  get paused() {
    return this.audio.paused;
  }

  setTempo(rate) {
    this.tempo = Math.max(0.5, Math.min(1.5, rate));
    this.audio.playbackRate = this.tempo;
  }

  setVinyl(on) {
    this.vinyl = on;
    this.audio.preservesPitch = !on;
    // manche Browser übernehmen die Änderung erst nach erneutem Setzen der Rate
    this.audio.playbackRate = this.tempo;
  }

  setEffect(id, on) {
    this.active[id] = on;
    this.applyEffects();
  }

  setEffectAmount(id, amount) {
    this.amounts[id] = Math.max(0, Math.min(1, amount));
    this.applyEffects();
  }

  applyEffects(instant = false) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const tc = instant ? 0.001 : 0.08;
    const a = (id) => (this.active[id] ? this.amounts[id] : 0);

    const u = a('underwater');
    this.lp.frequency.setTargetAtTime(20000 * Math.pow(380 / 20000, u), now, tc);
    this.lp.Q.setTargetAtTime(0.7 + u * 7, now, tc);

    const r = a('radio');
    this.radioDry.gain.setTargetAtTime(1 - r, now, tc);
    this.radioWet.gain.setTargetAtTime(r * 1.6, now, tc);

    this.echoSend.gain.setTargetAtTime(a('echo') * 0.75, now, tc);
    this.hallSend.gain.setTargetAtTime(a('hall') * 0.9, now, tc);
  }

  // Live-Merkmale für den Visualizer (pro Frame aufrufen)
  features() {
    const L = this.live;
    if (!this.analyser || this.audio.paused) {
      L.energy *= 0.95;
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
    const bass = avg(1, 5);
    const mid = avg(5, 60);
    const treble = avg(60, 300);
    L.bass = bass;
    L.mid = mid;
    L.treble = Math.min(1, treble * 2.2);
    L.energy = Math.min(1, bass * 0.45 + mid * 0.9 + treble * 0.6);

    // einfache Beat-Erkennung über Bass-Anstieg
    const now = performance.now();
    const flux = bass - this.bassAvg;
    this.bassAvg += (bass - this.bassAvg) * 0.08;
    L.beat = false;
    if (flux > 0.12 && bass > 0.35 && now - this.lastBeat > 200) {
      L.beat = true;
      L.beatStrength = Math.min(1, flux * 3);
      this.lastBeat = now;
    }
    return L;
  }
}
