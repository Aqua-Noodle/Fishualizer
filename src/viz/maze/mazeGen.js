// Labyrinth-Erzeugung und Wegplanung.
// - perfektes Labyrinth per "Recursive Backtracker" (lange, verwinkelte Gänge)
// - Weg = kürzester Weg + eingestreute Sackgassen-Abstecher
// - Größe so gewählt, dass die Zahl der Schritte zur Zahl der Beats passt:
//   jeder Schritt landet auf einem Beat, am Songende steht man im Ziel.

import { makeRng } from '../rng.js';

export const N = 1, E = 2, S = 4, W = 8;
export const DIRS = [
  { bit: N, dx: 0, dy: -1, opp: S },
  { bit: E, dx: 1, dy: 0, opp: W },
  { bit: S, dx: 0, dy: 1, opp: N },
  { bit: W, dx: -1, dy: 0, opp: E },
];

export function generateMaze(w, h, rng) {
  const cells = new Uint8Array(w * h).fill(N | E | S | W);
  const seen = new Uint8Array(w * h);
  const stack = [[0, 0]];
  seen[0] = 1;
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const options = DIRS.filter((d) => {
      const nx = x + d.dx, ny = y + d.dy;
      return nx >= 0 && ny >= 0 && nx < w && ny < h && !seen[ny * w + nx];
    });
    if (!options.length) {
      stack.pop();
      continue;
    }
    const d = options[Math.floor(rng() * options.length)];
    const nx = x + d.dx, ny = y + d.dy;
    cells[y * w + x] &= ~d.bit;
    cells[ny * w + nx] &= ~d.opp;
    seen[ny * w + nx] = 1;
    stack.push([nx, ny]);
  }
  return { w, h, cells, start: [0, 0], goal: [w - 1, h - 1] };
}

export function isOpen(maze, x, y, dir) {
  return !(maze.cells[y * maze.w + x] & dir.bit);
}

export function neighbors(maze, x, y) {
  return DIRS.filter((d) => isOpen(maze, x, y, d)).map((d) => [x + d.dx, y + d.dy]);
}

export function shortestPath(maze, from, to) {
  const { w, h } = maze;
  const prev = new Int32Array(w * h).fill(-1);
  const startI = from[1] * w + from[0];
  const goalI = to[1] * w + to[0];
  prev[startI] = startI;
  const q = [startI];
  for (let qi = 0; qi < q.length; qi++) {
    const i = q[qi];
    if (i === goalI) break;
    const x = i % w, y = (i / w) | 0;
    for (const [nx, ny] of neighbors(maze, x, y)) {
      const j = ny * w + nx;
      if (prev[j] === -1) {
        prev[j] = i;
        q.push(j);
      }
    }
  }
  const path = [];
  let i = goalI;
  if (prev[i] === -1) return [from];
  while (i !== startI) {
    path.push([i % w, (i / w) | 0]);
    i = prev[i];
  }
  path.push(from);
  return path.reverse();
}

// Fügt Abstecher in Sackgassen ein, bis die Wegelänge etwa `target` Schritte hat.
export function withDetours(maze, path, target, rng) {
  const key = (c) => c[1] * maze.w + c[0];
  const onPath = new Set(path.map(key));
  const used = new Set();
  let total = path.length - 1;
  const inserts = new Map(); // Index -> Abstecher-Zellen
  const order = path.map((_, i) => i).filter((i) => i < path.length - 1);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (const idx of order) {
    if (total >= target - 1) break;
    const [x, y] = path[idx];
    for (const nb of neighbors(maze, x, y)) {
      if (total >= target - 1) break;
      if (onPath.has(key(nb)) || used.has(key(nb))) continue;
      // zufällig in den Seitengang hinein, bis Sackgasse oder Restbudget erreicht
      const budget = Math.floor((target - total) / 2);
      if (budget < 1) break;
      const walk = [nb];
      used.add(key(nb));
      let cur = nb, last = [x, y];
      while (walk.length < budget) {
        const next = neighbors(maze, cur[0], cur[1]).filter((c) => !(c[0] === last[0] && c[1] === last[1]) && !onPath.has(key(c)));
        if (!next.length) break;
        const n2 = next[Math.floor(rng() * next.length)];
        used.add(key(n2));
        walk.push(n2);
        last = cur;
        cur = n2;
      }
      const back = walk.slice(0, -1).reverse();
      const detour = [...walk, ...back, [x, y]];
      inserts.set(idx, [...(inserts.get(idx) || []), ...detour]);
      total += detour.length;
    }
  }
  const out = [];
  path.forEach((c, i) => {
    out.push(c);
    if (inserts.has(i)) out.push(...inserts.get(i));
  });
  return out;
}

// Schrittzeiten: Schritt i (ab 1) landet auf einem Beat.
export function timeSteps(cells, beatTimes, t0, tEnd) {
  const T = cells.length - 1;
  const steps = [{ x: cells[0][0], y: cells[0][1], t: t0 }];
  const beats = beatTimes.filter((b) => b > t0 + 0.2 && b <= tEnd);
  if (T <= 0) return steps;
  if (beats.length >= T) {
    for (let i = 1; i <= T; i++) {
      const j = Math.round((i * (beats.length - 1)) / T);
      steps.push({ x: cells[i][0], y: cells[i][1], t: beats[j] });
    }
  } else {
    for (let i = 1; i <= T; i++) steps.push({ x: cells[i][0], y: cells[i][1], t: t0 + ((tEnd - t0) * i) / T });
  }
  // gleiche Zeiten vermeiden
  for (let i = 1; i < steps.length; i++) if (steps[i].t <= steps[i - 1].t) steps[i].t = steps[i - 1].t + 0.05;
  return steps;
}

// Beats auswählen: nicht schneller als ~3 Schritte pro Sekunde
export function stepBeats(map, duration) {
  const end = Math.max(4, duration - 1.2);
  if (!map || !map.beats?.length) {
    const out = [];
    for (let t = 1; t < end; t += 0.5) out.push(t);
    return out;
  }
  const out = [];
  let last = -1;
  for (const b of map.beats) {
    if (b.t < 1 || b.t > end) continue;
    if (b.t - last >= 0.32) {
      out.push(b.t);
      last = b.t;
    }
  }
  if (out.length < 10) {
    for (let t = 1; t < end; t += 0.5) out.push(t);
    out.sort((a, b) => a - b);
  }
  return out;
}

// Komplettes Labyrinth + Plan für einen Song
export function planSong(seed, map, duration) {
  const beats = stepBeats(map, duration);
  const target = beats.length;
  let chosen = null;
  for (let s = 3; s <= 60; s++) {
    const w = Math.max(3, Math.round(s * 1.3));
    const h = s;
    const maze = generateMaze(w, h, makeRng(seed ^ (s * 7919)));
    const sp = shortestPath(maze, maze.start, maze.goal);
    chosen = { maze, sp, s };
    if (sp.length - 1 >= target * 0.5) break;
  }
  const { maze } = chosen;
  let cells = chosen.sp;
  if (cells.length - 1 < target) cells = withDetours(maze, cells, target, makeRng(seed ^ 0xabc));
  const end = beats.length ? beats[beats.length - 1] : duration - 1;
  const steps = timeSteps(cells, beats, 0, end);
  return { maze, steps, beats, duration };
}

// Neu planen ab einem Ankerpunkt (z. B. nach Wischgeste oder neuer Analyse)
export function replanFrom(maze, anchor, firstCell, beats, end, seed) {
  let route = [];
  if (firstCell) {
    route = [[anchor.x, anchor.y], firstCell, ...shortestPath(maze, firstCell, maze.goal).slice(1)];
  } else {
    route = shortestPath(maze, [anchor.x, anchor.y], maze.goal);
  }
  const remaining = beats.filter((b) => b > anchor.t + 0.2 && b <= end);
  if (route.length - 1 < remaining.length) route = withDetours(maze, route, remaining.length, makeRng(seed ^ Math.floor(anchor.t * 1000)));
  return timeSteps(route, beats, anchor.t, Math.max(end, anchor.t + route.length * 0.3));
}
