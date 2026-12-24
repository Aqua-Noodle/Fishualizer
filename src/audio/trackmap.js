// Analysiert einen kompletten Song vorab und erzeugt eine "Streckenkarte":
// Energieverlauf, Bass-Einsätze (Beats) mit Stärke und große Momente (Drops).
// Damit kann der Visualizer Brecher so platzieren, dass der Sprung genau auf
// dem Beat passiert.

import { spectralAnalysis, estimateTempo, summarizeFeatures, BAND_COUNT } from './features.js';

export const MAP_VERSION = 4;
export const ANALYSIS_RATE = 22050;
const HOP = 512;
const PACK = 4; // Energieverlauf nur jeden 4. Wert speichern (er ist ohnehin stark geglättet)

// Kompaktes Speicherformat: rund 30 KB pro Song statt 200 KB
export function packMap(m) {
  const n = Math.ceil(m.energy.length / PACK);
  const energy = new Uint8Array(n);
  for (let i = 0; i < n; i++) energy[i] = Math.round(m.energy[i * PACK] * 255);
  return {
    version: MAP_VERSION,
    duration: m.duration,
    dt: m.dt * PACK,
    features: m.features,
    bandFps: m.bandFps,
    bandCount: m.bandCount,
    bands: m.bands instanceof Uint8Array ? m.bands : Uint8Array.from(m.bands),
    energy,
    beatT: Float32Array.from(m.beats, (b) => b.t),
    beatS: Uint8Array.from(m.beats, (b) => Math.round(b.s * 255)),
    drops: m.drops,
  };
}

export function unpackMap(p) {
  return {
    ...p,
    energy: Float32Array.from(p.energy, (x) => x / 255),
    beats: Array.from(p.beatT, (t, i) => ({ t, s: p.beatS[i] / 255 })),
  };
}

// Reine Berechnung (läuft im Worker). channels: Float32Array pro Kanal.
export function analyzeChannels(channels, sampleRate) {
  const n = channels[0].length;
  const mono = channels[0];
  if (channels.length > 1) {
    for (let ch = 1; ch < channels.length; ch++) for (let i = 0; i < n; i++) mono[i] += channels[ch][i];
    for (let i = 0; i < n; i++) mono[i] /= channels.length;
  }
  const buf = { sampleRate, duration: n / sampleRate };
  const frames = Math.floor(n / HOP);
  const dt = HOP / buf.sampleRate;
  const rms = new Float32Array(frames);
  const bass = new Float32Array(frames);

  // Einfache Filter: Tiefpass (~150 Hz) für den Bass
  const a = Math.exp((-2 * Math.PI * 150) / buf.sampleRate);
  let lp = 0, lp2 = 0;
  for (let f = 0; f < frames; f++) {
    let sr = 0, sb = 0;
    for (let k = 0; k < HOP; k++) {
      const x = mono[f * HOP + k];
      lp = (1 - a) * x + a * lp;
      lp2 = (1 - a) * lp + a * lp2;
      sr += x * x;
      sb += lp2 * lp2;
    }
    rms[f] = Math.sqrt(sr / HOP);
    bass[f] = Math.sqrt(sb / HOP);
  }

  const energy = normalize(smooth(rms, Math.round(1.2 / dt)), 0.97);

  // Onset-Funktion: positiver Anstieg der (log-)Bass-Energie + etwas Breitband
  const onset = new Float32Array(frames);
  for (let f = 1; f < frames; f++) {
    const b = Math.log1p(bass[f] * 100) - Math.log1p(bass[f - 1] * 100);
    const r = Math.log1p(rms[f] * 50) - Math.log1p(rms[f - 1] * 50);
    onset[f] = Math.max(0, b) + 0.35 * Math.max(0, r);
  }
  const win = Math.round(0.5 / dt);
  const beats = [];
  let lastBeat = -1e9;
  for (let f = 2; f < frames - 2; f++) {
    const v = onset[f];
    if (v <= 0) continue;
    let isMax = true;
    for (let k = -3; k <= 3; k++) if (k && onset[f + k] > v) { isMax = false; break; }
    if (!isMax) continue;
    let mean = 0, cnt = 0;
    for (let k = Math.max(0, f - win); k < Math.min(frames, f + win); k++) { mean += onset[k]; cnt++; }
    mean /= cnt;
    if (v > mean * 1.6 + 0.02 && (f - lastBeat) * dt > 0.11) {
      beats.push({ t: f * dt, v, e: energy[f] });
      lastBeat = f;
    }
  }
  // Stärke 0..1 über Rangfolge (robust gegen Lautheit)
  const sorted = beats.map((b) => b.v).sort((x, y) => x - y);
  for (const b of beats) {
    const rank = lowerBound(sorted, b.v) / Math.max(1, sorted.length - 1);
    b.s = Math.min(1, rank * 0.75 + b.e * 0.35);
  }

  // Drops: Energie springt nach ruhigerem Teil deutlich nach oben
  const drops = [];
  const look = Math.round(4 / dt);
  let lastDrop = -1e9;
  for (let f = look; f < frames - 1; f++) {
    let before = 0;
    for (let k = f - look; k < f - Math.round(0.5 / dt); k++) before += energy[k];
    before /= look - Math.round(0.5 / dt);
    if (energy[f] > 0.72 && before < 0.5 && energy[f] - before > 0.3 && (f - lastDrop) * dt > 12) {
      drops.push(f * dt);
      lastDrop = f;
    }
  }

  // Klang-Merkmale (Tonart, Tempo, Klangfarbe) + Spektrogramm für die Wellen
  const spec = spectralAnalysis(mono, buf.sampleRate);
  const tempo = estimateTempo(onset, dt);
  const features = summarizeFeatures({ spec, tempo, rms, drops, duration: buf.duration });

  return packMap({
    duration: buf.duration,
    dt,
    features,
    bandFps: spec.bandFps,
    bandCount: BAND_COUNT,
    bands: spec.bands,
    energy,
    beats,
    drops,
  });
}

function smooth(arr, w) {
  const out = new Float32Array(arr.length);
  let acc = 0;
  const half = Math.max(1, Math.floor(w / 2));
  for (let i = 0; i < arr.length + half; i++) {
    if (i < arr.length) acc += arr[i];
    if (i - 2 * half - 1 >= 0) acc -= arr[i - 2 * half - 1];
    const c = i - half;
    if (c >= 0 && c < arr.length) {
      const lo = Math.max(0, c - half);
      const hi = Math.min(arr.length - 1, c + half);
      out[c] = acc / (hi - lo + 1);
    }
  }
  return out;
}

function normalize(arr, pct) {
  const s = Array.from(arr).sort((a, b) => a - b);
  const top = s[Math.floor(s.length * pct)] || 1;
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) out[i] = Math.min(1, arr[i] / (top || 1));
  return out;
}

function lowerBound(arr, v) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (arr[m] < v) lo = m + 1;
    else hi = m;
  }
  return lo;
}

// Aus der Streckenkarte einen Kurs bauen: Position s(t), Brecher, Bojen.
export function buildCourse(map, rng) {
  const { dt, energy, beats } = map;
  const speedOf = (e) => 7 + 10 * e;
  const sTable = new Float32Array(energy.length + 1);
  for (let i = 0; i < energy.length; i++) sTable[i + 1] = sTable[i] + speedOf(energy[i]) * dt;

  const sAt = (t) => {
    const f = t / dt;
    if (f <= 0) return f * dt * speedOf(energy[0] || 0);
    const i = Math.floor(f);
    if (i >= energy.length) return sTable[energy.length] + (t - energy.length * dt) * speedOf(0.3);
    return sTable[i] + (f - i) * (sTable[i + 1] - sTable[i]);
  };
  const speedAt = (t) => speedOf(energy[Math.max(0, Math.min(energy.length - 1, Math.floor(t / dt)))] || 0);
  // Umkehrung: Zeit an Kursposition u
  const tAt = (u) => {
    if (u <= 0) return u / speedOf(energy[0] || 0);
    const total = sTable[energy.length];
    if (u >= total) return energy.length * dt + (u - total) / speedOf(0.3);
    let lo = 0, hi = energy.length;
    while (lo < hi - 1) {
      const m = (lo + hi) >> 1;
      if (sTable[m] <= u) lo = m;
      else hi = m;
    }
    const span = sTable[lo + 1] - sTable[lo] || 1;
    return (lo + (u - sTable[lo]) / span) * dt;
  };
  // Spektrum (8 Bänder, 0..255) zum Zeitpunkt t
  const nb = map.bandCount || 8;
  const bandFrames = map.bands ? Math.floor(map.bands.length / nb) : 0;
  const tmp = new Array(nb).fill(0);
  const bandsAt = (t) => {
    if (!bandFrames || t < 0) return null;
    const fi = Math.min(bandFrames - 1, Math.floor(t * map.bandFps));
    for (let b = 0; b < nb; b++) tmp[b] = map.bands[fi * nb + b];
    return tmp;
  };

  // Starke Beats werden zu Brechern (Wellenkämmen). Der Jetski erreicht den
  // Kamm genau auf dem Beat und hebt durch die Physik ab – je höher die Welle,
  // desto höher der Sprung.
  const swells = [];
  const gates = [];
  const splashes = [];
  let lastSwell = -9;
  let lastGate = -9;
  for (const b of beats) {
    if (b.t < 2.0) continue;
    if (b.s > 0.62 && b.t - lastSwell > 1.15) {
      const k = Math.pow((b.s - 0.62) / 0.38, 1.3);
      swells.push({ t: b.t, u: sAt(b.t), s: b.s, a: 0.7 + 2.7 * k, wf: 3.2 + k * 1.2, wb: 0.9 + k * 0.3 });
      lastSwell = b.t;
    } else if (b.s > 0.45 && b.t - lastGate > 0.9 && b.t - lastSwell > 0.6) {
      gates.push({ t: b.t, u: sAt(b.t), color: rng.pick(['#ff4d3d', '#ffcc33', '#3ddc84', '#4da6ff']) });
      lastGate = b.t;
    } else {
      splashes.push({ t: b.t, s: b.s });
    }
  }
  return { sAt, tAt, bandsAt, speedAt, swells, gates, splashes, drops: map.drops, energyAt: (t) => energy[Math.max(0, Math.min(energy.length - 1, Math.floor(t / dt)))] || 0 };
}
