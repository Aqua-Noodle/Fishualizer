// Klang-Merkmale eines Songs (ohne KI): Spektrum, Tonart (Dur/Moll), Tempo,
// Klangfarbe. Dazu ein grobes Spektrogramm in 8 Bändern für die Visualizer-Wellen.

const N = 2048;
const BAND_EDGES = [40, 90, 180, 350, 700, 1400, 2800, 5600, 9500];
export const BAND_COUNT = BAND_EDGES.length - 1;

// Krumhansl-Kessler-Profile für Dur/Moll
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'H'];

const clamp01 = (x) => Math.max(0, Math.min(1, x));

// ------------------------------------------------------------------ FFT (radix 2)
function makeFft(n) {
  const levels = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < levels; b++) r |= ((i >> b) & 1) << (levels - 1 - b);
    rev[i] = r;
  }
  const cos = new Float32Array(n / 2), sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  return (re, im) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const tr = re[i + j + half] * cos[k] + im[i + j + half] * sin[k];
          const ti = -re[i + j + half] * sin[k] + im[i + j + half] * cos[k];
          re[i + j + half] = re[i + j] - tr;
          im[i + j + half] = im[i + j] - ti;
          re[i + j] += tr;
          im[i + j] += ti;
        }
      }
    }
  };
}

function pearson(a, b) {
  const n = a.length;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return num / Math.sqrt(da * db || 1);
}

// ------------------------------------------------------------------ Spektrale Analyse
export function spectralAnalysis(mono, sr) {
  const fft = makeFft(N);
  const hop = N; // ~0,09 s pro Schritt bei 22 kHz
  const frames = Math.max(1, Math.floor((mono.length - N) / hop) + 1);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const re = new Float32Array(N), im = new Float32Array(N);
  const binHz = sr / N;
  const bin = (hz) => Math.min(N / 2 - 1, Math.max(1, Math.round(hz / binHz)));
  const bandBins = BAND_EDGES.map(bin);
  const chromaBin = new Int8Array(N / 2).fill(-1);
  for (let k = bin(110); k <= bin(2000); k++) {
    const midi = 12 * Math.log2((k * binHz) / 440) + 69;
    chromaBin[k] = ((Math.round(midi) % 12) + 12) % 12;
  }

  const bands = new Float32Array(frames * BAND_COUNT);
  const chroma = new Float64Array(12);
  let prev = new Float32Array(N / 2), mag = new Float32Array(N / 2);
  let wSum = 0, centroidSum = 0, flatSum = 0, subSum = 0, vocalSum = 0, fluxSum = 0;
  const frameLoud = new Float32Array(frames);

  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < N; i++) {
      re[i] = (mono[off + i] || 0) * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let total = 0, cNum = 0, logSum = 0, linSum = 0, cnt = 0, sub = 0, vocal = 0, flux = 0;
    for (let k = 1; k < N / 2; k++) {
      const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      mag[k] = m;
      const hz = k * binHz;
      if (hz >= 40 && hz <= 9500) {
        total += m;
        cNum += m * hz;
      }
      if (hz >= 200 && hz <= 6000) {
        logSum += Math.log(m + 1e-6);
        linSum += m;
        cnt++;
      }
      if (hz < 60) sub += m;
      if (hz >= 300 && hz <= 3400) vocal += m;
      const d = m - prev[k];
      if (d > 0) flux += d;
      if (chromaBin[k] >= 0) chroma[chromaBin[k]] += m;
    }
    for (let b = 0; b < BAND_COUNT; b++) {
      let s = 0;
      for (let k = bandBins[b]; k < bandBins[b + 1]; k++) s += mag[k];
      bands[f * BAND_COUNT + b] = s / Math.max(1, bandBins[b + 1] - bandBins[b]);
    }
    frameLoud[f] = total;
    if (total > 1e-3) {
      const w = total;
      wSum += w;
      centroidSum += (cNum / total) * w;
      flatSum += (Math.exp(logSum / cnt) / (linSum / cnt + 1e-9)) * w;
      subSum += (sub / (total + sub)) * w;
      vocalSum += (vocal / total) * w;
      fluxSum += (flux / (total + 1e-9)) * w;
    }
    [prev, mag] = [mag, prev];
  }

  // Bänder normalisieren (pro Band 95. Perzentil) und als Bytes speichern
  const bandBytes = new Uint8Array(frames * BAND_COUNT);
  for (let b = 0; b < BAND_COUNT; b++) {
    const vals = [];
    for (let f = 0; f < frames; f++) vals.push(bands[f * BAND_COUNT + b]);
    vals.sort((x, y) => x - y);
    const top = vals[Math.floor(vals.length * 0.95)] || 1;
    let sm = 0;
    for (let f = 0; f < frames; f++) {
      const v = Math.min(1, bands[f * BAND_COUNT + b] / top);
      sm = sm * 0.35 + v * 0.65;
      bandBytes[f * BAND_COUNT + b] = Math.round(sm * 255);
    }
  }

  // Tonart: Chroma mit allen 24 Dur/Moll-Profilen vergleichen
  let bestMaj = -2, bestMin = -2, keyMaj = 0, keyMin = 0;
  const rot = (p, r) => p.map((_, i) => p[(i - r + 12) % 12]);
  for (let r = 0; r < 12; r++) {
    const cM = pearson(chroma, rot(MAJOR, r));
    const cm = pearson(chroma, rot(MINOR, r));
    if (cM > bestMaj) [bestMaj, keyMaj] = [cM, r];
    if (cm > bestMin) [bestMin, keyMin] = [cm, r];
  }
  const diff = bestMaj - bestMin;
  const major = 1 / (1 + Math.exp(-diff * 12));
  const isMajor = diff >= 0;

  wSum = wSum || 1;
  return {
    bandFps: sr / hop,
    bands: bandBytes,
    frameLoud,
    centroid: centroidSum / wSum,
    flatness: flatSum / wSum,
    subRatio: subSum / wSum,
    vocalRatio: vocalSum / wSum,
    fluxRatio: fluxSum / wSum,
    key: `${NOTE_NAMES[isMajor ? keyMaj : keyMin]} ${isMajor ? 'Dur' : 'Moll'}`,
    major,
    keyConfidence: clamp01(Math.abs(diff) * 4) * clamp01(Math.max(bestMaj, bestMin) * 1.5),
  };
}

// ------------------------------------------------------------------ Tempo aus der Onset-Funktion
export function estimateTempo(onset, dt) {
  const n = onset.length;
  const mean = onset.reduce((s, x) => s + x, 0) / Math.max(1, n);
  const o = onset.map((x) => x - mean);
  const ac0 = o.reduce((s, x) => s + x * x, 0) || 1;
  let best = 0, bestLag = 0, bestRaw = 0;
  const minLag = Math.round(60 / 200 / dt), maxLag = Math.round(60 / 60 / dt);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += o[i] * o[i + lag];
    const raw = s / ac0;
    const bpm = 60 / (lag * dt);
    // leichte Vorliebe für 90–140 BPM (vermeidet Halb-/Doppeltempo-Fehler)
    const w = Math.exp(-0.5 * (Math.log2(bpm / 118) / 0.6) ** 2);
    if (raw * w > best) {
      best = raw * w;
      bestLag = lag;
      bestRaw = raw;
    }
  }
  return { bpm: bestLag ? 60 / (bestLag * dt) : 110, regularity: clamp01(bestRaw * 2.2) };
}

// ------------------------------------------------------------------ Merkmale zusammenfassen (alles 0..1)
export function summarizeFeatures({ spec, tempo, rms, drops, duration }) {
  const dbs = Array.from(rms, (x) => 20 * Math.log10(x + 1e-6)).filter((x) => x > -60).sort((a, b) => a - b);
  const pct = (p) => dbs[Math.floor(dbs.length * p)] ?? -40;
  const loudDb = pct(0.6);
  const f = {
    bpm: Math.round(tempo.bpm),
    tempo: clamp01((tempo.bpm - 70) / 90),
    regularity: tempo.regularity,
    loudness: clamp01((loudDb + 32) / 24),
    dynamics: clamp01((pct(0.92) - pct(0.15)) / 24),
    brightness: clamp01((spec.centroid - 900) / 2600),
    distortion: clamp01((spec.flatness - 0.08) / 0.32),
    percussive: clamp01((spec.fluxRatio - 0.08) / 0.32),
    subBass: clamp01(spec.subRatio * 9),
    vocal: clamp01((spec.vocalRatio - 0.3) / 0.4),
    major: spec.major,
    keyConfidence: spec.keyConfidence,
    key: spec.key,
    drama: clamp01((drops.length / Math.max(60, duration)) * 90),
  };
  // grobe Klangtypen
  f.types = {
    electronic: clamp01(0.4 * f.subBass + 0.35 * f.regularity + 0.25 * (1 - f.distortion)),
    acoustic: clamp01(0.4 * (1 - f.percussive) + 0.3 * (1 - f.subBass) + 0.3 * (1 - f.distortion) - 0.15 * f.loudness + 0.1),
    rock: clamp01(0.45 * f.distortion + 0.35 * f.loudness + 0.2 * f.brightness),
    soft: clamp01(0.4 * (1 - f.loudness) + 0.3 * (1 - f.percussive) + 0.3 * (1 - f.distortion)),
    orchestral: clamp01(0.45 * f.dynamics + 0.3 * (1 - f.percussive) + 0.25 * (1 - f.subBass)),
    vocal: f.vocal,
  };
  for (const k of Object.keys(f)) if (typeof f[k] === 'number' && k !== 'bpm') f[k] = Math.round(f[k] * 1000) / 1000;
  for (const k of Object.keys(f.types)) f.types[k] = Math.round(f.types[k] * 1000) / 1000;
  return f;
}
