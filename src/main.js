import { createBackend, isNative, EFFECTS } from './audio/backend.js';
import { analyzeTrack, AnalysisQueue, PRIO } from './audio/analyze.js';
import { unpackMap } from './audio/trackmap.js';
import { VizManager } from './viz/manager.js';
import { hashString } from './viz/rng.js';
import {
  loadAllSongs, hasLibraryPermission, removeLegacyCopies, importFiles, removeImported,
  getMap, putMap, putFeatures, migrateMaps, kvGet, kvSet, folderTree, defaultFolders, folderOn, setFolderRule, allFeatures,
} from './library.js';
import { CATEGORIES, categorize, categoryById, currentTimeCategory } from './moods.js';
import { themedEnvironment } from './viz/environment.js';
import { sfx, setSfxEnabled } from './ui/sfx.js';
import { checkForUpdate, openDownload, updatesConfigured } from './ui/updater.js';
import { BUILD_NUMBER } from './config.js';
import { App } from '@capacitor/app';
import { MicInput } from './audio/mic.js';

const $ = (id) => document.getElementById(id);
const player = createBackend();
const viz = new VizManager($('viz'));

// ------------------------------------------------------------------ Zustand
const settings = loadSettings();
let allSongs = [];
let folders = {}; // Ordner-Regeln, siehe library.js
let favorites = new Set();
let playlists = [];
let tab = settings.tab || 'songs';
let openPlaylist = null;
let search = '';
let shuffle = settings.shuffle ?? false;
let repeat = settings.repeat === true ? 'one' : settings.repeat || 'off';
let queueSource = []; // Liste in Originalreihenfolge (für Zufall an/aus)
let listLimit = 200;
let libraryReady = false;
let openMood = null;
let queueTheme = settings.queueTheme || null;
let moodOverrides = {};
let excluded = new Set();
const mic = new MicInput();
let features = new Map(); // songId -> Klang-Merkmale
let moods = { members: new Map(), scores: new Map() };

function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem('wk-settings') || '{}');
  } catch {
    return {};
  }
}
function saveSettings(extra = {}) {
  Object.assign(settings, extra, {
    tempo: player.tempo,
    vinyl: player.vinyl,
    amounts: player.amounts,
    active: player.active,
    shuffle,
    repeat,
    tab,
  });
  try {
    localStorage.setItem('wk-settings', JSON.stringify(settings));
  } catch {
    /* egal */
  }
}

// ------------------------------------------------------------------ Hilfen
const fmt = (s) => {
  if (!Number.isFinite(s) || s < 0) s = 0;
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const shuffled = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

function toast(msg, ms = 2200) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), ms);
}

function closeSheet() {
  $('sheet').classList.add('hidden');
}
function sheet(html, actions = []) {
  $('sheetBody').innerHTML = html;
  const box = $('sheetActions');
  box.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.textContent = a.label;
    if (a.primary) b.className = 'primary';
    b.onclick = () => {
      sfx.tap();
      if (!a.keepOpen) closeSheet();
      a.onClick?.();
    };
    box.appendChild(b);
  }
  $('sheet').classList.remove('hidden');
}
function prompt(title, value = '') {
  return new Promise((resolve) => {
    sheet(`<h3>${escapeHtml(title)}</h3><input id="promptInput" type="text" maxlength="60" value="${escapeHtml(value)}" />`, [
      { label: 'Abbrechen', onClick: () => resolve(null) },
      { label: 'OK', primary: true, onClick: () => resolve(($('promptInput')?.value || '').trim() || null) },
    ]);
    setTimeout(() => $('promptInput')?.focus(), 50);
  });
}
$('sheet').addEventListener('click', (e) => {
  if (e.target.id === 'sheet') closeSheet();
});

function setFill(input) {
  const p = ((input.value - input.min) / (input.max - input.min)) * 100;
  input.style.setProperty('--fill', `${p}%`);
}
function flash() {
  const f = $('flash');
  f.classList.add('on');
  requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
}
function stageHint(text) {
  const h = $('stageHint');
  h.textContent = text;
  h.classList.remove('hidden');
  h.style.animation = 'none';
  void h.offsetWidth;
  h.style.animation = '';
  clearTimeout(stageHint.t);
  stageHint.t = setTimeout(() => h.classList.add('hidden'), 650);
}

// ------------------------------------------------------------------ Umgebung & Visualizer
function showEnv(env) {
  if (!env) return;
  $('envIcon').textContent = env.icon;
  $('envName').textContent = env.name;
  document.documentElement.style.setProperty('--accent', env.ui.accent);
  document.documentElement.style.setProperty('--accent-2', env.ui.accent2);
  document.querySelector('meta[name=theme-color]').setAttribute('content', env.sky.top);
}
$('envChip').addEventListener('click', () => {
  sfx.whoosh();
  flash();
  const env = viz.rerollEnvironment();
  showEnv(env);
  if (env.rare) toast(`✨ Selten: ${env.name}!`);
});

async function setVisualizer(id, announce = true) {
  const v = await viz.setActive(id);
  if (id === 'maze') {
    v.setMinimap($('mini'));
    v.setView(settings.mazeView || 'first');
  }
  $('vizBtn').textContent = id === 'maze' ? '🌊' : '🌀';
  $('viewBtn').classList.toggle('hidden', id !== 'maze');
  updateMazeUi();
  showEnv(viz.env);
  resize();
  saveSettings({ viz: id });
  if (announce) toast(id === 'maze' ? '🌀 Labyrinth – wische an Kreuzungen, um mitzuspielen' : '🌊 Jetski – tippe für Stunts');
}
function updateMazeUi() {
  const maze = viz.active.id === 'maze';
  const first = maze && viz.active.view === 'first';
  $('mini').classList.toggle('hidden', !first);
  $('viewBtn').textContent = first ? '🗺️' : '👁️';
}
$('vizBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  sfx.whoosh();
  flash();
  setVisualizer(viz.active.id === 'maze' ? 'jetski' : 'maze');
});
$('viewBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  sfx.tap();
  const v = viz.active.toggleView();
  saveSettings({ mazeView: v });
  updateMazeUi();
  toast(v === 'first' ? '👁️ Ego-Perspektive – wischen zum Mitspielen' : '🗺️ Draufsicht');
});

// Tippen = Stunt, Wischen = Richtung im Labyrinth
let touchStart = null;
$('stage').addEventListener('pointerdown', (e) => {
  if (e.target.closest('button')) return;
  touchStart = { x: e.clientX, y: e.clientY, t: performance.now() };
});
$('stage').addEventListener('pointerup', (e) => {
  if (!touchStart || e.target.closest('button')) return;
  const dx = e.clientX - touchStart.x, dy = e.clientY - touchStart.y;
  touchStart = null;
  const dist = Math.hypot(dx, dy);
  if (dist < 14) {
    viz.tap();
    if (viz.active.id === 'jetski') sfx.on();
    return;
  }
  if (dist > 40) {
    const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
    const res = viz.swipe(dir);
    if (viz.active.id !== 'maze') return;
    if (res?.reason === 'view') return toast('Mitspielen geht in der Ego-Perspektive 👁️');
    if (res?.ok) {
      sfx.on();
      stageHint({ left: '⬅️', right: '➡️', up: '⬆️', down: '⬇️' }[dir]);
    } else {
      sfx.error();
      stageHint('🧱');
    }
  }
});

// ------------------------------------------------------------------ Songs & Warteschlange
function songSeed(s) {
  return hashString(`${s.title}|${s.artist}|${isNative ? Math.round((s.duration || 0) / 1000) : s.size}`);
}

async function playList(list, index, { mix = false, theme = null, fromPlaylist = false } = {}) {
  if (!list.length) {
    sfx.error();
    return toast('Hier sind noch keine Songs');
  }
  player.ensureContext();
  let queue = list;
  let start = index;
  if (mix) {
    queue = shuffled(list);
    start = 0;
  } else if (shuffle) {
    queue = [list[index], ...shuffled(list.filter((_, i) => i !== index))];
    start = 0;
  }
  // Aus einer Stimmung/Tageszeit gespielt -> feste Umgebung, sonst zufällig
  queueTheme = theme;
  queueSource = list;
  currentId = null;
  saveQueue(queue, { last: queue[start]?.id, queueTheme: theme, queueFromPlaylist: fromPlaylist });
  await player.setQueue(queue, start, { play: true });
}

function saveQueue(queue, extra = {}) {
  saveSettings({ queueIds: queue.map((s) => s.id), ...extra });
}

// Warteschlange ändern, ohne den laufenden Song zu unterbrechen
function changeQueue(queue) {
  const i = queue.findIndex((s) => s.id === player.current?.id);
  if (i < 0) return;
  saveQueue(queue);
  player.updateQueue(queue, i);
}

function applyShuffle() {
  const cur = player.current;
  if (!cur) return;
  const source = queueSource.some((s) => s.id === cur.id) ? queueSource : player.queue;
  changeQueue(shuffle ? [cur, ...shuffled(source.filter((s) => s.id !== cur.id))] : source);
}

function playNext(song) {
  if (!player.current) return playList([song], 0);
  if (song.id === player.current.id) return;
  const q = player.queue.filter((s) => s.id !== song.id);
  q.splice(q.findIndex((s) => s.id === player.current.id) + 1, 0, song);
  changeQueue(q);
  sfx.on();
  toast(`⏭️ Als Nächstes: ${song.title}`);
}

let currentId = null;
player.addEventListener('track', () => onTrack());
function onTrack() {
  const s = player.current;
  if (!s || s.id === currentId) return;
  currentId = s.id;
  $('title').textContent = s.title;
  $('artist').textContent = s.artist || s.fileName || '';
  syncFav();
  renderList();
  flash();
  const cat = queueTheme && categoryById(queueTheme);
  viz.setSong({ seed: songSeed(s), duration: (s.duration || 0) / 1000 || player.duration, env: cat ? themedEnvironment(cat) : null });
  showEnv(viz.env);
  updateMediaSession(s);
  saveSettings({ last: s.id });
  prepareCourse(s);
  // Standbild der Szene als Cover für Sperrbildschirm/Benachrichtigung
  clearTimeout(onTrack.snapTimer);
  onTrack.snapTimer = setTimeout(async () => {
    if (player.current?.id !== s.id) return;
    player.setArtwork(await viz.requestSnapshot());
  }, 2500);
}

player.addEventListener('play', () => {
  document.body.classList.add('playing');
  document.body.classList.remove('paused');
});
player.addEventListener('pause', () => {
  document.body.classList.remove('playing');
  document.body.classList.add('paused');
});
player.addEventListener('error', (e) => toast(`⚠️ ${e.detail ? `„${e.detail}“` : 'Diese Datei'} kann nicht abgespielt werden.`));
player.addEventListener('pip', (e) => {
  document.body.classList.toggle('pip', e.detail);
  setTimeout(resize, 100);
});

// Analyse im Hintergrund-Thread; der laufende Song kommt immer zuerst dran.
const LONG_SONG = 12 * 60 * 1000; // sehr lange Mixe würden den Speicher sprengen
const analysis = new AnalysisQueue(async (s) => {
  const cached = await getMap(s.id).catch(() => null);
  if (cached) return cached;
  const blob = await player.audioData(s);
  if ((s.duration || 0) > LONG_SONG) {
    // nur ein Stück für die Stimmungen auswerten; die Wellen kommen dann live aus der Musik
    const part = await analyzeTrack(await blob.slice(0, 8 * 1048576).arrayBuffer());
    await putFeatures(s.id, part.features);
    features.set(s.id, part.features);
    return null;
  }
  const packed = await analyzeTrack(await blob.arrayBuffer());
  await putMap(s.id, packed).catch(() => {});
  features.set(s.id, packed.features);
  return unpackMap(packed);
});

async function prepareCourse(s) {
  const isCurrent = () => player.current?.id === s.id;
  const cached = await getMap(s.id).catch(() => null);
  if (!isCurrent()) return;
  const long = (s.duration || 0) > LONG_SONG;
  $('trackBadge').classList.toggle('hidden', !!cached || long);
  if (long && features.has(s.id)) return;
  try {
    const map = cached || (await analysis.request(s, PRIO.current));
    if (!cached) scheduleMoodRefresh();
    if (isCurrent() && map) {
      viz.setCourse(map);
      if (!cached) toast(viz.active.id === 'maze' ? '🌀 Das Labyrinth läuft jetzt im Takt!' : '🌊 Strecke fertig – die Wellen kommen im Takt!');
    }
  } catch (e) {
    console.warn('Analyse fehlgeschlagen', e);
  }
  if (!isCurrent()) return;
  $('trackBadge').classList.add('hidden');
  // nächsten Song schon vorbereiten
  const nextSong = player.queue[player.index + 1];
  if (nextSong && !features.has(nextSong.id)) analysis.request(nextSong, PRIO.next).then(scheduleMoodRefresh, () => {});
}

// ------------------------------------------------------------------ Favoriten & Playlists
async function saveLibraryMeta() {
  await kvSet('favorites', [...favorites]).catch(() => {});
  await kvSet('playlists', playlists).catch(() => {});
}
function toggleFav(id) {
  if (favorites.has(id)) {
    favorites.delete(id);
    sfx.off();
  } else {
    favorites.add(id);
    sfx.on();
  }
  saveLibraryMeta();
  syncFav();
}
function syncFav() {
  const on = !!player.current && favorites.has(player.current.id);
  $('favBtn').textContent = on ? '♥' : '♡';
  $('favBtn').setAttribute('aria-pressed', String(on));
}
$('favBtn').addEventListener('click', () => {
  if (!player.current) return;
  toggleFav(player.current.id);
  renderList();
});

async function newPlaylist(withSongId) {
  const name = await prompt('Neue Playlist', `Playlist ${playlists.length + 1}`);
  if (!name) return null;
  const pl = { id: `pl-${Date.now().toString(36)}`, name, songIds: withSongId ? [withSongId] : [] };
  playlists.push(pl);
  await saveLibraryMeta();
  toast(`📃 „${name}“ erstellt`);
  renderList();
  return pl;
}

function addToPlaylistSheet(song) {
  sheet(`<h3>Zur Playlist hinzufügen</h3><p>${escapeHtml(song.title)}</p><div class="sheet-list" id="plChoices"></div>`, [{ label: 'Abbrechen' }]);
  const box = $('plChoices');
  const add = document.createElement('button');
  add.textContent = '＋ Neue Playlist';
  add.onclick = () => {
    closeSheet();
    newPlaylist(song.id);
  };
  box.appendChild(add);
  for (const pl of playlists) {
    const b = document.createElement('button');
    b.textContent = `${pl.name} (${pl.songIds.length})`;
    b.onclick = async () => {
      closeSheet();
      if (!pl.songIds.includes(song.id)) pl.songIds.push(song.id);
      await saveLibraryMeta();
      sfx.on();
      toast(`➕ Zu „${pl.name}“ hinzugefügt`);
      renderList();
    };
    box.appendChild(b);
  }
}

function songMenu(song, ctx) {
  const html = `<h3>${escapeHtml(song.title)}</h3><p>${escapeHtml(song.artist || song.folder || '')}</p><div class="sheet-list" id="menuList"></div>`;
  sheet(html, [{ label: 'Schließen' }]);
  const box = $('menuList');
  const item = (label, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => {
      sfx.tap();
      closeSheet();
      fn();
    };
    box.appendChild(b);
  };
  item(favorites.has(song.id) ? '💔 Aus Favoriten entfernen' : '♥ Zu Favoriten', () => {
    toggleFav(song.id);
    renderList();
  });
  item('⏭️ Als Nächstes spielen', () => playNext(song));
  item('📃 Zur Playlist hinzufügen', () => addToPlaylistSheet(song));
  item('🎭 Stimmungen bearbeiten', () => moodEditSheet(song));
  if (excluded.has(song.id)) item('↩️ Wieder in der Bibliothek anzeigen', () => setExcluded(song, false));
  else item('🚫 Aus der Bibliothek ausblenden', () => setExcluded(song, true));
  if (ctx?.playlist) {
    const pl = ctx.playlist;
    const i = ctx.index;
    if (i > 0) item('⬆️ Nach oben', () => moveInPlaylist(pl, i, -1));
    if (i < pl.songIds.length - 1) item('⬇️ Nach unten', () => moveInPlaylist(pl, i, 1));
    item('➖ Aus dieser Playlist entfernen', async () => {
      pl.songIds.splice(i, 1);
      await saveLibraryMeta();
      renderList();
    });
  }
  if (!isNative) {
    item('🗑️ Aus der App entfernen', async () => {
      await removeImported(song.id);
      allSongs = allSongs.filter((s) => s.id !== song.id);
      renderList();
    });
  }
}

// Ausblenden: Datei bleibt auf dem Handy, Song taucht nur in Songs/Stimmungen/Ordnern/Mix nicht mehr auf.
// In Playlists bleibt er abspielbar (z. B. eine eigene Fitness-Playlist).
async function setExcluded(song, on) {
  if (on) excluded.add(song.id);
  else excluded.delete(song.id);
  await kvSet('excluded', [...excluded]);
  // auch aus der laufenden Warteschlange nehmen (außer sie kommt aus einer Playlist)
  if (on && !settings.queueFromPlaylist && player.current?.id !== song.id && player.queue.some((q) => q.id === song.id))
    changeQueue(player.queue.filter((q) => q.id !== song.id));
  on ? sfx.off() : sfx.on();
  toast(on ? `🚫 „${song.title}“ ausgeblendet – in Playlists bleibt er spielbar` : `↩️ „${song.title}“ wieder sichtbar`);
  renderList();
}

async function moveInPlaylist(pl, i, d) {
  const j = i + d;
  [pl.songIds[i], pl.songIds[j]] = [pl.songIds[j], pl.songIds[i]];
  await saveLibraryMeta();
  renderList();
}

function playlistMenu(pl) {
  sheet(`<h3>${escapeHtml(pl.name)}</h3><div class="sheet-list" id="menuList"></div>`, [{ label: 'Schließen' }]);
  const box = $('menuList');
  const add = (label, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => {
      closeSheet();
      fn();
    };
    box.appendChild(b);
  };
  add('✏️ Umbenennen', async () => {
    const name = await prompt('Playlist umbenennen', pl.name);
    if (!name) return;
    pl.name = name;
    await saveLibraryMeta();
    renderList();
  });
  add('🗑️ Löschen', () =>
    sheet(`<h3>„${escapeHtml(pl.name)}“ löschen?</h3><p>Die Songs selbst bleiben erhalten.</p>`, [
      { label: 'Abbrechen' },
      {
        label: 'Löschen',
        primary: true,
        onClick: async () => {
          playlists = playlists.filter((p) => p !== pl);
          if (openPlaylist === pl.id) openPlaylist = null;
          await saveLibraryMeta();
          renderList();
        },
      },
    ]),
  );
}

// ------------------------------------------------------------------ Stimmungen
function moodGrid() {
  const wrap = document.createElement('div');
  const songs = librarySongs();
  const total = songs.length;
  const done = songs.filter((s) => features.has(s.id)).length;
  const now = currentTimeCategory();
  wrap.innerHTML = `<div class="lib-head-row"><span class="grow">Stimmungen</span><span class="hint">${
    done < total ? `🔍 ${done} / ${total} analysiert` : `✅ ${total} analysiert`
  }</span></div><div class="mood-grid"></div>`;
  const grid = wrap.querySelector('.mood-grid');
  const cats = [...CATEGORIES].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'time' ? -1 : 1));
  // aktuelle Tageszeit zuerst
  cats.sort((a, b) => (a.id === now ? -1 : b.id === now ? 1 : 0));
  const lib = new Set(songs.map((s) => s.id));
  for (const c of cats) {
    const count = [...(moods.members.get(c.id) || [])].filter((id) => lib.has(id)).length;
    const b = document.createElement('button');
    b.className = `mood-card ${c.kind}${c.id === now ? ' now' : ''}`;
    const { sky } = themedEnvironment(c);
    b.style.setProperty('--mood-sky', sky.horizon);
    b.style.setProperty('--mood-top', sky.top);
    b.innerHTML = `<span class="mi">${c.icon}</span><span class="mn"></span><span class="mc">${count}</span>${c.id === now ? '<span class="now-badge">Jetzt</span>' : ''}`;
    b.querySelector('.mn').textContent = c.name;
    b.onclick = () => {
      sfx.on();
      openMood = c.id;
      listLimit = 200;
      renderList();
    };
    grid.appendChild(b);
  }
  return wrap;
}

function moodEditSheet(song) {
  const inCat = (cid) => moods.members.get(cid)?.has(song.id);
  sheet(`<h3>🎭 Stimmungen</h3><p>${escapeHtml(song.title)}${features.has(song.id) ? '' : ' – noch nicht analysiert'}</p><div class="sheet-list" id="moodList"></div>`, [{ label: 'Fertig' }]);
  const box = $('moodList');
  for (const c of CATEGORIES) {
    const l = document.createElement('label');
    l.className = 'switch-row';
    const score = moods.scores.get(song.id)?.[c.id];
    l.innerHTML = `<span>${c.icon} ${c.name}${score != null && features.has(song.id) ? ` <small class="hint">${Math.round(score * 100)}%</small>` : ''}</span><input type="checkbox" ${inCat(c.id) ? 'checked' : ''} />`;
    l.querySelector('input').onchange = async (e) => {
      const o = (moodOverrides[song.id] ||= { add: [], remove: [] });
      o.add = o.add.filter((x) => x !== c.id);
      o.remove = o.remove.filter((x) => x !== c.id);
      (e.target.checked ? o.add : o.remove).push(c.id);
      e.target.checked ? sfx.on() : sfx.off();
      await kvSet('moodOverrides', moodOverrides);
      refreshMoods();
    };
    box.appendChild(l);
  }
}

function refreshMoods() {
  clearTimeout(moodTimer);
  moodTimer = null;
  // nur Songs vergleichen, die wirklich zur Bibliothek gehören
  const own = new Map();
  for (const s of allSongs) {
    const f = features.get(s.id);
    if (f && (!isNative || folderOn(s.folder, folders))) own.set(s.id, f);
  }
  moods = categorize(own, moodOverrides);
  if (tab === 'lists' && !openPlaylist) renderList();
}
let moodTimer = null;
// höchstens alle 6 s neu einsortieren, sonst springt einem die Ansicht unter dem Finger weg
function scheduleMoodRefresh() {
  moodTimer ??= setTimeout(refreshMoods, 6000);
}

// Hintergrund-Analyse der ganzen Bibliothek (Song für Song, auch während der Wiedergabe)
const failedAnalysis = new Set();
async function backgroundAnalysis() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const battery = await navigator.getBattery?.().catch(() => null);
  await sleep(5000);
  for (;;) {
    const s = !document.hidden && librarySongs().find((x) => !features.has(x.id) && !failedAnalysis.has(x.id));
    if (!s) {
      await sleep(10000);
      continue;
    }
    try {
      await analysis.request(s, PRIO.background);
      // schon früher analysiert, aber ohne eigenen Merkmal-Eintrag
      if (!features.has(s.id)) failedAnalysis.add(s.id);
      scheduleMoodRefresh();
    } catch (e) {
      console.warn('Hintergrund-Analyse fehlgeschlagen', s.title, e);
      failedAnalysis.add(s.id);
    }
    await sleep(battery?.charging ? 200 : player.paused ? 800 : 2000);
  }
}

// ------------------------------------------------------------------ Bibliothek anzeigen
const byId = () => new Map(allSongs.map((s) => [s.id, s]));
function librarySongs() {
  const base = isNative ? allSongs.filter((s) => folderOn(s.folder, folders)) : allSongs;
  return excluded.size ? base.filter((s) => !excluded.has(s.id)) : base;
}
function matches(s) {
  if (!search) return true;
  const q = search.toLowerCase();
  return `${s.title} ${s.artist} ${s.album || ''} ${s.folder || ''}`.toLowerCase().includes(q);
}

function currentList() {
  const map = byId();
  if (tab === 'favs') return allSongs.filter((s) => favorites.has(s.id) && !excluded.has(s.id)).filter(matches);
  if (tab === 'lists' && openMood) {
    const set = moods.members.get(openMood) || new Set();
    return librarySongs().filter((s) => set.has(s.id)).filter(matches);
  }
  if (tab === 'lists' && openPlaylist) {
    const pl = playlists.find((p) => p.id === openPlaylist);
    return pl ? pl.songIds.map((id) => map.get(id)).filter(Boolean).filter(matches) : [];
  }
  return librarySongs().filter(matches);
}

function songRow(s, i, list, ctx, theme = null) {
  const li = document.createElement('li');
  if (player.current?.id === s.id) li.className = 'current';
  li.innerHTML = `<span class="num">${i + 1}</span><span class="bars"><i></i><i></i><i></i></span>
    <div class="meta"><div class="t"></div><div class="a"></div></div>
    <button class="icon ${favorites.has(s.id) ? 'fav' : ''}" data-act="fav" aria-label="Favorit">${favorites.has(s.id) ? '♥' : '♡'}</button>
    <button class="icon" data-act="menu" aria-label="Mehr">⋯</button>`;
  li.querySelector('.t').textContent = s.title;
  li.querySelector('.a').textContent = [s.artist, s.duration ? fmt(s.duration / 1000) : ''].filter(Boolean).join(' · ');
  li.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'fav') {
      toggleFav(s.id);
      return renderList();
    }
    if (act === 'menu') {
      sfx.tap();
      return songMenu(s, ctx ? { ...ctx, index: ctx.playlist.songIds.indexOf(s.id) } : null);
    }
    sfx.play();
    playList(list, i, { theme, fromPlaylist: !!ctx });
  });
  return li;
}

function renderList() {
  if (!libraryReady) return;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === tab));
  const ul = $('songList');
  const head = $('libHead');
  const empty = $('libEmpty');
  ul.innerHTML = '';
  head.innerHTML = '';
  empty.classList.add('hidden');
  $('search').classList.toggle('hidden', tab === 'folders' || (tab === 'lists' && !openPlaylist && !openMood));
  $('libCount').textContent = `(${librarySongs().length})`;

  const showEmpty = (html) => {
    empty.innerHTML = html;
    empty.classList.remove('hidden');
  };

  if (tab === 'folders') return renderFolders(ul, head, showEmpty);

  if (tab === 'lists' && !openPlaylist && !openMood) {
    head.appendChild(moodGrid());
    head.insertAdjacentHTML('beforeend', `<div class="lib-head-row pl-head"><span class="grow">Deine Playlists</span><button class="pill primary" id="newPl">＋ Neue Playlist</button></div>`);
    $('newPl').onclick = () => {
      sfx.tap();
      newPlaylist();
    };
    if (!playlists.length) showEmpty('<div class="empty-art">📃</div><p>Noch keine Playlists.<br />Erstelle eine oder füge Songs über ⋯ hinzu.</p>');
    const map = byId();
    playlists.forEach((pl) => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="num">📃</span><div class="meta"><div class="t"></div><div class="a"></div></div>
        <button class="icon" data-act="play" aria-label="Abspielen">▶</button><button class="icon" data-act="menu" aria-label="Mehr">⋯</button>`;
      li.querySelector('.t').textContent = pl.name;
      li.querySelector('.a').textContent = countLabel(pl.songIds.length);
      li.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]')?.dataset.act;
        sfx.tap();
        if (act === 'menu') return playlistMenu(pl);
        const songs = pl.songIds.map((id) => map.get(id)).filter(Boolean);
        if (act === 'play') return playList(songs, 0, { fromPlaylist: true });
        openPlaylist = pl.id;
        renderList();
      });
      ul.appendChild(li);
    });
    return;
  }

  const list = currentList();
  let ctx = null;
  if (tab === 'lists' && openMood) {
    const cat = categoryById(openMood);
    head.innerHTML = `<div class="lib-head-row"><button class="pill" id="moodBack">‹ Zurück</button><span class="grow"></span><button class="pill primary" id="moodMix">🔀 Mix</button></div>`;
    head.querySelector('.grow').textContent = `${cat.icon} ${cat.name}`;
    $('moodBack').onclick = () => {
      sfx.tap();
      openMood = null;
      renderList();
    };
    $('moodMix').onclick = () => {
      sfx.whoosh();
      playList(list, 0, { mix: true, theme: cat.id });
    };
    if (!list.length) {
      showEmpty('<p>Noch keine Songs in dieser Kategorie.<br />Die Analyse läuft im Hintergrund weiter.</p>');
      return;
    }
    renderRows(ul, list, null, cat.id);
    return;
  }
  if (tab === 'lists' && openPlaylist) {
    const pl = playlists.find((p) => p.id === openPlaylist);
    ctx = { playlist: pl };
    head.innerHTML = `<div class="lib-head-row"><button class="pill" id="plBack">‹ Zurück</button><span class="grow"></span><button class="pill" id="plMix">🔀 Mix</button><button class="pill primary" id="plPlay">▶ Abspielen</button></div>`;
    head.querySelector('.grow').textContent = pl?.name || '';
    $('plBack').onclick = () => {
      sfx.tap();
      openPlaylist = null;
      renderList();
    };
    $('plPlay').onclick = () => {
      sfx.play();
      playList(list, 0, { fromPlaylist: true });
    };
    $('plMix').onclick = () => {
      sfx.whoosh();
      playList(list, 0, { mix: true, fromPlaylist: true });
    };
  }
  if (!list.length) {
    if (search) showEmpty('<p>Nichts gefunden.</p>');
    else if (tab === 'favs') showEmpty('<div class="empty-art">💖</div><p>Noch keine Favoriten.<br />Tippe auf ♡ bei einem Song.</p>');
    else if (tab === 'lists') showEmpty('<p>Diese Playlist ist leer.<br />Füge Songs über ⋯ → „Zur Playlist hinzufügen“ hinzu.</p>');
    else renderNoMusic(showEmpty);
    return;
  }
  renderRows(ul, list, ctx);
}

const countLabel = (n) => `${n} ${n === 1 ? 'Song' : 'Songs'}`;

function renderRows(ul, list, ctx, theme = null) {
  list.slice(0, listLimit).forEach((s, i) => ul.appendChild(songRow(s, i, list, ctx, theme)));
  if (list.length > listLimit) {
    const li = document.createElement('li');
    li.className = 'more';
    li.textContent = `Weitere ${list.length - listLimit} anzeigen`;
    li.onclick = () => {
      listLimit += 300;
      renderList();
    };
    ul.appendChild(li);
  }
}

function renderNoMusic(showEmpty) {
  if (isNative && !permissionGranted) {
    showEmpty(`<div class="empty-art">🎵</div><p>Erlaube den Zugriff auf deine Musik.<br />Die App liest die Songs direkt aus deinen Ordnern – es wird nichts kopiert.</p><button class="pill primary" id="grantBtn">Musik-Zugriff erlauben</button>`);
    $('grantBtn').onclick = () => {
      sfx.tap();
      scanLibrary(true);
    };
  } else if (isNative) {
    showEmpty(`<div class="empty-art">📁</div><p>In den gewählten Ordnern ist keine Musik.<br />Wähle unter „Ordner“ aus, welche Ordner zur Bibliothek gehören.</p><button class="pill primary" id="toFolders">Ordner wählen</button>`);
    $('toFolders').onclick = () => {
      tab = 'folders';
      renderList();
    };
  } else {
    showEmpty(`<div class="empty-art">🏝️</div><p>Noch keine Musik hier (Browser-Modus).<br />Füge Dateien oder einen ganzen Ordner hinzu.</p>`);
    tab = 'folders';
  }
}

function renderFolders(ul, head, showEmpty) {
  if (!isNative) {
    head.innerHTML = `<div class="lib-head-row"><span class="grow">Musik hinzufügen</span>
      <label class="pill primary">📁 Ordner<input id="dirInput" type="file" webkitdirectory multiple hidden /></label>
      <label class="pill">＋ Dateien<input id="fileInput" type="file" accept="audio/*" multiple hidden /></label></div>`;
    $('dirInput').onchange = (e) => importWeb(e.target);
    $('fileInput').onchange = (e) => importWeb(e.target);
  } else {
    head.innerHTML = `<div class="lib-head-row"><span class="grow">Haken = gehört zur Bibliothek</span><button class="pill" id="rescanBtn">🔄 Neu einlesen</button></div>`;
    $('rescanBtn').onclick = () => {
      sfx.tap();
      scanLibrary(true);
    };
  }
  if (excluded.size) {
    const hidden = allSongs.filter((s) => excluded.has(s.id));
    const li = document.createElement('li');
    li.innerHTML = `<span class="num">🚫</span><div class="meta"><div class="t">Ausgeblendete Songs</div><div class="a">${countLabel(hidden.length)} – tippen zum Verwalten</div></div>`;
    li.onclick = () => {
      sfx.tap();
      hiddenSheet();
    };
    ul.appendChild(li);
  }
  const visible = allSongs.filter((s) => !excluded.has(s.id));
  const tree = folderTree(visible);
  if (!tree.length) {
    if (isNative && !permissionGranted) return renderNoMusic(showEmpty);
    return showEmpty('<p>Keine Musik-Ordner gefunden.</p>');
  }
  for (const f of tree) {
    const included = !isNative || folderOn(f.path, folders);
    const li = document.createElement('li');
    li.className = `folder${included ? '' : ' off'}`;
    li.style.setProperty('--depth', f.depth);
    li.innerHTML = `${isNative ? `<input type="checkbox" class="check" ${included ? 'checked' : ''} />` : ''}
      <div class="meta"><div class="t"></div><div class="a">${countLabel(f.count)}</div></div>
      <button class="icon" data-act="mix" aria-label="Zufallsmix">🔀</button>
      <button class="icon" data-act="play" aria-label="Ordner abspielen">▶</button>`;
    li.querySelector('.t').textContent = f.name;
    const songsIn = () => visible.filter((s) => (s.folder || '').toLowerCase().startsWith(f.path.toLowerCase()));
    li.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'play' || act === 'mix') {
        sfx.play();
        return playList(songsIn(), 0, { mix: act === 'mix' });
      }
      if (!isNative) return;
      const cb = li.querySelector('.check');
      if (e.target !== cb) cb.checked = !cb.checked;
      setFolder(f.path, cb.checked);
    });
    ul.appendChild(li);
  }
}

function hiddenSheet() {
  const hidden = allSongs.filter((s) => excluded.has(s.id));
  sheet(`<h3>🚫 Ausgeblendete Songs</h3><p>Tippe einen Song an, um ihn wieder anzuzeigen.</p><div class="sheet-list" id="hiddenList"></div>`, [{ label: 'Fertig' }]);
  const box = $('hiddenList');
  for (const s of hidden) {
    const b = document.createElement('button');
    b.textContent = `↩️ ${s.title}${s.artist ? ' – ' + s.artist : ''}`;
    b.onclick = async () => {
      b.remove();
      await setExcluded(s, false);
      if (!excluded.size) closeSheet();
    };
    box.appendChild(b);
  }
}

async function setFolder(path, on) {
  folders = setFolderRule(folders, path, on);
  on ? sfx.on() : sfx.off();
  await kvSet('folderRules', folders);
  renderList();
  scheduleMoodRefresh();
}

async function importWeb(input) {
  const files = input.files;
  if (!files?.length) return;
  sfx.on();
  const added = await importFiles(files, (i, n) => toast(`Importiere ${i}/${n} …`, 4000));
  input.value = '';
  allSongs = await loadAllSongs();
  tab = 'songs';
  renderList();
  toast(added.length ? `🎶 ${added.length} Songs hinzugefügt` : 'Keine Audiodateien gefunden');
}

document.querySelectorAll('.tab').forEach((t) =>
  t.addEventListener('click', () => {
    sfx.tap();
    tab = t.dataset.tab;
    if (tab !== 'lists') {
      openPlaylist = null;
      openMood = null;
    }
    listLimit = 200;
    saveSettings();
    renderList();
  }),
);
$('search').addEventListener('input', () => {
  search = $('search').value.trim();
  listLimit = 200;
  renderList();
});
$('mixBtn').addEventListener('click', () => {
  sfx.whoosh();
  const inside = tab === 'lists' && (openPlaylist || openMood);
  const list = tab === 'folders' || (tab === 'lists' && !inside) ? librarySongs() : currentList();
  playList(list, 0, { mix: true, theme: inside ? openMood : null, fromPlaylist: !!(inside && openPlaylist) });
  if (list.length) toast(`🎲 Zufallsmix: ${countLabel(list.length)}`);
});

// ------------------------------------------------------------------ Musik einlesen (Android)
let permissionGranted = !isNative;
async function scanLibrary(ask) {
  if (!isNative) return;
  if (!ask && !(await hasLibraryPermission())) {
    permissionGranted = false;
    renderList();
    return;
  }
  try {
    allSongs = await loadAllSongs({ rescan: true });
    permissionGranted = true;
  } catch (e) {
    permissionGranted = false;
    renderList();
    if (ask) toast('Ohne Musik-Zugriff kann die App keine Songs finden.');
    return;
  }
  if (!Object.keys(folders).length) {
    for (const p of defaultFolders(allSongs)) folders[p] = true;
    if (Object.keys(folders).length) await kvSet('folderRules', folders);
    else if (allSongs.length) {
      tab = 'folders';
      toast('Kein „Music“-Ordner gefunden – bitte Ordner auswählen');
    }
  }
  renderList();
}

// ------------------------------------------------------------------ Transport
$('playBtn').addEventListener('click', () => togglePlay());
$('immersivePlay').addEventListener('click', (e) => {
  e.stopPropagation();
  togglePlay();
});
function togglePlay() {
  if (!player.current) {
    const list = librarySongs();
    if (list.length) {
      sfx.play();
      return playList(list, 0, { mix: shuffle });
    }
    sfx.error();
    return toast('Wähle zuerst Musik aus 🎵');
  }
  player.paused ? sfx.play() : sfx.pause();
  player.ensureContext();
  player.toggle();
}
$('nextBtn').addEventListener('click', () => {
  if (player.next()) return sfx.tap();
  sfx.error();
  toast('Das war der letzte Song');
});
$('prevBtn').addEventListener('click', () => {
  sfx.tap();
  player.prev();
});
function syncModeButtons() {
  $('shuffleBtn').classList.toggle('on', shuffle);
  $('repeatBtn').classList.toggle('on', repeat !== 'off');
  $('repeatBtn').classList.toggle('one', repeat === 'one');
}
$('shuffleBtn').addEventListener('click', () => {
  shuffle = !shuffle;
  shuffle ? sfx.on() : sfx.off();
  toast(shuffle ? '🔀 Zufallswiedergabe an' : 'Zufallswiedergabe aus');
  applyShuffle();
  syncModeButtons();
  saveSettings();
});
$('repeatBtn').addEventListener('click', () => {
  repeat = { off: 'all', all: 'one', one: 'off' }[repeat];
  player.setRepeat(repeat);
  repeat === 'off' ? sfx.off() : sfx.on();
  toast({ off: 'Wiederholen aus', all: '🔁 Alle Songs wiederholen', one: '🔂 Diesen Song wiederholen' }[repeat]);
  syncModeButtons();
  saveSettings();
});

const seek = $('seek');
let seeking = false;
seek.addEventListener('input', () => {
  seeking = true;
  setFill(seek);
  $('tCur').textContent = fmt((seek.value / 1000) * player.duration);
});
seek.addEventListener('change', () => {
  player.seek((seek.value / 1000) * player.duration);
  seeking = false;
  sfx.tap();
});

// ------------------------------------------------------------------ Einklappbare Karten
const collapsed = settings.collapsed || { tempo: true, fx: true, settings: true };
document.querySelectorAll('.collapsible').forEach((card) => {
  const id = card.dataset.card;
  card.classList.toggle('closed', collapsed[id] !== false);
  card.querySelector('.card-head').addEventListener('click', () => {
    const closed = !card.classList.contains('closed');
    card.classList.toggle('closed', closed);
    collapsed[id] = closed;
    closed ? sfx.off() : sfx.on();
    saveSettings({ collapsed });
  });
});

// ------------------------------------------------------------------ Tempo
const tempo = $('tempo');
let lastTick = 0;
function applyTempo(v, silent = false) {
  v = Math.round(v);
  tempo.value = v;
  setFill(tempo);
  player.setTempo(v / 100);
  $('tempoSummary').textContent = `${(v / 100).toFixed(2)}×${player.vinyl ? ' 💿' : ''}`;
  if (!silent && Math.abs(v - lastTick) >= 3) {
    lastTick = v;
    sfx.tick((v - 50) / 100);
  }
}
let tempoLocked = false;
tempo.addEventListener('input', () => {
  if (tempoLocked) return applyTempo(100, true);
  let v = +tempo.value;
  if (Math.abs(v - 100) <= 2) v = 100;
  applyTempo(v);
});
tempo.addEventListener('change', () => {
  if (tempoLocked) applyTempo(100, true);
  tempoLocked = false;
  saveSettings();
});
let lastTempoTap = 0;
tempo.addEventListener('pointerdown', () => {
  const now = performance.now();
  tempoLocked = now - lastTempoTap < 320;
  if (tempoLocked) {
    applyTempo(100, true);
    sfx.on();
    toast('Tempo zurück auf 1×');
  }
  lastTempoTap = now;
});
$('slowBtn').addEventListener('click', () => {
  applyTempo(Math.max(50, +tempo.value - 5));
  saveSettings();
});
$('fastBtn').addEventListener('click', () => {
  applyTempo(Math.min(150, +tempo.value + 5));
  saveSettings();
});
$('vinylBtn').addEventListener('click', () => {
  const on = !player.vinyl;
  player.setVinyl(on);
  $('vinylBtn').setAttribute('aria-pressed', String(on));
  applyTempo(+tempo.value, true);
  on ? sfx.on() : sfx.off();
  toast(on ? '💿 Vinyl: Tonhöhe geht mit dem Tempo' : 'Tonhöhe bleibt gleich');
  saveSettings();
});

// ------------------------------------------------------------------ Effekte
const PAD_COLORS = { underwater: '#3ad3ff', echo: '#b07bff', radio: '#ffcf4a', hall: '#4fe3a0' };
function fxSummary() {
  const on = EFFECTS.filter((e) => player.active[e.id]).map((e) => e.icon);
  $('fxSummary').textContent = on.length ? on.join(' ') : 'aus';
}
function buildPads() {
  const grid = $('fxGrid');
  for (const fx of EFFECTS) {
    const b = document.createElement('button');
    b.className = 'pad';
    b.style.setProperty('--pad-color', PAD_COLORS[fx.id]);
    b.innerHTML = `<div class="fill"></div><div class="emoji">${fx.icon}</div><span>${fx.name}</span>`;
    const sync = () => {
      b.classList.toggle('on', !!player.active[fx.id]);
      b.style.setProperty('--amt', player.amounts[fx.id]);
      fxSummary();
    };
    sync();
    let startY = 0, startAmt = 0, moved = false, lastT = 0;
    b.addEventListener('pointerdown', (e) => {
      b.setPointerCapture(e.pointerId);
      startY = e.clientY;
      startAmt = player.amounts[fx.id];
      moved = false;
    });
    b.addEventListener('pointermove', (e) => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      const dy = startY - e.clientY;
      if (Math.abs(dy) > 8) moved = true;
      if (moved) {
        if (!player.active[fx.id]) player.setEffect(fx.id, true);
        player.setEffectAmount(fx.id, startAmt + dy / 120);
        sync();
        const now = performance.now();
        if (now - lastT > 70) {
          lastT = now;
          sfx.tick(player.amounts[fx.id]);
        }
      }
    });
    b.addEventListener('pointerup', () => {
      if (!moved) {
        player.ensureContext();
        const on = !player.active[fx.id];
        player.setEffect(fx.id, on);
        on ? sfx.on() : sfx.off();
      }
      sync();
      saveSettings();
    });
    grid.appendChild(b);
  }
}

// ------------------------------------------------------------------ Vollbild
async function setImmersive(on) {
  document.body.classList.toggle('immersive', on);
  try {
    if (on) await document.documentElement.requestFullscreen?.();
    else if (document.fullscreenElement) await document.exitFullscreen();
  } catch {
    /* nicht überall verfügbar */
  }
  setTimeout(resize, 150);
}
$('fullBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  sfx.whoosh();
  setImmersive(!document.body.classList.contains('immersive'));
});
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && document.body.classList.contains('immersive')) {
    document.body.classList.remove('immersive');
    setTimeout(resize, 150);
  }
});

App.addListener('backButton', () => {
  if (!$('sheet').classList.contains('hidden')) return closeSheet();
  if (document.body.classList.contains('immersive')) return setImmersive(false);
  if (tab === 'lists' && (openPlaylist || openMood)) {
    openPlaylist = null;
    openMood = null;
    return renderList();
  }
  App.minimizeApp();
}).catch(() => {});

// ------------------------------------------------------------------ Media Session (Browser)
function updateMediaSession(s) {
  if (isNative || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: s.title, artist: s.artist || '', album: 'Fishualizer' });
    navigator.mediaSession.setActionHandler('play', () => player.play());
    navigator.mediaSession.setActionHandler('pause', () => player.pause());
    navigator.mediaSession.setActionHandler('nexttrack', () => player.next());
    navigator.mediaSession.setActionHandler('previoustrack', () => player.prev());
  } catch {
    /* optional */
  }
}

// ------------------------------------------------------------------ Einstellungen
$('pipToggle').checked = settings.pip !== false;
$('pipToggle').addEventListener('change', () => {
  player.setPip($('pipToggle').checked);
  saveSettings({ pip: $('pipToggle').checked });
});
$('micToggle').checked = !!settings.mic;
$('micToggle').addEventListener('change', () => {
  saveSettings({ mic: $('micToggle').checked });
  updateMic();
  if (settings.mic) toast('🎤 Mikrofon an – sprich oder sing, wenn keine Musik läuft');
});
$('saverToggle').checked = !!settings.saver;
$('saverToggle').addEventListener('change', () => {
  saveSettings({ saver: $('saverToggle').checked });
  viz.setQuality(settings.saver ? 1 : 0);
  resetPerf();
  toast(settings.saver ? '🔋 Sparmodus: 30 Bilder/s, weniger Pixel' : 'Volle Grafik');
});
$('sfxToggle').checked = settings.sfx !== false;
setSfxEnabled(settings.sfx !== false);
$('sfxToggle').addEventListener('change', () => {
  setSfxEnabled($('sfxToggle').checked);
  saveSettings({ sfx: $('sfxToggle').checked });
});

// ------------------------------------------------------------------ Updates
$('version').textContent = `Fishualizer · Build ${BUILD_NUMBER || 'dev'}`;
async function runUpdateCheck(manual) {
  if (!updatesConfigured()) {
    if (manual) toast('Update-Quelle ist noch nicht eingerichtet');
    return;
  }
  try {
    if (manual) toast('Suche nach Updates …');
    const r = await checkForUpdate();
    if (r.status === 'available') {
      $('updateBtn').classList.add('has-update');
      $('updateBtn').textContent = 'Update verfügbar!';
      if (manual || !sessionStorage.getItem('wk-update-shown')) {
        sessionStorage.setItem('wk-update-shown', '1');
        sheet(`<h3>🚀 Neue Version: Build ${r.build}</h3><p>${escapeHtml(r.notes || 'Neue Version verfügbar.').slice(0, 600)}</p>`, [
          { label: 'Später' },
          { label: 'Laden & installieren', primary: true, onClick: () => openDownload(r.url) },
        ]);
      }
    } else if (manual) {
      toast(r.status === 'none' ? 'Noch keine Version veröffentlicht' : '✅ Du hast die neueste Version');
    }
  } catch (e) {
    if (manual) toast(`Update-Prüfung fehlgeschlagen: ${e.message}`);
  }
}
$('updateBtn').addEventListener('click', () => {
  sfx.tap();
  runUpdateCheck(true);
});

// ------------------------------------------------------------------ Render-Schleife
function resize() {
  const st = $('stage');
  const r = st.getBoundingClientRect();
  const pad = document.body.classList.contains('immersive') || document.body.classList.contains('pip') ? 0 : parseFloat(getComputedStyle(st).paddingTop) || 0;
  viz.resize(r.width, r.height - pad);
}
new ResizeObserver(resize).observe($('stage'));

// Leistung: höchstens ~60 Bilder/s zeichnen (im Sparmodus 30). Reicht die Leistung
// nicht, sinkt erst die Auflösung; hilft auch das nicht, läuft es gleichmäßig mit 30.
let last = performance.now();
let uiTick = 0;
let posTick = 0;
const perf = { acc: 0, n: 0, slow: 0, fast: 0, pace30: false };
const minInterval = () => (settings.saver || perf.pace30 ? 30 : 10);
function resetPerf() {
  Object.assign(perf, { acc: 0, n: 0, slow: 0, fast: 0, pace30: false });
}
function adaptQuality(dt) {
  perf.acc += dt;
  perf.n++;
  if (perf.acc < 2) return;
  const fps = perf.n / perf.acc;
  perf.acc = 0;
  perf.n = 0;
  const goal = settings.saver || perf.pace30 ? 30 : 60;
  if (fps < goal * 0.85) {
    perf.fast = 0;
    if (++perf.slow < 2) return;
    perf.slow = 0;
    if (viz.quality < 2) viz.setQuality(viz.quality + 1);
    else perf.pace30 = true;
  } else {
    perf.slow = 0;
    // nach 2 Minuten ohne Ruckler wieder eine Stufe schärfer probieren
    if (++perf.fast >= 60 && viz.quality > (settings.saver ? 1 : 0) && !perf.pace30) {
      viz.setQuality(viz.quality - 1);
      perf.fast = 0;
    }
  }
}

// Mikrofon nur, wenn gewünscht, nichts läuft und die App sichtbar ist
function updateMic() {
  const want = !!settings.mic && player.paused && !document.hidden;
  if (!want) {
    if (mic.active || mic.starting) mic.stop();
  } else if (!mic.active && !mic.starting) {
    mic.start().then((ok) => {
      if (ok || !mic.denied) return;
      $('micToggle').checked = false;
      saveSettings({ mic: false });
      toast('🎤 Kein Zugriff aufs Mikrofon');
    });
  }
}
document.addEventListener('visibilitychange', () => {
  updateMic();
  savePosition();
  last = performance.now();
});
function savePosition() {
  if (!player.current) return;
  try {
    localStorage.setItem('wk-pos', JSON.stringify({ id: player.current.id, t: Math.floor(player.currentTime) }));
  } catch {
    /* egal */
  }
}

function loop(now) {
  requestAnimationFrame(loop);
  if (now - last < minInterval()) return;
  const dt = (now - last) / 1000;
  last = now;
  updateMic();
  const t = player.currentTime;
  viz.frame({ dt, songTime: t, playing: !player.paused, live: mic.active ? mic.features() : player.features(), mic: mic.active });
  if (dt < 0.5) adaptQuality(dt);
  if (now - uiTick > 250) {
    uiTick = now;
    const d = player.duration;
    $('tDur').textContent = fmt(d);
    if (!seeking) {
      $('tCur').textContent = fmt(t);
      seek.value = d ? Math.round((t / d) * 1000) : 0;
      setFill(seek);
    }
    if (now - posTick > 5000) {
      posTick = now;
      savePosition();
    }
  }
}

// ------------------------------------------------------------------ Start
async function init() {
  buildPads();
  if (settings.amounts) Object.assign(player.amounts, settings.amounts);
  if (settings.active) Object.assign(player.active, settings.active);
  player.applyEffects();
  document.querySelectorAll('.pad').forEach((p, i) => {
    const id = EFFECTS[i].id;
    p.classList.toggle('on', !!player.active[id]);
    p.style.setProperty('--amt', player.amounts[id]);
  });
  fxSummary();
  if (settings.vinyl) {
    player.setVinyl(true);
    $('vinylBtn').setAttribute('aria-pressed', 'true');
  }
  applyTempo((settings.tempo ?? 1) * 100, true);
  player.setRepeat(repeat);
  player.setPip(settings.pip !== false);
  syncModeButtons();
  setFill(seek);
  if (settings.saver) viz.setQuality(1);
  resetPerf();
  resize();
  if (settings.viz === 'maze') await setVisualizer('maze', false);
  showEnv(viz.env);
  requestAnimationFrame(loop);

  favorites = new Set(await kvGet('favorites', []));
  moodOverrides = (await kvGet('moodOverrides', {})) || {};
  excluded = new Set((await kvGet('excluded', [])) || []);
  playlists = (await kvGet('playlists', [])) || [];
  folders = await kvGet('folderRules');
  if (!folders) {
    folders = {};
    for (const p of (await kvGet('folders', [])) || []) folders[p] = true; // Version 0.3
  }
  await migrateMaps().catch((e) => console.warn('Umwandlung fehlgeschlagen', e));
  features = await allFeatures().catch(() => new Map());

  if (isNative) {
    const freed = await removeLegacyCopies().catch(() => 0);
    if (freed > 0) toast(`🧹 Alte Song-Kopien gelöscht – ${(freed / 1048576).toFixed(0)} MB frei`, 4000);
    allSongs = await loadAllSongs({ rescan: false }).catch(() => []);
    libraryReady = true;
    renderList();
    await scanLibrary(false);
  } else {
    allSongs = await loadAllSongs().catch(() => []);
    libraryReady = true;
    if (!allSongs.length) tab = 'folders';
    renderList();
  }

  // Läuft im Hintergrund schon Musik? Dann Warteschlange übernehmen
  const map = byId();
  const queue = (settings.queueIds || []).map((id) => map.get(id)).filter(Boolean);
  queueSource = queue;
  let pos = {};
  try {
    pos = JSON.parse(localStorage.getItem('wk-pos') || '{}');
  } catch {
    /* egal */
  }
  if (queue.length) await player.adoptQueue(queue, settings.last, pos.id === settings.last ? pos.t : 0);
  refreshMoods();
  backgroundAnalysis();
  if (BUILD_NUMBER > 0) setTimeout(() => runUpdateCheck(false), 2500);
}
init();
