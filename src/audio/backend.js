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
    this.repeatOne = false;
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
    L.beat = false;
    if (flux > 0.12 && bass > 0.3 && now - this.lastBeat > 200) {
      L.beat = true;
      L.beatStrength = Math.min(1, flux * 3);
      this.lastBeat = now;
    }
  }

  next() {
    if (this.index < this.queue.length - 1) this.skipTo(this.index + 1);
  }

  prev() {
    if (this.currentTime > 3 || this.index <= 0) this.seek(0);
    else this.skipTo(this.index - 1);
  }

  toggle() {
    return this.paused ? this.play() : this.pause();
  }
}

// ------------------------------------------------------------------ Android
class NativeBackend extends Backend {
  constructor() {
    super();
    this.state = { playing: false, position: 0, duration: 0, stamp: Date.now(), speed: 1 };
    FishPlayer.addListener('state', (s) => this.onState(s));
    FishPlayer.addListener('levels', (l) => {
      const L = this.live;
      L.bass = l.bass;
      L.mid = l.mid;
      L.treble = l.treble;
      L.energy = l.energy;
      this.detectBeat(l.bass);
    });
    FishPlayer.addListener('pip', (p) => this.emit('pip', p.active));
    FishPlayer.getState().then((s) => this.onState(s)).catch(() => {});
  }

  onState(s) {
    if (!s || !s.ready) return;
    const wasPlaying = this.state.playing;
    this.state = {
      playing: s.playing,
      playWhenReady: s.playWhenReady,
      position: s.position / 1000,
      duration: s.duration > 0 ? s.duration / 1000 : 0,
      stamp: Date.now(),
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
    if (wasPlaying !== s.playing) this.emit(s.playing ? 'play' : 'pause');
    // Ende der Warteschlange
    if (s.state === 4 && !s.playing) this.emit('queueend');
  }

  get currentTime() {
    const st = this.state;
    if (!st.playing) return st.position;
    return Math.min(st.duration || 1e9, st.position + ((Date.now() - st.stamp) / 1000) * st.speed);
  }

  get duration() {
    return this.state.duration || (this.current?.duration || 0) / 1000;
  }

  get paused() {
    return !this.state.playing && !this.state.playWhenReady;
  }

  async setQueue(songs, index, { play = true, position = 0 } = {}) {
    this.queue = songs;
    this.index = index;
    this.emit('track', this.current);
    await FishPlayer.setQueue({
      items: songs.map((s) => ({ id: s.id, uri: s.uri, title: s.title, artist: s.artist || '', album: s.album || '' })),
      index,
      position: Math.round(position * 1000),
      play,
    });
    this.applyPlayback();
    this.applyEffects();
  }

  // App neu geöffnet: läuft schon etwas im Hintergrunddienst, wird die Warteschlange übernommen
  async adoptQueue(songs, lastId) {
    const st = await FishPlayer.getState().catch(() => null);
    if (st?.ready && st.count > 0 && st.id) {
      const i = songs.findIndex((s) => s.id === st.id);
      if (i >= 0) {
        this.queue = songs;
        this.index = i;
        this.onState(st);
        this.emit('track', this.current);
        return;
      }
    }
    const i = Math.max(0, songs.findIndex((s) => s.id === lastId));
    await this.setQueue(songs, i, { play: false });
  }

  play() {
    this.state.playWhenReady = true;
    return FishPlayer.play();
  }

  pause() {
    this.state.playWhenReady = false;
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
    this.emit('track', this.current);
    return FishPlayer.skipTo({ index: i });
  }

  setRepeatOne(on) {
    this.repeatOne = on;
    FishPlayer.setRepeat({ one: on });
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
      L.treble *= 0.9;
      L.beat = false;
    }
    return this.live;
  }

  async audioData(song) {
    const res = await fetch(Capacitor.convertFileSrc(song.uri));
    if (!res.ok) throw new Error(`Datei nicht lesbar (${res.status})`);
    return res.arrayBuffer();
  }

  setArtwork(dataUrl) {
    if (!dataUrl) return;
    FishPlayer.setArtwork({ base64: dataUrl.split(',')[1], index: this.index }).catch(() => {});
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
      if (this.repeatOne) {
        e.seek(0);
        e.play();
      } else if (this.index < this.queue.length - 1) this.skipTo(this.index + 1);
      else this.emit('queueend');
    });
    e.addEventListener('error', () => this.emit('error'));
  }

  get currentTime() {
    return this.engine.currentTime;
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

  async adoptQueue(songs, lastId) {
    const i = Math.max(0, songs.findIndex((s) => s.id === lastId));
    await this.setQueue(songs, i, { play: false });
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
  setRepeatOne(on) {
    this.repeatOne = on;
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
    return song.blob.arrayBuffer();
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
