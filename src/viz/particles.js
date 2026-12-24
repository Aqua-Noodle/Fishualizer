import * as THREE from 'three';

// Einfaches CPU-Partikelsystem: quadratische Pixel-Punkte.
// "world"-Partikel wandern mit der scrollenden Welt nach links.

const vert = /* glsl */ `
attribute vec3 color;
attribute float size;
attribute float alpha;
uniform float uScale;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = max(1.0, size * uScale / -mv.z);
  vColor = color;
  vAlpha = alpha;
  gl_Position = projectionMatrix * mv;
}`;

const frag = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  if (vAlpha <= 0.01) discard;
  gl_FragColor = vec4(vColor, vAlpha);
  #include <colorspace_fragment>
}`;

export class Particles {
  constructor(capacity, { additive = false } = {}) {
    this.cap = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.grav = new Float32Array(capacity);
    this.world = new Uint8Array(capacity);
    this.drag = new Float32Array(capacity);
    this.count = 0; // lebende Partikel liegen immer lückenlos vorne

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.uniforms = { uScale: { value: 100 } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.tmpColor = new THREE.Color();
  }

  spawn({ x, y, z, vx = 0, vy = 0, vz = 0, color = '#ffffff', size = 3, life = 1, gravity = 0, world = true, drag = 0 }) {
    const i = this.count < this.cap ? this.count++ : Math.floor(Math.random() * this.cap);
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    const c = typeof color === 'string' ? this.tmpColor.set(color) : color;
    this.col[i * 3] = c.r;
    this.col[i * 3 + 1] = c.g;
    this.col[i * 3 + 2] = c.b;
    this.size[i] = size;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.grav[i] = gravity;
    this.world[i] = world ? 1 : 0;
    this.drag[i] = drag;
    this.alpha[i] = 1;
  }

  update(dt, scrollDelta) {
    let i = 0;
    while (i < this.count) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.move(--this.count, i);
        continue;
      }
      const k = i * 3;
      const d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[k] *= d;
      this.vel[k + 2] *= d;
      this.vel[k + 1] -= this.grav[i] * dt;
      this.pos[k] += this.vel[k] * dt - (this.world[i] ? scrollDelta : 0);
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      const t = this.life[i] / this.maxLife[i];
      this.alpha[i] = t < 0.3 ? t / 0.3 : 1;
      i++;
    }
    const g = this.points.geometry;
    this.points.visible = this.count > 0;
    g.setDrawRange(0, this.count);
    if (!this.count) return;
    for (const name of ['position', 'color', 'size', 'alpha']) {
      const at = g.attributes[name];
      at.clearUpdateRanges();
      at.addUpdateRange(0, this.count * at.itemSize);
      at.needsUpdate = true;
    }
  }

  // letzten Partikel auf den freien Platz ziehen
  move(from, to) {
    if (from === to) return;
    for (const a of [this.pos, this.col, this.vel]) for (let c = 0; c < 3; c++) a[to * 3 + c] = a[from * 3 + c];
    for (const a of [this.size, this.alpha, this.life, this.maxLife, this.grav, this.world, this.drag]) a[to] = a[from];
  }

  clear() {
    this.count = 0;
  }
}
