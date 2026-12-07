// Stimmungen & Tageszeiten: jeder Song bekommt pro Kategorie einen Wert 0..1.
// Er gehört zu allen Kategorien über der Schwelle – liegt er überall darunter,
// kommt er in die zwei Kategorien mit dem höchsten Wert (getrennt für
// Tageszeiten und Stimmungen). Eigene Korrekturen haben immer Vorrang.

const THRESHOLD = 0.62;
const c01 = (x) => Math.max(0, Math.min(1, x));
const bell = (x, center, width) => Math.exp(-0.5 * ((x - center) / width) ** 2);

// Dur/Moll nur so stark werten, wie die Erkennung sicher ist
const happy = (f) => 0.5 + (f.major - 0.5) * (0.4 + 0.6 * f.keyConfidence);
const midTempo = (f) => bell(f.bpm, 100, 20);
const danceTempo = (f) => bell(f.bpm, 124, 14);

export const CATEGORIES = [
  // ---------------------------------------------------------------- Tageszeiten
  {
    id: 'morning', kind: 'time', name: 'Morgen', icon: '🌄',
    theme: { time: 'dawn', weather: 'clear', maze: 'roses' },
    score: (f) => 0.3 * midTempo(f) + 0.25 * f.brightness + 0.25 * happy(f) + 0.2 * (1 - f.distortion),
  },
  {
    id: 'noon', kind: 'time', name: 'Mittag', icon: '☀️',
    theme: { time: 'day', weather: 'clear', maze: 'hedge' },
    score: (f) => 0.3 * f.loudness + 0.25 * f.tempo + 0.2 * f.brightness + 0.25 * happy(f),
  },
  {
    id: 'evening', kind: 'time', name: 'Abend', icon: '🌅',
    theme: { time: 'sunset', weather: 'clear', maze: 'ruins' },
    score: (f) => 0.3 * (1 - f.brightness) + 0.25 * midTempo(f) + 0.2 * (1 - f.percussive) + 0.25 * Math.max(f.types.acoustic, f.types.soft),
  },
  {
    id: 'night', kind: 'time', name: 'Nacht', icon: '🌙',
    theme: { time: 'night', weather: 'clear', maze: 'stone' },
    score: (f) => 0.3 * (1 - f.brightness) + 0.25 * (1 - happy(f)) + 0.25 * Math.max(f.subBass, 1 - f.tempo) + 0.2 * f.types.electronic,
  },
  // ---------------------------------------------------------------- Stimmungen
  {
    id: 'energetic', kind: 'mood', name: 'Energiegeladen', icon: '⚡',
    theme: { time: 'day', weather: 'clear', maze: 'hedge', waves: 1.5 },
    score: (f) => 0.35 * f.loudness + 0.25 * f.tempo + 0.2 * f.brightness + 0.2 * f.percussive,
  },
  {
    id: 'dance', kind: 'mood', name: 'Tanzen', icon: '💃',
    theme: { time: 'night', weather: 'clear', maze: 'stone', fireworks: true },
    score: (f) => 0.35 * f.regularity + 0.25 * danceTempo(f) + 0.25 * f.subBass + 0.15 * f.types.electronic,
  },
  {
    id: 'romantic', kind: 'mood', name: 'Romantisch', icon: '💗',
    theme: { time: 'sunset', weather: 'clear', maze: 'roses', waves: 0.6 },
    score: (f) => 0.25 * (1 - f.tempo) + 0.2 * (1 - f.loudness) + 0.2 * happy(f) + 0.2 * Math.max(f.types.acoustic, f.types.soft, f.types.orchestral) + 0.15 * (1 - f.brightness),
  },
  {
    id: 'sad', kind: 'mood', name: 'Traurig', icon: '🌧️',
    theme: { time: 'sunset', weather: 'rain', maze: 'moss', waves: 0.8 },
    score: (f) => 0.3 * (1 - f.tempo) + 0.3 * (1 - happy(f)) + 0.2 * (1 - f.brightness) + 0.1 * (1 - f.loudness) + 0.1 * (1 - f.percussive),
  },
  {
    id: 'chill', kind: 'mood', name: 'Chillig', icon: '😌',
    theme: { time: 'dawn', weather: 'fog', maze: 'hedge', waves: 0.7 },
    score: (f) => 0.3 * midTempo(f) + 0.25 * (1 - f.dynamics) + 0.25 * (1 - f.loudness) + 0.2 * (1 - f.distortion),
  },
  {
    id: 'epic', kind: 'mood', name: 'Episch', icon: '🏔️',
    theme: { time: 'day', weather: 'storm', maze: 'moss', waves: 1.4 },
    score: (f) => 0.35 * f.dynamics + 0.3 * f.drama + 0.2 * f.types.orchestral + 0.15 * f.loudness,
  },
  {
    id: 'dreamy', kind: 'mood', name: 'Verträumt', icon: '✨',
    theme: { time: 'night', weather: 'aurora', maze: 'ice', waves: 0.8 },
    score: (f) => 0.25 * (1 - f.tempo) + 0.25 * (1 - f.percussive) + 0.2 * (1 - f.distortion) + 0.15 * f.brightness + 0.15 * happy(f),
  },
  {
    id: 'wild', kind: 'mood', name: 'Wild', icon: '🔥',
    theme: { time: 'day', weather: 'storm', maze: 'moss', waves: 1.8 },
    score: (f) => 0.3 * f.tempo + 0.3 * f.distortion + 0.25 * f.loudness + 0.15 * (1 - happy(f)),
  },
  {
    id: 'cozy', kind: 'mood', name: 'Gemütlich', icon: '☕',
    theme: { time: 'night', weather: 'snow', maze: 'ice', waves: 0.6 },
    score: (f) => 0.3 * (1 - f.loudness) + 0.3 * f.types.acoustic + 0.2 * (1 - f.tempo) + 0.2 * (1 - f.brightness),
  },
];

export const categoryById = (id) => CATEGORIES.find((c) => c.id === id);

// Tageszeit nach der Uhr
export function currentTimeCategory(date = new Date()) {
  const h = date.getHours();
  if (h >= 5 && h < 11) return 'morning';
  if (h >= 11 && h < 17) return 'noon';
  if (h >= 17 && h < 22) return 'evening';
  return 'night';
}

// Rohwerte -> innerhalb der eigenen Bibliothek kalibriert (damit Kategorien nicht leer bleiben)
function calibrate(rawById) {
  const ids = [...rawById.keys()];
  if (ids.length < 12) return rawById;
  const out = new Map(ids.map((id) => [id, {}]));
  for (const c of CATEGORIES) {
    const sorted = ids.map((id) => rawById.get(id)[c.id]).sort((a, b) => a - b);
    for (const id of ids) {
      const v = rawById.get(id)[c.id];
      let lo = 0, hi = sorted.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (sorted[m] < v) lo = m + 1;
        else hi = m;
      }
      const pct = lo / (sorted.length - 1);
      out.get(id)[c.id] = 0.5 * v + 0.5 * pct;
    }
  }
  return out;
}

// features: Map songId -> Merkmale; overrides: { songId: { add: [], remove: [] } }
export function categorize(features, overrides = {}) {
  const raw = new Map();
  for (const [id, f] of features) {
    const s = {};
    for (const c of CATEGORIES) {
      try {
        s[c.id] = c01(c.score(f));
      } catch {
        s[c.id] = 0;
      }
    }
    raw.set(id, s);
  }
  const scores = calibrate(raw);
  const members = new Map(CATEGORIES.map((c) => [c.id, new Set()]));
  for (const [id, s] of scores) {
    for (const kind of ['time', 'mood']) {
      const cats = CATEGORIES.filter((c) => c.kind === kind);
      const hit = cats.filter((c) => s[c.id] >= THRESHOLD);
      const chosen = hit.length ? hit : [...cats].sort((a, b) => s[b.id] - s[a.id]).slice(0, 2);
      for (const c of chosen) members.get(c.id).add(id);
    }
  }
  for (const [id, o] of Object.entries(overrides)) {
    for (const cid of o.remove || []) members.get(cid)?.delete(id);
    for (const cid of o.add || []) members.get(cid)?.add(id);
  }
  return { scores, members };
}
