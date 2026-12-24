import * as THREE from 'three';
import { Sky } from '../sky.js';
import { Particles } from '../particles.js';
import { spritePlane, pixelTexture } from '../scenery.js';
import { drawExplorer, drawTrophy, drawNote, drawTorch, makeStrip } from '../pixelart.js';
import { makeRng } from '../rng.js';
import { disposeScene } from '../dispose.js';
import { randomEnvironment, composeEnvironment } from '../environment.js';
import { planSong, replanFrom, stepBeats, DIRS, isOpen, N, E, S, W } from './mazeGen.js';

// Labyrinth-Visualizer: Ego-Perspektive oder Draufsicht.
// Die Entdeckerin geht im Takt durchs Labyrinth und erreicht das Ziel zum Songende.
// In der Ego-Perspektive kann man an Kreuzungen per Wischen mitentscheiden.

const C = 2; // Zellgröße
const WALL_H = 1.7;
const THICK = 0.22;

const ease = (q) => (q < 0.5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const yawOf = (dx, dy) => Math.atan2(-dx, -dy);
function angleLerp(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

// ------------------------------------------------------------------ Themen-Texturen
function canvasTex(w, h, draw, repeat = false) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = pixelTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function speckle(g, w, h, colors, n, rng, size = 1) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = colors[Math.floor(rng() * colors.length)];
    g.fillRect(Math.floor(rng() * w), Math.floor(rng() * h), size, size);
  }
}

function bricks(g, w, h, base, mortar, shades, rng, bw = 8, bh = 4) {
  g.fillStyle = mortar;
  g.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += bh) {
    const off = (y / bh) % 2 ? bw / 2 : 0;
    for (let x = -bw; x < w + bw; x += bw) {
      g.fillStyle = rng() < 0.3 ? shades[Math.floor(rng() * shades.length)] : base;
      g.fillRect(x + off + 1, y + 1, bw - 1, bh - 1);
    }
  }
}

const THEMES = {
  hedge: (rng) => ({
    wall: canvasTex(32, 24, (g, w, h) => {
      g.fillStyle = '#2f8a3e';
      g.fillRect(0, 0, w, h);
      speckle(g, w, h, ['#3fae4a', '#24733a', '#4fc25a', '#1d5e30'], 260, rng, 2);
      speckle(g, w, h, ['#8ee06a'], 30, rng);
    }),
    floor: canvasTex(16, 16, (g, w, h) => {
      g.fillStyle = '#d8c79a';
      g.fillRect(0, 0, w, h);
      speckle(g, w, h, ['#c4b183', '#e8dab0', '#b8a676'], 70, rng);
    }, true),
    top: '#3fae4a',
  }),
  roses: (rng) => ({
    wall: canvasTex(32, 24, (g, w, h) => {
      g.fillStyle = '#2f7a46';
      g.fillRect(0, 0, w, h);
      speckle(g, w, h, ['#3f9a55', '#24603a', '#4fb066'], 240, rng, 2);
      speckle(g, w, h, ['#ff8fb8', '#ffd1e2', '#ff6f9f'], 26, rng, 2);
    }),
    floor: canvasTex(16, 16, (g, w, h) => bricks(g, w, h, '#e6d9cf', '#c9b8ab', ['#efe6dd', '#d9cabd'], rng, 8, 8), true),
    top: '#3f9a55',
  }),
  ruins: (rng) => ({
    wall: canvasTex(32, 24, (g, w, h) => {
      bricks(g, w, h, '#d9a860', '#a8743a', ['#e8bd78', '#c99450', '#b7843f'], rng, 8, 4);
      speckle(g, w, h, ['#8c5a2a'], 20, rng);
    }),
    floor: canvasTex(16, 16, (g, w, h) => {
      g.fillStyle = '#e8c88c';
      g.fillRect(0, 0, w, h);
      speckle(g, w, h, ['#d9b678', '#f4dca8'], 60, rng);
    }, true),
    top: '#e8bd78',
  }),
  stone: (rng) => ({
    wall: canvasTex(32, 24, (g, w, h) => {
      bricks(g, w, h, '#5a6488', '#2c3150', ['#6a75a0', '#4a5378', '#525c84'], rng, 8, 6);
      speckle(g, w, h, ['#3fe0b0'], 10, rng); // leuchtendes Moos
    }),
    floor: canvasTex(16, 16, (g, w, h) => bricks(g, w, h, '#3c4466', '#20243a', ['#454e74', '#343b5c'], rng, 8, 8), true),
    top: '#6a75a0',
  }),
  moss: (rng) => ({
    wall: canvasTex(32, 24, (g, w, h) => {
      bricks(g, w, h, '#55606a', '#2c3238', ['#606c76', '#4a545c'], rng, 8, 6);
      speckle(g, w, h, ['#4e8a4a', '#3c6e3a'], 60, rng, 2);
    }),
    floor: canvasTex(16, 16, (g, w, h) => {
      g.fillStyle = '#4a525a';
      g.fillRect(0, 0, w, h);
      speckle(g, w, h, ['#3e464e', '#58616a', '#4e7a4a'], 70, rng);
    }, true),
    top: '#4e8a4a',
  }),
  ice: (rng) => ({
    wall: canvasTex(32, 24, (g, w, h) => {
      g.fillStyle = '#8fd8f0';
      g.fillRect(0, 0, w, h);
      speckle(g, w, h, ['#b8ecff', '#6fc3dd', '#d8f6ff'], 200, rng, 2);
      g.fillStyle = '#ffffff';
      for (let i = 0; i < 4; i++) g.fillRect(Math.floor(rng() * w), Math.floor(rng() * h), 1, 4);
    }),
    floor: canvasTex(16, 16, (g, w, h) => {
      g.fillStyle = '#eef6fc';
      g.fillRect(0, 0, w, h);
      speckle(g, w, h, ['#dde9f4', '#ffffff', '#cfe0ee'], 60, rng);
    }, true),
    top: '#ffffff',
  }),
};

function themeFor(env) {
  if (env.mazeTheme && THEMES[env.mazeTheme]) return env.mazeTheme;
  if (env.weather === 'snow' || env.weather === 'aurora') return 'ice';
  if (env.weather === 'storm' || env.weather === 'rain') return 'moss';
  return { dawn: 'roses', day: 'hedge', sunset: 'ruins', night: 'stone' }[env.time] || 'hedge';
}

export class MazeVisualizer {
  constructor(renderer) {
    this.id = 'maze';
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, 5 / 3, 0.05, 900);
    this.view = 'first'; // 'first' | 'top'
    this.sky = new Sky();
    this.scene.add(this.sky.mesh);
    this.sun = new THREE.DirectionalLight('#ffffff', 1.5);
    this.scene.add(this.sun);
    this.hemi = new THREE.HemisphereLight('#ffffff', '#335', 1);
    this.scene.add(this.hemi);
    this.lamp = new THREE.PointLight('#ffb86b', 0, 9, 1.6);
    this.scene.add(this.lamp);
    this.scene.fog = new THREE.FogExp2('#88aacc', 0.05);
    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.particles = new Particles(900);
    this.glow = new Particles(700, { additive: true });
    this.scene.add(this.particles.points, this.glow.points);

    this.explorerTex = pixelTexture(makeStrip([drawExplorer(0), drawExplorer(1)]).canvas);
    this.trophyTex = pixelTexture(drawTrophy().toCanvas());
    this.noteTexs = ['#7fe3ff', '#ffd84a', '#ff8fd0', '#8affb0'].map((c) => pixelTexture(drawNote(c).toCanvas()));
    this.torchTex = pixelTexture(makeStrip([drawTorch(0), drawTorch(1)]).canvas);

    this.time = 0;
    this.smooth = { energy: 0.3, bass: 0, treble: 0 };
    this.flash = 0;
    this.seed = 1;
    this.duration = 180;
    this.map = null;
    this.plan = null;
    this.size = { w: 400, h: 240 };
    this.minimap = null;
    this.setEnvironment(composeEnvironment('day', 'clear'));
    this.setSong({ seed: 777, map: null, duration: 120 });
  }

  // ------------------------------------------------------------ API
  setMinimap(canvas) {
    this.minimap = canvas;
  }

  setView(v) {
    this.view = v;
    this.explorer.visible = v === 'top';
  }

  toggleView() {
    this.setView(this.view === 'first' ? 'top' : 'first');
    return this.view;
  }

  setSong({ seed, map, duration, env }) {
    this.seed = seed >>> 0;
    this.duration = duration && duration > 5 ? duration : map?.duration || 180;
    this.map = map || null;
    this.lastT = 0;
    this.wander = null;
    this.finished = false;
    this.plan = planSong(this.seed, this.map, this.duration);
    this.setEnvironment(env || randomEnvironment(this.env?.id), true);
    this.buildWorld();
  }

  // Analyse fertig: gleiches Labyrinth, aber die Schritte liegen jetzt auf den Beats
  setCourse(map) {
    if (!map) return;
    this.map = map;
    this.duration = map.duration || this.duration;
    if (this.lastT < 4) {
      this.plan = planSong(this.seed, map, this.duration, this.plan.maze);
      this.placeNotes();
      this.lastStepIdx = -1;
    } else this.replanAt(this.stepIndexAt(this.lastT) + 1);
  }

  rerollEnvironment() {
    this.setEnvironment(randomEnvironment(this.env?.id));
    return this.env;
  }

  setEnvironment(env, skipBuild = false) {
    this.env = env;
    this.sky.setMood(env);
    this.sun.color.set(env.light.color);
    this.sun.intensity = env.light.intensity * 0.9;
    const d = this.sky.sunDirection(env);
    this.sun.position.set(d.x * 30 + 10, 40, d.z * 30 + 20);
    this.hemi.color.set(env.light.ambient);
    this.hemi.groundColor.set(env.fog.color);
    this.hemi.intensity = env.light.ambientIntensity;
    this.scene.fog.color.set(env.fog.color);
    this.baseFog = 0.035 + env.fog.density * 2.5;
    this.lamp.intensity = env.sun.isMoon || env.weather === 'storm' ? 3.2 : 0;
    this.themeId = themeFor(env);
    if (!skipBuild && this.plan) this.buildWorld();
  }

  // ------------------------------------------------------------ Welt bauen
  buildWorld() {
    // alte Welt freigeben (Sprites teilen sich Textur und Material, die bleiben)
    for (const c of [...this.world.children]) {
      this.world.remove(c);
      c.geometry.dispose();
      if (!c.userData.setFrame) {
        c.material.map?.dispose();
        c.material.dispose();
      }
      c.dispose?.();
    }
    const { maze } = this.plan;
    const rng = makeRng(this.seed ^ 0x51);
    const theme = THEMES[this.themeId](rng);
    this.theme = theme;
    const wallMat = new THREE.MeshLambertMaterial({ map: theme.wall, emissive: new THREE.Color('#000000') });
    this.wallMat = wallMat;

    // Wände sammeln (Nord- und Westwand jeder Zelle + Außenrand Süd/Ost)
    const segs = [];
    for (let y = 0; y < maze.h; y++)
      for (let x = 0; x < maze.w; x++) {
        const c = maze.cells[y * maze.w + x];
        if (c & N) segs.push([x * C, y * C - C / 2, 0]);
        if (c & W) segs.push([x * C - C / 2, y * C, 1]);
        if (y === maze.h - 1 && c & S) segs.push([x * C, y * C + C / 2, 0]);
        if (x === maze.w - 1 && c & E) segs.push([x * C + C / 2, y * C, 1]);
      }
    const geo = new THREE.BoxGeometry(C + THICK, WALL_H, THICK);
    const walls = new THREE.InstancedMesh(geo, wallMat, segs.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    segs.forEach(([x, z, vert], i) => {
      q.setFromAxisAngle(up, vert ? Math.PI / 2 : 0);
      m.compose(new THREE.Vector3(x, WALL_H / 2, z), q, new THREE.Vector3(1, 1, 1));
      walls.setMatrixAt(i, m);
    });
    this.world.add(walls);

    // Boden
    const fw = maze.w * C, fh = maze.h * C;
    const floorTex = theme.floor;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(fw + 40, fh + 40), new THREE.MeshLambertMaterial({ map: floorTex }));
    floorTex.repeat.set(fw + 40, fh + 40);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(fw / 2 - C / 2, 0, fh / 2 - C / 2);
    this.world.add(floor);

    // Spur der besuchten Felder (für die Draufsicht)
    const tile = new THREE.PlaneGeometry(C * 0.7, C * 0.7);
    tile.rotateX(-Math.PI / 2);
    this.trail = new THREE.InstancedMesh(tile, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthWrite: false }), maze.w * maze.h);
    this.trail.count = 0;
    this.trail.position.y = 0.02;
    this.world.add(this.trail);

    // Ziel
    this.trophy = spritePlane(this.trophyTex, 24, 26, 0.04, { anchorBottom: true });
    this.trophy.position.set(maze.goal[0] * C, 0.15, maze.goal[1] * C);
    this.world.add(this.trophy);

    // Entdeckerin (nur in der Draufsicht sichtbar)
    this.explorer = spritePlane(this.explorerTex, 16, 22, 0.05, { frames: 2 });
    this.explorer.scale.setScalar(1.7);
    this.explorer.visible = this.view === 'top';
    this.world.add(this.explorer);

    this.notes = [];
    this.placeNotes();

    // Fackeln nachts / bei Gewitter
    this.torches = [];
    const dark = this.env.sun.isMoon || this.env.weather === 'storm' || this.env.weather === 'rain';
    if (dark) {
      for (let y = 0; y < maze.h; y++)
        for (let x = 0; x < maze.w; x++) {
          if (rng() > 0.12) continue;
          const c = maze.cells[y * maze.w + x];
          const d = DIRS.find((dd) => c & dd.bit);
          if (!d) continue;
          const t = spritePlane(this.torchTex, 8, 16, 0.035, { frames: 2, anchorBottom: false });
          t.position.set(x * C + d.dx * (C / 2 - THICK / 2 - 0.02), 1.05, y * C + d.dy * (C / 2 - THICK / 2 - 0.02));
          t.rotation.y = yawOf(-d.dx, -d.dy);
          this.world.add(t);
          this.torches.push(t);
        }
    }
    this.lastStepIdx = -1;
    this.drawMinimap(0);
  }

  // Noten auf starken Beats entlang des Weges
  placeNotes() {
    for (const n of this.notes) {
      this.world.remove(n);
      n.geometry.dispose();
    }
    this.notes = [];
    const rng = makeRng(this.seed ^ 0x77);
    const strong = new Set((this.map?.beats || []).filter((b) => b.s > 0.72).map((b) => Math.round(b.t * 20)));
    const used = new Set();
    this.plan.steps.forEach((st, i) => {
      const key = st.y * this.plan.maze.w + st.x;
      if (i === 0 || i === this.plan.steps.length - 1 || used.has(key)) return;
      if (!strong.has(Math.round(st.t * 20)) && rng() > 0.08) return;
      used.add(key);
      const n = spritePlane(this.noteTexs[i % this.noteTexs.length], 10, 12, 0.035, { anchorBottom: false });
      n.position.set(st.x * C, 0.75, st.y * C);
      this.world.add(n);
      this.notes.push(n);
    });
  }

  // ------------------------------------------------------------ Planung
  stepIndexAt(t) {
    const st = this.plan.steps;
    let lo = 0, hi = st.length - 1;
    if (t <= st[0].t) return 0;
    if (t >= st[hi].t) return hi;
    while (lo < hi - 1) {
      const m = (lo + hi) >> 1;
      if (st[m].t <= t) lo = m;
      else hi = m;
    }
    return lo;
  }

  // Weg ab Schritt k neu planen; dirAbs (0–3) erzwingt dort eine Richtung
  replanAt(k, dirAbs = null) {
    const st = this.plan.steps;
    k = Math.min(k, st.length - 1);
    const anchor = st[k];
    const d = dirAbs === null ? null : DIRS[dirAbs];
    const beats = stepBeats(this.map, this.duration);
    const end = beats.length ? beats[beats.length - 1] : this.duration - 1;
    const tail = replanFrom(this.plan.maze, anchor, d && [anchor.x + d.dx, anchor.y + d.dy], beats, end, this.seed);
    this.plan.steps = [...st.slice(0, k), ...tail];
  }

  // Wischgeste: 'left' | 'right' | 'up' | 'down' (nur Ego-Perspektive).
  // Gilt für die nächste Stelle, an der die Richtung frei ist (bis zu 4 Felder voraus).
  swipe(dir) {
    if (this.view !== 'first') return { ok: false, reason: 'view' };
    if (this.finished) return { ok: false };
    const rel = { up: 0, right: 1, down: 2, left: 3 }[dir];
    const { maze } = this.plan;
    if (this.wander) {
      const w = this.wander;
      const facing = DIRS.findIndex((d) => d.dx === w.to[0] - Math.round(w.from[0]) && d.dy === w.to[1] - Math.round(w.from[1]));
      if (facing < 0 || !isOpen(maze, w.to[0], w.to[1], DIRS[(facing + rel) % 4])) return { ok: false };
      w.want = (facing + rel) % 4;
      return { ok: true };
    }
    const st = this.plan.steps;
    const i = this.stepIndexAt(this.lastT);
    for (let k = i + 1; k <= i + 4 && k < st.length - 1; k++) {
      const a = st[k - 1], b = st[k];
      const facing = DIRS.findIndex((d) => d.dx === b.x - a.x && d.dy === b.y - a.y);
      if (facing < 0) continue;
      const abs = (facing + rel) % 4;
      if (!isOpen(maze, b.x, b.y, DIRS[abs])) {
        if (dir === 'up') break; // geradeaus ist hier zu Ende
        continue;
      }
      this.replanAt(k, abs);
      return { ok: true };
    }
    return { ok: false };
  }

  tap() {
    // kleiner Sprung + Funken
    this.hop = this.time;
    this.sparkle(this.camPos?.x ?? 0, 0.6, this.camPos?.z ?? 0, 10);
  }

  // ------------------------------------------------------------ Größe
  resize(w, h) {
    this.size = { w, h };
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 1 ? 85 : 70;
    this.camera.updateProjectionMatrix();
    const scale = h / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    this.particles.uniforms.uScale.value = scale;
    this.glow.uniforms.uScale.value = scale;
  }

  // ------------------------------------------------------------ Effekte
  sparkle(x, y, z, n, colors = ['#ffe66b', '#7fe3ff', '#ff9ad5', '#ffffff']) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      this.glow.spawn({
        x, y, z,
        vx: Math.cos(a) * 1.6, vy: 1 + Math.random() * 2, vz: Math.sin(a) * 1.6,
        color: colors[i % colors.length], size: 0.035, life: 0.7, gravity: 3, world: false,
      });
    }
  }

  confetti(x, z) {
    const cols = ['#ff5b6e', '#59e3ff', '#ffd84a', '#9b7bff', '#5cff8a'];
    for (let i = 0; i < 120; i++) {
      this.particles.spawn({
        x: x + (Math.random() - 0.5), y: 2.5, z: z + (Math.random() - 0.5),
        vx: (Math.random() - 0.5) * 5, vy: 3 + Math.random() * 4, vz: (Math.random() - 0.5) * 5,
        color: cols[i % cols.length], size: 0.07, life: 2.5, gravity: 5, drag: 1, world: false,
      });
    }
  }

  // ------------------------------------------------------------ Minikarte
  drawMinimap(stepIdx) {
    const cv = this.minimap;
    if (!cv || !this.plan) return;
    const { maze, steps } = this.plan;
    const px = Math.max(2, Math.floor(Math.min(120 / maze.w, 90 / maze.h)));
    cv.width = maze.w * px + 2;
    cv.height = maze.h * px + 2;
    const g = cv.getContext('2d');
    g.fillStyle = 'rgba(10,12,30,0.65)';
    g.fillRect(0, 0, cv.width, cv.height);
    const visited = new Set();
    for (let i = 0; i <= stepIdx && i < steps.length; i++) visited.add(steps[i].y * maze.w + steps[i].x);
    g.fillStyle = 'rgba(255,255,255,0.28)';
    for (const k of visited) g.fillRect(1 + (k % maze.w) * px, 1 + Math.floor(k / maze.w) * px, px, px);
    g.fillStyle = '#ffd23f';
    g.fillRect(1 + maze.goal[0] * px, 1 + maze.goal[1] * px, px, px);
    const cur = steps[Math.min(stepIdx, steps.length - 1)];
    g.fillStyle = '#ff5b4f';
    g.fillRect(1 + cur.x * px, 1 + cur.y * px, px, px);
  }

  // ------------------------------------------------------------ Umherwandern (Pause)
  wanderPose(dt, i, energy) {
    const { maze, steps } = this.plan;
    if (!this.wander) {
      // genau dort weitergehen, wo die Kamera gerade steht
      const to = steps[Math.min(i + 1, steps.length - 1)];
      const from = this.camPos ? [this.camPos.x / C, this.camPos.z / C] : [steps[i].x, steps[i].y];
      this.wander = { from, to: [to.x, to.y], prev: null, t: 0, dur: 1.8, yaw0: this.yaw ?? 0 };
    }
    const w = this.wander;
    // ruhig: ~1,8 s pro Feld, mit Mikrofon-Pegel etwas flotter
    w.t += dt;
    if (w.t >= w.dur) {
      w.t = 0;
      w.prev = w.from;
      w.from = w.to;
      w.yaw0 = this.yaw ?? 0;
      const [cx, cy] = w.from;
      const opts = DIRS.filter((d) => isOpen(maze, cx, cy, d)).map((d) => [cx + d.dx, cy + d.dy]);
      const fwd = opts.filter((c) => !(w.prev && c[0] === w.prev[0] && c[1] === w.prev[1]));
      const pool = fwd.length ? fwd : opts;
      const forced = w.want != null && DIRS[w.want];
      w.want = null;
      w.to = forced ? [cx + forced.dx, cy + forced.dy] : pool[Math.floor(Math.random() * pool.length)] || w.from;
      w.dur = Math.max(0.7, 1.8 - energy * 1.1);
    }
    const q = clamp01(w.t / w.dur);
    const dx = w.to[0] - w.from[0], dy = w.to[1] - w.from[1];
    const moving = !!(dx || dy);
    const target = moving ? yawOf(dx, dy) : w.yaw0;
    this.yaw = angleLerp(w.yaw0, target, ease(clamp01(q / 0.5)));
    const moveQ = clamp01((q - 0.15) / 0.85);
    const m = ease(moveQ);
    return { x: (w.from[0] + dx * m) * C, z: (w.from[1] + dy * m) * C, moving, moveQ };
  }

  // ------------------------------------------------------------ Frame
  frame({ dt, songTime, playing, live }) {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    const sm = this.smooth;
    sm.energy += ((live?.energy ?? 0.25) - sm.energy) * (1 - Math.exp(-dt * 5));
    sm.bass += ((live?.bass ?? 0) - sm.bass) * (1 - Math.exp(-dt * 14));
    sm.treble += ((live?.treble ?? 0) - sm.treble) * (1 - Math.exp(-dt * 10));
    const t = songTime;
    this.lastT = t;
    const st = this.plan.steps;
    let i, a, x, z, moving, moveQ;
    if (!playing) {
      // Pause / kein Song: langsames, zufälliges Umherwandern
      i = this.stepIndexAt(t);
      a = st[i];
      const w = this.wanderPose(dt, i, sm.energy);
      ({ x, z, moving, moveQ } = w);
      this.wasPlaying = false;
    } else {
      if (!this.wasPlaying && this.wander) this.flash = Math.max(this.flash, 0.35); // zurück auf den Song-Weg
      this.wander = null;
      this.wasPlaying = true;
      i = this.stepIndexAt(t);
      a = st[i];
      const b = st[Math.min(i + 1, st.length - 1)];
      const prev = st[Math.max(0, i - 1)];
      const seg = Math.max(0.05, b.t - a.t);
      const q = clamp01((t - a.t) / seg);
      const dx = b.x - a.x, dy = b.y - a.y;
      moving = dx || dy;
      const prevYaw = prev !== a ? yawOf(a.x - prev.x, a.y - prev.y) : this.yaw ?? 0;
      const targetYaw = moving ? yawOf(dx, dy) : prevYaw;
      const turn = moving && Math.abs(angleLerp(prevYaw, targetYaw, 1) - prevYaw) > 0.01;
      // Drehen und Gehen gleichzeitig: weiche Kurve statt Stehen vor der Wand
      const turnQ = turn ? clamp01(q / 0.55) : 1;
      moveQ = turn ? clamp01((q - 0.1) / 0.9) : q;
      this.yaw = angleLerp(prevYaw, targetYaw, ease(turnQ));
      const m = ease(moveQ);
      x = (a.x + dx * m) * C;
      z = (a.y + dy * m) * C;
    }
    this.camPos = { x, z };

    // neuer Schritt erreicht -> Effekte, Spur, Noten
    if (i !== this.lastStepIdx) {
      if (i > this.lastStepIdx && this.lastStepIdx >= 0 && playing) {
        if (this.view === 'top') this.sparkle(a.x * C, 0.05, a.y * C, 6, [this.theme.top, '#ffffff']);
        this.flash = Math.max(this.flash, 0.05);
      }
      this.lastStepIdx = i;
      this.trail.count = 0;
      const tm = new THREE.Matrix4();
      const seen = new Set();
      for (let k = 0; k <= i; k++) {
        const key = st[k].y * 10000 + st[k].x;
        if (seen.has(key)) continue;
        seen.add(key);
        tm.makeTranslation(st[k].x * C, 0, st[k].y * C);
        this.trail.setMatrixAt(this.trail.count++, tm);
      }
      this.trail.material.color.set(this.theme.top);
      this.trail.instanceMatrix.needsUpdate = true;
      this.drawMinimap(i);
      for (const n of this.notes) {
        if (n.userData.taken || !playing) continue;
        const cx = Math.round(n.position.x / C), cy = Math.round(n.position.z / C);
        if (cx === a.x && cy === a.y) {
          n.userData.taken = true;
          this.sparkle(n.position.x, 0.8, n.position.z, 18);
        }
      }
      if (i === st.length - 1 && !this.finished && playing) {
        this.finished = true;
        this.confetti(a.x * C, a.y * C);
        this.flash = 0.4;
      }
      if (i < st.length - 1) this.finished = false;
    }

    // Drops (aus der Analyse) -> Feuerwerk über dem Labyrinth
    if (this.map && playing) {
      for (const d of this.map.drops || []) {
        if (d <= t && d > t - dt) {
          this.flash = 0.35;
          for (let k = 0; k < 3; k++) this.fireworkAt(x + (Math.random() - 0.5) * 10, z - 8 - Math.random() * 6);
        }
      }
    }

    // Musik-Reaktion: Wände leuchten im Bass, Nebel lichtet sich bei Energie
    this.wallMat.emissive.set(this.env.ui.accent).multiplyScalar(sm.bass * 0.18 + this.flash * 0.4);
    this.scene.fog.density = this.view === 'first' ? this.baseFog * (1.15 - sm.energy * 0.45) : this.baseFog * 0.25;

    // Ziel & Noten animieren
    this.trophy.position.y = 0.15 + Math.sin(this.time * 2) * 0.08;
    // nur zeichnen, was nah genug ist – der Nebel verschluckt den Rest ohnehin
    const near = (o) => Math.abs(o.position.x - x) + Math.abs(o.position.z - z) < 22;
    for (const n of this.notes) {
      n.visible = !n.userData.taken && near(n);
      if (n.visible) n.position.y = 0.75 + Math.sin(this.time * 3 + n.position.x) * 0.08;
    }
    for (const tch of this.torches) {
      tch.visible = near(tch);
      if (tch.visible) tch.userData.setFrame(Math.floor(this.time * 8 + tch.position.x) % 2);
    }
    if (Math.random() < dt * 6) {
      this.glow.spawn({
        x: this.trophy.position.x + (Math.random() - 0.5) * 0.8, y: 0.3, z: this.trophy.position.z + (Math.random() - 0.5) * 0.8,
        vx: 0, vy: 0.6, vz: 0, color: '#ffd23f', size: 0.05, life: 1.2, world: false,
      });
    }
    // Wetter
    if (this.env.extras.snow || this.env.extras.rain) {
      const rain = this.env.extras.rain;
      this.rainAcc = (this.rainAcc || 0) + dt * 60 * (rain ? 3 : 1);
      const drops = Math.min(12, Math.floor(this.rainAcc));
      this.rainAcc -= Math.floor(this.rainAcc);
      for (let k = 0; k < drops; k++) {
        this.particles.spawn({
          x: x + (Math.random() - 0.5) * 16, y: 6, z: z + (Math.random() - 0.5) * 16,
          vx: 0, vy: rain ? -14 : -1.2, vz: 0,
          color: rain ? '#a8b8cc' : '#ffffff', size: rain ? 0.03 : 0.05, life: rain ? 0.5 : 5, world: false,
        });
      }
    }

    // Kamera
    const cam = this.camera;
    if (this.view === 'first') {
      const hopT = this.hop ? this.time - this.hop : 9;
      const hop = hopT < 0.5 ? Math.sin((hopT / 0.5) * Math.PI) * 0.35 : 0;
      const bob = moving ? Math.abs(Math.sin(moveQ * Math.PI)) * (playing ? 0.05 : 0.03) : 0;
      // etwas hinter der Zellmitte, damit Wände beim Abbiegen nicht das ganze Bild füllen
      const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      const cx = x - fx * 0.55, cz = z - fz * 0.55;
      cam.position.set(cx, 0.78 + bob + hop, cz);
      const look = new THREE.Vector3(cx + fx, 0.75 + hop * 0.5 + this.flash * 0.3, cz + fz);
      cam.lookAt(look);
      this.lamp.position.set(x, 1.3, z);
    } else {
      const ex = x, ez = z;
      this.explorer.position.set(ex, 0, ez);
      this.explorer.rotation.y = 0;
      this.explorer.userData.setFrame(moving ? Math.floor(moveQ * 2) % 2 : 0);
      cam.position.set(ex, 11, ez + 7.5);
      cam.lookAt(ex, 0, ez + 0.5);
      this.explorer.lookAt(cam.position);
      this.lamp.position.set(ex, 2, ez);
    }
    // Sprites zur Kamera drehen; von oben gesehen größer, damit man sie erkennt
    const top = this.view === 'top';
    const face = (o) => {
      o.scale.setScalar(top ? 1.8 : 1);
      if (top) o.lookAt(cam.position);
      else o.lookAt(cam.position.x, o.position.y, cam.position.z);
    };
    face(this.trophy);
    for (const n of this.notes) if (n.visible) face(n);

    this.flash *= Math.exp(-dt * 6);
    this.sky.update(this.time, sm.energy, sm.treble, this.flash * 0.5);
    this.particles.update(dt, 0);
    this.glow.update(dt, 0);
    this.renderer.render(this.scene, cam);
  }

  fireworkAt(x, z) {
    const cols = [['#ff5b6e', '#ffd0d6'], ['#59e3ff', '#d4f8ff'], ['#ffd84a', '#fff3c4'], ['#9b7bff', '#e3dbff']];
    const [c1, c2] = cols[Math.floor(Math.random() * cols.length)];
    const y = 7 + Math.random() * 3;
    for (let i = 0; i < 50; i++) {
      const a = Math.random() * Math.PI * 2, b = Math.acos(Math.random() * 2 - 1), sp = 3 + Math.random();
      this.glow.spawn({
        x, y, z,
        vx: Math.cos(a) * Math.sin(b) * sp, vy: Math.cos(b) * sp, vz: Math.sin(a) * Math.sin(b) * sp,
        color: i % 3 ? c1 : c2, size: 0.18, life: 1.4, gravity: 1.5, drag: 1.2, world: false,
      });
    }
  }
}
