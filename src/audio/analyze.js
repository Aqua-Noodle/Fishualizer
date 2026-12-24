// Song dekodieren und im Worker analysieren.
import { analyzeChannels, ANALYSIS_RATE } from './trackmap.js';

let worker = null;
let nextId = 1;
const waiting = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./analysis.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const { id, map, error } = e.data;
    const w = waiting.get(id);
    waiting.delete(id);
    if (error) w?.reject(new Error(error));
    else w?.resolve(map);
  };
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.reject(new Error(e.message || 'Worker-Fehler'));
    waiting.clear();
    worker = null;
  };
  return worker;
}

// Liefert die kompakte Streckenkarte (siehe packMap/unpackMap)
export async function analyzeTrack(arrayBuffer) {
  const ctx = new OfflineAudioContext(1, 1, ANALYSIS_RATE);
  const buf = await ctx.decodeAudioData(arrayBuffer);
  const channels = [];
  for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) channels.push(buf.getChannelData(c).slice());
  if (typeof Worker === 'undefined') return analyzeChannels(channels, buf.sampleRate);
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    getWorker().postMessage({ id, channels, sampleRate: buf.sampleRate }, channels.map((c) => c.buffer));
  });
}

// Immer nur eine Analyse gleichzeitig; der laufende Song hat Vorrang vor allem anderen.
export const PRIO = { background: 0, next: 1, current: 2 };
export class AnalysisQueue {
  constructor(run) {
    this.run = run;
    this.jobs = new Map();
    this.busy = false;
  }

  request(song, prio) {
    // Wer weiterskippt, wartet nicht auf die übersprungenen Songs
    if (prio === PRIO.current) for (const j of this.jobs.values()) j.prio = Math.min(j.prio, PRIO.background);
    let job = this.jobs.get(song.id);
    if (!job) {
      job = { song, prio };
      job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
      this.jobs.set(song.id, job);
    }
    job.prio = Math.max(job.prio, prio);
    this.pump();
    return job.promise;
  }

  async pump() {
    if (this.busy) return;
    const job = [...this.jobs.values()].sort((a, b) => b.prio - a.prio)[0];
    if (!job) return;
    this.busy = true;
    try {
      job.resolve(await this.run(job.song));
    } catch (e) {
      job.reject(e);
    }
    this.jobs.delete(job.song.id);
    this.busy = false;
    this.pump();
  }
}
