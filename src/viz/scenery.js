import * as THREE from 'three';
import { makeRng } from './rng.js';
import { drawPalm } from './pixelart.js';

// Low-Poly-Kulisse: Inseln, Eisberge, Felsen, Leuchtturm, Wolken, Berge,
// sowie Bojen und Rampen für die Strecke.

export function pixelTexture(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Sprite-Ebene: Pixelgröße in Weltmaß (pxWorld) bestimmt die Darstellungsgröße.
export function spritePlane(texture, wPx, hPx, pxWorld, { frames = 1, tint = '#ffffff', anchorBottom = true } = {}) {
  const geo = new THREE.PlaneGeometry(wPx * pxWorld, hPx * pxWorld);
  if (anchorBottom) geo.translate(0, (hPx * pxWorld) / 2, 0);
  const tex = texture.clone();
  tex.needsUpdate = true;
  tex.repeat.set(1 / frames, 1);
  const mat = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, color: new THREE.Color(tint), fog: true });
  const m = new THREE.Mesh(geo, mat);
  m.userData.frames = frames;
  m.userData.setFrame = (f) => {
    tex.offset.x = (f % frames) / frames;
  };
  return m;
}

function colorize(geo, fn) {
  if (geo.index) geo = geo.toNonIndexed();
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i += 3) {
    // Farbe pro Dreieck (Mittelpunkt) -> echte Low-Poly-Optik
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    fn(c, cx, cy, cz, i / 3);
    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = c.r;
      colors[(i + k) * 3 + 1] = c.g;
      colors[(i + k) * 3 + 2] = c.b;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function jitter(geo, rng, amount) {
  const pos = geo.attributes.position;
  const map = new Map();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    if (!map.has(key)) map.set(key, [rng.range(-1, 1) * amount, rng.range(-1, 1) * amount, rng.range(-1, 1) * amount]);
    const [dx, dy, dz] = map.get(key);
    pos.setXYZ(i, pos.getX(i) + dx, pos.getY(i) + dy, pos.getZ(i) + dz);
  }
  return geo;
}

const lambert = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

// ---------------------------------------------------------------- Inseln
export function makeIsland(rng, type, palmTextures, pxWorld, tint) {
  const g = new THREE.Group();
  const r = rng.range(3, 8);
  if (type === 'ice') {
    const geo = jitter(new THREE.IcosahedronGeometry(r, 0), rng, r * 0.25);
    geo.scale(1, rng.range(0.7, 1.4), 0.8);
    const col = colorize(geo, (c, x, y) => c.set(y > r * 0.2 ? '#f4fbff' : y > -r * 0.2 ? '#bfe7f5' : '#6fc3dd'));
    const m = new THREE.Mesh(col, lambert);
    m.position.y = -r * 0.15;
    g.add(m);
    return g;
  }
  if (type === 'rocky') {
    const n = rng.int(2, 4);
    for (let i = 0; i < n; i++) {
      const rr = r * rng.range(0.4, 0.9);
      const geo = jitter(new THREE.DodecahedronGeometry(rr, 0), rng, rr * 0.3);
      geo.scale(1, rng.range(0.8, 1.6), 1);
      const col = colorize(geo, (c, x, y) => c.set(y > rr * 0.5 ? '#7b8796' : y > 0 ? '#57606e' : '#3a414d'));
      const m = new THREE.Mesh(col, lambert);
      m.position.set(rng.range(-r, r) * 0.6, -rr * 0.2, rng.range(-1, 1));
      g.add(m);
    }
    return g;
  }
  // tropisch: flacher Hügel mit Sandrand
  const geo = jitter(new THREE.IcosahedronGeometry(r, 1), rng, r * 0.12);
  geo.scale(1, rng.range(0.35, 0.6), 0.7);
  const hTop = r * 0.45;
  const col = colorize(geo, (c, x, y, z, idx) => {
    if (y < 0.25) c.set('#e8d39a');
    else if (y < hTop * 0.45) c.set(idx % 3 ? '#3f9b4a' : '#4aaf52');
    else c.set(idx % 2 ? '#2f7e3e' : '#3a8c45');
  });
  const m = new THREE.Mesh(col, lambert);
  m.position.y = -0.2;
  g.add(m);
  const palms = rng.int(1, 3);
  for (let i = 0; i < palms; i++) {
    const tex = rng.pick(palmTextures);
    const p = spritePlane(tex, 36, 52, pxWorld, { tint });
    const px = rng.range(-r * 0.5, r * 0.5);
    p.position.set(px, Math.max(0, hTop * (1 - Math.abs(px) / r) - 0.6), rng.range(0, 1));
    p.userData.palm = true;
    g.add(p);
  }
  return g;
}

// ---------------------------------------------------------------- Leuchtturm
export function makeLighthouse() {
  const g = new THREE.Group();
  const tower = new THREE.CylinderGeometry(0.7, 1.1, 7, 8, 5);
  const col = colorize(tower, (c, x, y) => c.set(Math.floor((y + 3.5) / 1.4) % 2 ? '#e8483f' : '#f5f1e6'));
  const t = new THREE.Mesh(col, lambert);
  t.position.y = 3.5;
  g.add(t);
  const cap = new THREE.Mesh(colorize(new THREE.ConeGeometry(1.0, 1.4, 8), (c) => c.set('#3a3f55')), lambert);
  cap.position.y = 7.9;
  g.add(cap);
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.8, 8), new THREE.MeshBasicMaterial({ color: '#fff3b0' }));
  lamp.position.y = 7.3;
  g.add(lamp);
  // Lichtkegel (nur nachts sichtbar)
  const beamGeo = new THREE.ConeGeometry(2.2, 26, 12, 1, true);
  beamGeo.translate(0, -13, 0);
  beamGeo.rotateZ(Math.PI / 2);
  const beam = new THREE.Mesh(
    beamGeo,
    new THREE.MeshBasicMaterial({ color: '#fff1a8', transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  );
  beam.position.y = 7.3;
  beam.visible = false;
  g.add(beam);
  g.userData.beam = beam;
  return g;
}

// ---------------------------------------------------------------- Wolken
const cloudMat = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.35 });
export function makeCloud(rng, scale = 1) {
  const g = new THREE.Group();
  const n = rng.int(3, 6);
  let x = 0;
  for (let i = 0; i < n; i++) {
    const r = rng.range(1.6, 3.2) * scale * (i === Math.floor(n / 2) ? 1.3 : 1);
    const geo = jitter(new THREE.IcosahedronGeometry(r, 0), rng, r * 0.15);
    geo.scale(1.2, 0.8, 0.8);
    const m = new THREE.Mesh(geo, cloudMat);
    m.position.set(x, rng.range(-0.3, 0.6) * scale + (i === Math.floor(n / 2) ? r * 0.3 : 0), rng.range(-0.5, 0.5));
    x += r * 1.3;
    g.add(m);
  }
  g.children.forEach((c) => (c.position.x -= x / 2));
  return g;
}
export function setCloudLook(color, emissive) {
  cloudMat.color.set(color);
  cloudMat.emissive.set(emissive);
}

// ---------------------------------------------------------------- Berge am Horizont
export function makeMountain(rng, color) {
  const h = rng.range(10, 26);
  const geo = jitter(new THREE.ConeGeometry(rng.range(14, 30), h, rng.int(5, 8), 2), rng, 2);
  const col = colorize(geo, (c, x, y) => c.set(color).offsetHSL(0, 0, y > h * 0.25 ? 0.05 : 0));
  const m = new THREE.Mesh(col, lambert);
  m.position.y = h / 2 - 2;
  return m;
}

// ---------------------------------------------------------------- Boje
let buoyGeo = null;
export function makeBuoy(colorA = '#ff4d3d') {
  if (!buoyGeo) {
    const body = new THREE.CylinderGeometry(0.35, 0.55, 1.6, 7, 4);
    buoyGeo = body;
  }
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    colorize(buoyGeo.clone(), (c, x, y) => c.set(Math.floor((y + 0.8) / 0.4) % 2 ? '#f5f1e6' : colorA)),
    lambert,
  );
  body.position.y = 0.5;
  g.add(body);
  const top = new THREE.Mesh(colorize(new THREE.ConeGeometry(0.4, 0.6, 7), (c) => c.set(colorA)), lambert);
  top.position.y = 1.6;
  g.add(top);
  const light = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), new THREE.MeshBasicMaterial({ color: '#fff7a0' }));
  light.position.y = 2.05;
  g.add(light);
  g.userData.light = light;
  return g;
}

// ---------------------------------------------------------------- Rampe
let rampTex = null;
function rampTexture() {
  if (rampTex) return rampTex;
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ff8a1f';
  ctx.fillRect(0, 0, 16, 16);
  ctx.fillStyle = '#fff4dc';
  for (let i = -16; i < 32; i += 8) {
    ctx.beginPath();
    ctx.moveTo(i, 16);
    ctx.lineTo(i + 4, 16);
    ctx.lineTo(i + 8, 8);
    ctx.lineTo(i + 4, 0);
    ctx.lineTo(i, 0);
    ctx.lineTo(i + 4, 8);
    ctx.fill();
  }
  rampTex = pixelTexture(c);
  rampTex.wrapS = rampTex.wrapT = THREE.RepeatWrapping;
  return rampTex;
}

export function makeRamp(length, height, width = 2.6) {
  const g = new THREE.Group();
  // Keil: Rampenfläche + Seiten
  const shape = new THREE.Shape();
  shape.moveTo(-length, 0);
  shape.lineTo(0, height);
  shape.lineTo(0, -0.4);
  shape.lineTo(-length, -0.4);
  shape.lineTo(-length, 0);
  const side = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
  side.translate(0, 0, -width / 2);
  const sideMesh = new THREE.Mesh(
    colorize(side, (c, x, y, z) => c.set(Math.abs(z) > width / 2 - 0.01 ? '#b5651d' : '#d9782a')),
    lambert,
  );
  g.add(sideMesh);
  // Fahrfläche mit Chevrons
  const slope = Math.hypot(length, height);
  const top = new THREE.PlaneGeometry(slope, width * 0.94);
  const tex = rampTexture().clone();
  tex.needsUpdate = true;
  tex.repeat.set(slope / 1.2, 1);
  const topMesh = new THREE.Mesh(top, new THREE.MeshLambertMaterial({ map: tex }));
  topMesh.rotation.x = -Math.PI / 2;
  const holder = new THREE.Group();
  holder.add(topMesh);
  holder.rotation.z = Math.atan2(height, length);
  holder.position.set(-length / 2, height / 2 + 0.02, 0);
  g.add(holder);
  // Schwimmkörper
  const floatGeo = new THREE.CylinderGeometry(0.35, 0.35, length * 0.9, 6);
  floatGeo.rotateZ(Math.PI / 2);
  for (const z of [-width / 2, width / 2]) {
    const f = new THREE.Mesh(colorize(floatGeo.clone(), (c) => c.set('#f2f2ee')), lambert);
    f.position.set(-length / 2, -0.25, z);
    g.add(f);
  }
  return g;
}

// ---------------------------------------------------------------- Chunk-System
// Generiert Kulissenobjekte abschnittsweise entlang des Kurses, deterministisch
// aus dem Song-Seed. Weltposition x = jetX + (u - scroll).
export class ChunkLayer {
  constructor(scene, { seed, chunkLen, factory, zMin, zMax, perChunk }) {
    this.scene = scene;
    this.seed = seed;
    this.chunkLen = chunkLen;
    this.factory = factory;
    this.zMin = zMin;
    this.zMax = zMax;
    this.perChunk = perChunk;
    this.active = new Map();
  }

  update(scroll, jetX, halfW, extraOffset = 0) {
    const s = scroll + extraOffset;
    const first = Math.floor((s - halfW - jetX - 20) / this.chunkLen);
    const last = Math.floor((s + halfW - jetX + 20) / this.chunkLen);
    for (const [k, obj] of this.active) {
      if (k < first || k > last) {
        this.scene.remove(obj.group);
        obj.group.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
        });
        this.active.delete(k);
      }
    }
    for (let k = first; k <= last; k++) {
      if (!this.active.has(k)) {
        const rng = makeRng((this.seed ^ Math.imul(k + 7919, 2654435761)) >>> 0);
        const group = new THREE.Group();
        const items = [];
        const n = typeof this.perChunk === 'function' ? this.perChunk(rng) : this.perChunk;
        for (let i = 0; i < n; i++) {
          const o = this.factory(rng, i);
          if (!o) continue;
          o.userData.u = (k + rng.range(0.05, 0.95)) * this.chunkLen;
          o.position.z = rng.range(this.zMin, this.zMax);
          group.add(o);
          items.push(o);
        }
        this.scene.add(group);
        this.active.set(k, { group, items });
      }
    }
    for (const { items } of this.active.values()) {
      for (const o of items) o.position.x = jetX + (o.userData.u - s);
    }
  }

  forEach(fn) {
    for (const { items } of this.active.values()) items.forEach(fn);
  }

  clear() {
    for (const obj of this.active.values()) this.scene.remove(obj.group);
    this.active.clear();
  }
}

export function makePalmTextures() {
  return [pixelTexture(drawPalm(0).toCanvas()), pixelTexture(drawPalm(1).toCanvas())];
}
