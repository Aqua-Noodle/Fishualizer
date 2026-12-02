import { AudioEngine, EFFECTS } from './audio/engine.js';
import { analyzeTrack } from './audio/trackmap.js';
import { JetskiVisualizer } from './viz/jetskiScene.js';
import { hashString } from './viz/rng.js';
import { addFiles, listSongs, removeSong, getMap, putMap } from './library.js';
import { sfx } from './ui/sfx.js';
import { checkForUpdate, openDownload, updatesConfigured } from './ui/updater.js';
import { BUILD_NUMBER } from './config.js';
import { App } from '@capacitor/app';

const $ = (id) => document.getElementById(id);
const engine = new AudioEngine();
const viz = new JetskiVisualizer($('viz'));

const settings = loadSettings();
let songs = [];
let current = -1;
let shuffle = settings.shuffle ?? false;
let repeat = settings.repeat ?? false;
let analyzingId = null;

function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem('wk-settings') || '{}');
  } catch {
    return {};
  }
}
function saveSettings() {
  try {
    localStorage.setItem(
      'wk-settings',
      JSON.stringify({ tempo: engine.tempo, vinyl: engine.vinyl, amounts: engine.amounts, active: engine.active, shuffle, repeat, last: songs[current]?.id }),
    );
  } catch {
    /* egal */
  }
}

// ------------------------------------------------------------------ Hilfen
const fmt = (s) => {
  if (!Number.isFinite(s)) s = 0;
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

function toast(msg, ms = 2200) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), ms);
}

function sheet(html, actions) {
  $('sheetBody').innerHTML = html;
  const box = $('sheetActions');
  box.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.textContent = a.label;
    if (a.primary) b.className = 'primary';
    b.onclick = () => {
      sfx.tap();
      $('sheet').classList.add('hidden');
      a.onClick?.();
    };
    box.appendChild(b);
  }
  $('sheet').classList.remove('hidden');
}
$('sheet').addEventListener('click', (e) => {
  if (e.target.id === 'sheet') $('sheet').classList.add('hidden');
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

// ------------------------------------------------------------------ Stimmung
function showMood(m) {
  $('moodIcon').textContent = m.icon;
  $('moodName').textContent = m.name;
  document.documentElement.style.setProperty('--accent', m.ui.accent);
  document.documentElement.style.setProperty('--accent-2', m.ui.accent2);
  document.querySelector('meta[name=theme-color]').setAttribute('content', m.sky.top);
}
$('moodChip').addEventListener('click', () => {
  sfx.whoosh();
  flash();
  const m = viz.rerollMood();
  showMood(m);
  if (m.rare) toast(`✨ Selten: ${m.name}!`);
});

// ------------------------------------------------------------------ Songs
function songSeed(s) {
  return hashString(`${s.title}|${s.artist}|${s.size}`);
}

async function playIndex(i, autoplay = true) {
  if (!songs.length) return;
  current = (i + songs.length) % songs.length;
  const s = songs[current];
  $('title').textContent = s.title;
  $('artist').textContent = s.artist || s.fileName || '';
  renderList();
  flash();
  viz.setSong({ seed: songSeed(s), map: null });
  showMood(viz.mood);
  await engine.load(s.blob, autoplay);
  updateMediaSession(s);
  saveSettings();
  prepareCourse(s);
}

async function prepareCourse(s) {
  let map = await getMap(s.id).catch(() => null);
  if (!map) {
    analyzingId = s.id;
    $('trackBadge').classList.remove('hidden');
    try {
      const buf = await s.blob.arrayBuffer();
      map = await analyzeTrack(buf);
      await putMap(s.id, map).catch(() => {});
    } catch (e) {
      console.warn('Analyse fehlgeschlagen', e);
      map = null;
    }
    if (analyzingId === s.id) $('trackBadge').classList.add('hidden');
  }
  if (songs[current]?.id === s.id && map) {
    viz.setCourse(map);
    if (analyzingId === s.id) toast('🌊 Strecke fertig – Rampen kommen im Takt!');
  }
  if (analyzingId === s.id) analyzingId = null;
}

function next(auto = false) {
  if (!songs.length) return;
  if (auto && repeat) return playIndex(current);
  if (shuffle && songs.length > 1) {
    let n;
    do n = Math.floor(Math.random() * songs.length);
    while (n === current);
    return playIndex(n);
  }
  if (auto && current === songs.length - 1) {
    // Ende der Liste: anhalten
    return;
  }
  playIndex(current + 1);
}

function prev() {
  if (engine.currentTime > 3) engine.seek(0);
  else playIndex(current - 1);
}

engine.addEventListener('ended', () => next(true));
engine.addEventListener('play', () => {
  document.body.classList.add('playing');
  document.body.classList.remove('paused');
});
engine.addEventListener('pause', () => {
  document.body.classList.remove('playing');
  document.body.classList.add('paused');
});
engine.addEventListener('error', () => {
  if (current >= 0) toast('⚠️ Diese Datei kann nicht abgespielt werden.');
});

// ------------------------------------------------------------------ Liste
function renderList() {
  const ul = $('songList');
  ul.innerHTML = '';
  $('emptyLib').classList.toggle('hidden', songs.length > 0);
  $('libCount').textContent = songs.length ? `(${songs.length})` : '';
  songs.forEach((s, i) => {
    const li = document.createElement('li');
    if (i === current) li.className = 'current';
    li.innerHTML = `<span class="num">${i + 1}</span><span class="bars"><i></i><i></i><i></i></span>
      <div class="meta"><div class="t"></div><div class="a"></div></div>
      <button class="del" aria-label="Entfernen">✕</button>`;
    li.querySelector('.t').textContent = s.title;
    li.querySelector('.a').textContent = s.artist || '';
    li.addEventListener('click', (e) => {
      if (e.target.closest('.del')) return;
      sfx.play();
      playIndex(i);
    });
    li.querySelector('.del').addEventListener('click', () => {
      sfx.tap();
      sheet(`<h3>Song entfernen?</h3><p>„${escapeHtml(s.title)}“ wird aus der App gelöscht. Die Datei auf deinem Handy bleibt erhalten.</p>`, [
        { label: 'Abbrechen' },
        {
          label: 'Entfernen',
          primary: true,
          onClick: async () => {
            const wasCurrent = i === current;
            await removeSong(s.id);
            songs.splice(i, 1);
            if (wasCurrent) {
              engine.pause();
              current = -1;
              $('title').textContent = 'Noch kein Song';
              $('artist').textContent = 'Wähle einen Song aus der Liste';
            } else if (i < current) current--;
            renderList();
          },
        },
      ]);
    });
    ul.appendChild(li);
  });
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

$('fileInput').addEventListener('change', async (e) => {
  const files = e.target.files;
  if (!files?.length) return;
  sfx.on();
  const added = await addFiles(files, (i, n) => toast(`Importiere ${i}/${n} …`, 4000));
  e.target.value = '';
  songs = await listSongs();
  renderList();
  toast(added.length ? `🎶 ${added.length} Song${added.length > 1 ? 's' : ''} hinzugefügt` : 'Keine Audiodateien gefunden');
  if (current < 0 && added.length) playIndex(songs.findIndex((s) => s.id === added[0].id));
});

// ------------------------------------------------------------------ Transport
$('playBtn').addEventListener('click', () => {
  if (current < 0) {
    if (songs.length) {
      sfx.play();
      return playIndex(0);
    }
    sfx.error();
    return toast('Füge zuerst Musik hinzu 🎵');
  }
  if (engine.paused) sfx.play();
  else sfx.pause();
  engine.toggle();
});
$('nextBtn').addEventListener('click', () => {
  sfx.tap();
  next();
});
$('prevBtn').addEventListener('click', () => {
  sfx.tap();
  prev();
});
function syncModeButtons() {
  $('shuffleBtn').classList.toggle('on', shuffle);
  $('repeatBtn').classList.toggle('on', repeat);
}
$('shuffleBtn').addEventListener('click', () => {
  shuffle = !shuffle;
  shuffle ? sfx.on() : sfx.off();
  toast(shuffle ? '🔀 Zufallswiedergabe an' : 'Zufallswiedergabe aus');
  syncModeButtons();
  saveSettings();
});
$('repeatBtn').addEventListener('click', () => {
  repeat = !repeat;
  repeat ? sfx.on() : sfx.off();
  toast(repeat ? '🔁 Song wiederholen an' : 'Wiederholen aus');
  syncModeButtons();
  saveSettings();
});

const seek = $('seek');
let seeking = false;
seek.addEventListener('input', () => {
  seeking = true;
  setFill(seek);
  $('tCur').textContent = fmt((seek.value / 1000) * engine.duration);
});
seek.addEventListener('change', () => {
  engine.seek((seek.value / 1000) * engine.duration);
  seeking = false;
  sfx.tap();
});

// ------------------------------------------------------------------ Tempo
const tempo = $('tempo');
let lastTick = 0;
function applyTempo(v, silent = false) {
  v = Math.round(v);
  tempo.value = v;
  setFill(tempo);
  engine.setTempo(v / 100);
  $('tempoVal').textContent = `${(v / 100).toFixed(2)}×`;
  if (!silent && Math.abs(v - lastTick) >= 3) {
    lastTick = v;
    sfx.tick((v - 50) / 100);
  }
}
tempo.addEventListener('input', () => {
  let v = +tempo.value;
  if (Math.abs(v - 100) <= 2) v = 100; // sanft auf 1× einrasten
  applyTempo(v);
});
tempo.addEventListener('change', saveSettings);
let lastTempoTap = 0;
tempo.addEventListener('pointerdown', () => {
  const now = performance.now();
  if (now - lastTempoTap < 320) {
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
  const on = !engine.vinyl;
  engine.setVinyl(on);
  $('vinylBtn').setAttribute('aria-pressed', String(on));
  on ? sfx.on() : sfx.off();
  toast(on ? '💿 Vinyl: Tonhöhe geht mit dem Tempo' : 'Tonhöhe bleibt gleich');
  saveSettings();
});

// ------------------------------------------------------------------ Effekte
const PAD_COLORS = { underwater: '#3ad3ff', echo: '#b07bff', radio: '#ffcf4a', hall: '#4fe3a0' };
function buildPads() {
  const grid = $('fxGrid');
  for (const fx of EFFECTS) {
    const b = document.createElement('button');
    b.className = 'pad';
    b.style.setProperty('--pad-color', PAD_COLORS[fx.id]);
    b.innerHTML = `<div class="fill"></div><div class="emoji">${fx.icon}</div><span>${fx.name}</span>`;
    const sync = () => {
      b.classList.toggle('on', engine.active[fx.id]);
      b.style.setProperty('--amt', engine.amounts[fx.id]);
    };
    sync();
    let startY = 0, startAmt = 0, moved = false, lastT = 0;
    b.addEventListener('pointerdown', (e) => {
      b.setPointerCapture(e.pointerId);
      startY = e.clientY;
      startAmt = engine.amounts[fx.id];
      moved = false;
    });
    b.addEventListener('pointermove', (e) => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      const dy = startY - e.clientY;
      if (Math.abs(dy) > 8) moved = true;
      if (moved) {
        if (!engine.active[fx.id]) engine.setEffect(fx.id, true);
        engine.setEffectAmount(fx.id, startAmt + dy / 120);
        sync();
        const now = performance.now();
        if (now - lastT > 70) {
          lastT = now;
          sfx.tick(engine.amounts[fx.id]);
        }
      }
    });
    b.addEventListener('pointerup', () => {
      if (!moved) {
        engine.ensureContext();
        const on = !engine.active[fx.id];
        engine.setEffect(fx.id, on);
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
    if (on) {
      await document.documentElement.requestFullscreen?.();
      await screen.orientation?.lock?.('landscape');
    } else {
      screen.orientation?.unlock?.();
      if (document.fullscreenElement) await document.exitFullscreen();
    }
  } catch {
    /* nicht überall verfügbar */
  }
  setTimeout(resize, 120);
}
$('fullBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  sfx.whoosh();
  setImmersive(!document.body.classList.contains('immersive'));
});
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && document.body.classList.contains('immersive')) {
    document.body.classList.remove('immersive');
    setTimeout(resize, 120);
  }
});
// Im Vollbild: Tippen auf die Szene = Play/Pause
$('stage').addEventListener('click', (e) => {
  if (!document.body.classList.contains('immersive') || e.target.closest('button')) return;
  if (current >= 0) {
    engine.paused ? sfx.play() : sfx.pause();
    engine.toggle();
  }
});

App.addListener('backButton', () => {
  if (document.body.classList.contains('immersive')) return setImmersive(false);
  if (!$('sheet').classList.contains('hidden')) return $('sheet').classList.add('hidden');
  App.minimizeApp();
}).catch(() => {});

// ------------------------------------------------------------------ Media Session
function updateMediaSession(s) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: s.title, artist: s.artist || '', album: 'Wellenklang' });
    navigator.mediaSession.setActionHandler('play', () => engine.play());
    navigator.mediaSession.setActionHandler('pause', () => engine.pause());
    navigator.mediaSession.setActionHandler('nexttrack', () => next());
    navigator.mediaSession.setActionHandler('previoustrack', () => prev());
  } catch {
    /* optional */
  }
}

// ------------------------------------------------------------------ Updates
$('version').textContent = `Wellenklang · Build ${BUILD_NUMBER || 'dev'}`;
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
  const r = $('stage').getBoundingClientRect();
  viz.resize(r.width, r.height - (document.body.classList.contains('immersive') ? 0 : parseFloat(getComputedStyle($('stage')).paddingTop) || 0));
}
new ResizeObserver(resize).observe($('stage'));

let last = performance.now();
let uiTick = 0;
function loop(now) {
  const dt = (now - last) / 1000;
  last = now;
  viz.frame({ dt, songTime: engine.currentTime, playing: !engine.paused, live: engine.features() });
  if (now - uiTick > 250) {
    uiTick = now;
    const d = engine.duration;
    $('tDur').textContent = fmt(d);
    if (!seeking) {
      $('tCur').textContent = fmt(engine.currentTime);
      seek.value = d ? Math.round((engine.currentTime / d) * 1000) : 0;
      setFill(seek);
    }
  }
  requestAnimationFrame(loop);
}

// ------------------------------------------------------------------ Start
async function init() {
  buildPads();
  if (settings.amounts) Object.assign(engine.amounts, settings.amounts);
  if (settings.active) Object.assign(engine.active, settings.active);
  document.querySelectorAll('.pad').forEach((p, i) => {
    const id = EFFECTS[i].id;
    p.classList.toggle('on', engine.active[id]);
    p.style.setProperty('--amt', engine.amounts[id]);
  });
  applyTempo((settings.tempo ?? 1) * 100, true);
  if (settings.vinyl) {
    engine.setVinyl(true);
    $('vinylBtn').setAttribute('aria-pressed', 'true');
  }
  syncModeButtons();
  setFill(seek);
  showMood(viz.mood);
  document.body.classList.add('paused');
  resize();
  requestAnimationFrame(loop);

  try {
    songs = await listSongs();
  } catch (e) {
    console.warn(e);
    songs = [];
  }
  renderList();
  const lastIdx = songs.findIndex((s) => s.id === settings.last);
  if (lastIdx >= 0) playIndex(lastIdx, false);
  setTimeout(() => runUpdateCheck(false), 2500);
}
init();
