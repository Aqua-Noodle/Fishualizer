// Einheitliche Wiedergabe-Schnittstelle:
// - Android: nativer Player (ExoPlayer im Hintergrunddienst) über das FishPlayer-Plugin
// - Browser (Entwicklung): Web-Audio-Engine
import { Capacitor, registerPlugin } from '@capacitor/core';
import { AudioEngine, EFFECTS } from './engine.js';

export { EFFECTS };
export const isNative = Capacitor.isNativePlatform();
export const FishPlayer = registerPlugin('FishPlayer');

class Backend extends EventTarget {
  constructor() {
    super();
    this.queue = [];
    this.index = -1;
    this.tempo = 1;
    this.vinyl = false;
    this.repeat = 'off'; // 'off' | 'all' | 'one'
    this.clock = { at: 0, t: 0 };
    this.amounts = Object.fromEntries(EFFECTS.map((e) => [e.id, e.default]));
    this.active = Object.fromEntries(EFFECTS.map((e) => [e.id, false]));
    this.live = { energy: 0, bass: 0, mid: 0, treble: 0, beat: false, beatStrength: 0 };
    this.bassAvg = 0;
    this.lastBeat = 0;
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  get current() {
    return this.queue[this.index] || null;
  }

  detectBeat(bass) {
    const L = this.live;
    const now = performance.now();
    const flux = bass - this.bassAvg;
    this.bassAvg += (bass - this.bassAvg) * 0.08;
    if (flux > 0.12 && bass > 0.3 && now - this.lastBeat > 200) {
      L.beat = true;
      L.beatStrength = Math.min(1, flux * 3);
      this.lastBeat = now;
    }
  }

  // Gleichmäßig laufende Song-Uhr: kleine Korrekturen werden eingeschlichen statt
  // zu springen (sonst zuckt der Visualizer), große Sprünge (Spulen) gelten sofort.
  smoothTime(target, running) {
    const c = this.clock;
    const now = performance.now();
    const el = ((now - c.at) / 1000) * this.tempo;
    c.at = now;
    const free = c.t + el;
    const err = target - free;
    if (!running || el > 0.5 || Math.abs(err) > 0.3) c.t = target;
    else c.t = free + err * Math.min(1, el * 3);
    return c.t;
  }

  // Pegel abholen; ein Beat wird genau einmal gemeldet
  takeLive() {
    const out = { ...this.live };
    this.live.beat = false;
    return out;
  }

  next() {
    if (this.index < this.queue.length - 1) this.skipTo(this.index + 1);
    else if (this.repeat === 'all' && this.queue.length) this.skipTo(0);
    else return false;
    return true;
  }

  prev() {
    if (this.currentTime > 3 || this.index <= 0) this.seek(0);
    else this.skipTo(this.index - 1);
  }

  toggle() {
    return this.paused ? this.play() : this.pause();
  }
}

const toItem = (s) => ({ id: s.id, uri: s.uri, title: s.title, artist: s.artist || '', album: s.album || '' });

// ------------------------------------------------------------------ Android
class NativeBackend extends Backend {
  constructor() {
    super();
    this.state = { playing: false, playWhenReady: false, position: 0, duration: 0, stamp: Date.now(), speed: 1, state: 1 };
    this.expect = null;
    this.wasPaused = true;
    FishPlayer.addListener('state', (s) => this.onState(s));
    FishPlayer.addListener('levels', (l) => {
      const L = this.live;
      L.bass = l.bass;
      L.mid = l.mid;
      L.treble = l.treble;
      L.energy = l.energy;
      this.detectBeat(l.bass);
    });
    FishPlayer.addListener('playerror', (e) => this.emit('error', e.title));
    FishPlayer.addListener('pip', (p) => this.emit('pip', p.active));
    FishPlayer.getState().then((s) => this.onState(s)).catch(() => {});
  }

  onState(s) {
    if (!s || !s.ready) return;
    // Direkt nach einem Songwechsel können noch Meldungen zum alten Song eintreffen
    if (this.expect) {
      if (s.id !== this.expect.id && Date.now() < this.expect.until) return;
      this.expect = null;
    }
    this.state = {
      playing: s.playing,
      playWhenReady: s.playWhenReady,
      position: s.position / 1000,
      duration: s.duration > 0 ? s.duration / 1000 : 0,
      stamp: s.stamp || Date.now(),
      speed: s.speed || 1,
      state: s.state,
    };
    if (s.id && this.current?.id !== s.id) {
      const i = this.queue.findIndex((q) => q.id === s.id);
      if (i >= 0) {
        this.index = i;
        this.emit('track', this.current);
      }
    }
    this.syncPaused();
  }

  syncPaused() {
    if (this.paused === this.wasPaused) return;
    this.wasPaused = this.paused;
    this.emit(this.paused ? 'pause' : 'play');
  }

  // Sofort auf den neuen Song umschalten, ohne auf Android zu warten
  switchState(play, position = 0) {
    const s = this.current;
    this.expect = s ? { id: s.id, until: Date.now() + 1500 } : null;
    this.state = { ...this.state, playing: false, playWhenReady: play, position, duration: (s?.duration || 0) / 1000, stamp: Date.now(), state: 2 };
    this.syncPaused();
  }

  get currentTime() {
    const st = this.state;
    if (!st.playing) return this.smoothTime(st.position, false);
    const raw = st.position + ((Date.now() - st.stamp) / 1000) * st.speed;
    return this.smoothTime(Math.min(st.duration || 1e9, raw), true);
  }

  get duration() {
    return this.state.duration || (this.current?.duration || 0) / 1000;
  }

  get paused() {
    // 1 = nichts geladen/Fehler, 4 = Warteschlange zu Ende
    const st = this.state;
    return !st.playing && (!st.playWhenReady || st.state === 4 || st.state === 1);
  }

  async setQueue(songs, index, { play = true, position = 0 } = {}) {
    this.queue = songs;
    this.index = index;
    this.switchState(play, position);
    this.emit('track', this.current);
    await FishPlayer.setQueue({
      items: songs.map(toItem),
      index,
      position: Math.round(position * 1000),
      play,
    });
    this.applyPlayback();
    this.applyEffects();
  }

  // Reihenfolge rund um den laufenden Song ändern – die Musik läuft dabei weiter
  async updateQueue(songs, index) {
    this.queue = songs;
    this.index = index;
    await FishPlayer.updateQueue({ items: songs.map(toItem), index }).catch(() => {});
  }

  // App neu geöffnet: läuft schon etwas im Hintergrunddienst, wird die Warteschlange übernommen
  async adoptQueue(songs, lastId, position = 0) {
    const st = await FishPlayer.getState().catch(() => null);
    if (st?.ready && st.count > 0 && st.id) {
      const i = songs.findIndex((s) => s.id === st.id);
      if (i >= 0) {
        this.queue = songs;
        this.index = i;
        this.onState(st);
        this.emit('track', this.current);
        // fehlen inzwischen Songs, die Liste in Android angleichen (sonst springt „Weiter“ falsch)
        if (songs.length !== st.count) await this.updateQueue(songs, i);
        return;
      }
      if (st.playing) return; // fremde Warteschlange läuft: nicht unterbrechen
    }
    const i = Math.max(0, songs.findIndex((s) => s.id === lastId));
    await this.setQueue(songs, i, { play: false, position: songs[i]?.id === lastId ? position : 0 });
  }

  play() {
    this.state.playWhenReady = true;
    if (this.state.state === 4 || this.state.state === 1) this.state.state = 2;
    this.syncPaused();
    return FishPlayer.play();
  }

  pause() {
    // Position einfrieren, damit die Anzeige nicht bis zur Android-Antwort weiterläuft
    this.state = { ...this.state, position: this.currentTime, stamp: Date.now(), playing: false, playWhenReady: false };
    this.syncPaused();
    return FishPlayer.pause();
  }

  seek(sec) {
    this.state.position = sec;
    this.state.stamp = Date.now();
    return FishPlayer.seekTo({ position: Math.round(sec * 1000) });
  }

  skipTo(i) {
    if (i < 0 || i >= this.queue.length) return;
    this.index = i;
    this.switchState(true);
    this.emit('track', this.current);
    return FishPlayer.skipTo({ index: i });
  }

  setRepeat(mode) {
    this.repeat = mode;
    FishPlayer.setRepeat({ mode });
  }

  setTempo(rate) {
    this.tempo = Math.max(0.5, Math.min(1.5, rate));
    this.applyPlayback();
  }

  setVinyl(on) {
    this.vinyl = on;
    this.applyPlayback();
  }

  applyPlayback() {
    FishPlayer.setPlayback({ speed: this.tempo, pitch: this.vinyl ? this.tempo : 1 });
  }

  setEffect(id, on) {
    this.active[id] = on;
    this.applyEffects();
  }

  setEffectAmount(id, a) {
    this.amounts[id] = Math.max(0, Math.min(1, a));
    this.applyEffects();
  }

  applyEffects() {
    const v = (id) => (this.active[id] ? this.amounts[id] : 0);
    FishPlayer.setEffects({ underwater: v('underwater'), echo: v('echo'), radio: v('radio'), hall: v('hall') });
  }

  features() {
    if (!this.state.playing) {
      const L = this.live;
      L.energy *= 0.95;
      L.bass *= 0.9;
      L.mid *= 0.9;
      L.treble *= 0.9;
      L.beat = false;
    }
    return this.takeLive();
  }

  // Datei als Blob (lange Mixe können so stückweise gelesen werden)
  async audioData(song) {
    const res = await fetch(Capacitor.convertFileSrc(song.uri));
    if (!res.ok) throw new Error(`Datei nicht lesbar (${res.status})`);
    return res.blob();
  }

  setArtwork(dataUrl) {
    if (!dataUrl) return;
    FishPlayer.setArtwork({ base64: dataUrl.split(',')[1] }).catch(() => {});
  }

  setPip(enabled) {
    FishPlayer.setPip({ enabled });
  }

  ensureContext() {}
}

// ------------------------------------------------------------------ Browser
class WebBackend extends Backend {
  constructor() {
    super();
    this.engine = new AudioEngine();
    const e = this.engine;
    e.addEventListener('play', () => this.emit('play'));
    e.addEventListener('pause', () => this.emit('pause'));
    e.addEventListener('ended', () => {
      if (this.repeat === 'one') {
        e.seek(0);
        e.play();
      } else this.next();
    });
    e.addEventListener('error', () => this.emit('error', this.current?.title));
  }

  get currentTime() {
    return this.smoothTime(this.engine.currentTime, !this.engine.paused);
  }
  get duration() {
    return this.engine.duration;
  }
  get paused() {
    return this.engine.paused;
  }

  async setQueue(songs, index, { play = true, position = 0 } = {}) {
    this.queue = songs;
    await this.loadIndex(index, play, position);
  }

  async loadIndex(i, play = true, position = 0) {
    this.index = i;
    this.emit('track', this.current);
    const s = this.current;
    if (!s) return;
    await this.engine.load(s.blob, false);
    if (position) this.engine.seek(position);
    if (play) await this.engine.play();
  }

  async adoptQueue(songs, lastId, position = 0) {
    const i = Math.max(0, songs.findIndex((s) => s.id === lastId));
    await this.setQueue(songs, i, { play: false, position: songs[i]?.id === lastId ? position : 0 });
  }

  play() {
    return this.engine.play();
  }
  pause() {
    this.engine.pause();
  }
  seek(sec) {
    this.engine.seek(sec);
  }
  skipTo(i) {
    if (i < 0 || i >= this.queue.length) return;
    return this.loadIndex(i, true);
  }
  setRepeat(mode) {
    this.repeat = mode;
  }
  updateQueue(songs, index) {
    this.queue = songs;
    this.index = index;
  }
  setTempo(r) {
    this.tempo = r;
    this.engine.setTempo(r);
  }
  setVinyl(on) {
    this.vinyl = on;
    this.engine.setVinyl(on);
  }
  setEffect(id, on) {
    this.active[id] = on;
    this.engine.setEffect(id, on);
  }
  setEffectAmount(id, a) {
    this.amounts[id] = Math.max(0, Math.min(1, a));
    this.engine.setEffectAmount(id, a);
  }
  applyEffects() {
    Object.assign(this.engine.amounts, this.amounts);
    Object.assign(this.engine.active, this.active);
    this.engine.applyEffects();
  }
  features() {
    return this.engine.features();
  }
  async audioData(song) {
    return song.blob;
  }
  setArtwork() {}
  setPip() {}
  ensureContext() {
    this.engine.ensureContext();
  }
}

export function createBackend() {
  return isNative ? new NativeBackend() : new WebBackend();
}
