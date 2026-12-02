// Erzeugt einen synthetischen Test-Song (WAV) mit Kick, Hi-Hat, ruhigem Teil und Drop.
export function makeTestSongWav(seconds = 40, sr = 22050) {
  const n = seconds * sr;
  const d = new Float32Array(n);
  const bpm = 120, beat = 60 / bpm;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const calm = t > 12 && t < 20; // ruhiger Teil, Drop bei 20s
    const bt = t % beat;
    const loud = t >= 20 ? 1 : 0.6;
    let v = 0;
    if (!calm) {
      const kickAmp = (Math.floor(t / beat) % 4 === 0 ? 1 : 0.65) * loud;
      v += Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-bt * 30)) * bt) * Math.exp(-bt * 8) * kickAmp;
      const ht = (t + beat / 2) % beat;
      v += (Math.random() * 2 - 1) * Math.exp(-ht * 40) * 0.15 * loud;
    }
    v += Math.sin(2 * Math.PI * 220 * t) * 0.05 * (calm ? 1.5 : 1) + Math.sin(2 * Math.PI * 330 * t) * 0.03;
    d[i] = v * 0.7;
  }
  const buf = new ArrayBuffer(44 + n * 2);
  const dv = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 32767, true);
  return buf;
}
