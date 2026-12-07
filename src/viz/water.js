import * as THREE from 'three';

// Low-Poly-Wasser im verspielten Stil:
// - Grundwellen + große "Brecher" (Swells), die aus der Musik entstehen und den
//   Jetski physikalisch abheben lassen
// - Toon-Licht in Stufen, Himmelsspiegelung an den Facetten, Schaumkämme
// - Glitzern nur auf dem Lichtpfad von Sonne/Mond (keine verstreuten Pixel)
// Die gleiche Höhenformel gibt es in JS (heightAt), damit der Jetski exakt auf
// der Oberfläche liegt.

export const RIPPLES = 6;
export const SWELLS = 6;

const smoothstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const WAVE_GLSL = /* glsl */ `
uniform float uTime, uScroll, uAmp, uChop, uMid, uHigh;
uniform vec4 uSwells[${SWELLS}]; // x(Welt), Höhe, Breite vorne, Breite hinten
uniform sampler2D uSpecTex;          // Spektrogramm-Fenster: 128 Spalten (Kurs) x 8 Bänder
uniform float uSpecU0, uSpecAmp, uJetXv;
// Gestapelte Wellen: lange Dünung (Bass), mittlere Wellen (Mitten), kleine Kräusel (Höhen)
float baseH(vec2 p) {
  float X = p.x + uScroll;
  float z = p.y;
  float h = (sin(X * 0.32 + uTime * 0.9) * 0.55
          + sin(X * 0.17 - z * 0.23 + uTime * 0.6) * 0.8
          + sin(z * 0.5 + uTime * 1.1 + X * 0.05) * 0.3) * uAmp;
  h += (sin(X * 0.46 - z * 0.33 + uTime * 1.4) * 0.22 + sin(X * 0.7 + z * 0.52 - uTime * 1.9) * 0.14) * uMid * uChop;
  h += (sin(X * 1.15 + z * 0.75 - uTime * 2.7) * 0.07 + sin(X * 1.6 - z * 1.1 + uTime * 3.3) * 0.05) * uHigh;
  return h;
}
// Spektrogramm-Gelände: entlang des Kurses die Zeit, quer dazu die Frequenzbänder
float specH(vec2 p) {
  float u = p.x - uJetXv + uScroll;
  float col = (u - uSpecU0 + 0.5) / 128.0;
  if (col <= 0.0 || col >= 1.0) return 0.0;
  float az = abs(p.y);
  float band = clamp(az / 34.0, 0.0, 1.0);
  float v = texture(uSpecTex, vec2(col, (band * 7.0 + 0.5) / 8.0)).r;
  float fall = 1.0 / (1.0 + az * az / 3000.0);
  float lane = mix(0.55, 1.0, smoothstep(2.0, 8.0, az));
  return v * uSpecAmp * (0.7 + band * 0.8) * fall * lane;
}
float swellH(vec2 p) {
  float h = 0.0;
  for (int i = 0; i < ${SWELLS}; i++) {
    vec4 s = uSwells[i];
    if (s.y <= 0.001) continue;
    float d = p.x - s.x + p.y * p.y * 0.006;
    float w = d < 0.0 ? s.z : s.w;
    h += s.y * exp(-(d * d) / (w * w)) / (1.0 + p.y * p.y / 260.0);
  }
  return h;
}`;

const vert = /* glsl */ `
${WAVE_GLSL}
uniform vec4 uRipples[${RIPPLES}]; // x, z, alter, stärke
varying vec3 vWorld;
flat varying float vH;
flat varying float vS;
flat varying float vSp;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float sp = specH(wp.xz);
  float b = baseH(wp.xz) + sp;
  float s = swellH(wp.xz);
  float h = b + s;
  for (int i = 0; i < ${RIPPLES}; i++) {
    vec4 r = uRipples[i];
    if (r.w <= 0.0) continue;
    float d = length(wp.xz - r.xy);
    float front = r.z * 9.0;
    float k = exp(-abs(d - front) * 0.7) * exp(-r.z * 1.6);
    h += r.w * 0.4 * sin((d - front) * 1.6) * k;
  }
  wp.y += h;
  vH = b - sp;
  vSp = sp;
  vS = s;
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const frag = /* glsl */ `
uniform vec3 uDeep, uShallow, uFoam, uSpec, uGlint, uLightColor, uAmbient, uSunDir, uFogColor, uSkyMid, uHorizon;
uniform float uFogDensity, uAmp, uTime, uTreble, uGlow, uJetX, uFlash, uNight, uSwellMax, uSpecAmpF;
varying vec3 vWorld;
flat varying float vH;
flat varying float vS;
flat varying float vSp;

float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }

void main() {
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (n.y < 0.0) n = -n;
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(uSunDir);

  // Facetten-ID für kleine Farbvariationen ("handgemacht")
  float facet = hash(floor(vWorld.xz * 0.9) + floor(n.xz * 8.0));

  float hN = clamp(vH / max(uAmp * 2.0, 0.1) * 0.5 + 0.5, 0.0, 1.0);
  float fres = pow(1.0 - max(dot(n, V), 0.0), 2.5);
  vec3 base = mix(uDeep, uShallow, clamp(hN * 0.75 + n.x * 0.35 + 0.1, 0.0, 1.0));
  base *= 0.94 + facet * 0.12;

  // Toon-Licht in drei Stufen
  float diff = max(dot(n, normalize(vec3(-0.3, 0.8, 0.5))), 0.0);
  float band = diff > 0.85 ? 1.05 : diff > 0.6 ? 0.8 : 0.6;
  vec3 col = base * (uAmbient * 0.6 + uLightColor * band * 0.5);
  // Spektrum-Gelände: hohe Bänder leuchten leicht in der Wasserfarbe auf
  col += uShallow * clamp(vSp / max(0.3, uSpecAmpF), 0.0, 1.0) * 0.18;
  // Brecher: Wasserkörper satter und etwas transparent wirkend, Schaum nur am Kamm
  float swellK = clamp(vS / max(0.5, uSwellMax), 0.0, 1.0);
  col = mix(col, mix(uDeep, uShallow, 0.55) * (uAmbient * 0.7 + uLightColor * band * 0.55), swellK * 0.45);

  // Spiegelung des Himmels an flachen Facetten (Richtung Horizont stärker)
  vec3 sky = mix(uHorizon, uSkyMid, clamp(n.z * 2.0 + 0.3, 0.0, 1.0));
  col = mix(col, sky, clamp(fres * 0.45, 0.0, 0.35));

  // Weiches Glanzlicht + Glitzerpfad von Sonne/Mond
  vec3 R = reflect(-V, n);
  float sp = max(dot(R, L), 0.0);
  float distG0 = length(vWorld - cameraPosition);
  col += uSpec * pow(sp, 48.0) * 0.3 * smoothstep(8.0, 30.0, distG0);
  float distG = length(vWorld - cameraPosition);
  float twinkle = hash(floor(vWorld.xz * 4.0) + floor(uTime * (3.0 + uTreble * 6.0)));
  float far = smoothstep(14.0, 40.0, distG); // nah am Betrachter ruhig, zum Horizont glitzernd
  float glint = step(0.994 - uTreble * 0.004, sp) * step(0.7, twinkle) * far;
  col = mix(col, uGlint, glint * (uNight > 0.5 ? 0.4 : 0.8));

  // Schaumkämme auf hohen Facetten und auf den Brechern
  float foam = smoothstep(0.86, 0.97, hN) * 0.5;
  foam = max(foam, smoothstep(0.88, 0.99, vS / max(0.5, uSwellMax)) * 0.7);
  col = mix(col, uFoam, foam);

  // Biolumineszenz nachts: sanfter Schimmer in der Spur, kein Pixelrauschen
  if (uGlow > 0.0) {
    float behind = smoothstep(uJetX + 1.0, uJetX - 6.0, vWorld.x) * smoothstep(uJetX - 45.0, uJetX - 8.0, vWorld.x);
    float lane = exp(-abs(vWorld.z) * 0.45) * behind;
    float pulse = 0.6 + 0.4 * sin(uTime * 2.0 + vWorld.x * 0.4 + facet * 6.0);
    col += vec3(0.15, 0.75, 0.8) * lane * pulse * uGlow * 0.35;
  }

  // Nebel Richtung Horizont
  float dist = length(vWorld - cameraPosition);
  float f = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
  col = mix(col, uFogColor, clamp(f, 0.0, 1.0));
  col += vec3(0.7, 0.8, 1.0) * uFlash * 0.3;

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export class Water {
  constructor() {
    const ripples = [];
    for (let i = 0; i < RIPPLES; i++) ripples.push(new THREE.Vector4(0, 0, 0, 0));
    const swells = [];
    for (let i = 0; i < SWELLS; i++) swells.push(new THREE.Vector4(0, 0, 1, 1));
    this.specData = new Uint8Array(128 * 8);
    this.specTex = new THREE.DataTexture(this.specData, 128, 8, THREE.RedFormat, THREE.UnsignedByteType);
    this.specTex.magFilter = THREE.LinearFilter;
    this.specTex.minFilter = THREE.LinearFilter;
    this.specTex.needsUpdate = true;
    this.uniforms = {
      uTime: { value: 0 },
      uScroll: { value: 0 },
      uAmp: { value: 0.3 },
      uChop: { value: 1 },
      uMid: { value: 0.3 },
      uHigh: { value: 0.5 },
      uSpecTex: { value: this.specTex },
      uSpecU0: { value: -1000 },
      uSpecAmp: { value: 1.2 },
      uJetXv: { value: 0 },
      uRipples: { value: ripples },
      uSwells: { value: swells },
      uDeep: { value: new THREE.Color() },
      uShallow: { value: new THREE.Color() },
      uFoam: { value: new THREE.Color() },
      uSpec: { value: new THREE.Color() },
      uGlint: { value: new THREE.Color() },
      uLightColor: { value: new THREE.Color() },
      uAmbient: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, -1) },
      uFogColor: { value: new THREE.Color() },
      uSkyMid: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uFogDensity: { value: 0.01 },
      uTreble: { value: 0 },
      uGlow: { value: 0 },
      uJetX: { value: 0 },
      uFlash: { value: 0 },
      uNight: { value: 0 },
      uSwellMax: { value: 1 },
      uSpecAmpF: { value: 1.2 },
    };
    const geo = new THREE.PlaneGeometry(260, 150, 120, 56);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, -55);
    // Vertices leicht verrauschen -> unregelmäßigere Low-Poly-Facetten
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
      const r = n - Math.floor(n);
      pos.setX(i, x + (r - 0.5) * 1.1);
      pos.setZ(i, z + (((r * 7.31) % 1) - 0.5) * 0.9);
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
    this.swellList = []; // [{x, a, wf, wb}] in Weltkoordinaten (pro Frame gesetzt)
  }

  setMood(mood, sunDir) {
    const u = this.uniforms;
    u.uDeep.value.set(mood.water.deep);
    u.uShallow.value.set(mood.water.shallow);
    u.uFoam.value.set(mood.water.foam);
    u.uSpec.value.set(mood.water.spec);
    u.uGlint.value.set(mood.water.glint || mood.water.spec);
    u.uLightColor.value.set(mood.light.color).multiplyScalar(mood.light.intensity * 0.6);
    u.uAmbient.value.set(mood.light.ambient).multiplyScalar(mood.light.ambientIntensity);
    u.uSunDir.value.copy(sunDir);
    u.uFogColor.value.set(mood.fog.color);
    u.uSkyMid.value.set(mood.sky.mid);
    u.uHorizon.value.set(mood.sky.horizon);
    u.uFogDensity.value = mood.fog.density;
    u.uGlow.value = mood.extras.glow ? 1 : 0;
    u.uNight.value = mood.sun.isMoon ? 1 : 0;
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

  setSwells(list) {
    this.swellList = list.slice(0, SWELLS);
    this.uniforms.uSwellMax.value = Math.max(0.5, ...this.swellList.map((x) => x.a), 0);
    const arr = this.uniforms.uSwells.value;
    for (let i = 0; i < SWELLS; i++) {
      const s = this.swellList[i];
      if (s) arr[i].set(s.x, s.a, s.wf, s.wb);
      else arr[i].set(0, 0, 1, 1);
    }
  }

  // Spektrogramm-Fenster setzen: fill(u) liefert 8 Werte 0..255 für Kursposition u
  setSpectrum(u0, fill) {
    const d = this.specData;
    for (let c = 0; c < 128; c++) {
      const vals = fill(u0 + c);
      for (let b = 0; b < 8; b++) d[b * 128 + c] = vals ? vals[b] : 0;
    }
    this.specTex.needsUpdate = true;
    this.uniforms.uSpecU0.value = u0;
  }

  specAt(x, z) {
    const u = this.uniforms;
    const pos = x - u.uJetXv.value + u.uScroll.value;
    const colF = pos - u.uSpecU0.value; // Texelmitte bei ganzzahligen Spalten
    if (colF <= -0.5 || colF >= 127.5) return 0;
    const az = Math.abs(z);
    const band = Math.min(1, az / 34);
    const bF = band * 7;
    const c0 = Math.max(0, Math.min(127, Math.floor(colF))), c1 = Math.min(127, c0 + 1);
    const b0 = Math.floor(bF), b1 = Math.min(7, b0 + 1);
    const fc = Math.max(0, Math.min(1, colF - c0)), fb = bF - b0;
    const d = this.specData;
    const v0 = d[b0 * 128 + c0] * (1 - fc) + d[b0 * 128 + c1] * fc;
    const v1 = d[b1 * 128 + c0] * (1 - fc) + d[b1 * 128 + c1] * fc;
    const v = (v0 * (1 - fb) + v1 * fb) / 255;
    const fall = 1 / (1 + (az * az) / 3000);
    const lane = 0.55 + 0.45 * smoothstep(2, 8, az);
    return v * u.uSpecAmp.value * (0.7 + band * 0.8) * fall * lane;
  }

  // Höhe an Weltposition (x, z) – identisch zum Shader (ohne Ringwellen)
  heightAt(x, z) {
    const u = this.uniforms;
    const X = x + u.uScroll.value;
    const t = u.uTime.value;
    let h =
      (Math.sin(X * 0.32 + t * 0.9) * 0.55 +
        Math.sin(X * 0.17 - z * 0.23 + t * 0.6) * 0.8 +
        Math.sin(z * 0.5 + t * 1.1 + X * 0.05) * 0.3) *
      u.uAmp.value;
    h += (Math.sin(X * 0.46 - z * 0.33 + t * 1.4) * 0.22 + Math.sin(X * 0.7 + z * 0.52 - t * 1.9) * 0.14) * u.uMid.value * u.uChop.value;
    h += (Math.sin(X * 1.15 + z * 0.75 - t * 2.7) * 0.07 + Math.sin(X * 1.6 - z * 1.1 + t * 3.3) * 0.05) * u.uHigh.value;
    h += this.specAt(x, z);
    for (const s of this.swellList) {
      const d = x - s.x + z * z * 0.006;
      const w = d < 0 ? s.wf : s.wb;
      h += (s.a * Math.exp(-(d * d) / (w * w))) / (1 + (z * z) / 260);
    }
    return h;
  }

  update({ time, scroll, amp, chop, mid = 0.3, high = 0.5, specAmp = 1.2, treble, jetX, flash }) {
    const u = this.uniforms;
    u.uMid.value = mid;
    u.uHigh.value = high;
    u.uSpecAmp.value = specAmp;
    u.uSpecAmpF.value = specAmp;
    u.uJetXv.value = jetX;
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
