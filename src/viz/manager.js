import * as THREE from 'three';
import { JetskiVisualizer } from './jetskiScene.js';
import { disposeScene } from './dispose.js';

// Verwaltet den gemeinsamen Renderer und genau EINEN aktiven Visualizer.
// Beim Wechsel wird der alte komplett freigegeben (Geometrien, Texturen, Materialien),
// damit weitere Modi die Leistung nicht belasten.
// Niedrige interne Auflösung: die kürzere Bildseite hat 240 Pixel (bei Bedarf weniger).
export const QUALITY_SHORT_SIDE = [240, 200, 168];

const FACTORIES = {
  jetski: async () => JetskiVisualizer,
  maze: async () => (await import('./maze/mazeScene.js')).MazeVisualizer,
};

export class VizManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.active = new JetskiVisualizer(this.renderer);
    this.activeId = 'jetski';
    this.quality = 0;
    this.css = { w: 400, h: 240 };
    this.size = { w: 400, h: 240 };
    this.song = null;
    this.map = null;
    this.switching = null;
  }

  async setActive(id) {
    if (id === this.activeId || !FACTORIES[id]) return this.active;
    const Cls = await FACTORIES[id]();
    if (id === this.activeId) return this.active;
    const env = this.active.env;
    const old = this.active;
    const v = new Cls(this.renderer);
    this.active = v;
    this.activeId = id;
    // alten Visualizer vollständig freigeben
    old.disposed = true;
    old.dispose?.();
    disposeScene(old.scene);
    this.renderer.renderLists.dispose();
    v.resize(this.size.w, this.size.h);
    if (this.song) v.setSong({ ...this.song, map: this.map, env });
    else if (env) v.setEnvironment?.(env);
    return v;
  }

  // 0 = voll, 1 = etwas weniger Pixel, 2 = sparsam
  setQuality(level) {
    level = Math.max(0, Math.min(QUALITY_SHORT_SIDE.length - 1, level));
    if (level === this.quality) return;
    this.quality = level;
    this.resize(this.css.w, this.css.h);
  }

  get env() {
    return this.active.env;
  }

  setSong(song) {
    this.song = { seed: song.seed, duration: song.duration };
    this.map = null;
    this.active.setSong({ ...this.song, map: null, env: song.env || null });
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
    this.css = { w: cssW, h: cssH };
    const SHORT_SIDE = QUALITY_SHORT_SIDE[this.quality];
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
