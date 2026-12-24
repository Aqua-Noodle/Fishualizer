import * as THREE from 'three';
import { Sky } from './sky.js';
import { Water } from './water.js';
import { Particles } from './particles.js';
import {
  ChunkLayer, makeIsland, makeLighthouse, makeCloud, setCloudLook, makeMountain,
  makeBuoy, spritePlane, removeSprite, pixelTexture, makePalmTextures,
} from './scenery.js';
import { drawJetski, drawGull, drawDolphin, drawMoon, drawFish, makeStrip } from './pixelart.js';
import { makeRng, hashString } from './rng.js';
import { randomEnvironment, composeEnvironment } from './environment.js';
import { buildCourse } from '../audio/trackmap.js';

const G = 16; // Schwerkraft
const BASE_CAM = new THREE.Vector3(0, 3.4, 13.5);
const BASE_LOOK = new THREE.Vector3(0, 1.5, -4);

const ease = (q) => (q < 0.5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const FRAMES = { ride: 0, bob: 1, air: 2, lean: 3, cheer: 4, stand: 5 };
const TRICKS = ['backflip', 'frontflip', 'spin', 'cheer', 'stand', 'backflip', 'spin'];

function lowerBoundBy(arr, v, key) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (arr[m][key] < v) lo = m + 1;
    else hi = m;
  }
  return lo;
}

export class JetskiVisualizer {
  constructor(renderer) {
    this.id = 'jetski';
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.fov = 40;
    this.cam = BASE_CAM.clone();
    this.look = BASE_LOOK.clone();
    this.internalH = 240;
    this.camera = new THREE.PerspectiveCamera(this.fov, 5 / 3, 0.1, 1200);
    this.camera.position.copy(this.cam);
    this.camera.lookAt(this.look);
    this.jetX = -3.2;

    this.sky = new Sky();
    this.scene.add(this.sky.mesh);
    this.water = new Water();
    this.scene.add(this.water.mesh);

    this.sun = new THREE.DirectionalLight('#ffffff', 2);
    this.scene.add(this.sun);
    this.hemi = new THREE.HemisphereLight('#ffffff', '#335', 1);
    this.scene.add(this.hemi);
    this.scene.fog = new THREE.FogExp2('#88aacc', 0.01);

    this.particles = new Particles(1600);
    this.glowParticles = new Particles(900, { additive: true });
    this.scene.add(this.particles.points, this.glowParticles.points);

    this.makeSprites();
    this.makeWeather();

    this.time = 0;
    this.scroll = 0;
    this.lastSongTime = 0;
    this.flash = 0;
    this.shake = 0;
    this.punch = 0;
    this.smooth = { energy: 0.3, bass: 0, treble: 0 };
    this.course = null;
    this.seed = 1;
    this.layers = [];
    this.events = { splash: 0, gate: 0, drop: 0 };
    this.gulls = [];
    this.dolphins = [];
    this.fishes = [];
    this.liveSwells = [];
    this.nextGull = 2;
    this.phys = { y: 0, vy: 0, air: false, rot: 0, reset: true };
    this.trick = null;

    this.setEnvironment(composeEnvironment('day', 'clear'));
  }

  // ------------------------------------------------------------ Größen
  pxAt(z) {
    const d = this.cam.z - z;
    return (2 * d * Math.tan(THREE.MathUtils.degToRad(this.fov / 2))) / this.internalH;
  }

  resize(w, h) {
    const aspect = w / h;
    this.internalH = h;
    // Im Hochformat: größeres Sichtfeld und Kamera etwas weiter weg -> kein Verzerren
    if (aspect < 1.2) {
      this.fov = Math.min(72, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(20)) * 1.2 / aspect)));
      this.cam.set(0, 3.8, 13.5 + (1.2 - aspect) * 9);
      this.look.set(0, 2.6, -4);
    } else {
      this.fov = 40;
      this.cam.copy(BASE_CAM);
      this.look.copy(BASE_LOOK);
    }
    this.camera.fov = this.fov;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    const halfW = Math.tan(THREE.MathUtils.degToRad(this.fov / 2)) * this.cam.z * aspect;
    this.jetX = -Math.min(halfW * 0.4, 5.5);
    const scale = h / (2 * Math.tan(THREE.MathUtils.degToRad(this.fov / 2)));
    this.particles.uniforms.uScale.value = scale;
    this.glowParticles.uniforms.uScale.value = scale;
    // Sprites pixelgenau halten
    const k = this.pxAt(0) / this.jetBasePx;
    this.jet.scale.setScalar(k);
    this.shadow.scale.setScalar(k);
    this.jetBottomOffset = 3 * this.pxAt(0);
    const key = `${Math.round(this.fov)}-${Math.round(this.cam.z)}`;
    if (this.layoutKey && this.layoutKey !== key) this.buildLayers();
    this.layoutKey = key;
    this.placeMoon();
  }

  // ------------------------------------------------------------ Aufbau
  makeSprites() {
    const strip = makeStrip(['ride', 'bob', 'air', 'lean', 'cheer', 'stand'].map((p) => drawJetski(p)));
    this.jetTex = pixelTexture(strip.canvas);
    this.jetBasePx = this.pxAt(0);
    this.jet = spritePlane(this.jetTex, 56, 46, this.jetBasePx, { frames: 6, ownMaterial: true });
    this.jetBottomOffset = 3 * this.jetBasePx;
    this.scene.add(this.jet);

    // Schatten unter dem Jetski, wenn er fliegt
    const sh = new THREE.Mesh(
      new THREE.CircleGeometry(1.1, 10),
      new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.25, depthWrite: false }),
    );
    sh.rotation.x = -Math.PI / 2;
    sh.visible = false;
    this.shadow = sh;
    this.scene.add(sh);

    this.gullTex = pixelTexture(makeStrip([drawGull(0), drawGull(1)]).canvas);
    this.dolphinTex = pixelTexture(drawDolphin().toCanvas());
    this.fishTex = pixelTexture(drawFish().toCanvas());
    this.palmTex = makePalmTextures();

    const moonTex = pixelTexture(drawMoon().toCanvas());
    this.moon = spritePlane(moonTex, 24, 24, 1, { anchorBottom: false, ownMaterial: true });
    this.moon.material.fog = false;
    this.scene.add(this.moon);

    this.gatePool = [];
    for (let i = 0; i < 8; i++) {
      const pair = new THREE.Group();
      const a = makeBuoy();
      const b = makeBuoy();
      a.position.z = -2.4;
      b.position.z = 2.2;
      a.scale.setScalar(0.6);
      b.scale.setScalar(0.6);
      pair.add(a, b);
      pair.userData.buoys = [a, b];
      pair.visible = false;
      this.scene.add(pair);
      this.gatePool.push(pair);
    }
  }

  placeMoon() {
    if (!this.env) return;
    const dir = this.sky.sunDirection(this.env);
    const d = 300;
    this.moon.scale.setScalar(this.pxAt(this.cam.z - d));
    this.moon.position.copy(dir).multiplyScalar(d).add(this.cam);
    this.moon.lookAt(this.cam);
  }

  makeWeather() {
    const n = 360;
    const g = new THREE.BufferGeometry();
    this.rainPos = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) this.resetDrop(i, true);
    g.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rain = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#b8c6d8', transparent: true, opacity: 0.5 }));
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    this.scene.add(this.rain);

    this.bolt = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#f4f8ff' }));
    this.bolt.visible = false;
    this.scene.add(this.bolt);
  }

  resetDrop(i, randomY) {
    const p = this.rainPos;
    const x = Math.random() * 50 - 25;
    const y = randomY ? Math.random() * 18 : 18;
    const z = Math.random() * 24 - 16;
    p[i * 6] = x; p[i * 6 + 1] = y; p[i * 6 + 2] = z;
    p[i * 6 + 3] = x + 0.25; p[i * 6 + 4] = y + 0.9; p[i * 6 + 5] = z;
  }

  // ------------------------------------------------------------ Song & Umgebung
  // Strecke: fest pro Song (Seed + Analyse). Umgebung: bei jedem Abspielen neu.
  setSong({ seed, map, env }) {
    this.seed = seed >>> 0;
    this.course = map ? buildCourse(map, makeRng(this.seed ^ 0x9e3779b9)) : null;
    this.events = { splash: 0, gate: 0, drop: 0 };
    this.lastSongTime = 0;
    this.scroll = 0;
    this.liveSwells = [];
    this.phys.air = false;
    this.phys.reset = true;
    this.trick = null;
    this.specU0 = null;
    this.setEnvironment(env || randomEnvironment(this.env?.id));
  }

  setCourse(map) {
    this.course = map ? buildCourse(map, makeRng(this.seed ^ 0x9e3779b9)) : null;
    this.liveSwells = [];
    this.specU0 = null;
    this.syncEventIndices(this.lastSongTime);
  }

  rerollEnvironment() {
    this.setEnvironment(randomEnvironment(this.env?.id));
    return this.env;
  }

  setEnvironment(env) {
    this.env = env;
    this.envSeed = (Math.random() * 2 ** 32) >>> 0;
    this.sky.setMood(env);
    const sunDir = this.sky.sunDirection(env);
    this.water.setMood(env, sunDir);
    this.sun.color.set(env.light.color);
    this.sun.intensity = env.light.intensity;
    // 3D-Objekte von vorne-oben beleuchten, damit sie zur Kamera hin hell sind
    this.sun.position.set(sunDir.x * 0.5 - 0.35, Math.max(0.55, sunDir.y + 0.45), 0.75).multiplyScalar(50);
    this.hemi.color.set(env.light.ambient);
    this.hemi.groundColor.set(env.water.deep);
    this.hemi.intensity = env.light.ambientIntensity;
    this.baseSunIntensity = env.light.intensity;
    this.scene.fog.color.set(env.fog.color);
    this.scene.fog.density = env.fog.density;
    this.jet.material.color.set(env.spriteTint);
    setCloudLook(env.clouds.color, env.clouds.emissive);
    this.moon.visible = env.sun.isMoon;
    this.placeMoon();
    this.rain.visible = !!env.extras.rain;
    for (const pair of this.gatePool)
      for (const b of pair.userData.buoys) b.userData.light.visible = !!env.extras.buoyLights;
    this.buildLayers();
    this.particles.clear();
    this.glowParticles.clear();
    for (const c of [...this.gulls, ...this.dolphins, ...this.fishes]) removeSprite(this.scene, c.mesh);
    this.gulls = [];
    this.dolphins = [];
    this.fishes = [];
  }

  buildLayers() {
    for (const l of this.layers) l.clear();
    const env = this.env;
    const seed = this.envSeed ^ hashString(env.id);
    const islandScale = 1.9;
    const palmPx = this.pxAt(-55) / islandScale;
    const islands = new ChunkLayer(this.scene, {
      seed: seed ^ 0x1111,
      chunkLen: 38,
      zMin: -42,
      zMax: -70,
      perChunk: (rng) => rng.int(0, 2),
      factory: (rng) => {
        if (env.extras.lighthouse && rng() < 0.12) {
          const lh = makeLighthouse();
          lh.add(makeIsland(rng, 'rocky', this.palmTex, palmPx, env.palmTint));
          lh.scale.setScalar(1.5);
          lh.userData.lighthouse = true;
          return lh;
        }
        const g = makeIsland(rng, env.islands, this.palmTex, palmPx, env.palmTint);
        g.scale.setScalar(islandScale);
        return g;
      },
    });
    const mColor = new THREE.Color(env.fog.color).lerp(new THREE.Color(env.sky.mid), 0.35);
    const mountains = new ChunkLayer(this.scene, {
      seed: seed ^ 0x2222,
      chunkLen: 90,
      zMin: -170,
      zMax: -230,
      perChunk: (rng) => rng.int(1, 3),
      factory: (rng) => makeMountain(rng, env.islands === 'ice' ? '#cfe8f4' : `#${mColor.getHexString()}`),
    });
    const clouds = new ChunkLayer(this.scene, {
      seed: seed ^ 0x3333,
      chunkLen: 55,
      zMin: -75,
      zMax: -130,
      perChunk: (rng) => rng.int(env.clouds.count[0], env.clouds.count[1]),
      factory: (rng) => {
        const big = env.weather === 'storm' || env.weather === 'rain';
        const c = makeCloud(rng, big ? 2.2 : 1.6);
        c.position.y = rng.range(16, 30) * (big ? 0.75 : 1);
        return c;
      },
    });
    clouds.drift = 1.2;
    this.layers = [mountains, islands, clouds];
    this.islandLayer = islands;
  }

  // ------------------------------------------------------------ Events
  syncEventIndices(t) {
    if (!this.course) return;
    const c = this.course;
    this.events.splash = lowerBoundBy(c.splashes, t, 't');
    this.events.gate = lowerBoundBy(c.gates, t, 't');
    this.events.drop = c.drops.findIndex((d) => d >= t);
    if (this.events.drop < 0) this.events.drop = c.drops.length;
  }

  processEvents(t, waterY) {
    const c = this.course;
    if (!c) return;
    const ev = this.events;
    while (ev.splash < c.splashes.length && c.splashes[ev.splash].t <= t) {
      const s = c.splashes[ev.splash++];
      if (t - s.t < 0.2) this.onBeat(s.s, waterY);
    }
    while (ev.gate < c.gates.length && c.gates[ev.gate].t <= t) {
      const g = c.gates[ev.gate++];
      if (t - g.t < 0.2) {
        g.hit = this.time;
        this.onBeat(0.7, waterY);
        this.sprayBurst(this.jetX, waterY, 10, 0.9);
      }
    }
    while (ev.drop < c.drops.length && c.drops[ev.drop] <= t) {
      const d = c.drops[ev.drop++];
      if (t - d < 0.3) this.onDrop();
    }
  }

  onBeat(strength, waterY) {
    this.water.addRipple(this.scroll, 0, this.time, 0.35 + strength * 0.7);
    this.bobUntil = this.time + 0.12;
    if (!this.phys.air) this.sprayBurst(this.jetX + 0.3, waterY, Math.round(3 + strength * 7), 0.5 + strength);
    const e = this.env.extras;
    if (e.lightning && strength > 0.9 && Math.random() < 0.35) this.lightning();
    if (e.fireworks && strength > 0.85 && Math.random() < 0.25) this.firework();
    if (e.fish && strength > 0.7 && Math.random() < 0.2) this.spawnFish();
    if (this.env.stars > 0.5 && strength > 0.9 && Math.random() < 0.2) this.shootingStar();
  }

  onDrop() {
    this.punch = 1;
    this.flash = Math.max(this.flash, 0.22);
    if (this.env.weather !== 'snow' && this.dolphins.length < 3) for (let i = 0; i < 3; i++) this.spawnDolphin(i * 0.25);
    const e = this.env.extras;
    if (e.fireworks) for (let i = 0; i < 4; i++) setTimeout(() => this.firework(), i * 250);
    if (e.lightning) this.lightning();
  }

  // ------------------------------------------------------------ Stunts
  tap() {
    if (this.trick && this.time - this.trick.t0 < this.trick.dur) return;
    let type = TRICKS[Math.floor(Math.random() * TRICKS.length)];
    const p = this.phys;
    if (!p.air) {
      // kleiner Hüpfer, damit der Trick Platz hat
      p.air = true;
      p.vy = 7.5 + this.smooth.energy * 3;
      this.sprayBurst(this.jetX, p.y, 14, 1.1);
    } else if (p.vy < -4 && (type === 'backflip' || type === 'frontflip')) {
      type = 'spin'; // kurz vor der Landung lieber eine schnelle Drehung
    }
    this.trick = { type, t0: this.time, dur: type === 'spin' ? 0.55 : type === 'cheer' || type === 'stand' ? 0.9 : 0.75, done: false };
  }

  swipe() {}

  starBurst(x, y) {
    const cols = ['#ffe66b', '#ffffff', '#7fe3ff', '#ff9ad5'];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.glowParticles.spawn({
        x, y: y + 1, z: 0.3,
        vx: Math.cos(a) * 3.5, vy: Math.sin(a) * 3.5, vz: 0,
        color: cols[i % cols.length], size: 0.16, life: 0.6, drag: 2, world: false,
      });
    }
  }

  // ------------------------------------------------------------ Effekte
  sprayBurst(x, y, n, power) {
    const foam = this.env.water.foam;
    for (let i = 0; i < n; i++) {
      this.particles.spawn({
        x: x + (Math.random() - 0.5) * 1.6,
        y: y + 0.1,
        z: (Math.random() - 0.5) * 1.2,
        vx: (Math.random() - 0.7) * 3 * power,
        vy: 2 + Math.random() * 4 * power,
        vz: (Math.random() - 0.5) * 3,
        color: foam,
        size: 0.08 + Math.random() * 0.07,
        life: 0.45 + Math.random() * 0.45,
        gravity: 12,
      });
    }
  }

  firework() {
    if (this.disposed) return;
    const x = this.jetX + 4 + Math.random() * 22;
    const y = 12 + Math.random() * 8;
    const z = -34 - Math.random() * 14;
    const palette = [['#ff5b6e', '#ffd0d6'], ['#59e3ff', '#d4f8ff'], ['#ffd84a', '#fff3c4'], ['#9b7bff', '#e3dbff'], ['#5cff8a', '#d6ffe2']];
    const [c1, c2] = palette[Math.floor(Math.random() * palette.length)];
    const n = 70;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const b = Math.acos(Math.random() * 2 - 1);
      const sp = 5 + Math.random() * 1.5;
      this.glowParticles.spawn({
        x, y, z,
        vx: Math.cos(a) * Math.sin(b) * sp,
        vy: Math.cos(b) * sp,
        vz: Math.sin(a) * Math.sin(b) * sp * 0.4,
        color: i % 3 ? c1 : c2, size: 0.45, life: 1.2 + Math.random() * 0.8, gravity: 2.2, drag: 1.4, world: false,
      });
    }
    this.flash = Math.max(this.flash, 0.05);
  }

  shootingStar() {
    const x = this.jetX + Math.random() * 30;
    const y = 30 + Math.random() * 10;
    for (let i = 0; i < 14; i++) {
      this.glowParticles.spawn({
        x: x - i * 0.5, y: y + i * 0.2, z: -90, vx: -18, vy: -6, vz: 0,
        color: '#e8f2ff', size: 1.2 - i * 0.06, life: 0.5 - i * 0.02, world: false,
      });
    }
  }

  lightning() {
    const pts = [];
    let x = this.jetX + 6 + Math.random() * 24;
    let y = 40;
    const z = -80;
    pts.push(new THREE.Vector3(x, y, z));
    while (y > 0) {
      y -= 2 + Math.random() * 4;
      x += (Math.random() - 0.5) * 5;
      pts.push(new THREE.Vector3(x, Math.max(0, y), z));
    }
    this.bolt.geometry.dispose();
    this.bolt.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    this.bolt.visible = true;
    this.boltUntil = this.time + 0.14;
    this.flash = 0.9;
  }

  spawnDolphin(delay) {
    const z = -3.5 - Math.random() * 4;
    const m = spritePlane(this.dolphinTex, 40, 20, this.pxAt(z), { anchorBottom: false, tint: this.env.spriteTint });
    m.position.z = z;
    m.visible = false;
    this.scene.add(m);
    this.dolphins.push({ mesh: m, start: this.time + delay, dur: 1.3, x0: this.jetX - 1 + Math.random() * 6, z });
  }

  spawnFish() {
    const z = -2 - Math.random() * 5;
    const m = spritePlane(this.fishTex, 12, 7, this.pxAt(z), { anchorBottom: false, tint: this.env.spriteTint });
    m.position.z = z;
    this.scene.add(m);
    this.fishes.push({ mesh: m, start: this.time, dur: 0.8, x0: this.jetX + 3 + Math.random() * 8, z });
  }

  spawnGull() {
    const z = -6 - Math.random() * 18;
    const m = spritePlane(this.gullTex, 13, 8, this.pxAt(z), { frames: 2, anchorBottom: false, tint: this.env.spriteTint });
    const halfW = Math.tan(THREE.MathUtils.degToRad(this.fov / 2)) * (this.cam.z - z) * this.camera.aspect;
    m.position.set(halfW + 2, 4 + Math.random() * 5, z);
    this.scene.add(m);
    this.gulls.push({ mesh: m, vx: -(1.5 + Math.random() * 2.5), phase: Math.random() * 10, halfW });
  }

  // ------------------------------------------------------------ Brecher (Swells)
  collectSwells(damp, useCourse) {
    const s = this.scroll;
    const out = [];
    const env = (dist) => {
      // wachsen, wenn sie näher kommen; verebben hinter dem Jetski
      if (dist >= 0) return Math.pow(clamp01((62 - dist) / 42), 0.8);
      return clamp01(1 + dist / 9);
    };
    if (this.course && useCourse) {
      const list = this.course.swells;
      for (let i = lowerBoundBy(list, s - 9, 'u'); i < list.length && out.length < 6; i++) {
        const w = list[i];
        const dist = w.u - s;
        if (dist > 62) break;
        out.push({ x: this.jetX + dist, a: w.a * env(dist) * damp, wf: w.wf, wb: w.wb });
      }
    }
    this.liveSwells = this.liveSwells.filter((w) => w.u - s > -20);
    for (const w of this.liveSwells) {
      if (out.length >= 6) break;
      const dist = w.u - s;
      if (dist < 62) out.push({ x: this.jetX + dist, a: w.a * env(dist) * damp, wf: w.wf, wb: w.wb });
    }
    this.water.setSwells(out);
  }

  // Spektrogramm-Fenster: mit Analyse die echte Musik (auch die kommende!),
  // sonst die Live-Pegel, die von vorne ins Bild laufen
  updateSpectrum(playing, live, useCourse = true) {
    const u0 = Math.floor(this.scroll) - 30;
    const c = this.course;
    if (useCourse && c && c.bandsAt) {
      if (u0 !== this.specU0) {
        this.specU0 = u0;
        this.water.setSpectrum(u0, (u) => c.bandsAt(c.tAt(u)));
      }
      return;
    }
    if (!this.liveSpec) this.liveSpec = new Map();
    const front = Math.floor(this.scroll) + 97;
    if (front !== this.liveFront) {
      this.liveFront = front;
      const L = live || {};
      const k = playing ? 1 : 0.25;
      const b = L.bass ?? 0.2, m = L.mid ?? 0.2, h = L.treble ?? 0.2;
      const t = this.time;
      const vals = [b, b * 0.9, (b + m) / 2, m, m * 0.9, (m + h) / 2, h, h * 0.9].map((v, i) =>
        Math.round(255 * Math.min(1, v * k * (0.8 + 0.4 * Math.sin(t * 3 + i)))));
      this.liveSpec.set(front, vals);
      for (const key of this.liveSpec.keys()) if (key < u0) this.liveSpec.delete(key);
    }
    if (u0 !== this.specU0) {
      this.specU0 = u0;
      this.water.setSpectrum(u0, (u) => this.liveSpec.get(u) || null);
    }
  }

  addLiveSwell(strength, speed) {
    const k = clamp01(strength);
    this.liveSwells.push({ u: this.scroll + Math.max(10, speed * 1.4), a: 0.6 + 1.8 * k, wf: 3.4, wb: 1.0 });
  }

  // ------------------------------------------------------------ Frame
  frame({ dt, songTime, playing, live, mic = false }) {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    // Pause: Wasser beruhigt sich fast vollständig. Mikrofon: Live-Wellen aus dem Pegel.
    const active = playing || mic;
    const calmTo = playing ? 0 : mic ? 1 - clamp01((live?.energy ?? 0) * 4) : 1;
    this.calm = (this.calm ?? 1) + (calmTo - (this.calm ?? 1)) * (1 - Math.exp(-dt * (calmTo > (this.calm ?? 1) ? 1.5 : 5)));
    const damp = 1 - 0.92 * this.calm;
    const useCourse = !!this.course && !mic;
    if (useCourse !== this.wasCourse) {
      this.wasCourse = useCourse;
      this.specU0 = null; // Quelle der Wellen hat gewechselt -> Fenster neu füllen
    }
    const sm = this.smooth;
    const k = 1 - Math.exp(-dt * 6);
    sm.energy += ((live?.energy ?? 0.25) - sm.energy) * k;
    sm.bass += ((live?.bass ?? 0) - sm.bass) * (1 - Math.exp(-dt * 14));
    sm.treble += ((live?.treble ?? 0) - sm.treble) * (1 - Math.exp(-dt * 10));
    const env = this.env;

    // Kursposition
    const t = songTime;
    const prevScroll = this.scroll;
    const jumped = Math.abs(t - this.lastSongTime) > 0.6 || t < this.lastSongTime - 0.25;
    if (jumped) {
      this.syncEventIndices(t);
      this.phys.air = false;
      this.phys.reset = true;
      this.trick = null;
    }
    if (useCourse && (playing || t > 0)) {
      this.scroll = this.course.sAt(t);
    } else {
      this.scroll += dt * (active ? 6 + sm.energy * 10 : 2);
    }
    let ds = this.scroll - prevScroll;
    if (Math.abs(ds) > 20) ds = 0;
    this.lastSongTime = t;
    // geglättet, damit schwankende Bildzeiten die Physik nicht stören
    this.speed = (this.speed ?? 6) + (Math.min(30, Math.abs(ds) / Math.max(dt, 1e-3)) - (this.speed ?? 6)) * (1 - Math.exp(-dt * 8));
    const speed = Math.max(0.1, this.speed);

    // Wellen
    const energy = useCourse && playing ? Math.max(this.course.energyAt(t), sm.energy * 0.8) : sm.energy;
    const amp = (0.13 + energy * 0.42 + sm.bass * 0.12) * env.waveScale * damp;
    const chop = 0.5 + sm.treble * 1.5;
    this.collectSwells(damp, useCourse);
    this.updateSpectrum(active, live, useCourse);
    // Kielwasser verschwindet, während der Jetski fliegt oder steht
    const wakeTo = this.phys.air ? 0 : clamp01((speed - 1.5) / 6);
    this.wake = (this.wake || 0) + (wakeTo - (this.wake || 0)) * (1 - Math.exp(-dt * (wakeTo > (this.wake || 0) ? 6 : 3)));
    const wv = (env.waveBoost || 1) * damp;
    this.water.update({
      time: this.time, scroll: this.scroll, amp, chop, treble: sm.treble, jetX: this.jetX, flash: this.flash,
      mid: (0.25 + (live?.mid ?? 0.3) * 0.9) * wv, high: (0.35 + sm.treble * 1.4) * wv, specAmp: 1.25 * env.waveScale * wv,
      wake: this.wake, lively: 0.35 + 0.65 * damp,
    });
    const jx = this.jetX;
    const surf = this.water.heightAt(jx, 0);

    // Live-Modus (noch keine Streckenkarte) oder Leerlauf: Brecher aus Live-Beats
    if (active && !useCourse && live?.beat && (live.beatStrength ?? 0) > 0.45) this.addLiveSwell(live.beatStrength, speed);
    if (active && !useCourse && live?.beat) this.onBeat(live.beatStrength ?? 0.6, surf);
    if (playing) this.processEvents(t, surf);

    // ---- Jetski-Physik: folgt der Oberfläche, hebt an steilen Kämmen ab
    // Geschwindigkeit der Oberfläche kommt aus der Wellenform selbst (nicht aus der
    // Differenz zweier Bilder) -> Sprünge sind auf schnellen und langsamen Handys gleich.
    const p = this.phys;
    const H = 0.04;
    const surfV = (surf - this.water.heightAt(jx - speed * H, 0)) / H;
    if (p.reset) {
      p.reset = false;
      p.air = false;
      p.y = surf;
      p.vy = 0;
    }
    if (p.air) {
      p.vy -= G * dt;
      p.y += p.vy * dt;
      if (p.y <= surf) {
        const impact = Math.max(0, surfV - p.vy);
        p.air = false;
        p.y = surf;
        p.vy = surfV;
        if (impact > 3) {
          this.sprayBurst(jx, surf, Math.min(50, 10 + Math.round(impact * 3)), Math.min(2.2, 0.6 + impact * 0.12));
          this.water.addRipple(this.scroll, 0, this.time, Math.min(2, 0.5 + impact * 0.12));
          this.shake = Math.min(0.6, impact * 0.04);
        }
        if (this.trick) this.trick.landed = true;
      }
    } else {
      p.y = surf;
      p.vy = surfV;
      // Kamm überfahren: fällt die Welle voraus schneller weg, als die Schwerkraft zieht?
      const ahead = this.water.heightAt(jx + speed * H, 0);
      if (surfV > 1.8 && ahead < surf + surfV * H - 0.5 * G * H * H) {
        p.air = true;
        p.vy = surfV * 1.2;
        this.sprayBurst(jx - 0.6, surf, 16, 1.1);
      }
    }
    const height = p.y - surf;

    // Ausrichtung
    let rot;
    if (p.air) rot = Math.atan2(p.vy, Math.max(6, speed)) * 0.85;
    else rot = Math.atan((this.water.heightAt(jx + 0.7, 0) - this.water.heightAt(jx - 0.7, 0)) / 1.4) * 0.9;
    p.rot += (rot - p.rot) * (p.air ? 1 - Math.exp(-dt * 10) : 1 - Math.exp(-dt * 14));
    let finalRot = p.rot;
    let frame = sm.energy > 0.75 ? FRAMES.lean : FRAMES.ride;
    if (p.air) frame = FRAMES.air;
    if (!p.air && this.bobUntil > this.time) frame = FRAMES.bob;
    let sx = 1;
    if (this.trick) {
      const tr = this.trick;
      if (tr.landed) tr.t0 -= dt * 2; // nach der Landung zügig, aber ohne Sprung zu Ende drehen
      const q = clamp01((this.time - tr.t0) / tr.dur);
      if (tr.type === 'backflip') finalRot += Math.PI * 2 * ease(q);
      else if (tr.type === 'frontflip') finalRot -= Math.PI * 2 * ease(q);
      else if (tr.type === 'spin') sx = Math.cos(ease(q) * Math.PI * 2);
      else if (tr.type === 'cheer') frame = FRAMES.cheer;
      else if (tr.type === 'stand') frame = FRAMES.stand;
      if (q >= 1 && !tr.done) {
        tr.done = true;
        this.starBurst(jx, p.y);
      }
      if (q >= 1) this.trick = null;
    }
    this.jet.userData.setFrame(frame);
    this.jet.position.set(jx, p.y - this.jetBottomOffset, 0);
    this.jet.rotation.z = finalRot;
    this.jet.scale.x = this.jet.scale.y * (Math.abs(sx) < 0.08 ? 0.08 * Math.sign(sx || 1) : sx);

    // Schatten
    this.shadow.visible = height > 0.3;
    if (this.shadow.visible) {
      this.shadow.position.set(jx, surf + 0.06, 0);
      const s = (this.pxAt(0) / this.jetBasePx) * Math.max(0.35, 1 - height * 0.08);
      this.shadow.scale.set(s, s, s);
      this.shadow.material.opacity = 0.28 / (1 + height * 0.3);
    }

    // ---- Kielwasser
    if (!p.air && height < 0.2 && speed > 1.5) {
      this.wakeAcc = (this.wakeAcc || 0) + dt * 60 * Math.min(3, 0.6 + speed / 9);
      const n = Math.min(8, Math.floor(this.wakeAcc));
      this.wakeAcc -= n;
      const glowWake = env.extras.glow;
      for (let i = 0; i < n; i++) {
        this.particles.spawn({
          x: jx - 1.1 + Math.random() * 0.4, y: p.y + 0.05, z: (Math.random() - 0.5) * 0.6,
          vx: -0.5, vy: 0.3 + Math.random() * 0.3, vz: (Math.random() - 0.5) * 2.0,
          color: env.water.foam, size: 0.08 + Math.random() * 0.08,
          life: glowWake ? 0.6 : 0.9 + Math.random() * 0.6, gravity: 0.8, drag: 0.8,
        });
      }
      if (Math.random() < (0.3 + energy * 0.5) * dt * 60) {
        this.particles.spawn({
          x: jx - 1.15, y: p.y + 0.25, z: (Math.random() - 0.5) * 0.3,
          vx: -2 - Math.random() * 2, vy: 2 + Math.random() * 2.5 * (0.5 + energy), vz: Math.random() - 0.5,
          color: env.water.foam, size: 0.08, life: 0.5, gravity: 9,
        });
      }
      if (glowWake && Math.random() < 0.7 * dt * 60) {
        this.glowParticles.spawn({
          x: jx - 1 + Math.random() * 0.6, y: p.y + 0.02, z: (Math.random() - 0.5) * 1.2,
          vx: 0, vy: 0, vz: (Math.random() - 0.5) * 1.4,
          color: Math.random() < 0.5 ? '#2fd8c8' : '#3a8cff', size: 0.12, life: 1.4, drag: 0.5,
        });
      }
    }

    // ---- Bojen
    this.placeGates();

    // ---- Kulisse
    const halfFar = Math.tan(THREE.MathUtils.degToRad(this.fov / 2)) * (this.cam.z + 230) * this.camera.aspect;
    for (const l of this.layers) l.update(this.scroll, this.jetX, halfFar, l.drift ? this.time * l.drift : 0);
    const dark = env.sun.isMoon || env.weather === 'storm' || env.weather === 'rain';
    this.islandLayer.forEach((o) => {
      if (o.userData.lighthouse && o.userData.beam) {
        o.userData.beam.visible = dark;
        o.userData.beam.rotation.y = this.time * 1.2;
      }
      o.position.y = Math.sin(this.time * 0.6 + o.userData.u) * 0.05;
    });

    this.updateCreatures(dt, energy);
    this.updateWeather(dt);

    // ---- Licht, Himmel, Partikel
    this.flash *= Math.exp(-dt * 7);
    this.sun.intensity = this.baseSunIntensity * (1 + this.flash * 2);
    this.sky.update(this.time, energy, sm.treble, this.flash);
    this.particles.update(dt, ds);
    this.glowParticles.update(dt, ds);

    // ---- Kamera: folgt Sprüngen nur ein Stück -> große Sprünge fliegen kurz aus dem Bild
    this.punch *= Math.exp(-dt * 2.5);
    this.shake *= Math.exp(-dt * 8);
    const follow = Math.min(Math.max(0, p.y - 1), 3);
    const cam = this.camera;
    cam.position.set(
      this.cam.x + Math.sin(this.time * 0.23) * 0.4 + (Math.random() - 0.5) * this.shake,
      this.cam.y + follow * 0.3 + Math.sin(this.time * 0.31) * 0.15 + (Math.random() - 0.5) * this.shake,
      this.cam.z - this.punch * 1.5,
    );
    cam.lookAt(this.look.x, this.look.y + follow * 0.25, this.look.z);
    this.renderer.render(this.scene, cam);
  }

  placeGates() {
    const c = this.course;
    for (const g of this.gatePool) g.visible = false;
    if (!c) return;
    const s = this.scroll;
    let gi = 0;
    for (let i = Math.max(0, lowerBoundBy(c.gates, s - 30, 'u')); i < c.gates.length && gi < this.gatePool.length; i++) {
      const g = c.gates[i];
      if (g.u > s + 60) break;
      const pair = this.gatePool[gi++];
      pair.visible = true;
      const x = this.jetX + (g.u - s);
      pair.position.set(x, 0, 0);
      const since = g.hit ? this.time - g.hit : 99;
      pair.userData.buoys.forEach((b, j) => {
        b.position.y = this.water.heightAt(x, b.position.z) - 0.3 + (since < 0.4 ? Math.sin(since * 20) * 0.15 * (1 - since / 0.4) : 0);
        b.rotation.z = Math.sin(this.time * 1.7 + j + g.u) * 0.12;
        if (b.userData.color !== g.color) {
          b.userData.color = g.color;
          const top = b.children[1];
          if (!top.userData.own) {
            top.userData.own = true;
            top.material = top.material.clone();
            top.material.vertexColors = false;
          }
          top.material.color.set(g.color);
        }
        const light = b.userData.light;
        if (light.visible) {
          const on = since < 0.5 || Math.floor(this.time * 2 + j) % 2 === 0;
          light.material.color.set(on ? '#fff7a0' : '#5a5530');
        }
      });
    }
  }

  updateWeather(dt) {
    if (this.rain.visible) {
      const p = this.rainPos;
      for (let i = 0; i < p.length / 6; i++) {
        const fall = dt * 26;
        p[i * 6 + 1] -= fall; p[i * 6 + 4] -= fall;
        p[i * 6] -= dt * 6; p[i * 6 + 3] -= dt * 6;
        if (p[i * 6 + 1] < 0) this.resetDrop(i, false);
      }
      this.rain.geometry.attributes.position.needsUpdate = true;
    }
    if (this.env.extras.snow) {
      this.snowAcc = (this.snowAcc || 0) + dt * 60;
      const n = Math.floor(this.snowAcc);
      this.snowAcc -= n;
      for (let i = 0; i < n; i++) {
        this.particles.spawn({
          x: this.jetX - 15 + Math.random() * 45, y: 14 + Math.random() * 4, z: -20 + Math.random() * 28,
          vx: -0.6 + Math.random() * 0.4, vy: -1.6 - Math.random() * 0.8, vz: 0,
          color: '#ffffff', size: 0.12 + Math.random() * 0.06, life: 9, world: true,
        });
      }
    }
    if (this.bolt.visible && this.time > this.boltUntil) this.bolt.visible = false;
  }

  updateCreatures(dt, energy) {
    if (this.env.extras.gulls) {
      this.nextGull -= dt * (energy < 0.5 ? 1.5 : 0.6);
      if (this.nextGull <= 0 && this.gulls.length < 4) {
        this.spawnGull();
        this.nextGull = 3 + Math.random() * 6;
      }
    }
    this.gulls = this.gulls.filter((g) => {
      g.phase += dt;
      g.mesh.position.x += g.vx * dt;
      g.mesh.position.y += Math.sin(g.phase * 1.3) * dt * 0.5;
      g.mesh.userData.setFrame(Math.floor(g.phase * 5) % 2);
      if (g.mesh.position.x < -g.halfW - 3) {
        removeSprite(this.scene, g.mesh);
        return false;
      }
      return true;
    });

    this.dolphins = this.dolphins.filter((d) => {
      const q = (this.time - d.start) / d.dur;
      if (q < 0) return true;
      if (q > 1) {
        removeSprite(this.scene, d.mesh);
        return false;
      }
      const m = d.mesh;
      m.visible = true;
      const x = d.x0 + (q - 0.5) * 6;
      const base = this.water.heightAt(x, d.z) - 0.6;
      m.position.set(x, base + 3.2 * 4 * q * (1 - q), d.z);
      m.rotation.z = Math.atan2(3.2 * 4 * (1 - 2 * q), 6) * 1.1;
      if (!d.splashed && q > 0.02) {
        d.splashed = true;
        this.splashAt(x - 1, d.z, 10);
      }
      if (q > 0.92 && !d.splashed2) {
        d.splashed2 = true;
        this.splashAt(x + 1, d.z, 14);
      }
      return true;
    });

    this.fishes = this.fishes.filter((f) => {
      const q = (this.time - f.start) / f.dur;
      if (q > 1) {
        removeSprite(this.scene, f.mesh);
        return false;
      }
      const x = f.x0 + (q - 0.5) * 2.5;
      f.mesh.position.set(x, -0.2 + 1.6 * 4 * q * (1 - q), f.z);
      f.mesh.rotation.z = Math.atan2(1.6 * 4 * (1 - 2 * q), 2.5);
      return true;
    });
  }

  splashAt(x, z, n) {
    for (let i = 0; i < n; i++) {
      this.particles.spawn({
        x: x + (Math.random() - 0.5), y: 0.1, z: z + (Math.random() - 0.5) * 0.6,
        vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 3, vz: Math.random() - 0.5,
        color: this.env.water.foam, size: 0.1, life: 0.7, gravity: 10,
      });
    }
  }
}
