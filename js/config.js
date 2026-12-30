// =========================================================================
// 1. CONSTANTS, MAP DEFINITIONS & PRE-CONFIGURED API KEY
// =========================================================================
const DEFAULT_PUBG_API_KEY =
  'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJqdGkiOiIwNmYxYzg4MC1lMjU0LTAxM2YtZDg5Ni02ZWNiZTZmNjA2MzEiLCJpc3MiOiJnYW1lbG9ja2VyIiwiaWF0IjoxNzk4MTc3NDA1LCJwdWIiOiJibHVlaG9sZSIsInRpdGxlIjoicHViZyIsImFwcCI6InB1YmctcGMtcmFkYXIifQ.m5k9IEtnyzHkFROAjqJ-DMnoOHE4pZU4hnv1S48uNGk';

const STORAGE_KEYS = {
  API_KEY: 'pubg_zone_studio_api_key_v2',
  SHARD: 'pubg_zone_studio_shard_v2',
  PLAYER: 'pubg_zone_studio_player_v2',
  ZONE_DB: 'pubg_zone_studio_history_db_v2',
  ADMIN_HASH: 'pubg_zone_studio_admin_hash_v1',
  AUTO_SYNC_CFG: 'pubg_zone_studio_auto_sync_v1'
};

const DEFAULT_ADMIN_HASH = '193d3269442288';
const LOCK_PREDICT_UNDER_DEV = true;

const ASSET_BASE_LOW = 'https://raw.githubusercontent.com/pubg/api-assets/master/Assets/Maps/';
// High-res (8K) maps in pubg/api-assets are stored via Git LFS, so they must be fetched from media.githubusercontent.com
const ASSET_BASE_HIGH = 'https://media.githubusercontent.com/media/pubg/api-assets/master/Assets/Maps/';

// Official PUBG map coordinate scales & pubg/api-assets image filenames.
// Note: Erangel (Baltic_Main & Erangel_Main) uses 819,200 cm image extent to match the 8192x8192 image alignment.
const PUBG_MAPS = {
  Baltic_Main: {
    name: 'Erangel',
    sizeKm: 8,
    sizeCm: 819200,
    gridCount: 8,
    low: ['Erangel_Main_Low_Res.png', 'Erangel_Main_Low_Res.jpg'],
    high: ['Erangel_Main_High_Res.png', 'Erangel_Main_High_Res.jpg'],
    p1RadiusNorm: { esports: 0.228, ranked: 0.245, public: 0.275 },
    landBounds: { minX: 0.14, maxX: 0.86, minY: 0.14, maxY: 0.84 }
  },
  Erangel_Main: {
    name: 'Erangel (Classic)',
    sizeKm: 8,
    sizeCm: 819200,
    gridCount: 8,
    low: ['Erangel_Main_Low_Res.png', 'Erangel_Main_Low_Res.jpg'],
    high: ['Erangel_Main_High_Res.png', 'Erangel_Main_High_Res.jpg'],
    p1RadiusNorm: { esports: 0.228, ranked: 0.245, public: 0.275 },
    landBounds: { minX: 0.14, maxX: 0.86, minY: 0.14, maxY: 0.84 }
  },
  Desert_Main: {
    name: 'Miramar',
    sizeKm: 8,
    sizeCm: 816000,
    gridCount: 8,
    low: ['Miramar_Main_Low_Res.png', 'Miramar_Main_Low_Res.jpg'],
    high: ['Miramar_Main_High_Res.png', 'Miramar_Main_High_Res.jpg'],
    p1RadiusNorm: { esports: 0.228, ranked: 0.245, public: 0.275 },
    landBounds: { minX: 0.12, maxX: 0.88, minY: 0.10, maxY: 0.84 }
  },
  Tiger_Main: {
    name: 'Taego',
    sizeKm: 8,
    sizeCm: 816000,
    gridCount: 8,
    low: ['Taego_Main_Low_Res.png', 'Taego_Main_Low_Res.jpg'],
    high: ['Taego_Main_High_Res.png', 'Taego_Main_High_Res.jpg'],
    p1RadiusNorm: { esports: 0.228, ranked: 0.245, public: 0.275 },
    landBounds: { minX: 0.14, maxX: 0.86, minY: 0.14, maxY: 0.86 }
  },
  DihorOtok_Main: {
    name: 'Vikendi',
    sizeKm: 8,
    sizeCm: 816000,
    gridCount: 8,
    low: ['Vikendi_Main_Low_Res.png', 'Vikendi_Main_Low_Res.jpg'],
    high: ['Vikendi_Main_High_Res.png', 'Vikendi_Main_High_Res.jpg'],
    p1RadiusNorm: { esports: 0.23, ranked: 0.25, public: 0.28 },
    landBounds: { minX: 0.15, maxX: 0.85, minY: 0.15, maxY: 0.85 }
  },
  Kiki_Main: {
    name: 'Deston',
    sizeKm: 8,
    sizeCm: 816000,
    gridCount: 8,
    low: ['Deston_Main_Low_Res.png', 'Deston_Main_Low_Res.jpg'],
    high: ['Deston_Main_High_Res.png', 'Deston_Main_High_Res.jpg'],
    p1RadiusNorm: { esports: 0.228, ranked: 0.245, public: 0.275 },
    landBounds: { minX: 0.15, maxX: 0.85, minY: 0.15, maxY: 0.85 }
  },
  Neon_Main: {
    name: 'Rondo',
    sizeKm: 8,
    sizeCm: 816000,
    gridCount: 8,
    low: ['Rondo_Main_Low_Res.png', 'Rondo_Main_No_Text_Low_Res.png', 'Rondo_Main_Low_Res.jpg'],
    high: ['Rondo_Main_High_Res.png', 'Rondo_Main_No_Text_High_Res.png', 'Rondo_Main_High_Res.jpg'],
    p1RadiusNorm: { esports: 0.228, ranked: 0.245, public: 0.275 },
    landBounds: { minX: 0.15, maxX: 0.85, minY: 0.15, maxY: 0.85 }
  },
  Savage_Main: {
    name: 'Sanhok',
    sizeKm: 4,
    sizeCm: 408000,
    gridCount: 4,
    low: ['Sanhok_Main_Low_Res.png', 'Sanhok_Main_Low_Res.jpg'],
    high: ['Sanhok_Main_High_Res.png', 'Sanhok_Main_High_Res.jpg'],
    p1RadiusNorm: { esports: 0.25, ranked: 0.27, public: 0.30 },
    landBounds: { minX: 0.18, maxX: 0.82, minY: 0.18, maxY: 0.82 }
  },
  Chimera_Main: {
    name: 'Paramo',
    sizeKm: 3,
    sizeCm: 306000,
    gridCount: 3,
    low: ['Paramo_Main_Low_Res.png', 'Paramo_Main_Low_Res.jpg'],
    high: ['Paramo_Main_High_Res.png', 'Paramo_Main_High_Res.jpg'],
    p1RadiusNorm: { esports: 0.27, ranked: 0.29, public: 0.32 },
    landBounds: { minX: 0.15, maxX: 0.85, minY: 0.15, maxY: 0.85 }
  },
  Summerland_Main: {
    name: 'Karakin',
    sizeKm: 2,
    sizeCm: 204000,
    gridCount: 2,
    low: ['Karakin_Main_Low_Res.png', 'Karakin_Main_Low_Res.jpg'],
    high: ['Karakin_Main_High_Res.png', 'Karakin_Main_High_Res.jpg'],
    p1RadiusNorm: { esports: 0.28, ranked: 0.30, public: 0.34 },
    landBounds: { minX: 0.16, maxX: 0.84, minY: 0.16, maxY: 0.84 }
  },
  Heaven_Main: {
    name: 'Haven',
    sizeKm: 1,
    sizeCm: 102000,
    gridCount: 2,
    low: ['Haven_Main_Low_Res.png', 'Haven_Main_Low_Res.jpg'],
    high: ['Haven_Main_High_Res.png', 'Haven_Main_High_Res.jpg'],
    p1RadiusNorm: { esports: 0.30, ranked: 0.32, public: 0.35 },
    landBounds: { minX: 0.15, maxX: 0.85, minY: 0.15, maxY: 0.85 }
  }
};

const TEAM_COLORS = [
  '#F2A900', '#38BDF8', '#34D399', '#F43F5E',
  '#A78BFA', '#FB923C', '#2DD4BF', '#E879F9',
  '#FACC15', '#60A5FA', '#4ADE80', '#FB7185',
  '#C084FC', '#F97316', '#22D3EE', '#A3E635'
];

// Standard competitive PUBG phase radius shrink ratios relative to previous phase
const PHASE_SHRINK_RATIOS = {
  2: 0.56,
  3: 0.54,
  4: 0.52,
  5: 0.50,
  6: 0.50,
  7: 0.50,
  8: 0.50
};

// =========================================================================
// 2. APPLICATION STATE
// =========================================================================
const state = {
  apiKey: DEFAULT_PUBG_API_KEY,
  shard: 'steam',
  isAdmin: false,
  autoRecordAdminMatches: true,
  activeTab: 'api',          // 'api' | 'teams' | 'layers' | 'predict'
  mapQuality: 'low',         // 'low' (HD) | 'high' (8K)
  mapImages: {},             // cacheKey -> HTMLImageElement
  customMapImg: null,

  // Match Replay State
  match: null,
  selectedTeams: new Set(),
  tagStyle: 'team',          // 'team' | 'players' | 'compact'
  currentTime: 0,
  isPlaying: false,
  playSpeed: 15,
  lastFrameTs: 0,

  // Camera Pan/Zoom State
  camera: {
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    isDragging: false,
    dragStartX: 0,
    dragStartY: 0,
    startOffsetX: 0,
    startOffsetY: 0
  },

  // Adaptive Zone Prediction Database & Workspace State
  zoneHistoryDB: {},         // mapKey -> Array<{ id, source, phases: [{phase, nx, ny, nr}] }>
  elevationDB: {},           // mapKey -> { gridRes: 160, cells: { "gx,gy": [avgZ_m, count] } }
  prediction: {
    placingP1: false,
    draggingP1: false,
    p1: null,                // { nx, ny, nr }
    mapKey: 'Baltic_Main',
    p1SizeMode: 'esports',
    maxDepth: 6,
    showCloud: false,
    showPaths: true,
    showHeat: true,
    selectedBranch: 0,       // 0 = all Top 3, 1/2/3 = solo scenario
    selectedMatchId: null,   // highlighted historical P1 match ID
    isAnimating: false,
    animStartTs: 0,
    animProgress: 1,
    results: null
  },

  // Mortar Rangefinder & Training Lab State
  mortar: {
    mapKey: 'Baltic_Main',
    pickMode: null,          // null | 'mortar' | 'target'
    draggingPin: null,       // null | 'mortar' | 'target'
    mortarPos: null,         // { nx, ny }
    targetPos: null,         // { nx, ny }
    elevDiff: 0,             // meters (-80 downhill to +80 uphill)
    autoElev: true,          // auto-calculate Δh from PUBG telemetry Z coordinates
    showElevOverlay: false,
    showSubgrid: true,
    drillActive: false,
    drillSolved: false
  },

  // Tournament Auto-Sync & Bulk Ingestion State
  sync: {
    running: false,
    abort: false,
    tournaments: [],
    autoEnabled: false,
    intervalMin: 15,
    targetTournament: '__latest__',
    timerId: null,
    lastRunAt: null,
    statusText: 'Idle',
    dbShowLimit: 80,
    perMapCap: 0,            // 0 = unlimited, >0 = equal max matches synced per map
    tournamentScanDepth: 9999, // scan all tournaments matching minYear
    minYear: 2026,           // 2026 and upcoming only (0 = all years)
    lastListedMatches: []
  }
};

const canvas = document.getElementById('mapCanvas');
const ctx = canvas.getContext('2d');
let renderScheduled = false;
let toastTimer = null;

