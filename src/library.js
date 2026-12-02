// Musikbibliothek: Songs werden in IndexedDB gespeichert (Datei + Titel),
// dazu die berechneten Streckenkarten, damit die Analyse nur einmal läuft.

const DB_NAME = 'wellenklang';
const DB_VERSION = 1;
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('songs')) d.createObjectStore('songs', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('maps')) d.createObjectStore('maps', { keyPath: 'id' });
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
    const s = t.objectStore(store);
    const res = fn(s);
    t.oncomplete = () => resolve(res && 'result' in res ? res.result : res);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

// ---------------------------------------------------------------- ID3-Tags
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

// ---------------------------------------------------------------- API
export async function addFiles(fileList, onProgress) {
  const added = [];
  const files = [...fileList].filter((f) => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i.test(f.name));
  let i = 0;
  for (const file of files) {
    onProgress?.(++i, files.length, file.name);
    let meta = {};
    try {
      meta = await readId3(file);
    } catch {
      /* ohne Tags weiter */
    }
    const guess = fromFilename(file.name);
    const song = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      title: meta.title || guess.title,
      artist: meta.artist || guess.artist,
      fileName: file.name,
      size: file.size,
      type: file.type || 'audio/mpeg',
      added: Date.now(),
      blob: file,
    };
    await tx('songs', 'readwrite', (s) => s.put(song));
    added.push(song);
  }
  return added;
}

export async function listSongs() {
  const all = await tx('songs', 'readonly', (s) => s.getAll());
  return (all || []).sort((a, b) => a.added - b.added);
}

export async function removeSong(id) {
  await tx('songs', 'readwrite', (s) => s.delete(id));
  await tx('maps', 'readwrite', (s) => s.delete(id));
}

export async function getMap(id) {
  const rec = await tx('maps', 'readonly', (s) => s.get(id));
  return rec && rec.map && rec.map.version === 2 ? rec.map : null;
}

export async function putMap(id, map) {
  await tx('maps', 'readwrite', (s) => s.put({ id, map }));
}
