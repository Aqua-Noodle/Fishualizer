// Pixelart-Werkzeug: Sprites werden pixelgenau (ohne Anti-Aliasing) in einen
// Puffer gezeichnet, automatisch umrandet und als Canvas ausgegeben.
// Alle Figuren und Objekte hier sind eigene Entwürfe.

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export class PixelCanvas {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
  }

  px(x, y, color) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    if (color === null) {
      this.data[i + 3] = 0;
      return;
    }
    const [r, g, b] = hexToRgb(color);
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
    this.data[i + 3] = 255;
  }

  get(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return this.data[(y * this.w + x) * 4 + 3];
  }

  rect(x, y, w, h, color) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.px(x + i, y + j, color);
  }

  // Polygon per Scanline, getestet an Pixelmitten -> saubere Kanten.
  poly(points, color) {
    let minY = Infinity, maxY = -Infinity;
    for (const [, y] of points) {
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
      const cy = y + 0.5;
      const xs = [];
      for (let i = 0; i < points.length; i++) {
        const [x1, y1] = points[i];
        const [x2, y2] = points[(i + 1) % points.length];
        if ((y1 <= cy && y2 > cy) || (y2 <= cy && y1 > cy)) {
          xs.push(x1 + ((cy - y1) / (y2 - y1)) * (x2 - x1));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.ceil(xs[k] - 0.5); x <= Math.floor(xs[k + 1] - 0.5); x++) this.px(x, y, color);
      }
    }
  }

  ellipse(cx, cy, rx, ry, color) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.px(x, y, color);
      }
    }
  }

  line(x0, y0, x1, y1, color, thick = 1) {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1) * 2;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = x0 + (x1 - x0) * t;
      const y = y0 + (y1 - y0) * t;
      if (thick <= 1) this.px(Math.floor(x), Math.floor(y), color);
      else this.ellipse(x, y, thick / 2, thick / 2, color);
    }
  }

  // Färbt nur bereits gesetzte Pixel innerhalb einer Maske um (für Schattierung).
  shade(test, color) {
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) if (this.get(x, y) && test(x, y, this)) this.px(x, y, color);
  }

  // Ändert alle Pixel einer bestimmten Farbe, wenn test() zutrifft.
  recolor(fromHex, toHex, test = () => true) {
    const [r, g, b] = hexToRgb(fromHex);
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        const i = (y * this.w + x) * 4;
        if (this.data[i + 3] && this.data[i] === r && this.data[i + 1] === g && this.data[i + 2] === b && test(x, y))
          this.px(x, y, toHex);
      }
  }

  outline(color) {
    const add = [];
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (this.get(x, y)) continue;
        if (this.get(x - 1, y) || this.get(x + 1, y) || this.get(x, y - 1) || this.get(x, y + 1)) add.push([x, y]);
      }
    for (const [x, y] of add) this.px(x, y, color);
    return this;
  }

  // Zeichnet ein String-Raster: jedes Zeichen ist ein Palettenindex, '.' = leer.
  map(x0, y0, rows, palette) {
    rows.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        if (ch !== '.' && palette[ch]) this.px(x0 + x, y0 + y, palette[ch]);
      });
    });
  }

  toCanvas() {
    const c = document.createElement('canvas');
    c.width = this.w;
    c.height = this.h;
    const ctx = c.getContext('2d');
    ctx.putImageData(new ImageData(this.data, this.w, this.h), 0, 0);
    return c;
  }
}

// Mehrere Frames nebeneinander in einem Atlas.
export function makeStrip(frames) {
  const w = frames[0].w;
  const h = frames[0].h;
  const c = document.createElement('canvas');
  c.width = w * frames.length;
  c.height = h;
  const ctx = c.getContext('2d');
  frames.forEach((f, i) => ctx.drawImage(f.toCanvas(), i * w, 0));
  return { canvas: c, frameW: w, frameH: h, count: frames.length };
}

const OUT = '#16172b';

// ---------------------------------------------------------------- Jetski + Fahrerin
// Pose: 'ride' | 'bob' | 'air' | 'lean'
export const JETSKI_COLORS = {
  hull: '#f3f1e7',
  hullShade: '#b6c2cf',
  hullDark: '#7d8a9c',
  stripe: '#ff5b4f',
  stripeDark: '#b9323d',
  seat: '#2a2f48',
  seatHi: '#454d70',
  metal: '#8792a6',
  glass: '#6fe3ff',
  helmet: '#ffd23f',
  helmetShade: '#d9951c',
  visor: '#253f7a',
  visorHi: '#8fe8ff',
  skin: '#f0b087',
  skinShade: '#c27b5b',
  suit: '#2f5bd8',
  suitShade: '#1d3486',
  vest: '#ff8c26',
  vestShade: '#c75a10',
  boot: '#20243a',
};

export function drawJetski(pose = 'ride', colors = JETSKI_COLORS) {
  const c = colors;
  const p = new PixelCanvas(56, 46);
  const bob = pose === 'bob' ? 1 : 0;
  const air = pose === 'air';
  const lean = pose === 'lean' ? 1 : 0;

  // --- Rumpf
  const hy = 32; // Oberkante Rumpf
  p.poly(
    [
      [6, hy + 1], [14, hy], [36, hy - 1], [44, hy], [53, hy + 4],
      [48, hy + 8], [40, hy + 10], [12, hy + 10], [5, hy + 7],
    ],
    c.hull,
  );
  // untere Rumpfschale
  p.shade((x, y) => y >= hy + 7, c.hullShade);
  p.shade((x, y) => y >= hy + 9, c.hullDark);
  // Zierstreifen
  p.poly([[7, hy + 4], [40, hy + 3], [50, hy + 5], [47, hy + 7], [8, hy + 7]], c.stripe);
  p.poly([[9, hy + 6], [44, hy + 5], [47, hy + 6], [46, hy + 7], [9, hy + 7]], c.stripeDark);
  // Heckkante
  p.rect(5, hy + 2, 2, 5, c.hullShade);

  // --- Bug-Konsole mit Windschutz
  p.poly([[30, hy], [36, hy - 6], [42, hy - 6], [46, hy], ], c.stripe);
  p.poly([[33, hy - 1], [38, hy - 6], [42, hy - 6], [43, hy - 1]], c.stripeDark);
  p.poly([[37, hy - 6], [40, hy - 10], [43, hy - 10], [42, hy - 6]], c.glass);
  p.px(41, hy - 9, '#ffffff');
  // Lenker
  p.line(36, hy - 6, 34, hy - 11, c.metal);
  p.rect(32, hy - 12, 3, 2, c.seat);

  // --- Sitz
  p.poly([[10, hy], [12, hy - 3], [27, hy - 3], [30, hy]], c.seat);
  p.rect(13, hy - 3, 12, 1, c.seatHi);

  // --- Fahrerin (eigener Charakter "Mo")
  const stand = pose === 'stand';
  const cheer = pose === 'cheer' || stand;
  const rx = lean;
  const ry = (air || cheer ? -2 : 0) + bob + (stand ? -4 : 0);
  if (stand) {
    // stehend: Beine fast gerade
    p.poly([[16, hy - 9 + ry], [22, hy - 9 + ry], [24, hy], [19, hy]], c.suit);
    p.poly([[20, hy - 4], [24, hy - 4], [25, hy], [21, hy]], c.suitShade);
    p.rect(20, hy - 1, 6, 2, c.boot);
  } else {
    // Bein: Oberschenkel nach vorn, Unterschenkel nach unten in den Fußraum
    p.poly([[15 + rx, hy - 9 + ry], [26 + rx, hy - 8 + ry], [27 + rx, hy - 4 + ry], [15 + rx, hy - 3 + ry]], c.suit);
    p.poly([[23 + rx, hy - 6 + ry], [27 + rx, hy - 6 + ry], [28 + rx, air ? hy - 1 : hy + 1], [24 + rx, air ? hy - 1 : hy + 1]], c.suitShade);
    p.rect(23 + rx, (air ? hy - 1 : hy + 1) - 1, 6, 2, c.boot);
  }
  // Oberkörper mit Schwimmweste, leicht nach vorn geneigt
  p.poly(
    [[14 + rx, hy - 8 + ry], [22 + rx, hy - 8 + ry], [26 + rx * 2, hy - 18 + ry], [18 + rx * 2, hy - 19 + ry]],
    c.vest,
  );
  p.shade((x, y) => x <= 17 + rx * 2 && y >= hy - 19 + ry && y <= hy - 8 + ry && x >= 13, c.vestShade);
  // Westenschnalle
  p.rect(21 + rx * 2, hy - 14 + ry, 2, 1, c.seat);
  p.rect(20 + rx * 2, hy - 11 + ry, 2, 1, c.seat);
  // Arm zum Lenker
  const sx = 23 + rx * 2, sy = hy - 16 + ry;
  if (cheer) {
    // Arm jubelnd nach oben
    p.line(sx, sy, sx + 3, sy - 5, c.suit, 3);
    p.line(sx + 3, sy - 5, sx + 4, sy - 10, c.suit, 2);
    p.rect(sx + 3, sy - 12, 3, 3, c.skin);
  } else {
    const hx = air ? 33 : 32, hyy = hy - 12;
    const ex = (sx + hx) / 2 + 1, ey = Math.max(sy, hyy) + 2;
    p.line(sx, sy, ex, ey, c.suit, 3);
    p.line(ex, ey, hx, hyy, c.suit, 2);
    p.rect(hx, hyy - 1, 2, 2, c.skin);
  }
  // Kopf mit Helm
  const kx = 22 + rx * 2, ky = hy - 23 + ry;
  p.rect(kx - 1, ky + 3, 3, 2, c.skin); // Hals
  p.ellipse(kx, ky, 5, 5, c.helmet);
  p.shade((x, y) => (y >= ky + 3 || x <= kx - 4) && Math.abs(x - kx) <= 6 && Math.abs(y - ky) <= 6 && p.get(x, y) && x <= kx + 1, c.helmetShade);
  // Visier
  p.poly([[kx + 1, ky - 2], [kx + 5, ky - 2], [kx + 5, ky + 2], [kx + 1, ky + 1]], c.visor);
  p.px(kx + 4, ky - 1, c.visorHi);
  p.px(kx + 3, ky - 1, c.visorHi);
  // Helmstreifen + Glanz
  p.line(kx - 4, ky - 1, kx, ky - 5, c.stripe);
  p.px(kx - 1, ky - 3, '#fff6c8');
  // Kinnpartie
  p.rect(kx + 1, ky + 2, 3, 2, c.skin);
  p.px(kx + 1, ky + 3, c.skinShade);

  p.outline(OUT);
  return p;
}

// ---------------------------------------------------------------- Möwe (2 Frames)
const GULL = [
  [
    'w.........w',
    'ww.......ww',
    '.www...www.',
    '...wwgww...',
    '.....gy....',
  ],
  [
    '...........',
    '...........',
    '.wwwwgwwww.',
    'ww...gy..ww',
    'w..........',
  ],
];
export function drawGull(frame) {
  const p = new PixelCanvas(13, 8);
  p.map(1, 1, GULL[frame], { w: '#f7f7f2', g: '#9aa6b5', y: '#ffb23a' });
  p.outline('#3a3f55');
  return p;
}

// ---------------------------------------------------------------- Delfin
export function drawDolphin() {
  const p = new PixelCanvas(40, 20);
  const body = '#7fa4c9', dark = '#56799f', belly = '#eaf2f8';
  // gebogener, rundlicher Körper aus Kreisen entlang einer Kurve
  for (let i = 0; i <= 28; i++) {
    const t = i / 28;
    const x = 5 + t * 27;
    const y = 11 - Math.sin(t * Math.PI) * 3;
    const r = 1.2 + Math.sin(Math.min(1, t * 1.25) * Math.PI) * 3.6;
    p.ellipse(x, y, r, r * 0.9, body);
  }
  // kurze, runde Schnauze
  p.ellipse(34.5, 10.5, 3, 1.6, body);
  // heller Bauch
  p.shade((x, y) => y >= 11 + (x > 20 ? 0 : 1) && x > 9 && x < 36, belly);
  // Rücken etwas dunkler
  p.shade((x, y) => y <= 7 && x > 8 && x < 30, dark);
  // geschwungene Rückenflosse
  p.poly([[16, 7], [18, 3], [20, 1], [21, 2], [21, 7]], dark);
  // Brustflosse
  p.poly([[22, 12], [25, 12], [21, 16]], dark);
  // Schwanzflosse
  p.poly([[6, 11], [1, 7], [3, 7], [7, 10]], dark);
  p.poly([[6, 11], [1, 16], [3, 16], [7, 12]], dark);
  // freundliches Auge + Lächeln
  p.px(30, 9, '#101425');
  p.px(30, 8, '#ffffff');
  p.px(33, 12, '#56799f');
  p.px(34, 12, '#56799f');
  p.outline(OUT);
  return p;
}

// ---------------------------------------------------------------- Palme
export function drawPalm(variant = 0) {
  const p = new PixelCanvas(36, 52);
  const trunk = '#a7743e', trunkDark = '#6e4a27', leaf = '#3fae4a', leafDark = '#24733a', leafHi = '#8ee06a';
  const bend = variant === 1 ? -1 : 1;
  // Stamm mit Ringen (leicht gebogen)
  let x = 18, y = 51;
  for (let i = 0; i < 34; i++) {
    const t = i / 34;
    const cx = 18 + bend * Math.sin(t * 1.6) * 6;
    const cy = 51 - i;
    const w = 3 - Math.floor(t * 1.2);
    p.rect(Math.round(cx - w / 2), cy, w + 1, 1, i % 4 === 0 ? trunkDark : trunk);
    x = cx;
    y = cy;
  }
  const tx = Math.round(x), ty = Math.round(y);
  // Wedel
  const fronds = [
    [-15, 4], [-11, -6], [-2, -10], [9, -7], [15, 3], [6, 8], [-7, 7],
  ];
  for (const [dx, dy] of fronds) {
    const steps = 14;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const fx = tx + dx * t;
      const fy = ty + dy * t + (Math.abs(dx) > 8 ? t * t * 6 : 0);
      const w = Math.max(1, 3 - t * 2.2);
      p.ellipse(fx, fy, w, w * 0.8, t > 0.55 ? leafDark : leaf);
    }
  }
  p.shade((px, py) => py < ty - 2 && Math.abs(px - tx) < 8, leafHi);
  // Kokosnüsse
  p.ellipse(tx - 1, ty + 2, 1.6, 1.6, '#5b3a1d');
  p.ellipse(tx + 2, ty + 2, 1.6, 1.6, '#6e4a27');
  p.outline(OUT);
  return p;
}

// ---------------------------------------------------------------- Mond
export function drawMoon() {
  const p = new PixelCanvas(24, 24);
  p.ellipse(12, 12, 10, 10, '#fff4cf');
  p.ellipse(15, 9, 3, 2.5, '#e9d9a4');
  p.ellipse(8, 15, 2.5, 2, '#e9d9a4');
  p.ellipse(13, 17, 1.5, 1.2, '#e9d9a4');
  return p;
}

// ---------------------------------------------------------------- Fisch (springt aus dem Wasser)
export function drawFish() {
  const p = new PixelCanvas(12, 7);
  p.map(0, 0, [
    '..........',
    '.y..oooo..',
    '.yyooooowo',
    '.y.oooooo.',
    '....ooo...',
  ], { y: '#ff9f2e', o: '#ffcf4a', w: '#13152a' });
  p.outline(OUT);
  return p;
}

// ---------------------------------------------------------------- Labyrinth-Entdeckerin (von vorn, 2 Lauf-Frames)
export function drawExplorer(frame = 0) {
  const p = new PixelCanvas(16, 22);
  const step = frame % 2;
  const C = JETSKI_COLORS;
  // Beine
  p.rect(5, 16, 2, 4 - step, C.suitShade);
  p.rect(9, 16, 2, 3 + step, C.suitShade);
  p.rect(4, 20 - step, 3, 2, C.boot);
  p.rect(9, 19 + step, 3, 2, C.boot);
  // Körper mit Weste
  p.rect(4, 9, 8, 8, C.vest);
  p.rect(4, 9, 2, 8, C.vestShade);
  p.rect(7, 11, 2, 1, C.seat);
  p.rect(7, 14, 2, 1, C.seat);
  // Arme schwingen
  p.rect(2, 10 + step, 2, 5, C.suit);
  p.rect(12, 11 - step, 2, 5, C.suit);
  p.rect(2, 15 + step, 2, 1, C.skin);
  p.rect(12, 16 - step, 2, 1, C.skin);
  // Kopf + Helm
  p.ellipse(8, 5, 4.5, 4.5, C.helmet);
  p.rect(5, 5, 6, 3, C.skin);
  p.rect(5, 5, 6, 1, C.visor);
  p.px(9, 5, C.visorHi);
  p.rect(4, 2, 8, 1, C.stripe);
  p.outline(OUT);
  return p;
}

// ---------------------------------------------------------------- Ziel: goldener Fisch-Pokal
export function drawTrophy() {
  const p = new PixelCanvas(24, 26);
  const gold = '#ffd23f', goldD = '#d9951c', goldH = '#fff3a8';
  // Sockel
  p.rect(7, 21, 10, 3, '#6e4a27');
  p.rect(9, 18, 6, 3, goldD);
  // Fisch-Körper
  p.ellipse(12, 10, 8, 5.5, gold);
  p.poly([[3, 10], [0, 5], [0, 15]], goldD);
  p.poly([[11, 5], [14, 1], [16, 5]], goldD);
  p.shade((x, y) => y >= 13, goldD);
  p.shade((x, y) => y <= 7 && x > 8 && x < 17, goldH);
  p.px(17, 9, '#16172b');
  p.px(16, 8, '#ffffff');
  p.line(19, 12, 17, 12, goldD);
  p.outline(OUT);
  return p;
}

// ---------------------------------------------------------------- Sammel-Note
export function drawNote(color = '#7fe3ff') {
  const p = new PixelCanvas(10, 12);
  p.ellipse(3, 9, 2.6, 2, color);
  p.rect(5, 1, 1, 9, color);
  p.poly([[5, 1], [9, 3], [9, 5], [6, 3]], color);
  p.px(2, 8, '#ffffff');
  p.outline(OUT);
  return p;
}

// ---------------------------------------------------------------- Fackel (2 Flammen-Frames)
export function drawTorch(frame = 0) {
  const p = new PixelCanvas(8, 16);
  p.rect(3, 8, 2, 8, '#6e4a27');
  p.rect(2, 7, 4, 2, '#8792a6');
  const f = frame % 2;
  p.ellipse(4, 4 + f * 0.5, 2.6, 3.6 - f * 0.5, '#ff8a1f');
  p.ellipse(4, 5, 1.4, 2, '#ffd23f');
  p.px(4 - f, 1, '#ffcf4a');
  p.outline('#3a1d0a');
  return p;
}
