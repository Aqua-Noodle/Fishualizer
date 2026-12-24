// Musikbibliothek.
// Android: Songs werden direkt aus den Musik-Ordnern des Handys gelesen (keine Kopien).
//          Die App merkt sich nur ausgewählte Ordner, Favoriten, Playlists und die
//          berechneten Strecken (wenige KB pro Song).
// Browser (Entwicklung): Import einzelner Dateien oder ganzer Ordner in IndexedDB.
import { isNative, FishPlayer } from './audio/backend.js';
import { MAP_VERSION, packMap, unpackMap } from './audio/trackmap.js';

const DB_NAME = 'wellenklang'; // alter App-Name; bleibt, damit deine Daten erhalten bleiben
const DB_VERSION = 3;
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('songs')) d.createObjectStore('songs', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('maps')) d.createObjectStore('maps', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('features')) d.createObjectStore('features', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv', { keyPath: 'k' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const res = fn(t.objectStore(store));
    t.oncomplete = () => resolve(res && 'result' in res ? res.result : res);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function kvGet(k, fallback = null) {
  try {
    const r = await tx('kv', 'readonly', (s) => s.get(k));
    return r ? r.v : fallback;
  } catch {
    return fallback;
  }
}

export async function kvSet(k, v) {
  await tx('kv', 'readwrite', (s) => s.put({ k, v }));
}

// ---------------------------------------------------------------- Streckenkarten
export async function getMap(id) {
  const rec = await tx('maps', 'readonly', (s) => s.get(id));
  return rec?.map?.version === MAP_VERSION ? unpackMap(rec.map) : null;
}

export async function putMap(id, packed) {
  await tx('maps', 'readwrite', (s) => s.put({ id, map: packed }));
  await putFeatures(id, packed.features);
}

export async function putFeatures(id, f) {
  await tx('features', 'readwrite', (s) => s.put({ id, f }));
}

// Merkmale aller analysierten Songs (für die Stimmungen) – klein und schnell geladen
export async function allFeatures() {
  const all = await tx('features', 'readonly', (s) => s.getAll());
  return new Map((all || []).map((r) => [r.id, r.f]));
}

// Karten aus Version 0.3 ins kompakte Format umwandeln, statt alles neu zu analysieren
export async function migrateMaps() {
  if (await kvGet('mapsV4')) return;
  const d = await db();
  await new Promise((resolve, reject) => {
    const t = d.transaction(['maps', 'features'], 'readwrite');
    const feats = t.objectStore('features');
    t.objectStore('maps').openCursor().onsuccess = (e) => {
      const c = e.target.result;
      if (!c) return;
      const m = c.value.map;
      if (m?.version === 3 && m.features) {
        c.update({ id: c.value.id, map: packMap(m) });
        feats.put({ id: c.value.id, f: m.features });
      } else if (m?.version !== MAP_VERSION) c.delete();
      c.continue();
    };
    t.oncomplete = resolve;
    t.onerror = t.onabort = () => reject(t.error);
  });
  await kvSet('mapsV4', true);
}

// ---------------------------------------------------------------- Ordner (Android)
export function topFolder(folder) {
  return (folder || '').split('/').filter(Boolean)[0] || '';
}

export function defaultFolders(allSongs) {
  const tops = new Set(allSongs.map((s) => topFolder(s.folder)));
  return [...tops].filter((t) => /^(music|musik)$/i.test(t)).map((t) => `${t}/`);
}

// Ordner-Regeln: { 'Music/': true, 'Music/Fitness/': false } – die genaueste Regel gewinnt.
// So bleiben lose Dateien in „Music“ drin, wenn man nur einen Unterordner abwählt.
export function folderOn(path, rules) {
  const f = (path || '').toLowerCase();
  let best = -1, on = false;
  for (const [p, v] of Object.entries(rules)) {
    if (p.length > best && f.startsWith(p.toLowerCase())) {
      best = p.length;
      on = v;
    }
  }
  return on;
}

export function setFolderRule(rules, path, on) {
  const low = path.toLowerCase();
  const next = Object.fromEntries(Object.entries(rules).filter(([p]) => !p.toLowerCase().startsWith(low)));
  if (folderOn(path, next) !== on) next[path] = on;
  return next;
}

// Alle Ordner mit Anzahl (inkl. übergeordneter Ordner)
export function folderTree(allSongs) {
  const counts = new Map();
  for (const s of allSongs) {
    const parts = (s.folder || '').split('/').filter(Boolean);
    let acc = '';
    for (const p of parts) {
      acc += `${p}/`;
      counts.set(acc, (counts.get(acc) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([path, count]) => ({ path, count, depth: path.split('/').filter(Boolean).length - 1, name: path.split('/').filter(Boolean).pop() }))
    .sort((a, b) => a.path.localeCompare(b.path, 'de', { sensitivity: 'base' }));
}

// ---------------------------------------------------------------- Laden
export async function loadAllSongs({ rescan = true } = {}) {
  if (isNative) {
    if (!rescan) return (await kvGet('libraryCache', [])) || [];
    const res = await FishPlayer.scanLibrary();
    const songs = res.songs || [];
    kvSet('libraryCache', songs).catch(() => {});
    return songs;
  }
  const all = await tx('songs', 'readonly', (s) => s.getAll());
  return (all || []).sort((a, b) => a.title.localeCompare(b.title, 'de', { sensitivity: 'base' }));
}

export async function hasLibraryPermission() {
  if (!isNative) return true;
  try {
    return (await FishPlayer.checkLibraryPermission()).granted;
  } catch {
    return false;
  }
}

// Alte Version 0.1 hat Songs in die App kopiert – Platz wieder freigeben
export async function removeLegacyCopies() {
  if (!isNative) return 0;
  const all = await tx('songs', 'readonly', (s) => s.getAll()).catch(() => []);
  if (!all?.length) return 0;
  const bytes = all.reduce((s, x) => s + (x.size || 0), 0);
  await tx('songs', 'readwrite', (s) => s.clear());
  return bytes;
}

// ---------------------------------------------------------------- Browser-Import
function decodeText(bytes, enc) {
  try {
    if (enc === 0) return new TextDecoder('latin1').decode(bytes);
    if (enc === 1) return new TextDecoder('utf-16').decode(bytes);
    if (enc === 2) return new TextDecoder('utf-16be').decode(bytes);
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

async function readId3(file) {
  const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
  if (head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return {};
  const ver = head[3];
  const size = ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
  const tag = new Uint8Array(await file.slice(10, 10 + Math.min(size, 512 * 1024)).arrayBuffer());
  const out = {};
  let p = 0;
  while (p + 10 < tag.length) {
    const id = String.fromCharCode(tag[p], tag[p + 1], tag[p + 2], tag[p + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const fs = ver >= 4
      ? ((tag[p + 4] & 0x7f) << 21) | ((tag[p + 5] & 0x7f) << 14) | ((tag[p + 6] & 0x7f) << 7) | (tag[p + 7] & 0x7f)
      : (tag[p + 4] << 24) | (tag[p + 5] << 16) | (tag[p + 6] << 8) | tag[p + 7];
    if (fs <= 0 || p + 10 + fs > tag.length) break;
    if (id === 'TIT2' || id === 'TPE1') {
      const body = tag.subarray(p + 10, p + 10 + fs);
      const text = decodeText(body.subarray(1), body[0]).replace(/\0/g, '').trim();
      if (text) out[id === 'TIT2' ? 'title' : 'artist'] = text;
    }
    p += 10 + fs;
  }
  return out;
}

function fromFilename(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const m = base.match(/^(?:\d+[\s.-]+)?(.+?)\s+-\s+(.+)$/);
  if (m) return { artist: m[1].trim(), title: m[2].trim() };
  return { title: base.replace(/^\d+[\s.-]+/, '') || name, artist: '' };
}

export async function importFiles(fileList, onProgress) {
  const added = [];
  const files = [...fileList].filter((f) => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i.test(f.name));
  let i = 0;
  for (const file of files) {
    onProgress?.(++i, files.length);
    let meta = {};
    try {
      meta = await readId3(file);
    } catch {
      /* ohne Tags */
    }
    const guess = fromFilename(file.name);
    const rel = file.webkitRelativePath || '';
    const song = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      title: meta.title || guess.title,
      artist: meta.artist || guess.artist,
      fileName: file.name,
      folder: rel ? rel.slice(0, rel.lastIndexOf('/') + 1) : 'Importiert/',
      size: file.size,
      added: Date.now(),
      blob: file,
    };
    await tx('songs', 'readwrite', (s) => s.put(song));
    added.push(song);
  }
  return added;
}

export async function removeImported(id) {
  await tx('songs', 'readwrite', (s) => s.delete(id));
}
