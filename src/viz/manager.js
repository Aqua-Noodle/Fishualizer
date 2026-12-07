import * as THREE from 'three';
import { JetskiVisualizer } from './jetskiScene.js';

// Verwaltet den gemeinsamen Renderer und die Visualizer (Jetski, Labyrinth).
// Niedrige interne Auflösung: die kürzere Bildseite hat 240 Pixel.
const SHORT_SIDE = 240;

export class VizManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.visualizers = { jetski: new JetskiVisualizer(this.renderer) };
    this.active = this.visualizers.jetski;
    this.size = { w: 400, h: 240 };
    this.song = null;
    this.map = null;
  }

  async get(id) {
    if (!this.visualizers[id]) {
      if (id === 'maze') {
        const { MazeVisualizer } = await import('./maze/mazeScene.js');
        this.visualizers.maze = new MazeVisualizer(this.renderer);
      }
    }
    return this.visualizers[id];
  }

  async setActive(id) {
    const v = await this.get(id);
    if (!v || v === this.active) return this.active;
    // gleiche Umgebung übernehmen, damit der Wechsel nicht völlig fremd wirkt
    const env = this.active.env;
    this.active = v;
    v.resize(this.size.w, this.size.h);
    if (this.song) v.setSong({ ...this.song, map: this.map, env });
    return v;
  }

  get env() {
    return this.active.env;
  }

  setSong(song) {
    this.song = { seed: song.seed, duration: song.duration };
    this.map = null;
    this.active.setSong({ ...this.song, map: null, env: song.env || null });
    for (const v of Object.values(this.visualizers)) if (v !== this.active) v.stale = true;
  }

  setCourse(map) {
    this.map = map;
    this.active.setCourse(map);
  }

  rerollEnvironment() {
    return this.active.rerollEnvironment();
  }

  resize(cssW, cssH) {
    if (cssW < 2 || cssH < 2) return;
    let w, h;
    if (cssW >= cssH) {
      h = SHORT_SIDE;
      w = Math.round((SHORT_SIDE * cssW) / cssH);
    } else {
      w = SHORT_SIDE;
      h = Math.round((SHORT_SIDE * cssH) / cssW);
    }
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    this.active.resize(w, h);
  }

  tap(x, y) {
    this.active.tap?.(x, y);
  }

  swipe(dir) {
    return this.active.swipe?.(dir);
  }

  frame(args) {
    this.active.frame(args);
    if (this.snapCb) {
      const cb = this.snapCb;
      this.snapCb = null;
      cb(this.snapshot());
    }
  }

  // Liefert ein Standbild direkt nach dem nächsten Rendern
  requestSnapshot() {
    return new Promise((resolve) => (this.snapCb = resolve));
  }

  // Standbild der Szene (für das Cover auf dem Sperrbildschirm)
  snapshot(maxW = 640) {
    try {
      const src = this.canvas;
      const k = Math.max(1, Math.floor(maxW / src.width));
      const c = document.createElement('canvas');
      c.width = src.width * k;
      c.height = src.height * k;
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(src, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.85);
    } catch {
      return null;
    }
  }
}
