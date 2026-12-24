// Verspielte UI-Klänge (kleine Synth-Blips) + Vibration.
import { Haptics, ImpactStyle } from '@capacitor/haptics';

let ctx = null;
let idle = 0;
let enabled = true;

function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  // nach kurzer Ruhe schlafen legen (spart Akku)
  clearTimeout(idle);
  idle = setTimeout(() => ctx.suspend(), 3000);
  return ctx;
}

export function setSfxEnabled(on) {
  enabled = on;
}

function tone(freq, { dur = 0.07, type = 'square', vol = 0.06, at = 0, slide = 0 } = {}) {
  const c = ac();
  const t0 = c.currentTime + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * slide), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(c.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

function haptic(style = ImpactStyle.Light) {
  Haptics.impact({ style }).catch(() => {
    if (navigator.vibrate) navigator.vibrate(8);
  });
}

const vary = () => 1 + (Math.random() - 0.5) * 0.12;

export const sfx = {
  tap() {
    if (!enabled) return;
    tone(720 * vary(), { dur: 0.05 });
    haptic();
  },
  on() {
    if (!enabled) return;
    tone(520 * vary(), { dur: 0.06 });
    tone(780 * vary(), { dur: 0.08, at: 0.06 });
    haptic(ImpactStyle.Medium);
  },
  off() {
    if (!enabled) return;
    tone(700 * vary(), { dur: 0.06 });
    tone(460 * vary(), { dur: 0.08, at: 0.06 });
    haptic();
  },
  play() {
    if (!enabled) return;
    [523, 659, 784].forEach((f, i) => tone(f, { dur: 0.07, at: i * 0.05, type: 'triangle', vol: 0.08 }));
    haptic(ImpactStyle.Medium);
  },
  pause() {
    if (!enabled) return;
    [784, 523].forEach((f, i) => tone(f, { dur: 0.07, at: i * 0.05, type: 'triangle', vol: 0.08 }));
    haptic();
  },
  // Tonhöhe folgt dem Wert (0..1) – z.B. beim Tempo-Regler
  tick(value) {
    if (!enabled) return;
    tone(300 + value * 900, { dur: 0.025, vol: 0.035 });
    haptic();
  },
  whoosh() {
    if (!enabled) return;
    tone(300, { dur: 0.25, type: 'sawtooth', vol: 0.03, slide: 3 });
    haptic(ImpactStyle.Medium);
  },
  error() {
    if (!enabled) return;
    tone(200, { dur: 0.15, type: 'square', vol: 0.05, slide: 0.6 });
    haptic(ImpactStyle.Heavy);
  },
};
