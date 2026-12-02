import * as THREE from 'three';

// Low-Poly-Wasser: Wellen im Vertex-Shader, facettierte Normalen per Ableitung.
// Die gleiche Wellenformel gibt es in JS (waveHeight), damit der Jetski exakt
// auf der Oberfläche sitzt.

export const RIPPLES = 6;

const WAVE_GLSL = /* glsl */ `
uniform float uTime, uScroll, uAmp, uChop;
float waveH(vec2 p) {
  float X = p.x + uScroll;
  float z = p.y;
  float h = sin(X * 0.32 + uTime * 0.9) * 0.55
          + sin(X * 0.17 - z * 0.23 + uTime * 0.6) * 0.8
          + sin(X * 0.6 + z * 0.45 - uTime * 1.7) * 0.25 * uChop
          + sin(z * 0.5 + uTime * 1.1 + X * 0.05) * 0.3;
  return h * uAmp;
}`;

export function waveHeight(x, z, time, scroll, amp, chop) {
  const X = x + scroll;
  const h =
    Math.sin(X * 0.32 + time * 0.9) * 0.55 +
    Math.sin(X * 0.17 - z * 0.23 + time * 0.6) * 0.8 +
    Math.sin(X * 0.6 + z * 0.45 - time * 1.7) * 0.25 * chop +
    Math.sin(z * 0.5 + time * 1.1 + X * 0.05) * 0.3;
  return h * amp;
}

const vert = /* glsl */ `
${WAVE_GLSL}
uniform vec4 uRipples[${RIPPLES}]; // x, z, alter, stärke
varying vec3 vWorld;
flat varying float vH;
flat varying float vR;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float h = waveH(wp.xz);
  float base = h;
  for (int i = 0; i < ${RIPPLES}; i++) {
    vec4 r = uRipples[i];
    if (r.w <= 0.0) continue;
    float d = length(wp.xz - r.xy);
    float front = r.z * 9.0;
    float k = exp(-abs(d - front) * 0.7) * exp(-r.z * 1.6);
    h += r.w * 0.45 * sin((d - front) * 1.6) * k;
  }
  wp.y += h;
  vH = base;
  vR = h - base;
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const frag = /* glsl */ `
uniform vec3 uDeep, uShallow, uFoam, uSpec, uLightColor, uAmbient, uSunDir, uFogColor, uHorizon;
uniform float uFogDensity, uAmp, uTime, uTreble, uGlow, uJetX, uFlash;
varying vec3 vWorld;
flat varying float vH;
flat varying float vR;

float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }

void main() {
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (n.y < 0.0) n = -n;
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(uSunDir);

  float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);
  float hN = clamp(vH / max(uAmp * 2.0, 0.1) * 0.5 + 0.5, 0.0, 1.0);
  vec3 base = mix(uDeep, uShallow, clamp(hN * 0.8 + fres * 0.6, 0.0, 1.0));
  float diff = max(dot(n, L), 0.0);
  vec3 col = base * (uAmbient * 0.75 + uLightColor * diff * 0.55);

  // Glanzlichter auf einzelnen Facetten
  float spec = pow(max(dot(reflect(-L, n), V), 0.0), 28.0);
  col += uSpec * spec * 0.45;

  // Schaumkronen
  float foam = smoothstep(0.84, 0.97, hN);
  col = mix(col, uFoam, foam * 0.55);

  // Glitzern im Takt der Höhen
  vec2 cell = floor(vWorld.xz * 3.0);
  float sp = hash(cell + floor(uTime * 8.0));
  col += uSpec * step(1.0 - (0.004 + uTreble * 0.012), sp) * 0.8;

  // Biolumineszenz nachts in der Nähe der Spur
  if (uGlow > 0.0) {
    float lane = exp(-abs(vWorld.z) * 0.35) * smoothstep(uJetX + 2.0, uJetX - 14.0, vWorld.x) * smoothstep(uJetX - 40.0, uJetX - 6.0, vWorld.x);
    float g = hash(floor(vWorld.xz * 5.0) + floor(uTime * 3.0));
    col += vec3(0.2, 1.0, 0.95) * lane * step(0.9, g) * uGlow * 0.7;
  }

  // Nebel Richtung Horizont
  float dist = length(vWorld - cameraPosition);
  float f = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
  col = mix(col, uFogColor, clamp(f, 0.0, 1.0));
  col += vec3(0.7, 0.8, 1.0) * uFlash * 0.35;

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export class Water {
  constructor() {
    const ripples = [];
    for (let i = 0; i < RIPPLES; i++) ripples.push(new THREE.Vector4(0, 0, 0, 0));
    this.uniforms = {
      uTime: { value: 0 },
      uScroll: { value: 0 },
      uAmp: { value: 0.3 },
      uChop: { value: 1 },
      uRipples: { value: ripples },
      uDeep: { value: new THREE.Color() },
      uShallow: { value: new THREE.Color() },
      uFoam: { value: new THREE.Color() },
      uSpec: { value: new THREE.Color() },
      uLightColor: { value: new THREE.Color() },
      uAmbient: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, -1) },
      uFogColor: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uFogDensity: { value: 0.01 },
      uTreble: { value: 0 },
      uGlow: { value: 0 },
      uJetX: { value: 0 },
      uFlash: { value: 0 },
    };
    const geo = new THREE.PlaneGeometry(260, 150, 104, 50);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, -55);
    // Vertices leicht verrauschen -> unregelmäßigere Low-Poly-Facetten
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
      const r = n - Math.floor(n);
      pos.setX(i, x + (r - 0.5) * 1.2);
      pos.setZ(i, z + ((r * 7.31) % 1 - 0.5) * 1.0);
    }
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: vert,
      fragmentShader: frag,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.rippleIndex = 0;
    this.rippleData = Array.from({ length: RIPPLES }, () => ({ u: 0, z: 0, start: -99, strength: 0 }));
  }

  setMood(mood, sunDir) {
    const u = this.uniforms;
    u.uDeep.value.set(mood.water.deep);
    u.uShallow.value.set(mood.water.shallow);
    u.uFoam.value.set(mood.water.foam);
    u.uSpec.value.set(mood.water.spec);
    u.uLightColor.value.set(mood.light.color).multiplyScalar(mood.light.intensity * 0.6);
    u.uAmbient.value.set(mood.light.ambient).multiplyScalar(mood.light.ambientIntensity);
    u.uSunDir.value.copy(sunDir);
    u.uFogColor.value.set(mood.fog.color);
    u.uHorizon.value.set(mood.sky.horizon);
    u.uFogDensity.value = mood.fog.density;
    u.uGlow.value = mood.extras.glow ? 1 : 0;
  }

  // Ring-Welle an Kursposition u (wandert mit der Welt mit)
  addRipple(u, z, time, strength) {
    const r = this.rippleData[this.rippleIndex];
    this.rippleIndex = (this.rippleIndex + 1) % RIPPLES;
    r.u = u;
    r.z = z;
    r.start = time;
    r.strength = strength;
  }

  update({ time, scroll, amp, chop, treble, jetX, flash }) {
    const u = this.uniforms;
    u.uTime.value = time;
    u.uScroll.value = scroll;
    u.uAmp.value = amp;
    u.uChop.value = chop;
    u.uTreble.value = treble;
    u.uJetX.value = jetX;
    u.uFlash.value = flash;
    this.rippleData.forEach((r, i) => {
      const age = time - r.start;
      const v = u.uRipples.value[i];
      if (age < 0 || age > 3) v.set(0, 0, 0, 0);
      else v.set(jetX + r.u - scroll, r.z, age, r.strength);
    });
  }
}
