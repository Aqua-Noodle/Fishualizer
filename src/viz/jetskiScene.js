import * as THREE from 'three';
import { Sky } from './sky.js';
import { Water, waveHeight } from './water.js';
import { Particles } from './particles.js';
import {
  ChunkLayer, makeIsland, makeLighthouse, makeCloud, setCloudLook, makeMountain,
  makeBuoy, makeRamp, spritePlane, pixelTexture, makePalmTextures,
} from './scenery.js';
import { drawJetski, drawGull, drawDolphin, drawMoon, drawFish, makeStrip } from './pixelart.js';
import { makeRng, hashString } from './rng.js';
import { MOODS, pickMood, moodById } from './moods.js';
import { buildCourse } from '../audio/trackmap.js';

const INTERNAL_H = 240; // wie der obere 3DS-Bildschirm: bewusst niedrige Auflösung
const FOV = 40;
const CAM = new THREE.Vector3(0, 3.4, 13.5);
const LOOK = new THREE.Vector3(0, 1.5, -4);

const ease = (q) => (q < 0.5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2);
const clamp01 = (x) => Math.max(0, Math.min(1, x));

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
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 5 / 3, 0.1, 1200);
    this.camera.position.copy(CAM);
    this.camera.lookAt(LOOK);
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

    this.particles = new Particles(1400);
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
    this.mood = MOODS[1];
    this.layers = [];
    this.events = { splash: 0, gate: 0, drop: 0, ramp: 0 };
    this.lastLanding = -1;
    this.gulls = [];
    this.dolphins = [];
    this.fishes = [];
    this.nextGull = 2;
    this.idle = true;

    this.setSong({ seed: 12345, map: null });
    this.setMood(moodById('day'));
  }

  // ------------------------------------------------------------ Aufbau
  pxAt(z) {
    const d = CAM.z - z;
    return (2 * d * Math.tan(THREE.MathUtils.degToRad(FOV / 2))) / INTERNAL_H;
  }

  makeSprites() {
    const strip = makeStrip([drawJetski('ride'), drawJetski('bob'), drawJetski('air'), drawJetski('lean')]);
    this.jetTex = pixelTexture(strip.canvas);
    const px = this.pxAt(0);
    this.jet = spritePlane(this.jetTex, 56, 40, px, { frames: 4 });
    this.jetBottomOffset = 3 * px; // leere Pixelzeilen unter dem Rumpf
    this.scene.add(this.jet);

    this.gullTex = pixelTexture(makeStrip([drawGull(0), drawGull(1)]).canvas);
    this.dolphinTex = pixelTexture(drawDolphin().toCanvas());
    this.fishTex = pixelTexture(drawFish().toCanvas());
    this.palmTex = makePalmTextures();

    const moonTex = pixelTexture(drawMoon().toCanvas());
    this.moon = spritePlane(moonTex, 24, 24, this.pxAt(-300), { anchorBottom: false });
    this.moon.material.fog = false;
    this.moon.material.depthWrite = false;
    this.moon.renderOrder = -5;
    this.scene.add(this.moon);

    // Rampen- und Bojen-Pools
    this.rampPool = [];
    this.gatePool = [];
    for (let i = 0; i < 4; i++) {
      const r = makeRamp(3.2, 1.0);
      r.visible = false;
      this.scene.add(r);
      this.rampPool.push(r);
    }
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

  makeWeather() {
    const n = 360;
    const g = new THREE.BufferGeometry();
    this.rainPos = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) this.resetDrop(i, true);
    g.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rain = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#b8c6d8', transparent: true, opacity: 0.55 }));
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    this.scene.add(this.rain);

    this.bolt = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#f4f8ff' }));
    this.bolt.visible = false;
    this.scene.add(this.bolt);
  }

  resetDrop(i, randomY) {
    const p = this.rainPos;
    const x = Math.random() * 46 - 23;
    const y = randomY ? Math.random() * 16 : 16;
    const z = Math.random() * 24 - 16;
    p[i * 6] = x; p[i * 6 + 1] = y; p[i * 6 + 2] = z;
    p[i * 6 + 3] = x + 0.25; p[i * 6 + 4] = y + 0.9; p[i * 6 + 5] = z;
  }

  // ------------------------------------------------------------ Song & Stimmung
  setSong({ seed, map }) {
    this.seed = seed >>> 0;
    const rng = makeRng(this.seed);
    this.course = map ? buildCourse(map, makeRng(this.seed ^ 0x9e3779b9)) : null;
    this.idle = false;
    this.events = { splash: 0, gate: 0, drop: 0, ramp: 0 };
    this.lastLanding = -1;
    this.lastSongTime = 0;
    this.scroll = 0;
    this.setMood(pickMood(rng));
  }

  setCourse(map) {
    this.course = map ? buildCourse(map, makeRng(this.seed ^ 0x9e3779b9)) : null;
    this.events = { splash: 0, gate: 0, drop: 0, ramp: 0 };
    this.syncEventIndices(this.lastSongTime);
  }

  rerollMood() {
    const rng = makeRng((Math.random() * 2 ** 32) >>> 0);
    this.setMood(pickMood(rng, this.mood.id));
    return this.mood;
  }

  setMoodById(id) {
    this.setMood(moodById(id));
  }

  setMood(mood) {
    this.mood = mood;
    this.sky.setMood(mood);
    const sunDir = this.sky.sunDirection(mood);
    this.water.setMood(mood, sunDir);
    this.sun.color.set(mood.light.color);
    this.sun.intensity = mood.light.intensity;
    // 3D-Objekte werden von vorne-oben beleuchtet, damit sie zur Kamera hin hell sind
    this.sun.position.set(sunDir.x * 0.5 - 0.35, Math.max(0.55, sunDir.y + 0.45), 0.75).multiplyScalar(50);
    this.hemi.color.set(mood.light.ambient);
    this.hemi.groundColor.set(mood.water.deep);
    this.hemi.intensity = mood.light.ambientIntensity;
    this.baseSunIntensity = mood.light.intensity;
    this.scene.fog.color.set(mood.fog.color);
    this.scene.fog.density = mood.fog.density;
    this.jet.material.color.set(mood.spriteTint);
    setCloudLook(mood.clouds.color, mood.clouds.emissive);

    this.moon.visible = mood.sun.isMoon;
    this.moon.position.copy(sunDir).multiplyScalar(300).add(CAM);
    this.moon.lookAt(CAM);

    this.rain.visible = !!mood.extras.rain;
    for (const pair of this.gatePool)
      for (const b of pair.userData.buoys) b.userData.light.visible = !!mood.extras.buoyLights;

    this.buildLayers();
    this.particles.clear();
    this.glowParticles.clear();
    this.gulls.forEach((g) => this.scene.remove(g.mesh));
    this.gulls = [];
  }

  buildLayers() {
    for (const l of this.layers) l.clear();
    const mood = this.mood;
    const seed = this.seed ^ hashString(mood.id);
    const islandScale = 1.9;
    const zIsland = -55;
    const palmPx = this.pxAt(zIsland) / islandScale;
    const islands = new ChunkLayer(this.scene, {
      seed: seed ^ 0x1111,
      chunkLen: 38,
      zMin: -42,
      zMax: -70,
      perChunk: (rng) => rng.int(0, 2),
      factory: (rng) => {
        if (mood.extras.lighthouse && rng() < 0.12) {
          const lh = makeLighthouse();
          const rock = makeIsland(rng, 'rocky', this.palmTex, palmPx, mood.palmTint);
          lh.add(rock);
          lh.scale.setScalar(1.5);
          lh.userData.lighthouse = true;
          return lh;
        }
        const g = makeIsland(rng, mood.islands, this.palmTex, palmPx, mood.palmTint);
        g.scale.setScalar(islandScale);
        return g;
      },
    });
    const mColor = new THREE.Color(mood.fog.color).lerp(new THREE.Color(mood.sky.mid), 0.35);
    const mountains = new ChunkLayer(this.scene, {
      seed: seed ^ 0x2222,
      chunkLen: 90,
      zMin: -170,
      zMax: -230,
      perChunk: (rng) => rng.int(1, 3),
      factory: (rng) => {
        if (mood.islands === 'ice') {
          const m = makeMountain(rng, '#cfe8f4');
          return m;
        }
        return makeMountain(rng, `#${mColor.getHexString()}`);
      },
    });
    const clouds = new ChunkLayer(this.scene, {
      seed: seed ^ 0x3333,
      chunkLen: 55,
      zMin: -75,
      zMax: -130,
      perChunk: (rng) => rng.int(mood.clouds.count[0], mood.clouds.count[1]),
      factory: (rng) => {
        const c = makeCloud(rng, mood.id === 'storm' ? 2.2 : 1.6);
        c.position.y = rng.range(16, 30) * (mood.id === 'storm' ? 0.75 : 1);
        return c;
      },
    });
    clouds.drift = 1.2;
    this.layers = [mountains, islands, clouds];
    this.islandLayer = islands;
  }

  // ------------------------------------------------------------ Größe
  resize(cssW, cssH) {
    const h = INTERNAL_H;
    const w = Math.max(200, Math.round((h * cssW) / cssH));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewW = w;
    // Jetski im linken Drittel, auch im Querformat
    const halfW = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * CAM.z * this.camera.aspect;
    this.jetX = -Math.min(halfW * 0.4, 5.5);
    const scale = h / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
    this.particles.uniforms.uScale.value = scale;
    this.glowParticles.uniforms.uScale.value = scale;
  }

  // ------------------------------------------------------------ Events
  syncEventIndices(t) {
    if (!this.course) return;
    const c = this.course;
    this.events.splash = lowerBoundBy(c.splashes, t, 't');
    this.events.gate = lowerBoundBy(c.gates, t, 't');
    this.events.ramp = lowerBoundBy(c.ramps, t, 't');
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
        this.sprayBurst(this.jetX, waterY, 14, 1.0);
      }
    }
    while (ev.ramp < c.ramps.length && c.ramps[ev.ramp].t + c.ramps[ev.ramp].air <= t) ev.ramp++;
    while (ev.drop < c.drops.length && c.drops[ev.drop] <= t) {
      const d = c.drops[ev.drop++];
      if (t - d < 0.3) this.onDrop();
    }
  }

  onBeat(strength, waterY) {
    this.water.addRipple(this.scroll, 0, this.time, 0.4 + strength * 0.8);
    this.bobUntil = this.time + 0.12;
    this.sprayBurst(this.jetX + 0.3, waterY, Math.round(4 + strength * 10), 0.6 + strength);
    const m = this.mood;
    if (m.extras.lightning && strength > 0.9 && Math.random() < 0.35) this.lightning();
    if (m.extras.fireworks && strength > 0.85 && Math.random() < 0.25) this.firework();
    if (m.extras.fish && strength > 0.7 && Math.random() < 0.2) this.spawnFish();
    if (m.stars > 0.5 && strength > 0.9 && Math.random() < 0.2) this.shootingStar();
  }

  onDrop() {
    this.punch = 1;
    this.flash = Math.max(this.flash, 0.25);
    for (let i = 0; i < 3; i++) this.spawnDolphin(i * 0.25);
    const m = this.mood;
    if (m.extras.fireworks) for (let i = 0; i < 4; i++) setTimeout(() => this.firework(), i * 250);
    if (m.extras.lightning) this.lightning();
  }

  // ------------------------------------------------------------ Effekte
  sprayBurst(x, y, n, power) {
    const foam = this.mood.water.foam;
    for (let i = 0; i < n; i++) {
      this.particles.spawn({
        x: x + (Math.random() - 0.5) * 1.6,
        y: y + 0.1,
        z: (Math.random() - 0.5) * 1.2,
        vx: (Math.random() - 0.7) * 3 * power,
        vy: 2 + Math.random() * 4 * power,
        vz: (Math.random() - 0.5) * 3,
        color: Math.random() < 0.6 ? foam : '#ffffff',
        size: 0.09 + Math.random() * 0.08,
        life: 0.5 + Math.random() * 0.5,
        gravity: 12,
      });
    }
  }

  firework() {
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
        color: i % 3 ? c1 : c2,
        size: 0.45,
        life: 1.2 + Math.random() * 0.8,
        gravity: 2.2,
        drag: 1.4,
        world: false,
      });
    }
    this.flash = Math.max(this.flash, 0.06);
  }

  shootingStar() {
    const x = this.jetX + Math.random() * 30;
    const y = 30 + Math.random() * 10;
    for (let i = 0; i < 14; i++) {
      this.glowParticles.spawn({
        x: x - i * 0.5, y: y + i * 0.2, z: -90,
        vx: -18, vy: -6, vz: 0,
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
    const tex = this.dolphinTex;
    const z = -3.5 - Math.random() * 4;
    const m = spritePlane(tex, 40, 20, this.pxAt(z), { anchorBottom: false, tint: this.mood.spriteTint });
    m.position.z = z;
    m.visible = false;
    this.scene.add(m);
    this.dolphins.push({ mesh: m, start: this.time + delay, dur: 1.3, x0: this.jetX - 1 + Math.random() * 6, z, splashed: false });
  }

  spawnFish() {
    const z = -2 - Math.random() * 5;
    const m = spritePlane(this.fishTex, 12, 7, this.pxAt(z), { anchorBottom: false, tint: this.mood.spriteTint });
    m.position.z = z;
    this.scene.add(m);
    this.fishes.push({ mesh: m, start: this.time, dur: 0.8, x0: this.jetX + 3 + Math.random() * 8, z });
  }

  spawnGull() {
    const z = -6 - Math.random() * 18;
    const m = spritePlane(this.gullTex, 13, 8, this.pxAt(z), { frames: 2, anchorBottom: false, tint: this.mood.spriteTint });
    const halfW = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * (CAM.z - z) * this.camera.aspect;
    m.position.set(halfW + 2, 4 + Math.random() * 5, z);
    this.scene.add(m);
    this.gulls.push({ mesh: m, vx: -(1.5 + Math.random() * 2.5), phase: Math.random() * 10, halfW });
  }

  // ------------------------------------------------------------ Frame
  // songTime: Sekunden im Song (bei Tempoänderung läuft er schneller/langsamer)
  frame({ dt, songTime, playing, live }) {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    const sm = this.smooth;
    const k = 1 - Math.exp(-dt * 6);
    sm.energy += ((live?.energy ?? 0.25) - sm.energy) * k;
    sm.bass += ((live?.bass ?? 0) - sm.bass) * (1 - Math.exp(-dt * 14));
    sm.treble += ((live?.treble ?? 0) - sm.treble) * (1 - Math.exp(-dt * 10));
    const mood = this.mood;

    // Kursposition
    const t = songTime;
    const prevScroll = this.scroll;
    if (Math.abs(t - this.lastSongTime) > 0.6 || t < this.lastSongTime - 0.01) this.syncEventIndices(t);
    if (this.course) {
      this.scroll = this.course.sAt(t);
      if (!playing) this.scroll = this.course.sAt(t);
    } else {
      const idleSpeed = playing ? 7 + sm.energy * 10 : 4;
      this.scroll += dt * idleSpeed * (playing ? 1 : 1);
    }
    let ds = this.scroll - prevScroll;
    if (Math.abs(ds) > 20) ds = 0; // Sprung beim Spulen
    this.lastSongTime = t;
    const speed = Math.abs(ds) / Math.max(dt, 1e-3);

    // Wellen
    const energy = this.course && playing ? Math.max(this.course.energyAt(t), sm.energy * 0.8) : sm.energy;
    const amp = (0.14 + energy * 0.5 + sm.bass * 0.15) * (mood.extras.roughWater ? 1.6 : 1);
    const chop = 0.5 + sm.treble * 1.5;
    const waterY = (x) => waveHeight(x, 0, this.time, this.scroll, amp, chop);
    this.water.update({ time: this.time, scroll: this.scroll, amp, chop, treble: sm.treble, jetX: this.jetX, flash: this.flash });

    // Live-Beat (wenn keine Streckenkarte vorhanden)
    if (playing && !this.course && live?.beat) this.onBeat(live.beatStrength ?? 0.6, waterY(this.jetX));
    if (playing) this.processEvents(t, waterY(this.jetX));

    // ---- Jetski-Physik: Rampe / Sprung / Wasser
    const jx = this.jetX;
    let y = waterY(jx);
    const slope = (waterY(jx + 0.8) - waterY(jx - 0.8)) / 1.6;
    let rot = Math.atan(slope) * 0.9;
    let frame = sm.energy > 0.75 ? 3 : 0;
    let airborne = false;
    if (this.course) {
      const r = this.course.ramps[this.events.ramp] || null;
      if (r) {
        const sNow = this.scroll;
        const start = r.u - r.len;
        if (sNow >= start && t < r.t) {
          const p = clamp01((sNow - start) / r.len);
          y = Math.max(y, waterY(jx) * (1 - p) + p * r.h + 0.05);
          rot = Math.atan2(r.h, r.len);
        } else if (t >= r.t && t < r.t + r.air) {
          const q = (t - r.t) / r.air;
          const peak = 1.2 + r.s * 2.6;
          const land = waterY(jx);
          y = r.h * (1 - q) + land * q + peak * 4 * q * (1 - q);
          const dydq = -r.h + land + peak * 4 * (1 - 2 * q);
          const dx = Math.max(4, this.course.speedAt(t) * r.air);
          rot = Math.atan2(dydq, dx) * 1.2;
          if (r.flip) rot += Math.PI * 2 * ease(q);
          frame = 2;
          airborne = true;
          if (q < 0.08 && this.lastTakeoff !== r.t) {
            this.lastTakeoff = r.t;
            this.sprayBurst(jx - 0.5, r.h, 18, 1.2);
          }
        }
        if (t >= r.t + r.air * 0.98 && this.lastLanding !== r.t && t < r.t + r.air + 0.3) {
          this.lastLanding = r.t;
          this.sprayBurst(jx, waterY(jx), 40, 1.8);
          this.water.addRipple(this.scroll, 0, this.time, 1.6);
          this.shake = 0.5;
        }
      }
    }
    if (!airborne && this.bobUntil > this.time) frame = 1;
    this.jet.userData.setFrame(frame);
    this.jet.position.set(jx, y - this.jetBottomOffset, 0.0);
    this.jet.rotation.z += (rot - this.jet.rotation.z) * (airborne ? 1 : 1 - Math.exp(-dt * 12));
    if (airborne) this.jet.rotation.z = rot;

    // ---- Kielwasser + Gischt
    if (!airborne && (playing || this.idle || !this.course)) {
      const n = Math.min(5, 1 + Math.floor(speed / 6));
      for (let i = 0; i < n; i++) {
        this.particles.spawn({
          x: jx - 1.1 + Math.random() * 0.4,
          y: y + 0.05,
          z: (Math.random() - 0.5) * 0.6,
          vx: -0.5,
          vy: 0.3 + Math.random() * 0.4,
          vz: (Math.random() - 0.5) * 2.2,
          color: mood.water.foam,
          size: 0.1 + Math.random() * 0.12,
          life: 1.0 + Math.random() * 0.8,
          gravity: 0.8,
          drag: 0.8,
        });
      }
      if (Math.random() < 0.4 + energy * 0.6) {
        this.particles.spawn({
          x: jx - 1.15, y: y + 0.25, z: (Math.random() - 0.5) * 0.3,
          vx: -2 - Math.random() * 2, vy: 2 + Math.random() * 2.5 * (0.5 + energy), vz: (Math.random() - 0.5),
          color: '#ffffff', size: 0.1, life: 0.6, gravity: 9,
        });
      }
      if (mood.extras.glow) {
        for (let i = 0; i < 2; i++)
          this.glowParticles.spawn({
            x: jx - 1 + Math.random() * 0.6, y: y + 0.02, z: (Math.random() - 0.5) * 1.2,
            vx: 0, vy: 0, vz: (Math.random() - 0.5) * 1.6,
            color: Math.random() < 0.5 ? '#38ffe0' : '#3aa8ff', size: 0.14, life: 1.6, drag: 0.5,
          });
      }
    }

    // ---- Rampen & Bojen platzieren
    this.placeCourseObjects(t, waterY);

    // ---- Kulisse
    const halfFar = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * (CAM.z + 230) * this.camera.aspect;
    for (const l of this.layers) l.update(this.scroll, this.jetX, halfFar, l.drift ? this.time * l.drift : 0);
    const night = mood.sun.isMoon || mood.id === 'storm';
    this.islandLayer.forEach((o) => {
      if (o.userData.lighthouse) {
        const beam = o.children.find((c) => c === o.userData.beam) || o.userData.beam;
        if (beam) {
          beam.visible = night;
          beam.rotation.y = this.time * 1.2;
        }
      }
      o.position.y = Math.sin(this.time * 0.6 + o.userData.u) * 0.05;
    });

    // ---- Tiere
    this.updateCreatures(dt, waterY, energy, playing);

    // ---- Wetter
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
    if (this.bolt.visible && this.time > this.boltUntil) this.bolt.visible = false;

    // ---- Licht, Himmel, Partikel
    this.flash *= Math.exp(-dt * 7);
    this.sun.intensity = this.baseSunIntensity * (1 + this.flash * 2);
    this.sky.update(this.time, energy, sm.treble, this.flash);
    this.particles.update(dt, ds);
    this.glowParticles.update(dt, ds);

    // ---- Kamera
    this.punch *= Math.exp(-dt * 2.5);
    this.shake *= Math.exp(-dt * 8);
    const cam = this.camera;
    cam.position.set(
      CAM.x + Math.sin(this.time * 0.23) * 0.4 + (Math.random() - 0.5) * this.shake,
      CAM.y + Math.max(0, y - 1) * 0.35 + Math.sin(this.time * 0.31) * 0.15 + (Math.random() - 0.5) * this.shake,
      CAM.z - this.punch * 1.5,
    );
    cam.lookAt(LOOK.x, LOOK.y + Math.max(0, y - 1) * 0.3, LOOK.z);
    this.renderer.render(this.scene, cam);
  }

  placeCourseObjects(t, waterY) {
    const c = this.course;
    for (const r of this.rampPool) r.visible = false;
    for (const g of this.gatePool) g.visible = false;
    if (!c) return;
    const s = this.scroll;
    const lo = s - 30, hi = s + 60;
    let ri = 0;
    for (let i = Math.max(0, lowerBoundBy(c.ramps, lo, 'u')); i < c.ramps.length && ri < this.rampPool.length; i++) {
      const r = c.ramps[i];
      if (r.u > hi + r.len) break;
      const m = this.rampPool[ri++];
      m.visible = true;
      const x = this.jetX + (r.u - s);
      m.position.set(x, waterY(x - r.len / 2) - 0.15, 0);
      m.scale.set(1, r.h / 1.0, 1);
      m.rotation.z = Math.sin(this.time * 2 + r.u) * 0.015;
    }
    let gi = 0;
    for (let i = Math.max(0, lowerBoundBy(c.gates, lo, 'u')); i < c.gates.length && gi < this.gatePool.length; i++) {
      const g = c.gates[i];
      if (g.u > hi) break;
      const pair = this.gatePool[gi++];
      pair.visible = true;
      const x = this.jetX + (g.u - s);
      pair.position.set(x, 0, 0);
      const since = g.hit ? this.time - g.hit : 99;
      pair.userData.buoys.forEach((b, j) => {
        const z = b.position.z;
        b.position.y = waveHeight(x, z, this.time, s, 0.3, 1) - 0.3 + (since < 0.4 ? Math.sin(since * 20) * 0.15 * (1 - since / 0.4) : 0);
        b.rotation.z = Math.sin(this.time * 1.7 + j + g.u) * 0.12;
        const body = b.children[0];
        if (!b.userData.color || b.userData.color !== g.color) {
          b.userData.color = g.color;
          const top = b.children[1];
          top.material = top.material.clone();
          top.material.vertexColors = false;
          top.material.color.set(g.color);
        }
        const light = b.userData.light;
        if (light.visible) {
          const on = since < 0.5 || Math.floor(this.time * 2 + j) % 2 === 0;
          light.material.color.set(on ? '#fff7a0' : '#5a5530');
        }
        body.scale.setScalar(1);
      });
    }
  }

  updateCreatures(dt, waterY, energy, playing) {
    // Möwen bei ruhigeren Passagen
    if (this.mood.extras.gulls) {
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
        this.scene.remove(g.mesh);
        return false;
      }
      return true;
    });

    this.dolphins = this.dolphins.filter((d) => {
      const q = (this.time - d.start) / d.dur;
      if (q < 0) return true;
      if (q > 1) {
        this.scene.remove(d.mesh);
        return false;
      }
      const m = d.mesh;
      m.visible = true;
      const x = d.x0 + (q - 0.5) * 6;
      const base = waveHeight(x, d.z, this.time, this.scroll, 0.3, 1) - 0.6;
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
        this.scene.remove(f.mesh);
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
        vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 3, vz: (Math.random() - 0.5),
        color: this.mood.water.foam, size: 0.12, life: 0.7, gravity: 10,
      });
    }
  }
}
