import * as THREE from 'three';

// Low-Poly-Wasser im verspielten Stil:
// - Grundwellen + große "Brecher" (Swells), die aus der Musik entstehen und den
//   Jetski physikalisch abheben lassen
// - Gitter vorne fein, hinten grob; es wandert mit dem Wasser mit, statt dass die
//   Wellen unter festen Dreiecken durchlaufen
// - Toon-Licht mit Pixel-Raster, durchscheinende Kämme, Schaumgeflecht aus einer
//   winzigen Textur (2 Zugriffe pro Pixel), V-förmiges Kielwasser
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
uniform float uCell; // Spaltenbreite dieses Gitters
attribute float rowGap;
varying vec3 vWorld;
varying float vH;
varying float vS;
varying float vSp;
flat varying float vRnd;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  // position.x = Spaltennummer, position.y = Zeilennummer, position.z = Tiefe
  float shift = floor(uScroll / uCell);
  vec2 id = vec2(mod(position.x + shift, 977.0), position.y);
  vRnd = hash(id);
  vec2 jit = vec2(vRnd, hash(id + 31.7)) - 0.5;
  vec4 wp = vec4((position.x + jit.x * 0.6) * uCell - (uScroll - shift * uCell), 0.0, position.z + jit.y * 0.55 * rowGap, 1.0);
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
uniform float uFogDensity, uAmp, uTime, uScroll, uTreble, uGlow, uJetX, uFlash, uNight, uSwellMax, uSpecAmpF, uWake, uLively;
uniform sampler2D uLace;
varying vec3 vWorld;
varying float vH;
varying float vS;
varying float vSp;
flat varying float vRnd;

float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }
// 4x4-Raster für weiche Farbstufen im Pixelart-Stil
float bayer(vec2 p) {
  ivec2 i = ivec2(p) & 3;
  int v = ((i.x ^ i.y) & 1) * 8 + (i.y & 1) * 4 + (((i.x ^ i.y) >> 1) & 1) * 2 + ((i.y >> 1) & 1);
  return (float(v) + 0.5) / 16.0 - 0.5;
}

void main() {
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (n.y < 0.0) n = -n;
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec3 L = normalize(uSunDir);
  float dith = bayer(gl_FragCoord.xy);
  vec2 W = vec2(vWorld.x + uScroll, vWorld.z); // fest im Wasser, wandert also mit

  // Schaumgeflecht: leicht wabernd, in Flecken verteilt
  vec2 wob = 0.035 * vec2(sin(W.y * 0.7 + uTime * 0.9), cos(W.x * 0.6 + uTime * 0.7));
  float lace = texture(uLace, W * vec2(0.13, 0.21) + wob).r;
  float patches = texture(uLace, W * 0.021 - uTime * 0.006).g;

  float hN = clamp(vH / max(uAmp * 2.0, 0.12) * 0.5 + 0.5, 0.0, 1.0);
  float swellK = clamp(vS / max(0.5, uSwellMax), 0.0, 1.0);
  float fres = pow(1.0 - max(dot(n, V), 0.0), 2.5);

  // Tiefe -> flach: Täler satt und dunkel, Höhen hell
  float tone = hN * 0.6 + n.x * 0.35 + swellK * 0.25 + 0.05 + (vRnd - 0.5) * 0.14 + dith * 0.1;
  vec3 base = mix(uDeep * 0.85, uShallow, smoothstep(0.05, 0.95, tone));

  // Toon-Licht in drei Stufen, Übergänge gerastert
  float diff = max(dot(n, normalize(vec3(-0.3, 0.8, 0.5))), 0.0) + dith * 0.07;
  float band = diff > 0.88 ? 1.05 : diff > 0.68 ? 0.84 : 0.66;
  vec3 light = uAmbient * 0.6 + uLightColor * band * 0.5;
  vec3 col = base * light;

  // Spektrum-Gelände: laute Frequenzen leuchten in der Wasserfarbe auf
  col += uShallow * clamp(vSp / max(0.3, uSpecAmpF), 0.0, 1.0) * 0.16;
  // Durchscheinende Wellenkämme: dünnes Wasser lässt Licht durch
  float thin = smoothstep(0.3, 1.0, swellK) * (0.35 + 0.65 * (1.0 - n.y));
  col += uShallow * light * thin * 0.75;

  // Spiegelung des Himmels (Richtung Horizont stärker)
  vec3 sky = mix(uHorizon, uSkyMid, clamp(n.z * 2.0 + 0.3, 0.0, 1.0));
  col = mix(col, sky, clamp(fres * 0.45, 0.0, 0.35));

  // Weiches Glanzlicht + Glitzerpfad von Sonne/Mond
  float sp = max(dot(reflect(-V, n), L), 0.0);
  col += uSpec * pow(sp, 48.0) * 0.3 * smoothstep(8.0, 30.0, dist);
  float twinkle = hash(floor(W * 4.0) + floor(uTime * (3.0 + uTreble * 6.0)));
  float glint = step(0.994 - uTreble * 0.004, sp) * step(0.7, twinkle) * smoothstep(14.0, 40.0, dist);
  col = mix(col, uGlint, glint * (uNight > 0.5 ? 0.4 : 0.8));

  // Helles Netz auf dem Wasser (wie Licht im Schwimmbad), nur in der Nähe
  float nearK = 1.0 - smoothstep(16.0, 42.0, dist);
  float net = smoothstep(0.8, 0.95, lace) * smoothstep(0.45, 0.75, patches) * nearK;
  col = mix(col, mix(uShallow * light * 1.5, uFoam, 0.3), net * (uNight > 0.5 ? 0.12 : 0.34) * uLively);

  // Schaum: oben auf dem Kamm dicht, nach unten in Fäden ausfransend
  float crest = max(smoothstep(0.55, 1.0, swellK), smoothstep(0.8, 1.05, hN) * (uNight > 0.5 ? 0.35 : 0.7) * uLively);
  float foam = smoothstep(0.0, 0.12, crest * 1.25 - (1.0 - lace) - 0.12);
  // Kielwasser: V hinter dem Jetski plus aufgewühlte Mitte
  float back = uJetX - 0.9 - vWorld.x;
  if (back > 0.0 && back < 26.0 && uWake > 0.01) {
    float az = abs(vWorld.z);
    float fade = (1.0 - back / 26.0) * uWake;
    float arm = 1.0 - smoothstep(0.0, 0.3 + back * 0.035, abs(az - 0.25 - back * 0.2));
    float mid = (1.0 - smoothstep(0.2, 0.55 + back * 0.03, az)) * (1.0 - smoothstep(4.0, 14.0, back));
    foam = max(foam, smoothstep(0.0, 0.15, max(arm, mid) * fade * 1.3 - (1.0 - lace) * 0.8 - 0.05));
  }
  col = mix(col, uFoam * (uNight > 0.5 ? 0.75 : 1.0), foam * 0.85);

  // Biolumineszenz nachts: sanfter Schimmer in der Spur, kein Pixelrauschen
  if (uGlow > 0.0) {
    float behind = smoothstep(uJetX + 1.0, uJetX - 6.0, vWorld.x) * smoothstep(uJetX - 45.0, uJetX - 8.0, vWorld.x);
    float lane = exp(-abs(vWorld.z) * 0.45) * behind;
    float pulse = 0.6 + 0.4 * sin(uTime * 2.0 + W.x * 0.4 + vRnd * 6.0);
    col += vec3(0.15, 0.75, 0.8) * lane * pulse * uGlow * 0.35;
  }

  // Nebel Richtung Horizont
  float f = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
  col = mix(col, uFogColor, clamp(f, 0.0, 1.0));
  col += vec3(0.7, 0.8, 1.0) * uFlash * 0.3;

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

// Kleine kachelbare Textur: R = Zellgrenzen (Schaumfäden), G = weiche Flecken
function laceTexture() {
  const N = 64, G = 6;
  const rnd = (x, y, k) => {
    const v = Math.sin((((x % G) + G) % G) * 127.1 + (((y % G) + G) % G) * 311.7 + k * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const px = (x / N) * G, py = (y / N) * G;
      let d1 = 9, d2 = 9;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const cx = Math.floor(px) + i, cy = Math.floor(py) + j;
          const d = Math.hypot(cx + rnd(cx, cy, 1) - px, cy + rnd(cx, cy, 2) - py);
          if (d < d1) [d1, d2] = [d, d1];
          else if (d < d2) d2 = d;
        }
      const a = (x / N) * Math.PI * 2, b = (y / N) * Math.PI * 2;
      const blot = 0.5 + 0.2 * Math.sin(a + 2 * Math.sin(b)) + 0.18 * Math.sin(2 * b - a + 1.3) + 0.12 * Math.sin(3 * a + b);
      const o = (y * N + x) * 4;
      data[o] = 255 * Math.max(0, 1 - (d2 - d1) * 1.6);
      data[o + 1] = 255 * Math.max(0, Math.min(1, blot));
      data[o + 3] = 255;
    }
  const t = new THREE.DataTexture(data, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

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
      uWake: { value: 0 },
      uLively: { value: 1 },
      uLace: { value: laceTexture() },
    };
    // Nah: feine Dreiecke rund um den Jetski. Fern: Zeilen werden nach hinten gröber.
    const near = [];
    for (let z = 22; z > -23; z -= 1.35) near.push(z);
    const far = [];
    for (let z = -21, gap = 2.6; z > -135; z -= gap, gap *= 1.09) far.push(z);
    this.mesh = new THREE.Group();
    this.mesh.add(this.makeGrid(near, 1.35, 33), this.makeGrid(far, 3.4, 125));
    this.rippleIndex = 0;
    this.rippleData = Array.from({ length: RIPPLES }, () => ({ u: 0, z: 0, start: -99, strength: 0 }));
    this.swellList = []; // [{x, a, wf, wb}] in Weltkoordinaten (pro Frame gesetzt)
  }

  makeGrid(rows, cell, halfWidth) {
    const half = Math.ceil(halfWidth / cell);
    const cols = half * 2 + 1;
    const pos = new Float32Array(rows.length * cols * 3);
    const gap = new Float32Array(rows.length * cols);
    const index = [];
    rows.forEach((z, r) => {
      const g = Math.abs(z - (rows[r + 1] ?? rows[r - 1]));
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        pos.set([c - half, r, z], i * 3);
        // Randzeilen nicht verwackeln, damit die beiden Gitter dicht anschließen
        gap[i] = r === 0 || r === rows.length - 1 ? 0 : g;
        if (r && c) {
          const a = i - cols - 1, b = i - cols, d = i - 1;
          index.push(a, b, d, b, i, d);
        }
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('rowGap', new THREE.BufferAttribute(gap, 1));
    geo.setIndex(index);
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, uCell: { value: cell } },
      vertexShader: vert,
      fragmentShader: frag,
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    return m;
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

  update({ time, scroll, amp, chop, mid = 0.3, high = 0.5, specAmp = 1.2, treble, jetX, flash, wake = 0, lively = 1 }) {
    const u = this.uniforms;
    u.uWake.value = wake;
    u.uLively.value = lively;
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
