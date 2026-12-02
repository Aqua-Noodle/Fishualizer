# Wellenklang 🌊🎵

Musik-Player für Android mit einem verspielten Low-Poly-/Pixelart-Visualizer:
Eine Jetski-Fahrerin fährt über ein Meer, das sich zur Musik bewegt.

## Was drin ist (Version 0.1)

- **Player**: eigene Musikdateien (MP3, M4A/AAC, OGG, WAV, FLAC) importieren, Liste, Zufall, Wiederholen
- **Jetski-Visualizer**
  - Jeder Song wird einmal analysiert → daraus entsteht eine Strecke:
    starke Beats = Rampen (Absprung genau auf dem Beat), mittlere Beats = Bojen-Tore,
    Lautstärke = Tempo und Wellenhöhe, Drops = Delfine, Feuerwerk, Blitze
  - 6 Tageszeiten/Stimmungen (Morgengrauen, Mittagssonne, Sonnenuntergang, Sternennacht,
    selten: Gewitter und Polarlicht), pro Song zufällig, per Tipp auf den Chip neu würfeln
  - bewusst niedrige Auflösung (240 Pixel hoch) für den Handheld-Look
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

Testseiten: `/tools/scene.html?mood=night&t=8` (Szene mit Test-Song), `/tools/sprites.html` (alle Sprites).

## Aufbau

| Ordner | Inhalt |
|---|---|
| `src/audio/engine.js` | Wiedergabe, Tempo, Effektkette, Live-Analyse |
| `src/audio/trackmap.js` | Song-Analyse (Beats, Energie, Drops) → Strecke |
| `src/viz/` | Visualizer: Himmel, Wasser, Kulisse, Partikel, Stimmungen, Sprites |
| `src/library.js` | Musikbibliothek in IndexedDB |
| `src/ui/` | UI-Klänge, Vibration, Updater |
| `android/` | Capacitor-Android-Projekt |
