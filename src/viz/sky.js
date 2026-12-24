import * as THREE from 'three';

// Himmelskuppel als Shader: Farbverlauf, Sonne, Sterne, Polarlicht, Blitz.
const vert = /* glsl */ `
varying vec3 vDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vDir = normalize(wp.xyz - cameraPosition);
  gl_Position = projectionMatrix * viewMatrix * wp;
  gl_Position.z = gl_Position.w; // immer ganz hinten
}`;

const frag = /* glsl */ `
uniform vec3 uTop, uMid, uHorizon, uSunColor;
uniform vec3 uSunDir;
uniform float uSunSize, uSunGlow, uIsMoon, uStars, uTime, uAurora, uFlash, uEnergy, uTreble;
varying vec3 vDir;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main() {
  vec3 d = normalize(vDir);
  float y = clamp(d.y, -1.0, 1.0);
  float t = pow(clamp(y, 0.0, 1.0), 0.55);
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.35, t));
  col = mix(col, uTop, smoothstep(0.3, 1.0, t));
  if (y < 0.0) col = uHorizon;

  // Sonne / Mondschein
  float sd = dot(d, normalize(uSunDir));
  float glow = pow(max(sd, 0.0), 12.0) * uSunGlow * 0.55 + pow(max(sd, 0.0), 120.0) * uSunGlow;
  col += uSunColor * glow * (1.0 - uIsMoon * 0.6);
  float disc = smoothstep(cos(uSunSize), cos(uSunSize * 0.92), sd);
  if (uIsMoon < 0.5 && uSunSize > 0.0) {
    // Retro-Streifen im unteren Teil der Sonne
    float band = step(0.5, fract((d.y - uSunDir.y) * 140.0));
    float lower = smoothstep(0.0, -uSunSize * 0.6, d.y - uSunDir.y);
    col = mix(col, uSunColor * 1.15, disc * (1.0 - lower * band));
  }

  // Sterne (Zellen-Hash auf Kugelkoordinaten)
  if (uStars > 0.0 && y > 0.02) {
    vec2 sp = vec2(atan(d.x, d.z) * 160.0, asin(y) * 160.0);
    vec2 cell = floor(sp);
    float h = hash(cell);
    float tw = 0.6 + 0.4 * sin(uTime * (1.5 + h * 4.0) + h * 30.0);
    float star = step(0.975, h) * tw * smoothstep(0.02, 0.25, y);
    float big = step(0.9985, h) * (0.4 + uTreble * 1.2);
    col += vec3(0.9, 0.95, 1.0) * (star + big) * uStars;
  }

  // Polarlicht: wehende Vorhänge
  if (uAurora > 0.0) {
    float a = atan(d.x, d.z);
    float wave = sin(a * 3.0 + uTime * 0.15 + sin(a * 7.0 + uTime * 0.4) * 0.8);
    float center = 0.24 + wave * 0.06;
    float curtain = smoothstep(0.22, 0.0, abs(y - center)) * smoothstep(0.05, 0.15, y);
    float rays = 0.55 + 0.45 * sin(a * 60.0 + uTime * 1.3 + sin(a * 13.0) * 4.0);
    float k = curtain * rays * (0.5 + uEnergy * 0.9) * uAurora;
    vec3 ac = mix(vec3(0.15, 1.0, 0.55), vec3(0.8, 0.3, 1.0), smoothstep(center - 0.02, center + 0.18, y));
    col += ac * k * 0.9;
  }

  col += vec3(0.85, 0.9, 1.0) * uFlash;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export class Sky {
  constructor() {
    this.uniforms = {
      uTop: { value: new THREE.Color() },
      uMid: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uSunColor: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 0.3, -1) },
      uSunSize: { value: 0.05 },
      uSunGlow: { value: 0.5 },
      uIsMoon: { value: 0 },
      uStars: { value: 0 },
      uTime: { value: 0 },
      uAurora: { value: 0 },
      uFlash: { value: 0 },
      uEnergy: { value: 0 },
      uTreble: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: vert,
      fragmentShader: frag,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), mat);
    // zuletzt zeichnen: so wird nur gerechnet, was nicht von Wasser/Inseln verdeckt ist
    this.mesh.renderOrder = 10;
    this.mesh.frustumCulled = false;
  }

  sunDirection(mood) {
    // azim: links/rechts, elev: Höhe über dem Horizont; Sonne steht hinter der Szene (-z)
    const e = mood.sun.elev;
    const a = mood.sun.azim;
    return new THREE.Vector3(Math.sin(a), Math.sin(e * Math.PI * 0.5), -Math.cos(a)).normalize();
  }

  setMood(mood) {
    const u = this.uniforms;
    u.uTop.value.set(mood.sky.top);
    u.uMid.value.set(mood.sky.mid);
    u.uHorizon.value.set(mood.sky.horizon);
    u.uSunColor.value.set(mood.sun.color);
    u.uSunDir.value.copy(this.sunDirection(mood));
    u.uSunSize.value = mood.sun.size;
    u.uSunGlow.value = mood.sun.glow;
    u.uIsMoon.value = mood.sun.isMoon ? 1 : 0;
    u.uStars.value = mood.stars;
    u.uAurora.value = mood.extras.aurora ? 1 : 0;
  }

  update(time, energy, treble, flash) {
    const u = this.uniforms;
    u.uTime.value = time;
    u.uEnergy.value = energy;
    u.uTreble.value = treble;
    u.uFlash.value = flash;
  }
}
