// Rechnet die Song-Analyse in einem eigenen Thread – der Visualizer ruckelt dadurch nicht.
import { analyzeChannels } from './trackmap.js';

self.onmessage = (e) => {
  const { id, channels, sampleRate } = e.data;
  try {
    self.postMessage({ id, map: analyzeChannels(channels, sampleRate) });
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
