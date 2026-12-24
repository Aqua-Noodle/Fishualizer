// Umgebung = Tageszeit × Wetter. Die Strecke eines Songs bleibt immer gleich,
// die Umgebung wird bei jedem Abspielen neu ausgewürfelt.

export const TIMES = [
  {
    id: 'dawn',
    name: 'Morgengrauen',
    icon: '🌄',
    weight: 22,
    ui: { accent: '#ffad8f', accent2: '#b79cf0' },
    sky: { top: '#2e3f86', mid: '#9a7bc4', horizon: '#ffc3a0' },
    sun: { elev: 0.06, azim: 0.35, color: '#ffd9b0', size: 0.06, glow: 0.7, isMoon: false },
    light: { color: '#ffd2b8', intensity: 1.6, ambient: '#8c86c8', ambientIntensity: 1.1 },
    water: { deep: '#33468c', shallow: '#8f9ce0', foam: '#fff0ea', spec: '#ffe0c8', glint: '#fff3e6' },
    fog: { color: '#d9a6b8', density: 0.01 },
    spriteTint: '#f6e4e4',
    palmTint: '#c9b2c8',
    clouds: { color: '#ffd6e4', emissive: '#7a5a92', count: [1, 2] },
    stars: 0.25,
    extras: { gulls: true },
  },
  {
    id: 'day',
    name: 'Mittag',
    icon: '☀️',
    weight: 26,
    ui: { accent: '#ffd84a', accent2: '#5ad1ff' },
    sky: { top: '#1f6fdc', mid: '#55a8f2', horizon: '#c9ecff' },
    sun: { elev: 0.75, azim: 0.15, color: '#fffbe8', size: 0.045, glow: 0.45, isMoon: false },
    light: { color: '#fff6e5', intensity: 2.2, ambient: '#a9d4ff', ambientIntensity: 1.25 },
    water: { deep: '#0f74b8', shallow: '#3fd6e0', foam: '#ffffff', spec: '#ffffff', glint: '#ffffff' },
    fog: { color: '#b8e2fb', density: 0.006 },
    spriteTint: '#ffffff',
    palmTint: '#ffffff',
    clouds: { color: '#ffffff', emissive: '#8fb8e8', count: [1, 3] },
    stars: 0,
    extras: { gulls: true, fish: true },
  },
  {
    id: 'sunset',
    name: 'Sonnenuntergang',
    icon: '🌅',
    weight: 26,
    ui: { accent: '#ffb347', accent2: '#ff7a8f' },
    sky: { top: '#352066', mid: '#d84f6f', horizon: '#ffb347' },
    sun: { elev: 0.035, azim: -0.15, color: '#ffcf6a', size: 0.09, glow: 1.0, isMoon: false },
    light: { color: '#ffae6b', intensity: 1.9, ambient: '#a0609a', ambientIntensity: 1.0 },
    water: { deep: '#3e2870', shallow: '#d8688a', foam: '#ffe6cc', spec: '#ffd27a', glint: '#fff0b0' },
    fog: { color: '#f08a72', density: 0.009 },
    spriteTint: '#ffdccb',
    palmTint: '#6b3a5e',
    clouds: { color: '#ffb18c', emissive: '#9a3f6a', count: [1, 3] },
    stars: 0.1,
    extras: { gulls: true },
  },
  {
    id: 'night',
    name: 'Nacht',
    icon: '🌙',
    weight: 22,
    ui: { accent: '#7fb2ff', accent2: '#c9a8ff' },
    sky: { top: '#03061a', mid: '#0d1840', horizon: '#243a72' },
    sun: { elev: 0.12, azim: 0.3, color: '#dfe8ff', size: 0.05, glow: 0.35, isMoon: true },
    light: { color: '#a9bcff', intensity: 0.85, ambient: '#33468a', ambientIntensity: 1.0 },
    water: { deep: '#0a1a44', shallow: '#2a4f9a', foam: '#8fe9f2', spec: '#cfe0ff', glint: '#e8f0ff' },
    fog: { color: '#13224d', density: 0.012 },
    spriteTint: '#9aa9de',
    palmTint: '#4a5890',
    clouds: { color: '#33437a', emissive: '#0c1430', count: [0, 1] },
    stars: 1,
    night: true,
    extras: { glow: true, fireworks: true, buoyLights: true, lighthouse: true },
  },
];

export const WEATHERS = [
  { id: 'clear', name: 'Klar', icon: '✨', weight: 40 },
  { id: 'cloudy', name: 'Wolkig', icon: '☁️', weight: 20 },
  { id: 'fog', name: 'Nebel', icon: '🌫️', weight: 11 },
  { id: 'rain', name: 'Regen', icon: '🌧️', weight: 10 },
  { id: 'storm', name: 'Gewitter', icon: '⛈️', weight: 6, rare: true },
  { id: 'snow', name: 'Schnee', icon: '❄️', weight: 7, rare: true },
  { id: 'aurora', name: 'Polarlicht', icon: '🌌', weight: 6, rare: true, onlyNight: true },
];

// ------------------------------------------------------------------ Farb-Helfer
function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
export function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex(A.map((v, i) => v + (B[i] - v) * t));
}
function grey(h) {
  const [r, g, b] = hexToRgb(h);
  const l = r * 0.3 + g * 0.59 + b * 0.11;
  return rgbToHex([l, l, l]);
}
const desat = (h, t) => mix(h, grey(h), t);
const darken = (h, t) => mix(h, '#000000', t);

const clone = (o) => JSON.parse(JSON.stringify(o));

export function composeEnvironment(timeId, weatherId) {
  const time = TIMES.find((t) => t.id === timeId) || TIMES[1];
  let weather = WEATHERS.find((w) => w.id === weatherId) || WEATHERS[0];
  if (weather.onlyNight && !time.night) weather = WEATHERS[0];
  const m = clone(time);
  m.id = `${time.id}-${weather.id}`;
  m.time = time.id;
  m.weather = weather.id;
  m.name = weather.id === 'clear' ? time.name : `${time.name} · ${weather.name}`;
  m.icon = weather.id === 'clear' ? time.icon : `${time.icon}${weather.icon}`;
  m.rare = !!weather.rare;
  m.islands = 'tropical';
  m.waveScale = 1;

  const tintSky = (fn) => {
    m.sky.top = fn(m.sky.top);
    m.sky.mid = fn(m.sky.mid);
    m.sky.horizon = fn(m.sky.horizon);
  };

  switch (weather.id) {
    case 'clear':
      m.clouds.count = [0, Math.max(1, m.clouds.count[1] - 1)];
      break;
    case 'cloudy':
      m.clouds.count = [3, 5];
      m.sun.glow *= 0.5;
      tintSky((c) => desat(c, 0.15));
      break;
    case 'fog':
      m.fog.density *= 3.2;
      m.fog.color = mix(m.fog.color, m.sky.horizon, 0.5);
      m.sun.glow *= 0.4;
      m.stars *= 0.3;
      m.clouds.count = [0, 1];
      break;
    case 'rain':
      tintSky((c) => darken(desat(c, 0.4), 0.2));
      m.fog.color = darken(desat(m.fog.color, 0.4), 0.15);
      m.fog.density *= 1.6;
      m.light.intensity *= 0.7;
      m.sun.glow *= 0.25;
      m.stars = 0;
      m.clouds = { color: desat(m.clouds.color, 0.5), emissive: darken(m.clouds.emissive, 0.3), count: [3, 5] };
      m.extras.rain = true;
      m.extras.fireworks = false;
      m.waveScale = 1.25;
      break;
    case 'storm':
      tintSky((c) => darken(desat(c, 0.6), 0.4));
      m.fog.color = darken(desat(m.fog.color, 0.6), 0.35);
      m.fog.density *= 2;
      m.light.intensity *= 0.6;
      m.sun.size = 0;
      m.sun.glow = 0;
      m.stars = 0;
      m.clouds = { color: '#5c6676', emissive: '#1c222c', count: [4, 6] };
      m.water.deep = darken(desat(m.water.deep, 0.5), 0.2);
      m.water.shallow = desat(m.water.shallow, 0.5);
      m.extras.rain = true;
      m.extras.lightning = true;
      m.extras.lighthouse = true;
      m.extras.buoyLights = true;
      m.extras.fireworks = false;
      m.extras.gulls = false;
      m.islands = 'rocky';
      m.waveScale = 1.6;
      break;
    case 'snow':
      tintSky((c) => mix(desat(c, 0.35), '#dfe8f5', 0.18));
      m.fog.color = mix(m.fog.color, '#e6eef8', 0.35);
      m.fog.density *= 1.5;
      m.clouds = { color: '#eef3fa', emissive: '#7c8ca8', count: [2, 4] };
      m.extras.snow = true;
      m.extras.gulls = false;
      m.extras.fish = false;
      m.islands = 'ice';
      m.palmTint = '#ffffff';
      break;
    case 'aurora':
      m.extras.aurora = true;
      m.stars = 0.9;
      m.islands = 'ice';
      m.water.deep = '#041a2a';
      m.water.shallow = '#11606e';
      m.water.foam = '#b8ffe8';
      m.water.glint = '#c8ffe8';
      break;
  }
  return m;
}

function weighted(list, r) {
  const total = list.reduce((s, e) => s + e.weight, 0);
  let x = r * total;
  for (const e of list) {
    x -= e.weight;
    if (x <= 0) return e;
  }
  return list[list.length - 1];
}

export function randomEnvironment(excludeId, rnd = Math.random) {
  for (let i = 0; i < 10; i++) {
    const t = weighted(TIMES, rnd());
    const w = weighted(WEATHERS.filter((x) => !x.onlyNight || t.night), rnd());
    const env = composeEnvironment(t.id, w.id);
    if (env.id !== excludeId) return env;
  }
  return composeEnvironment('day', 'clear');
}

// Feste Umgebung für eine Stimmung/Tageszeit (Details wie Inseln & Wolken variieren trotzdem)
export function themedEnvironment(category) {
  const th = category.theme;
  const env = composeEnvironment(th.time, th.weather);
  env.waveBoost = th.waves || 1;
  env.mazeTheme = th.maze;
  if (th.fireworks) env.extras.fireworks = true;
  env.themed = category.id;
  if (env.name !== category.name) env.name = `${category.name} · ${env.name}`;
  env.icon = category.icon;
  return env;
}
