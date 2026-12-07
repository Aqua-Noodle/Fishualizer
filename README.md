# Wellenklang 🌊🎵

Musik-Player für Android mit einem verspielten Low-Poly-/Pixelart-Visualizer:
Eine Jetski-Fahrerin fährt über ein Meer, das sich zur Musik bewegt.

## Was drin ist (Version 0.3)

- **Player**: liest Musik direkt aus den Ordnern des Handys (Standard: „Music“/„Musik“, weitere wählbar) –
  es wird nichts kopiert. Favoriten, Playlists, Ordner abspielen, Suche, Zufallsmix
- **Hintergrund**: nativer Player (Media3/ExoPlayer) – Musik läuft bei gesperrtem Bildschirm weiter,
  Steuerung in Benachrichtigung/Sperrbildschirm/Kopfhörer, Szenen-Standbild als Cover,
  Mini-Fenster (Bild-im-Bild) beim Verlassen der App
- **Jetski-Visualizer**
  - Strecke pro Song immer gleich: starke Beats werden zu Brechern; der Jetski hebt per Physik
    an den Kämmen ab – je höher die Welle, desto höher der Sprung
  - Umgebung bei jedem Abspielen neu: Tageszeit (Morgen, Mittag, Abend, Nacht) ×
    Wetter (klar, Wolken, Nebel, Regen, Gewitter, Schnee, Polarlicht)
  - Tippen = Stunts (Salto, Drehung, Jubeln, Stehen)
- **Stimmungen** (Playlists-Tab): Die ganze Bibliothek wird im Hintergrund analysiert (Tempo,
  Takt-Regelmäßigkeit, Lautheit, Dynamik, Dur/Moll, Klangfarbe, Drops – ohne KI). Kategorien:
  Morgen, Mittag, Abend, Nacht (aktuelle Tageszeit zuerst) sowie Energiegeladen, Tanzen, Romantisch,
  Traurig, Chillig, Episch, Verträumt, Wild, Gemütlich. Ein Song gehört zu allen Kategorien über der
  Schwelle, sonst zu den zwei besten. Korrigierbar über ⋯ → „Stimmungen bearbeiten“.
  Aus einer Stimmung gespielt gibt es ein festes Thema, sonst ist die Umgebung zufällig
- **Visualizer-Wellen**: gestapelte Wellen (Dünung/Mitten/Kräusel) plus Spektrogramm-Gelände –
  das Wasser zeigt die Frequenzbänder des Songs, auch schon die kommenden Takte
- **Labyrinth-Visualizer**: Labyrinth pro Song, jeder Schritt auf einem Beat, Ziel zum Songende.
  Ego-Perspektive (mit Minikarte, Wischen an Kreuzungen = mitspielen) oder Draufsicht
- **Tempo** 0,5× bis 1,5× – normal ohne Tonhöhenänderung, mit „Vinyl“ geht die Tonhöhe mit
- **Effekte**: Unterwasser, Echo, Radio, Halle (tippen = an/aus, ziehen = Stärke)
- **Update-Knopf**: lädt die neueste APK aus den GitHub-Releases

Alle Figuren und Grafiken sind eigene Entwürfe und werden im Code erzeugt
(`src/viz/pixelart.js` für Sprites, `src/viz/scenery.js` für Low-Poly-Modelle).

## Wie Updates entstehen

Jeder Push auf `main` startet GitHub Actions (`.github/workflows/android.yml`):
Web-App bauen → Android-APK bauen → als Release `build-N` veröffentlichen.
Die App vergleicht ihre Build-Nummer mit dem neuesten Release.

## Entwickeln

```bash
npm install
npm run dev        # Vorschau im Browser
```

Testseiten: `/tools/viz.html?viz=jetski&time=night&weather=snow&t=8` bzw. `viz=maze&view=top` (Szenen mit Test-Song), `/tools/sprites.html` (alle Sprites).

## Aufbau

| Ordner | Inhalt |
|---|---|
| `src/audio/backend.js` | Wiedergabe-Schnittstelle (nativ auf Android, Web-Audio im Browser) |
| `src/audio/engine.js` | Web-Audio-Engine für den Browser |
| `android/app/src/main/java/…` | nativer Player, Effekte, Musik-Ordner, Bild-im-Bild |
| `src/audio/trackmap.js` | Song-Analyse (Beats, Energie, Drops) → Strecke |
| `src/viz/` | Visualizer: Jetski, Labyrinth (`maze/`), Himmel, Wasser, Umgebung, Sprites |
| `src/library.js` | Musikbibliothek in IndexedDB |
| `src/ui/` | UI-Klänge, Vibration, Updater |
| `android/` | Capacitor-Android-Projekt |
