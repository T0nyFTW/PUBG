# PUBG Zone & Rotation Analysis Studio

A zero-build, browser-based esports analytics suite for **PUBG: Battlegrounds** featuring **Telemetry Match Replay**, an **Empirical Safe Zone Predictor** backed by real tournament matches, a **Terrain-Aware Mortar Ballistics Calculator**, and a **Progressive `8×8` Tiled 8K Map Engine**.

---

## Project Summary

**PUBG Zone & Rotation Analysis Studio** runs directly in any modern desktop/mobile browser from static HTML/CSS/JavaScript without a bundler or backend server. It fetches live matches, player histories, and competitive tournament telemetry from the official **PUBG Developer API**, persists curated zone and elevation datasets locally in **IndexedDB**, and renders interactive `8K` maps and tactical overlays at 60 FPS on HTML5 Canvas.

### Key Capabilities

| Workspace / System | Summary & Functions |
| :--- | :--- |
| **Match Replay & Rotations** (`Matches` / `Teams` / `Layers`) | Replays full matches over official 2D terrain with flight paths, Phase 1–8 White/Blue circles, airstrike/care-package drops (`airdrops`), kill feed events, squad rotation trails (`All`, `Top 4`, `Top 8`), timeline scrubbing (`0.25x`–`30x`), phase jumping, and instant PNG/CSV exports. Includes a deterministic Demo Scrim generator (`loadDemoMatch`) on startup. |
| **Real-Data Zone Predictor** (`Predict`) | Strictly prohibits synthetic hallucination when no real matches are selected. Computes empirical P2–P8 circle drift probabilities and shift regimes using proximity-weighted vector matching (`runZonePrediction`) over Admin-curated real matches stored in `IndexedDB` (`zone_history_db`), plus P1 placement (`Esports`, `Ranked`, `Public` radii) and multi-branch probability overlays. |
| **Tournament Auto-Sync & DB** (`Admin Panel`) | Gated behind Admin authentication (`Ctrl+Shift+A`, hashed PIN in `localStorage`). Automatically syncs 2026+ competitive tournaments (`syncTournamentMatchesToDB`) with balanced round-robin per-map sampling (`state.sync.balanced`), rate-limit throttling (`pubgApiFetchRateSafe`), manual UUID bulk import (`importMatchesByUuidList`), batch telemetry `.json` ingestion, cross-map equalization (`equalizeSelectedAcrossMaps`), and portable model JSON export/import. Loaded real matches in Admin mode are auto-saved (`autoRecordAdminMatches`). |
| **Mortar Ballistics & Drill Lab** (`Mortar`) | Calculates azimuth (`getCompassBearing`), ground distance (`121m–700m` effective envelope), estimated shell flight time (`3.2s–6.7s`), `±5m` dispersion indicator, and elevation-compensated dial distance (`elevAdjust = round(Δh * 0.75)`). Includes live cursor elevation readout, a manual 100m grid calculator, and a hidden-range grid-counting estimation drill (`startMortarDrill`, `checkMortarDrill`). |
| **Automatic Telemetry Elevation (`Z`)** | Since `pubg/api-assets` does not ship terrain heightmaps, `collectGroundElevationSample` extracts ground elevation `z / 100` (m) from landing, care-package, combat, and grounded movement telemetry (filtering airborne `TransportAircraft`/`Parachute`, warmup, and spikes) into a `160×160` per-map sparse grid (`elevation_db`). `lookupTelemetryElevation` applies local inverse-distance weighting (IDW) for Mortar `Z`, Target `Z`, and an optional colorized `Elev Map` canvas overlay. |
| **Accelerated 8K Map Loader** | Displays the `~1.1–1.6 MB` HD texture immediately while loading 8K (`8192×8192`) maps from `media.githubusercontent.com` with live chunk progress (`MB`, `%`, `MB/s`) and abort-on-switch (`AbortController`). Slices downloaded 8K PNGs asynchronously into `64` (`8×8`, `1024×1024`) **WebP** tiles in IndexedDB (`8K ⚡`), decodes zoomed viewport tiles radially outward first (`prioritizeTilesForViewport`), renders a `2048×2048` mipmap when zoomed out, crops visible regions when zoomed in, and supports self-hosted `assets/tiles/<MapBase>/` HTTP tile streaming. |

---

## Architecture Overview

```mermaid
flowchart LR
    API["PUBG Developer API & Telemetry JSON"] --> ApiClient["pubg-api.js (Parser & Z Harvester)"]
    MapCDN["pubg/api-assets (HD & 8K LFS / HTTP Tiles)"] --> MapLoader["map-assets.js (8x8 Pyramid & IDB Cache)"]
    ApiClient --> Replay["ui-replay.js (Scrim Replay UI)"]
    ApiClient --> IDB[("IndexedDB (zone_history_db, elevation_db, 8K Tiles)")]
    IDB --> Predictor["prediction.js (Empirical Drift & Auto-Sync)"]
    IDB --> Mortar["mortar.js (IDW Z Lookup & Ballistics)"]
    IDB --> MapLoader
    Replay --> Renderer["canvas-renderer.js (Mipmap / Cropped Canvas Engine)"]
    Predictor --> Renderer
    Mortar --> Renderer
    MapLoader --> Renderer
```

---

## Project Structure & Module Reference

```text
PUBG/
├── index.html                              # Root entry redirect (GitHub Pages / HTTP server support)
├── Pubg_zone_rotation_analysis_studio.html # Main studio SPA markup & modal templates
├── css/
│   └── styles.css                          # Dark theme base styles, custom range sliders, scrollbars
├── js/
│   ├── tailwind-config.js                  # Tailwind CDN theme palette & font tokens
│   ├── config.js                           # Map coordinate scales (PUBG_MAPS), colors, shrink ratios & global state
│   ├── utils.js                            # Admin PIN modal/hash, API key UI, grid/compass math, toast/loading helpers
│   ├── map-assets.js                       # 8x8 WebP tile slicer/cache, viewport-first queue, 2K mipmap, HD/8K loaders
│   ├── pubg-api.js                         # Official API client, match/tournament fetchers & telemetry/Z extractor
│   ├── ui-replay.js                        # Demo match builder, tab switching, team/phase panels & match application
│   ├── prediction.js                       # IndexedDB engine, tournament auto-sync, DB curation & zone predictor
│   ├── mortar.js                           # Mortar/Target pin math, IDW telemetry Z lookup, grid calc & range drill
│   └── canvas-renderer.js                  # Pan/zoom camera, cropped/tiled map renderer, overlays, PNG/CSV exports
├── .gitignore
├── LICENSE
└── README.md
```

### Core Functions by Module

- **[js/config.js](js/config.js)**: Holds `STORAGE_KEYS`, `ASSET_BASE_LOW` / `ASSET_BASE_HIGH`, `PUBG_MAPS`, `TEAM_COLORS`, `PHASE_SHRINK_RATIOS`, and `state` (`match`, `camera`, `zoneHistoryDB`, `elevationDB`, `prediction`, `sync`, `mortar`).
- **[js/utils.js](js/utils.js)**: `syncAdminUI()`, `hashPasscode()`, `submitAdminLogin()`, `initSavedPreferences()`, `saveApiKeyFromInput()`, `onShardChange()`, `getGridSquare()`, `getCompassBearing()`, `getActiveMapKey()`, `showToast()`, `setLoading()`.
- **[js/map-assets.js](js/map-assets.js)**: `loadMapAsset()`, `loadLowResMapNow()`, `loadHighResMapAccelerated()`, `sliceAndCache8kTilesInBackground()`, `prioritizeTilesForViewport()`, `pickNextTileIndices()`, `pumpTileQueue()`, `releaseInactiveHighResMaps()`, `attachMipmap2K()`, `setMapQuality()`, `changeActiveMap()`, `handleCustomMapUpload()`.
- **[js/pubg-api.js](js/pubg-api.js)**: `pubgApiFetch()`, `fetchPlayerMatches()`, `fetchTournamentsList()`, `loadTournamentMatches()`, `loadSampleMatches()`, `loadMatchFromPubgApi()`, `handleTelemetryFileUpload()`, `resolvePubgMapKey()`, `collectGroundElevationSample()`, `extractZonePhasesFromTelemetry()`, `parsePubgTelemetry()`.
- **[js/ui-replay.js](js/ui-replay.js)**: `loadDemoMatch()`, `applyLoadedMatch()`, `switchLeftTab()`, `selectTeamPreset()`, `renderTeamsList()`, `renderPhaseCards()`, `jumpToPhase()`, `toggleTagsQuick()`, `toggleAllZonesQuick()`.
- **[js/prediction.js](js/prediction.js)**: `openZoneIDB()`, `idbGetKey()`, `idbPutKey()`, `initZoneHistoryDB()`, `initElevationDB()`, `mergeElevationSamplesIntoDB()`, `recordMatchIntoZoneDB()`, `syncTournamentMatchesToDB()`, `refreshAdminTournaments()`, `fetchAndIngestMatchIntoDB()`, `importMatchesByUuidList()`, `equalizeSelectedAcrossMaps()`, `purgeOldMatchesFromDB()`, `computeMapModelStats()`, `runZonePrediction()`, `handleBatchTelemetryUpload()`, `exportZoneModelJson()`.
- **[js/mortar.js](js/mortar.js)**: `toggleMortarPickMode()`, `lookupTelemetryElevation()`, `computeMortarShot()`, `updateMortarTelemetryUI()`, `onMortarElevChange()`, `toggleMortarAutoElev()`, `toggleMortarElevOverlay()`, `calcManualGridMortar()`, `startMortarDrill()`, `checkMortarDrill()`, `renderMortarRightPanel()`.
- **[js/canvas-renderer.js](js/canvas-renderer.js)**: `resizeCanvas()`, `getMapRect()`, `mapToScreen()`, `screenToMap()`, `zoomCanvas()`, `zoomToActiveZone()`, `setupCanvasEvents()`, `mainLoop()`, `renderFrame()`, `drawMapBackground()`, `drawTacticalGrid()`, `drawPredictionWorkspace()`, `drawMortarWorkspace()`, `exportSnapshotPng()`, `exportZonesCsv()`.

---

## Supported Maps (`PUBG_MAPS`)

| API Map Key | Map Name | Size (km) | World Extent (cm) | Grid |
| :--- | :--- | :---: | :---: | :---: |
| `Baltic_Main` / `Erangel_Main` | Erangel / Erangel (Classic) | 8 × 8 | `819,200` | 8 × 8 |
| `Desert_Main` | Miramar | 8 × 8 | `816,000` | 8 × 8 |
| `Tiger_Main` | Taego | 8 × 8 | `816,000` | 8 × 8 |
| `DihorOtok_Main` | Vikendi | 8 × 8 | `816,000` | 8 × 8 |
| `Kiki_Main` | Deston | 8 × 8 | `816,000` | 8 × 8 |
| `Neon_Main` | Rondo | 8 × 8 | `816,000` | 8 × 8 |
| `Savage_Main` | Sanhok | 4 × 4 | `408,000` | 4 × 4 |
| `Chimera_Main` | Paramo | 3 × 3 | `306,000` | 3 × 3 |
| `Summerland_Main` | Karakin | 2 × 2 | `204,000` | 2 × 2 |
| `Heaven_Main` | Haven | 1 × 1 | `102,000` | 2 × 2 |

---

## Quick Start

### 1. Run Locally
Because the project uses standard classic `<script src="js/...">` tags (no ES modules or build tools required), you can launch it in either way:

- **Direct Browser Open**: Double-click `Pubg_zone_rotation_analysis_studio.html` in Chrome, Edge, or Firefox.
- **Local Static Server** *(recommended for self-hosted `assets/tiles/` streaming & clean origin storage)*:
  ```bash
  # Python 3
  python -m http.server 8080

  # or Node.js
  npx serve .
  ```
  Then open `http://localhost:8080/` (or `http://localhost:8080/Pubg_zone_rotation_analysis_studio.html`).

### 2. Optional Self-Hosted Network Tile Streaming
If hosting over HTTP/HTTPS, you can place pre-sliced `8×8` WebP tiles (`0_0.webp` through `7_7.webp`) plus a `manifest.json`:
```json
{ "grid": 8, "size": 8192, "ext": "webp" }
```
inside `assets/tiles/<MapBase>/` (for example `assets/tiles/Erangel_Main/` or `assets/tiles/Taego_Main/`). When detected, the studio bypasses the ~90–113 MB GitHub PNG and streams zoomed viewport tiles over the network first.

### 3. Admin Access & API Key Configuration
- Press **`Ctrl + Shift + A`** (or click the lock icon in the top-right header) to open **Admin Access**.
- Unlocked Admins can inspect/update the PUBG Developer API key (`localStorage`), change the Admin PIN (`saveNewAdminPin`), toggle 2026+ tournament auto-sync settings, curate matches in the Prediction DB, bulk-import Match UUIDs, and upload batch telemetry `.json` files.
- *"Auto-add real matches I load"* (`autoRecordAdminMatches`) is locked on for Admin sessions so loaded real matches automatically enrich both the Zone Prediction DB and the Telemetry Elevation DB.

---

## Controls & Shortcuts

| Control | Action |
| :--- | :--- |
| **Mouse Wheel** | Zoom in / out around cursor |
| **Click + Drag** | Pan map (or drag P1 / Mortar / Target pins directly) |
| **`Ctrl + Shift + A`** | Toggle Admin Access modal / lock |
| **`1:1` / Target Icon** | Reset camera / zoom to active circle |
| **`HD` / `8K` Switch** | Switch between instant HD and cached `8×8` tiled `8K` terrain |
| **`PNG` / `CSV`** | Export current canvas snapshot or P1–P8 phase table |

---

## Syntax Verification

Validate all JavaScript modules cleanly using Node.js:

```powershell
Get-ChildItem -Path ".\js\*.js" | ForEach-Object { node --check $_.FullName }
```

---

## Upstream Assets & Attribution

- Official PUBG match data & telemetry via the [PUBG Developer API](https://documentation.pubg.com/).
- Official 2D map textures (`Low_Res` / `High_Res`) sourced from [`pubg/api-assets`](https://github.com/pubg/api-assets).

## License

Licensed under the [MIT License](LICENSE).
