// =========================================================================
// 10. TIMELINE PLAYBACK CONTROLS
// =========================================================================
function togglePlay() {
  if (!state.match) return;
  if (state.currentTime >= state.match.duration) state.currentTime = 0;
  state.isPlaying = !state.isPlaying;
  state.lastFrameTs = performance.now();
  updatePlayButtonUI();
  requestRender();
}

function updatePlayButtonUI() {
  document.getElementById('playIcon').textContent = state.isPlaying ? '⏸' : '▶';
  document.getElementById('playLabel').textContent = state.isPlaying ? 'Pause' : 'Play';
}

function onScrubTimeline(val) {
  state.currentTime = Number(val);
  updatePlaybackHUD();
  renderPhaseCards();
  requestRender();
}

function setPlaySpeed(spd) {
  state.playSpeed = spd;
  [5, 15, 35, 60].forEach((s) => {
    const b = document.getElementById(`spdBtn-${s}`);
    if (!b) return;
    b.className = s === spd ? 'px-2 py-1 rounded bg-pubg-amber text-slate-950' : 'px-2 py-1 rounded text-slate-400 hover:text-white';
  });
}

function stepPhase(delta) {
  const phases = state.match?.phases;
  if (!phases?.length) return;
  const curNum = getActivePhaseNumber(state.currentTime);
  const nextIdx = clamp(curNum - 1 + delta, 0, phases.length - 1);
  jumpToPhase(nextIdx);
}

function getActivePhaseNumber(t) {
  const phases = state.match?.phases;
  if (!phases?.length) return 1;
  let pNum = phases[0].phase;
  for (let i = 0; i < phases.length; i++) {
    if (t >= phases[i].t) pNum = phases[i].phase;
  }
  return pNum;
}

function getActiveGameState(t) {
  const gs = state.match?.gameStates;
  if (!gs?.length) return null;
  if (t <= gs[0].t) return gs[0];
  const lastIdx = gs.length - 1;
  if (t >= gs[lastIdx].t) return gs[lastIdx];

  let lo = 0, hi = lastIdx;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (gs[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }

  const a = gs[lo];
  const b = gs[Math.min(lastIdx, lo + 1)];
  if (!b || b.t <= a.t || b.t - a.t > 35) return a;

  const frac = clamp((t - a.t) / (b.t - a.t), 0, 1);
  const canInterpBlue = a.blue?.nr > 0 && b.blue?.nr > 0;
  return {
    t,
    numAlivePlayers: a.numAlivePlayers,
    numAliveTeams: a.numAliveTeams,
    white: a.white,
    blue: canInterpBlue
      ? {
        nx: a.blue.nx + (b.blue.nx - a.blue.nx) * frac,
        ny: a.blue.ny + (b.blue.ny - a.blue.ny) * frac,
        nr: a.blue.nr + (b.blue.nr - a.blue.nr) * frac
      }
      : a.blue
  };
}

function updatePlaybackHUD() {
  const t = state.currentTime;
  document.getElementById('timeCurrentLabel').textContent = formatTime(t);
  document.getElementById('hudClock').textContent = formatTime(t);
  document.getElementById('hudPhaseBadge').textContent = `P${getActivePhaseNumber(t)}`;
  const gs = getActiveGameState(t);
  if (gs) {
    document.getElementById('hudAlive').textContent = `${gs.numAlivePlayers} Alive • ${gs.numAliveTeams} Teams`;
  }
}

// =========================================================================
// 11. REAL-DATA ZONE PREDICTION ENGINE, INDEXEDDB & TOURNAMENT AUTO-SYNC
// =========================================================================
const ZONE_IDB_NAME = 'pubg_zone_studio_idb_v1';
const ZONE_IDB_STORE = 'kv';
const ZONE_IDB_KEY = 'zone_history_db';
const ELEV_IDB_KEY = 'elevation_db';

function openZoneIDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(ZONE_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ZONE_IDB_STORE)) {
        db.createObjectStore(ZONE_IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open error'));
  });
}

async function idbGetKey(key) {
  const db = await openZoneIDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ZONE_IDB_STORE, 'readonly');
    const store = tx.objectStore(ZONE_IDB_STORE);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPutKey(key, data) {
  const db = await openZoneIDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ZONE_IDB_STORE, 'readwrite');
    const store = tx.objectStore(ZONE_IDB_STORE);
    const req = store.put(data, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbGetZoneDB() {
  return idbGetKey(ZONE_IDB_KEY);
}

async function idbPutZoneDB(data) {
  return idbPutKey(ZONE_IDB_KEY, data);
}

async function initElevationDB() {
  let loaded = null;
  try {
    loaded = await idbGetKey(ELEV_IDB_KEY);
  } catch (_) { }
  state.elevationDB = (loaded && typeof loaded === 'object' && !Array.isArray(loaded)) ? loaded : {};
  if (typeof isMortarMode === 'function' && isMortarMode()) {
    updateMortarTelemetryUI();
    renderMortarRightPanel();
    requestRender();
  }
}

function saveElevationDB() {
  idbPutKey(ELEV_IDB_KEY, state.elevationDB).catch(() => { });
}

function mergeElevationSamplesIntoDB(mapKey, elevCells) {
  if (!mapKey || !elevCells || typeof elevCells !== 'object') return 0;
  const keys = Object.keys(elevCells);
  if (!keys.length) return 0;
  if (!state.elevationDB[mapKey]) {
    state.elevationDB[mapKey] = { gridRes: 160, cells: {} };
  }
  const targetCells = state.elevationDB[mapKey].cells;
  let updated = 0;

  keys.forEach((k) => {
    const incoming = elevCells[k];
    if (!Array.isArray(incoming) || incoming.length < 2) return;
    const [zNew, nNew] = incoming;
    const cur = targetCells[k];
    if (!cur) {
      targetCells[k] = [zNew, nNew];
      updated++;
    } else {
      if (zNew > cur[0] + 30) return;
      const totalN = Math.min(cur[1] + nNew, 120);
      const wOld = cur[1];
      const wNew = Math.min(nNew, 20);
      targetCells[k] = [Math.round((cur[0] * wOld + zNew * wNew) / (wOld + wNew)), totalN];
      updated++;
    }
  });

  if (updated > 0) {
    saveElevationDB();
    if (typeof isMortarMode === 'function' && isMortarMode() && state.mortar.mapKey === mapKey) {
      updateMortarTelemetryUI();
      requestRender();
    }
  }
  return updated;
}

function extractRecordMatchDate(rec) {
  if (rec?.matchDate) return String(rec.matchDate).slice(0, 10);
  const m = String(rec?.label || '').match(/\((\d{4}-\d{2}-\d{2})\)/);
  return m ? m[1] : '';
}

function isDateAllowedByMinYear(dateStr, minYear = state.sync.minYear) {
  const yLimit = Number(minYear) || 0;
  if (yLimit <= 0) return true;
  if (!dateStr || dateStr.length < 4) return false;
  const yr = parseInt(dateStr.slice(0, 4), 10);
  return Number.isFinite(yr) && yr >= yLimit;
}

function sanitizeZoneDBObject(rawObj) {
  const clean = {};
  const minYear = Number(state.sync.minYear) || 0;
  if (rawObj && typeof rawObj === 'object' && !Array.isArray(rawObj)) {
    Object.keys(rawObj).forEach((mapKey) => {
      if (!Array.isArray(rawObj[mapKey])) return;
      // Purge any legacy synthetic 'seed' records and any dated matches older than minYear
      const realRecords = rawObj[mapKey]
        .filter((rec) => {
          if (!rec || rec.source === 'seed' || String(rec.id || '').startsWith('seed-')) return false;
          if (!Array.isArray(rec.phases) || rec.phases.length < 3) return false;
          const mDate = extractRecordMatchDate(rec);
          if (minYear > 0 && mDate && !isDateAllowedByMinYear(mDate, minYear)) return false;
          return true;
        })
        .map((rec) => ({
          id: rec.id,
          label: rec.label || rec.id,
          source: rec.source || 'live',
          sourceTag: rec.sourceTag || 'LIVE',
          enabled: rec.enabled !== false,
          matchDate: extractRecordMatchDate(rec),
          addedAt: rec.addedAt || null,
          phases: rec.phases
        }));
      if (realRecords.length) clean[mapKey] = realRecords;
    });
  }
  return clean;
}

function purgeOldMatchesFromDB() {
  if (!state.isAdmin) return;
  const minYear = Number(state.sync.minYear) || 2026;
  let removed = 0;
  Object.keys(state.zoneHistoryDB).forEach((mapKey) => {
    const arr = state.zoneHistoryDB[mapKey] || [];
    const kept = arr.filter((rec) => {
      const mDate = extractRecordMatchDate(rec);
      const ok = isDateAllowedByMinYear(mDate, minYear);
      if (!ok) removed++;
      return ok;
    });
    state.zoneHistoryDB[mapKey] = kept;
  });
  saveZoneHistoryDB();
  state.prediction.results = null;
  updatePredictionStatsUI();
  renderAdminDbMatchesList();
  renderPredictionResultsCard();
  renderPredictionRightPanel();
  requestRender();
  showToast(`Purged ${removed} pre-${minYear} / undated match(es).`);
}

async function initZoneHistoryDB() {
  let loaded = null;
  try {
    loaded = await idbGetZoneDB();
  } catch (_) { }

  // Migrate or fallback from localStorage if IndexedDB is empty
  if (!loaded || typeof loaded !== 'object') {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.ZONE_DB);
      if (raw) loaded = JSON.parse(raw);
    } catch (_) { }
  }

  state.zoneHistoryDB = sanitizeZoneDBObject(loaded);
  saveZoneHistoryDB();
  updatePredictionStatsUI();
  renderAdminDbMatchesList();
  if (isPredictMode()) renderPredictionRightPanel();
}

function saveZoneHistoryDB() {
  idbPutZoneDB(state.zoneHistoryDB).catch(() => { });
  try {
    const serialized = JSON.stringify(state.zoneHistoryDB);
    // Only mirror to localStorage when well below 5MB browser cap
    if (serialized.length < 2500000) {
      localStorage.setItem(STORAGE_KEYS.ZONE_DB, serialized);
    } else {
      localStorage.removeItem(STORAGE_KEYS.ZONE_DB);
    }
  } catch (_) { }
}

function hasMatchInAnyMapDB(matchId) {
  return Object.values(state.zoneHistoryDB).some(
    (arr) => Array.isArray(arr) && arr.some((r) => r.id === matchId)
  );
}

function recordMatchIntoZoneDB(mapKey, matchId, phases, source = 'live', label = '', sourceTag = 'LIVE', matchDate = '') {
  if (!phases || phases.length < 3) return false;
  if (!state.zoneHistoryDB[mapKey]) state.zoneHistoryDB[mapKey] = [];
  if (state.zoneHistoryDB[mapKey].some((r) => r.id === matchId)) return false;

  const resolvedDate = matchDate || extractRecordMatchDate({ label });
  state.zoneHistoryDB[mapKey].push({
    id: matchId,
    label: label || matchId,
    source: source === 'seed' ? 'live' : source,
    sourceTag,
    enabled: true,
    matchDate: resolvedDate,
    addedAt: new Date().toISOString().slice(0, 10),
    phases: phases.map((p) => ({ phase: p.phase, nx: p.nx, ny: p.ny, nr: p.nr }))
  });
  saveZoneHistoryDB();
  updatePredictionStatsUI();
  renderAdminDbMatchesList();
  if (isPredictMode()) renderPredictionRightPanel();
  return true;
}

function addCurrentMatchToPredictionDB() {
  if (!state.isAdmin) return;
  const m = state.match;
  if (!m || m.isDemo || m.id === 'demo-erangel-scrim') {
    showToast('Load a real match (API or JSON) first — Demo Scrim cannot be added.');
    return;
  }
  if (!m.phases || m.phases.length < 3) {
    showToast('Loaded match needs at least 3 zone phases.');
    return;
  }
  const added = recordMatchIntoZoneDB(
    m.mapKey,
    m.id,
    m.phases,
    'live',
    `${m.mapInfo.name} • ${m.id.slice(0, 14)}`,
    m.sourceLabel || 'LIVE'
  );
  if (added) {
    if (state.prediction.mapKey !== m.mapKey) changePredictionMap(m.mapKey);
    showToast(`Added real match to ${m.mapInfo.name} Prediction DB.`);
  } else {
    showToast('This match is already in the Prediction DB.');
  }
}

function togglePredictionMatch(matchId) {
  if (!state.isAdmin) return;
  const list = state.zoneHistoryDB[state.prediction.mapKey] || [];
  const rec = list.find((r) => r.id === matchId);
  if (!rec) return;
  rec.enabled = rec.enabled === false;
  saveZoneHistoryDB();
  updatePredictionStatsUI();
  renderAdminDbMatchesList();
  if (state.prediction.p1 && state.prediction.results) runZonePrediction();
}

function selectAllPredictionMatches(enable) {
  if (!state.isAdmin) return;
  const list = state.zoneHistoryDB[state.prediction.mapKey] || [];
  list.forEach((r) => { r.enabled = Boolean(enable); });
  saveZoneHistoryDB();
  updatePredictionStatsUI();
  renderAdminDbMatchesList();
  if (state.prediction.p1 && state.prediction.results) runZonePrediction();
}

function equalizeSelectedAcrossMaps() {
  if (!state.isAdmin) return;
  const nonEmptyMaps = Object.keys(state.zoneHistoryDB).filter(
    (k) => Array.isArray(state.zoneHistoryDB[k]) && state.zoneHistoryDB[k].length > 0
  );
  if (!nonEmptyMaps.length) {
    showToast('No matches stored yet to equalize.');
    return;
  }
  const minCount = Math.min(...nonEmptyMaps.map((k) => state.zoneHistoryDB[k].length));
  nonEmptyMaps.forEach((k) => {
    const arr = state.zoneHistoryDB[k];
    // Keep the most recent `minCount` matches enabled on each map
    const cutoff = arr.length - minCount;
    arr.forEach((r, idx) => { r.enabled = idx >= cutoff; });
  });
  saveZoneHistoryDB();
  updatePredictionStatsUI();
  renderAdminDbMatchesList();
  renderPredictionRightPanel();
  if (state.prediction.p1 && state.prediction.results) runZonePrediction();
  showToast(`Equalized: ${minCount} match(es) enabled on each of ${nonEmptyMaps.length} maps.`);
}

function deletePredictionMatch(matchId) {
  if (!state.isAdmin) return;
  const mapKey = state.prediction.mapKey;
  const list = state.zoneHistoryDB[mapKey] || [];
  state.zoneHistoryDB[mapKey] = list.filter((r) => r.id !== matchId);
  saveZoneHistoryDB();
  updatePredictionStatsUI();
  renderAdminDbMatchesList();
  if (state.prediction.p1 && state.prediction.results) runZonePrediction();
}

function clearMapPredictionDB() {
  if (!state.isAdmin) return;
  const mapKey = state.prediction.mapKey;
  const info = PUBG_MAPS[mapKey] || PUBG_MAPS.Baltic_Main;
  state.zoneHistoryDB[mapKey] = [];
  saveZoneHistoryDB();
  state.prediction.results = null;
  updatePredictionStatsUI();
  renderAdminDbMatchesList();
  renderPredictionResultsCard();
  renderPredictionRightPanel();
  updatePredictFooter();
  requestRender();
  showToast(`Cleared Prediction DB for ${info.name}.`);
}

function showMoreAdminDbMatches() {
  state.sync.dbShowLimit = (state.sync.dbShowLimit || 80) + 100;
  renderAdminDbMatchesList();
}

function renderAdminDbMatchesList() {
  const el = document.getElementById('adminDbMatchesList');
  if (!el) return;
  const mapKey = state.prediction.mapKey;
  const all = (state.zoneHistoryDB[mapKey] || []).filter((r) => r.source !== 'seed');
  const q = (document.getElementById('adminDbSearchInput')?.value || '').trim().toLowerCase();
  const list = q
    ? all.filter((r) => String(r.label || '').toLowerCase().includes(q) || String(r.id || '').toLowerCase().includes(q) || String(r.sourceTag || '').toLowerCase().includes(q))
    : all;

  if (!list.length) {
    el.innerHTML = `<div class="text-[10px] text-slate-400 text-center py-3 px-2 rounded-lg bg-pubg-dark/60 border border-pubg-border">${all.length ? 'No matches match your filter.' : 'No real matches stored for this map yet. Sync a tournament, paste UUIDs, or upload batch JSONs.'}</div>`;
    return;
  }

  const limit = state.sync.dbShowLimit || 80;
  const visible = list.slice(0, limit);
  const remaining = list.length - visible.length;

  el.innerHTML = visible.map((rec) => {
    const checked = rec.enabled !== false;
    const pCount = rec.phases?.length || 0;
    const safeId = escapeHtml(rec.id);
    const safeLabel = escapeHtml(rec.label || rec.id);
    const safeTag = escapeHtml(rec.sourceTag || 'LIVE');
    return `
      <div class="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-pubg-dark/80 border ${checked ? 'border-emerald-500/35' : 'border-pubg-border opacity-60'}">
        <input type="checkbox" ${checked ? 'checked' : ''} onchange="togglePredictionMatch(decodeURIComponent('${encodeURIComponent(rec.id)}'))" class="accent-emerald-400 shrink-0 cursor-pointer" />
        <div class="min-w-0 flex-1">
          <div class="text-[11px] font-semibold text-white truncate" title="${safeId}">${safeLabel}</div>
          <div class="text-[9px] font-mono text-slate-400">P1–P${pCount} • ${safeTag}</div>
        </div>
        <button onclick="deletePredictionMatch(decodeURIComponent('${encodeURIComponent(rec.id)}'))" title="Remove from DB" class="text-slate-500 hover:text-rose-400 text-xs font-bold px-1 shrink-0">✕</button>
      </div>
    `;
  }).join('') + (remaining > 0 ? `
    <button onclick="showMoreAdminDbMatches()" class="w-full py-1.5 rounded-lg bg-pubg-dark hover:bg-slate-800 border border-pubg-border text-[10px] font-bold text-pubg-amber">
      Show More (${remaining} remaining)
    </button>
  ` : '');
}

// =========================================================================
// 11C. UNLIMITED TOURNAMENT AUTO-SYNC & BULK MATCH INGESTION
// =========================================================================
function renderAdminMapCountsStrip() {
  const el = document.getElementById('adminMapCountsStrip');
  if (!el) return;
  const coreMaps = ['Baltic_Main', 'Desert_Main', 'Tiger_Main', 'Neon_Main', 'DihorOtok_Main', 'Kiki_Main'];
  const extraMaps = Object.keys(state.zoneHistoryDB).filter(
    (k) => !coreMaps.includes(k) && (state.zoneHistoryDB[k]?.length || 0) > 0
  );
  const mapsToShow = [...coreMaps, ...extraMaps];

  el.innerHTML = mapsToShow.map((mapKey) => {
    const info = PUBG_MAPS[mapKey];
    if (!info) return '';
    const total = (state.zoneHistoryDB[mapKey] || []).filter((r) => r.source !== 'seed').length;
    const isCurrent = state.prediction.mapKey === mapKey;
    return `
      <button onclick="changePredictionMap('${mapKey}')" class="px-1.5 py-0.5 rounded-md border text-[10px] font-mono transition ${isCurrent
        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300 font-bold'
        : total > 0
          ? 'bg-pubg-dark border-pubg-border text-slate-300 hover:border-slate-500'
          : 'bg-pubg-dark/50 border-pubg-border/50 text-slate-500 hover:text-slate-300'
      }">
        ${escapeHtml(info.name)}: <strong class="${total > 0 ? 'text-white' : 'text-slate-500'}">${total}</strong>
      </button>
    `;
  }).join('');
}

function loadAutoSyncSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.AUTO_SYNC_CFG);
    if (raw) {
      const cfg = JSON.parse(raw);
      state.sync.autoEnabled = Boolean(cfg.autoEnabled);
      state.sync.intervalMin = Number(cfg.intervalMin) || 15;
      state.sync.targetTournament = cfg.targetTournament || '__latest__';
      state.sync.perMapCap = Number(cfg.perMapCap) || 0;
      state.sync.tournamentScanDepth = cfg.tournamentScanDepth !== undefined ? Number(cfg.tournamentScanDepth) : 9999;
      state.sync.minYear = cfg.minYear !== undefined ? Number(cfg.minYear) : 2026;
      if (Array.isArray(cfg.tournaments)) state.sync.tournaments = cfg.tournaments;
    }
  } catch (_) { }
}

function saveAutoSyncSettings() {
  try {
    localStorage.setItem(STORAGE_KEYS.AUTO_SYNC_CFG, JSON.stringify({
      autoEnabled: state.sync.autoEnabled,
      intervalMin: state.sync.intervalMin,
      targetTournament: state.sync.targetTournament,
      perMapCap: state.sync.perMapCap,
      tournamentScanDepth: state.sync.tournamentScanDepth,
      minYear: state.sync.minYear,
      tournaments: state.sync.tournaments.slice(0, 120)
    }));
  } catch (_) { }
}

function setTournamentSyncStatus(text) {
  state.sync.statusText = text;
  const el = document.getElementById('adminTournamentSyncStatus');
  if (el) el.textContent = text;
}

function syncTournamentControlsUI() {
  const chk = document.getElementById('adminAutoSyncChk');
  const intSel = document.getElementById('adminAutoSyncInterval');
  const tournSel = document.getElementById('adminTournamentSelect');
  const yearSel = document.getElementById('adminSyncMinYear');
  const depthSel = document.getElementById('adminTournamentDepth');
  const capSel = document.getElementById('adminSyncPerMapCap');
  const btnSync = document.getElementById('btnSyncTournaments');
  const btnStop = document.getElementById('btnStopSync');

  if (chk) chk.checked = Boolean(state.sync.autoEnabled);
  if (intSel) intSel.value = String(state.sync.intervalMin || 15);
  if (yearSel) yearSel.value = String(state.sync.minYear ?? 2026);
  if (depthSel) depthSel.value = String(state.sync.tournamentScanDepth || 9999);
  if (capSel) capSel.value = String(state.sync.perMapCap || 0);
  if (tournSel) {
    const curVal = state.sync.targetTournament || '__latest__';
    const minY = Number(state.sync.minYear) || 0;
    const defaultLabel = minY > 0 ? `All ${minY}+ Tournaments (Newest)` : 'Latest Tournaments (Newest)';
    const opts = [`<option value="__latest__">${defaultLabel}</option>`];
    const visibleTournaments = minY > 0
      ? state.sync.tournaments.filter((t) => !t.createdAt || isDateAllowedByMinYear(t.createdAt, minY))
      : state.sync.tournaments;
    visibleTournaments.forEach((t) => {
      const dateStr = t.createdAt ? ` (${t.createdAt.slice(0, 10)})` : '';
      opts.push(`<option value="${escapeHtml(t.id)}">${escapeHtml(t.id)}${escapeHtml(dateStr)}</option>`);
    });
    tournSel.innerHTML = opts.join('');
    if (Array.from(tournSel.options).some((o) => o.value === curVal)) {
      tournSel.value = curVal;
    }
  }
  if (btnSync) {
    btnSync.disabled = state.sync.running;
    btnSync.textContent = state.sync.running ? 'Syncing...' : 'Sync Tournament';
  }
  if (btnStop) btnStop.classList.toggle('hidden', !state.sync.running);
  setTournamentSyncStatus(state.sync.statusText || 'Idle • 2026+ Only • IndexedDB');
}

function onAutoSyncSettingsChange() {
  const chk = document.getElementById('adminAutoSyncChk');
  const intSel = document.getElementById('adminAutoSyncInterval');
  const tournSel = document.getElementById('adminTournamentSelect');
  const yearSel = document.getElementById('adminSyncMinYear');
  const depthSel = document.getElementById('adminTournamentDepth');
  const capSel = document.getElementById('adminSyncPerMapCap');

  if (chk) state.sync.autoEnabled = Boolean(chk.checked);
  if (intSel) state.sync.intervalMin = Number(intSel.value) || 15;
  if (tournSel) state.sync.targetTournament = tournSel.value || '__latest__';
  if (yearSel) state.sync.minYear = Number(yearSel.value) || 0;
  if (depthSel) state.sync.tournamentScanDepth = Number(depthSel.value) || 9999;
  if (capSel) state.sync.perMapCap = Number(capSel.value) || 0;

  saveAutoSyncSettings();
  syncTournamentControlsUI();
  restartTournamentAutoSyncTimer();
  if (state.sync.autoEnabled && !state.sync.running) {
    syncTournamentMatchesToDB({ mode: 'auto' });
  }
}

function restartTournamentAutoSyncTimer() {
  if (state.sync.timerId) {
    clearInterval(state.sync.timerId);
    state.sync.timerId = null;
  }
  if (state.sync.autoEnabled) {
    const ms = Math.max(1, state.sync.intervalMin || 15) * 60 * 1000;
    state.sync.timerId = setInterval(() => {
      if (!state.sync.running) syncTournamentMatchesToDB({ mode: 'auto' });
    }, ms);
  }
}

function initTournamentAutoSync() {
  loadAutoSyncSettings();
  syncTournamentControlsUI();
  restartTournamentAutoSyncTimer();
  if (state.sync.autoEnabled) {
    setTimeout(() => {
      if (!state.sync.running) syncTournamentMatchesToDB({ mode: 'auto' });
    }, 2500);
  }
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pubgApiFetchRateSafe(url, onStatus) {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (state.sync.abort) throw new Error('Sync cancelled');
    const resp = await fetch(url, {
      headers: {
        Authorization: `Bearer ${state.apiKey}`,
        Accept: 'application/vnd.api+json'
      }
    });
    if (resp.status === 429) {
      const waitSec = 8 + attempt * 5;
      for (let s = waitSec; s > 0; s--) {
        if (state.sync.abort) throw new Error('Sync cancelled');
        if (onStatus) onStatus(`Rate-limited (10 req/min) — waiting ${s}s...`);
        await sleepMs(1000);
      }
      continue;
    }
    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try {
        const errJson = await resp.json();
        if (errJson?.errors?.[0]?.detail) detail = errJson.errors[0].detail;
      } catch (_) { }
      if (resp.status === 401) detail = 'Unauthorized (401) — Update PUBG API key in Admin.';
      throw new Error(detail);
    }
    return resp.json();
  }
  throw new Error('Rate limit persisted after retries.');
}

async function refreshAdminTournaments() {
  if (!state.isAdmin) return;
  setTournamentSyncStatus('Fetching tournaments from PUBG API...');
  try {
    const data = await pubgApiFetchRateSafe('https://api.pubg.com/tournaments', setTournamentSyncStatus);
    const list = (data?.data || [])
      .map((t) => ({
        id: t.id,
        createdAt: t.attributes?.createdAt || ''
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    state.sync.tournaments = list;
    saveAutoSyncSettings();
    syncTournamentControlsUI();
    setTournamentSyncStatus(`Loaded ${list.length} tournaments (newest first). Ready to sync.`);
  } catch (err) {
    setTournamentSyncStatus(`Error: ${err.message}`);
    showToast(`Tournaments error: ${err.message}`, 4000);
  }
}

async function fetchAndIngestMatchIntoDB(matchId, shard, labelPrefix, sourceTag, onStatus, perMapCap = 0, minYear = state.sync.minYear) {
  if (hasMatchInAnyMapDB(matchId)) return 'skipped';
  const matchData = await pubgApiFetchRateSafe(
    `https://api.pubg.com/shards/${shard}/matches/${encodeURIComponent(matchId)}`,
    onStatus
  );
  const included = matchData?.included || [];
  const matchAttr = matchData?.data?.attributes || {};
  const attrDate = (matchAttr.createdAt || '').slice(0, 10);

  // Enforce minimum match year (e.g. 2026+ only) before downloading heavy telemetry
  if (minYear > 0 && attrDate && !isDateAllowedByMinYear(attrDate, minYear)) {
    return 'too_old';
  }

  // Check per-map cap before downloading heavy telemetry JSON
  const metaMapKey = resolvePubgMapKey(matchAttr.mapName);
  if (perMapCap > 0 && metaMapKey && (state.zoneHistoryDB[metaMapKey]?.length || 0) >= perMapCap) {
    return 'capped';
  }

  const assetRefs = matchData?.data?.relationships?.assets?.data || [];
  const assetId = assetRefs[0]?.id;
  const assetObj = included.find((x) => x.type === 'asset' && (!assetId || x.id === assetId));
  const telemetryUrl = assetObj?.attributes?.URL;
  if (!telemetryUrl) return 'invalid';

  const telResp = await fetch(telemetryUrl, { headers: { Accept: 'application/json' } });
  if (!telResp.ok) return 'invalid';
  const rawEvents = await telResp.json();
  if (!Array.isArray(rawEvents)) return 'invalid';

  const { mapKey, mapInfo, matchDate, phases, elevCells } = extractZonePhasesFromTelemetry(rawEvents, matchAttr.mapName || '');
  if (mapKey && elevCells) {
    mergeElevationSamplesIntoDB(mapKey, elevCells);
  }
  const resolvedDate = attrDate || matchDate || '';
  if (minYear > 0 && !isDateAllowedByMinYear(resolvedDate, minYear)) {
    return 'too_old';
  }
  if (!mapKey || phases.length < 3) return 'invalid';
  if (perMapCap > 0 && (state.zoneHistoryDB[mapKey]?.length || 0) >= perMapCap) {
    return 'capped';
  }

  const label = `${labelPrefix} • ${mapInfo.name}${resolvedDate ? ` (${resolvedDate})` : ''}`;
  recordMatchIntoZoneDB(mapKey, matchId, phases, 'live', label, sourceTag, resolvedDate);
  return 'added';
}

function stopTournamentSync() {
  state.sync.abort = true;
  setTournamentSyncStatus('Stopping sync...');
}

async function syncTournamentMatchesToDB({ mode = 'manual' } = {}) {
  if (state.sync.running) return;
  if (!state.apiKey) {
    setTournamentSyncStatus('Missing PUBG API key.');
    return;
  }

  state.sync.running = true;
  state.sync.abort = false;
  syncTournamentControlsUI();

  let addedTotal = 0;
  let skippedTotal = 0;
  let oldTotal = 0;
  let cappedTotal = 0;
  let failedTotal = 0;
  const perMapCap = Number(state.sync.perMapCap) || 0;
  const minYear = Number(state.sync.minYear) || 0;

  try {
    setTournamentSyncStatus('Checking official PUBG tournaments...');
    const tListData = await pubgApiFetchRateSafe('https://api.pubg.com/tournaments', setTournamentSyncStatus);
    const allTournaments = (tListData?.data || [])
      .map((t) => ({
        id: t.id,
        createdAt: t.attributes?.createdAt || ''
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (allTournaments.length) {
      state.sync.tournaments = allTournaments;
      saveAutoSyncSettings();
      syncTournamentControlsUI();
    }

    const eligibleTournaments = minYear > 0
      ? allTournaments.filter((t) => !t.createdAt || isDateAllowedByMinYear(t.createdAt, minYear))
      : allTournaments;

    const target = state.sync.targetTournament || '__latest__';
    const scanDepth = Number(state.sync.tournamentScanDepth) || 9999;
    const targetIds = target === '__latest__'
      ? eligibleTournaments.slice(0, scanDepth).map((t) => t.id)
      : [target];

    if (!targetIds.length) {
      const msg = `No ${minYear}+ tournaments returned by API yet.`;
      setTournamentSyncStatus(msg);
      if (mode === 'manual') showToast(msg);
      return;
    }

    const coreMaps = ['Baltic_Main', 'Desert_Main', 'Tiger_Main', 'Neon_Main'];
    const allCoreCapped = () => perMapCap > 0 && coreMaps.every((k) => (state.zoneHistoryDB[k]?.length || 0) >= perMapCap);

    // Process tournament-by-tournament (newest -> older) so matches save immediately
    for (let tIdx = 0; tIdx < targetIds.length; tIdx++) {
      if (state.sync.abort || allCoreCapped()) break;
      const tid = targetIds[tIdx];
      setTournamentSyncStatus(`Scanning ${minYear ? minYear + '+' : ''} tournament ${tIdx + 1}/${targetIds.length}: ${tid}...`);
      const tData = await pubgApiFetchRateSafe(
        `https://api.pubg.com/tournaments/${encodeURIComponent(tid)}`,
        setTournamentSyncStatus
      );
      const matches = tData?.data?.relationships?.matches?.data || [];
      const includedMap = new Map();
      (tData?.included || []).forEach((inc) => includedMap.set(inc.id, inc));

      for (let mIdx = 0; mIdx < matches.length; mIdx++) {
        if (state.sync.abort || allCoreCapped()) break;
        const m = matches[mIdx];
        if (hasMatchInAnyMapDB(m.id)) {
          skippedTotal++;
          continue;
        }
        const incAttr = includedMap.get(m.id)?.attributes;
        if (minYear > 0 && incAttr?.createdAt && !isDateAllowedByMinYear(incAttr.createdAt, minYear)) {
          oldTotal++;
          continue;
        }
        const incMapName = resolvePubgMapKey(incAttr?.mapName);
        if (perMapCap > 0 && incMapName && (state.zoneHistoryDB[incMapName]?.length || 0) >= perMapCap) {
          cappedTotal++;
          continue;
        }

        const statusPrefix = `${tid} (${mIdx + 1}/${matches.length}) • +${addedTotal} added`;
        setTournamentSyncStatus(statusPrefix);
        try {
          const res = await fetchAndIngestMatchIntoDB(
            m.id,
            'tournament',
            `${tid} #${mIdx + 1}`,
            'TOURNAMENT',
            (waitMsg) => setTournamentSyncStatus(`${statusPrefix} • ${waitMsg}`),
            perMapCap,
            minYear
          );
          if (res === 'added') addedTotal++;
          else if (res === 'skipped') skippedTotal++;
          else if (res === 'too_old') oldTotal++;
          else if (res === 'capped') cappedTotal++;
          else failedTotal++;
        } catch (err) {
          failedTotal++;
          if (String(err.message).includes('401')) throw err;
        }
        if (!state.sync.abort) await sleepMs(1600);
      }
    }

    const doneMsg = state.sync.abort
      ? `Stopped • +${addedTotal} added (${skippedTotal} existing, ${oldTotal} <${minYear}).`
      : allCoreCapped()
        ? `Target ${perMapCap}/map reached! +${addedTotal} added (${oldTotal} <${minYear}).`
        : `Synced +${addedTotal} (${minYear ? minYear + '+' : 'all'}) • ${skippedTotal} existing, ${oldTotal} <${minYear}, ${failedTotal} skipped.`;
    setTournamentSyncStatus(doneMsg);
    if (addedTotal > 0) {
      showToast(`Added ${addedTotal} new tournament match(es) to Prediction DB!`);
      if (isPredictMode() && state.prediction.p1 && state.prediction.results) runZonePrediction();
    } else if (mode === 'manual') {
      showToast(doneMsg);
    }
  } catch (err) {
    const errMsg = `Sync failed: ${err.message}`;
    setTournamentSyncStatus(errMsg);
    if (mode === 'manual') showToast(errMsg, 4500);
  } finally {
    state.sync.running = false;
    state.sync.abort = false;
    state.sync.lastRunAt = Date.now();
    syncTournamentControlsUI();
  }
}

async function syncListedMatchesToDB() {
  if (!state.isAdmin || state.sync.running) return;
  const items = state.sync.lastListedMatches || [];
  if (!items.length) {
    showToast('No matches listed to sync.');
    return;
  }

  state.sync.running = true;
  state.sync.abort = false;
  syncTournamentControlsUI();
  setApiStatus(`Syncing ${items.length} listed match(es) to Prediction DB...`, 'info');

  let added = 0;
  let skipped = 0;
  try {
    for (let i = 0; i < items.length; i++) {
      if (state.sync.abort) break;
      const item = items[i];
      if (hasMatchInAnyMapDB(item.id)) {
        skipped++;
        continue;
      }
      const msg = `Syncing ${i + 1}/${items.length} (+${added} added)...`;
      setApiStatus(msg, 'info');
      setTournamentSyncStatus(msg);
      try {
        const res = await fetchAndIngestMatchIntoDB(
          item.id,
          item.shard || state.shard,
          item.label || `Match ${i + 1}`,
          (item.shard || state.shard).toUpperCase(),
          (waitMsg) => setApiStatus(`Syncing ${i + 1}/${items.length} • ${waitMsg}`, 'info')
        );
        if (res === 'added') added++;
      } catch (err) {
        if (String(err.message).includes('401')) throw err;
      }
      if (i < items.length - 1 && !state.sync.abort) await sleepMs(1600);
    }
    const done = `Synced +${added} match(es) to Prediction DB (${skipped} already stored).`;
    setApiStatus(done, 'success');
    setTournamentSyncStatus(done);
    showToast(done);
  } catch (err) {
    setApiStatus(err.message, 'error');
    showToast(err.message, 4500);
  } finally {
    state.sync.running = false;
    state.sync.abort = false;
    syncTournamentControlsUI();
  }
}

function toggleBulkUuidBox() {
  document.getElementById('adminBulkUuidBox')?.classList.toggle('hidden');
}

async function importMatchesByUuidList() {
  if (!state.isAdmin || state.sync.running) return;
  const raw = document.getElementById('adminBulkUuidInput')?.value || '';
  const shard = document.getElementById('adminBulkShardSelect')?.value || 'tournament';
  const matches = raw.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || [];
  const uniqueIds = Array.from(new Set(matches.map((s) => s.toLowerCase())));

  if (!uniqueIds.length) {
    showToast('No valid Match UUIDs found in text box.');
    return;
  }

  state.sync.running = true;
  state.sync.abort = false;
  syncTournamentControlsUI();

  let added = 0;
  let skipped = 0;
  try {
    for (let i = 0; i < uniqueIds.length; i++) {
      if (state.sync.abort) break;
      const id = uniqueIds[i];
      if (hasMatchInAnyMapDB(id)) {
        skipped++;
        continue;
      }
      setTournamentSyncStatus(`Ingesting UUID ${i + 1}/${uniqueIds.length} (+${added} added)...`);
      try {
        const res = await fetchAndIngestMatchIntoDB(
          id,
          shard,
          `UUID ${id.slice(0, 8)}`,
          shard.toUpperCase(),
          (waitMsg) => setTournamentSyncStatus(`UUID ${i + 1}/${uniqueIds.length} • ${waitMsg}`)
        );
        if (res === 'added') added++;
      } catch (err) {
        if (String(err.message).includes('401')) throw err;
      }
      if (i < uniqueIds.length - 1 && !state.sync.abort) await sleepMs(1800);
    }
    const msg = `UUID Ingest: +${added} added (${skipped} already in DB).`;
    setTournamentSyncStatus(msg);
    showToast(msg);
    if (added > 0) document.getElementById('adminBulkUuidInput').value = '';
  } catch (err) {
    setTournamentSyncStatus(`Error: ${err.message}`);
    showToast(err.message, 4500);
  } finally {
    state.sync.running = false;
    state.sync.abort = false;
    syncTournamentControlsUI();
  }
}

/**
 * Extracts normalized per-match phase transitions and shrink ratios from a stored match record.
 */
function buildMatchTrajectory(rec) {
  if (!rec || !Array.isArray(rec.phases) || rec.phases.length < 2) return null;
  const sorted = rec.phases
    .filter((p) => p && Number.isFinite(p.phase) && Number.isFinite(p.nx) && Number.isFinite(p.ny) && Number.isFinite(p.nr))
    .slice()
    .sort((a, b) => a.phase - b.phase);
  if (sorted.length < 2 || sorted[0].phase !== 1) return null;

  const byPhase = new Map();
  sorted.forEach((p) => byPhase.set(p.phase, p));
  const p1 = byPhase.get(1);
  if (!p1) return null;

  const steps = {};
  let maxPhase = 1;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    if (cur.phase <= prev.phase) continue;
    const dx = cur.nx - prev.nx;
    const dy = cur.ny - prev.ny;
    const dist = Math.hypot(dx, dy);
    const maxShift = Math.max(0.0001, prev.nr - cur.nr);
    const ratio = clamp(dist / maxShift, 0, 1);
    const shrinkRatio = clamp(cur.nr / Math.max(0.0001, prev.nr), 0.25, 0.85);
    steps[cur.phase] = {
      phase: cur.phase,
      prevPhase: prev.phase,
      fromX: prev.nx,
      fromY: prev.ny,
      toX: cur.nx,
      toY: cur.ny,
      toR: cur.nr,
      ux: dist > 0.0001 ? dx / dist : 0,
      uy: dist > 0.0001 ? dy / dist : 0,
      ratio,
      shrinkRatio
    };
    maxPhase = cur.phase;
  }
  if (!Object.keys(steps).length) return null;
  return {
    id: rec.id,
    label: rec.label || rec.id,
    sourceTag: rec.sourceTag || 'LIVE',
    matchDate: rec.matchDate || '',
    p1,
    sorted,
    byPhase,
    steps,
    maxPhase
  };
}

function computeMapModelStats(mapKey) {
  const allReal = (state.zoneHistoryDB[mapKey] || []).filter((r) => r.source !== 'seed');
  const selected = allReal.filter((r) => r.enabled !== false);
  const pullByPhase = {};
  const dirVectors = [];
  const trajectories = [];
  let totalPullSum = 0;
  let totalShifts = 0;
  let hardShifts = 0;

  selected.forEach((rec) => {
    const traj = buildMatchTrajectory(rec);
    if (traj) trajectories.push(traj);

    for (let i = 1; i < rec.phases.length; i++) {
      const prev = rec.phases[i - 1];
      const cur = rec.phases[i];
      const dx = cur.nx - prev.nx;
      const dy = cur.ny - prev.ny;
      const dist = Math.hypot(dx, dy);
      const maxShift = Math.max(0.0001, prev.nr - cur.nr);
      const ratio = clamp(dist / maxShift, 0, 1);

      if (!pullByPhase[cur.phase]) pullByPhase[cur.phase] = { sum: 0, w: 0 };
      pullByPhase[cur.phase].sum += ratio;
      pullByPhase[cur.phase].w += 1;

      totalPullSum += ratio;
      totalShifts += 1;
      if (ratio > 0.7) hardShifts += 1;

      if (dist > 0.0005) {
        dirVectors.push({
          phase: cur.phase,
          fromX: prev.nx,
          fromY: prev.ny,
          ux: dx / dist,
          uy: dy / dist,
          ratio,
          weight: 1
        });
      }
    }
  });

  const avgPullRatio = totalShifts ? totalPullSum / totalShifts : null;
  return {
    totalStored: allReal.length,
    selectedCount: selected.length,
    avgPullRatio,
    avgPullPct: avgPullRatio !== null ? Math.round(avgPullRatio * 100) : null,
    hardShiftPct: totalShifts ? Math.round((hardShifts / totalShifts) * 100) : null,
    pullByPhase,
    dirVectors,
    trajectories
  };
}

function updatePredictionStatsUI() {
  const mapKey = state.prediction.mapKey;
  const stats = computeMapModelStats(mapKey);
  document.getElementById('predMapCountBadge').textContent = stats.selectedCount
    ? `${stats.selectedCount} real match${stats.selectedCount === 1 ? '' : 'es'}`
    : 'No real data';
  document.getElementById('predLiveCountBadge').textContent = `${stats.selectedCount} / ${stats.totalStored} selected`;
  document.getElementById('statAvgPull').textContent = stats.avgPullPct !== null ? `${stats.avgPullPct}%` : '--%';
  document.getElementById('statHardShift').textContent = stats.hardShiftPct !== null ? `${stats.hardShiftPct}%` : '--%';
  document.getElementById('statSamples').textContent = stats.selectedCount;
  renderAdminMapCountsStrip();
}

function changePredictionMap(mapKey) {
  state.customMapImg = null;
  state.prediction.mapKey = mapKey;
  state.prediction.p1 = null;
  state.prediction.results = null;
  state.prediction.selectedBranch = 0;
  state.prediction.selectedMatchId = null;
  state.prediction.placingP1 = false;
  syncMapSelectUI(mapKey);
  updatePlaceP1ButtonUI();
  loadMapAsset(mapKey);
  updatePredictionStatsUI();
  renderAdminDbMatchesList();
  renderPredictionResultsCard();
  renderPredictionRightPanel();
  updatePredictFooter();
  resetCamera();
  requestRender();
}

function togglePlaceP1Mode() {
  if (typeof isPredictTabLocked === 'function' && isPredictTabLocked()) {
    showToast('Zone Prediction is currently under development.');
    return;
  }
  state.prediction.placingP1 = !state.prediction.placingP1;
  updatePlaceP1ButtonUI();
  if (state.prediction.placingP1) {
    document.getElementById('hudPredictHint').textContent = 'Click anywhere on the map to drop Phase 1 circle';
    canvas.style.cursor = 'crosshair';
  } else {
    canvas.style.cursor = 'grab';
    updatePredictFooter();
  }
}

function updatePlaceP1ButtonUI() {
  const btn = document.getElementById('btnPlaceP1');
  if (!btn) return;
  if (state.prediction.placingP1) {
    btn.className = 'py-2 px-2.5 rounded-xl bg-emerald-500/25 border border-emerald-400 text-xs font-extrabold text-emerald-300 transition ring-2 ring-emerald-400/40';
    btn.textContent = 'Click Map...';
  } else {
    btn.className = 'py-2 px-2.5 rounded-xl bg-pubg-dark hover:bg-slate-800 border border-emerald-500/50 text-xs font-bold text-emerald-400 transition';
    btn.textContent = '+ Place P1';
  }
}

function useLoadedMatchP1() {
  const p1 = state.match?.phases?.[0];
  if (!p1) {
    showToast('No Phase 1 found in the loaded match.');
    return;
  }
  state.prediction.mapKey = state.match.mapKey;
  syncMapSelectUI(state.match.mapKey);
  loadMapAsset(state.match.mapKey);
  state.prediction.p1 = { nx: p1.nx, ny: p1.ny, nr: p1.nr };
  state.prediction.placingP1 = false;
  updatePlaceP1ButtonUI();
  updatePredictionStatsUI();
  renderAdminDbMatchesList();
  runZonePrediction();
}

function clearPrediction() {
  state.prediction.p1 = null;
  state.prediction.results = null;
  state.prediction.selectedBranch = 0;
  state.prediction.selectedMatchId = null;
  state.prediction.placingP1 = false;
  state.prediction.selectedBranch = 0;
  updatePlaceP1ButtonUI();
  renderPredictionResultsCard();
  renderPredictionRightPanel();
  updatePredictFooter();
  requestRender();
}

function updatePredictSettings() {
  const prevMode = state.prediction.p1SizeMode;
  state.prediction.p1SizeMode = document.getElementById('predRulesetSelect').value;
  state.prediction.maxDepth = Number(document.getElementById('predDepthSelect').value) || 6;
  state.prediction.showCloud = document.getElementById('predShowCloud').checked;
  state.prediction.showPaths = document.getElementById('predShowPaths').checked;
  state.prediction.showHeat = document.getElementById('predShowHeat').checked;

  if (state.prediction.p1 && prevMode !== state.prediction.p1SizeMode) {
    const info = PUBG_MAPS[state.prediction.mapKey] || PUBG_MAPS.Baltic_Main;
    state.prediction.p1.nr = info.p1RadiusNorm[state.prediction.p1SizeMode] || 0.23;
  }
  if (state.prediction.p1 && state.prediction.results) {
    runZonePrediction();
  } else {
    requestRender();
  }
}

function updatePredictFooter() {
  const info = PUBG_MAPS[state.prediction.mapKey] || PUBG_MAPS.Baltic_Main;
  const p1 = state.prediction.p1;
  const footer = document.getElementById('predictFooterStatus');
  const hint = document.getElementById('hudPredictHint');
  if (!p1) {
    footer.textContent = 'No P1 placed • Click "Place P1" then tap the map';
    hint.textContent = 'Click "+ Place P1" then click anywhere on the map';
  } else {
    const grid = getGridSquare(p1.nx, p1.ny, info);
    const radM = Math.round((p1.nr * info.sizeCm) / 100);
    footer.textContent = `P1 @ Grid ${grid} (R=${radM}m) • Drag P1 center dot to fine-tune`;
    if (state.prediction.results) {
      const mInfo = state.prediction.results.matchSummary;
      const total = state.prediction.results.modelStats.selectedCount;
      hint.textContent = mInfo
        ? `Matched ${mInfo.closeCount} close P1 / ${total} ${info.name} matches (nearest P1: ${mInfo.nearestMeters}m)`
        : `Projected from ${total} real ${info.name} match(es)`;
    } else {
      hint.textContent = `P1 placed @ Grid ${grid} — Click "Analyze Zones"`;
    }
  }
}

/**
 * Scores every historical match against the placed P1 circle using an adaptive Gaussian kernel.
 */
function scoreP1Similarity(trajectories, p1, mapInfo) {
  const closeThreshold = Math.max(0.09, p1.nr * 0.45);
  const scored = trajectories.map((traj) => {
    const d1 = Math.hypot(traj.p1.nx - p1.nx, traj.p1.ny - p1.ny);
    const dr = Math.abs(traj.p1.nr - p1.nr);
    return { traj, d1, dr };
  });

  const sortedD = scored.map((s) => s.d1).sort((a, b) => a - b);
  const closeCount = sortedD.filter((d) => d <= closeThreshold).length;
  const nearestD = sortedD[0] ?? 0;

  let sigma;
  if (closeCount >= 12) {
    const kth = sortedD[Math.min(sortedD.length - 1, Math.max(11, Math.floor(closeCount * 0.35)))];
    sigma = clamp(kth, 0.045, 0.095);
  } else if (sortedD.length >= 10) {
    const idx = Math.min(sortedD.length - 1, Math.max(4, Math.floor(sortedD.length * 0.18)));
    sigma = clamp(sortedD[idx], 0.075, 0.18);
  } else {
    const med = sortedD[Math.floor(sortedD.length / 2)] || 0.15;
    sigma = clamp(med * 0.85, 0.10, 0.25);
  }

  const rSigma = Math.max(0.03, p1.nr * 0.38);
  const weighted = scored.map((s) => {
    const spatialW = Math.exp(-0.5 * (s.d1 / sigma) ** 2);
    const radiusW = Math.exp(-0.5 * (s.dr / rSigma) ** 2);
    const weight = spatialW * (0.75 + 0.25 * radiusW) + 1e-6;
    return { ...s, weight };
  }).sort((a, b) => b.weight - a.weight);

  return {
    weighted,
    closeCount,
    sigma,
    nearestMeters: Math.round((nearestD * mapInfo.sizeCm) / 100)
  };
}

/**
 * Replays a historical match's phase-by-phase shifts anchored at the placed P1 circle,
 * blending in the real map endpoint when the historical P1 placement is close.
 */
function projectMatchOntoPlacedP1(scoredMatch, p1, maxDepth, model) {
  const { traj, d1, weight } = scoredMatch;
  const anchorAlpha = 0.45 * Math.exp(-0.5 * (d1 / 0.085) ** 2);

  const phases = {};
  let cur = { nx: p1.nx, ny: p1.ny, nr: p1.nr };
  let totalRatio = 0;
  let ratioCount = 0;

  for (let p = 2; p <= maxDepth; p++) {
    const step = traj.steps[p];
    const histEntry = model.pullByPhase[p];
    const shrink = step ? step.shrinkRatio : (PHASE_SHRINK_RATIOS[p] || 0.5);
    const nextR = cur.nr * shrink;
    const maxShift = Math.max(0.0002, cur.nr - nextR);

    let stepUx = 0;
    let stepUy = 0;
    let pullRatio = histEntry && histEntry.w > 0 ? histEntry.sum / histEntry.w : (model.avgPullRatio || 0.5);

    if (step) {
      stepUx = step.ux;
      stepUy = step.uy;
      pullRatio = step.ratio;
    } else if (traj.steps[traj.maxPhase]) {
      const lastStep = traj.steps[traj.maxPhase];
      stepUx = lastStep.ux;
      stepUy = lastStep.uy;
      pullRatio = clamp(lastStep.ratio * 0.85, 0.08, 0.9);
    }

    const dist = maxShift * clamp(pullRatio, 0, 1);
    let nx = cur.nx + stepUx * dist;
    let ny = cur.ny + stepUy * dist;

    const realPhase = traj.byPhase.get(p);
    if (realPhase && anchorAlpha > 0.02) {
      nx = nx * (1 - anchorAlpha) + realPhase.nx * anchorAlpha;
      ny = ny * (1 - anchorAlpha) + realPhase.ny * anchorAlpha;
    }

    const dFromPrev = Math.hypot(nx - cur.nx, ny - cur.ny);
    if (dFromPrev > maxShift) {
      nx = cur.nx + ((nx - cur.nx) / dFromPrev) * maxShift;
      ny = cur.ny + ((ny - cur.ny) / dFromPrev) * maxShift;
    }

    const actualRatio = clamp(Math.hypot(nx - cur.nx, ny - cur.ny) / maxShift, 0, 1);
    totalRatio += actualRatio;
    ratioCount++;

    phases[p] = { nx, ny, nr: nextR, ratio: actualRatio };
    cur = { nx, ny, nr: nextR };
  }

  const p2 = phases[2] || cur;
  const end = phases[maxDepth] || cur;
  return {
    id: traj.id,
    d1,
    weight,
    avgRatio: ratioCount ? totalRatio / ratioCount : 0.5,
    phases,
    featX: p2.nx * 0.35 + end.nx * 0.65,
    featY: p2.ny * 0.35 + end.ny * 0.65,
    endX: end.nx,
    endY: end.ny
  };
}

/**
 * Clusters projected match trajectories via deterministic weighted K-Means++ into up to 3 scenarios.
 */
function clusterProjectedTrajectories(projected, maxClusters = 3) {
  if (!projected.length) return [];
  const k = Math.min(maxClusters, projected.length);

  const centroids = [{ x: projected[0].featX, y: projected[0].featY }];
  while (centroids.length < k) {
    let bestItem = null;
    let bestScore = -1;
    for (let i = 0; i < projected.length; i++) {
      const m = projected[i];
      let minDist2 = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const d2 = (m.featX - centroids[c].x) ** 2 + (m.featY - centroids[c].y) ** 2;
        if (d2 < minDist2) minDist2 = d2;
      }
      const score = minDist2 * m.weight;
      if (score > bestScore) {
        bestScore = score;
        bestItem = m;
      }
    }
    if (!bestItem || bestScore <= 1e-9) break;
    centroids.push({ x: bestItem.featX, y: bestItem.featY });
  }

  const assignments = new Array(projected.length).fill(0);
  for (let iter = 0; iter < 15; iter++) {
    let changed = false;
    for (let i = 0; i < projected.length; i++) {
      const m = projected[i];
      let bestC = 0;
      let bestD2 = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const d2 = (m.featX - centroids[c].x) ** 2 + (m.featY - centroids[c].y) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestC = c;
        }
      }
      if (assignments[i] !== bestC) {
        assignments[i] = bestC;
        changed = true;
      }
    }

    const sums = centroids.map(() => ({ w: 0, x: 0, y: 0 }));
    for (let i = 0; i < projected.length; i++) {
      const c = assignments[i];
      sums[c].w += projected[i].weight;
      sums[c].x += projected[i].featX * projected[i].weight;
      sums[c].y += projected[i].featY * projected[i].weight;
    }
    for (let c = 0; c < centroids.length; c++) {
      if (sums[c].w > 0) {
        centroids[c].x = sums[c].x / sums[c].w;
        centroids[c].y = sums[c].y / sums[c].w;
      }
    }
    if (!changed) break;
  }

  const rawClusters = centroids.map(() => ({ items: [], totalW: 0 }));
  for (let i = 0; i < projected.length; i++) {
    const c = assignments[i];
    rawClusters[c].items.push(projected[i]);
    rawClusters[c].totalW += projected[i].weight;
  }

  const nonEmpty = rawClusters.filter((c) => c.items.length > 0).sort((a, b) => b.totalW - a.totalW);
  const merged = [];
  nonEmpty.forEach((cl) => {
    const avgEndX = cl.items.reduce((s, m) => s + m.endX * m.weight, 0) / cl.totalW;
    const avgEndY = cl.items.reduce((s, m) => s + m.endY * m.weight, 0) / cl.totalW;
    const existing = merged.find((target) => Math.hypot(target.endX - avgEndX, target.endY - avgEndY) < 0.035);
    if (existing) {
      existing.items.push(...cl.items);
      existing.totalW += cl.totalW;
      existing.endX = existing.items.reduce((s, m) => s + m.endX * m.weight, 0) / existing.totalW;
      existing.endY = existing.items.reduce((s, m) => s + m.endY * m.weight, 0) / existing.totalW;
    } else {
      merged.push({ items: [...cl.items], totalW: cl.totalW, endX: avgEndX, endY: avgEndY });
    }
  });

  return merged.sort((a, b) => b.totalW - a.totalW);
}

function runZonePrediction() {
  if (typeof isPredictTabLocked === 'function' && isPredictTabLocked()) {
    showToast('Zone Prediction is currently under development.');
    return;
  }
  const p1 = state.prediction.p1;
  if (!p1) {
    showToast('Place your Phase 1 circle on the map first!');
    togglePlaceP1Mode();
    return;
  }

  const mapKey = state.prediction.mapKey;
  const mapInfo = PUBG_MAPS[mapKey] || PUBG_MAPS.Baltic_Main;
  const model = computeMapModelStats(mapKey);

  // Strict real-data guard: refuse to hallucinate when 0 real matches are selected
  if (model.selectedCount === 0 || model.trajectories.length === 0 || model.avgPullRatio === null) {
    state.prediction.results = null;
    renderPredictionResultsCard();
    renderPredictionRightPanel();
    updatePredictFooter();
    requestRender();
    showToast(`No selected real matches in ${mapInfo.name} DB. Ask Admin to add & select real matches.`, 4500);
    return;
  }

  const maxDepth = state.prediction.maxDepth;
  const sim = scoreP1Similarity(model.trajectories, p1, mapInfo);
  const projected = sim.weighted.map((s) => projectMatchOntoPlacedP1(s, p1, maxDepth, model));
  const clusters = clusterProjectedTrajectories(projected, 3);
  const totalClusterW = clusters.reduce((acc, c) => acc + c.totalW, 0) || 1;
  const branchPalette = ['#10B981', '#F2A900', '#38BDF8'];

  const buildBranchFromCluster = (cluster, rank, prob) => {
    const phases = [{
      phase: 1,
      nx: p1.nx,
      ny: p1.ny,
      nr: p1.nr,
      radiusMeters: Math.round((p1.nr * mapInfo.sizeCm) / 100),
      grid: getGridSquare(p1.nx, p1.ny, mapInfo),
      shiftMeters: 0,
      shiftRatio: 0,
      bearing: { deg: 0, dir: '—' }
    }];

    let cur = { nx: p1.nx, ny: p1.ny, nr: p1.nr };
    for (let p = 2; p <= maxDepth; p++) {
      let sumX = 0;
      let sumY = 0;
      let sumR = 0;
      let wSum = 0;
      cluster.items.forEach((m) => {
        const ph = m.phases[p];
        if (!ph) return;
        sumX += ph.nx * m.weight;
        sumY += ph.ny * m.weight;
        sumR += ph.nr * m.weight;
        wSum += m.weight;
      });

      const nextR = wSum > 0 ? (sumR / wSum) : cur.nr * (PHASE_SHRINK_RATIOS[p] || 0.5);
      const maxShift = Math.max(0.0002, cur.nr - nextR);
      let nx = wSum > 0 ? (sumX / wSum) : cur.nx;
      let ny = wSum > 0 ? (sumY / wSum) : cur.ny;

      // Guarantee circle stays strictly inside previous phase
      const dFromPrev = Math.hypot(nx - cur.nx, ny - cur.ny);
      if (dFromPrev > maxShift) {
        nx = cur.nx + ((nx - cur.nx) / dFromPrev) * maxShift;
        ny = cur.ny + ((ny - cur.ny) / dFromPrev) * maxShift;
      }

      const dx = nx - cur.nx;
      const dy = ny - cur.ny;
      const actualDist = Math.hypot(dx, dy);
      phases.push({
        phase: p,
        nx,
        ny,
        nr: nextR,
        radiusMeters: Math.round((nextR * mapInfo.sizeCm) / 100),
        grid: getGridSquare(nx, ny, mapInfo),
        shiftMeters: Math.round((actualDist * mapInfo.sizeCm) / 100),
        shiftRatio: Math.min(100, Math.round((actualDist / maxShift) * 100)),
        bearing: getCompassBearing(dx, dy)
      });
      cur = { nx, ny, nr: nextR };
    }

    const endPh = phases[phases.length - 1];
    const netDx = endPh.nx - p1.nx;
    const netDy = endPh.ny - p1.ny;
    const netDir = Math.hypot(netDx, netDy) > 0.01 ? getCompassBearing(netDx, netDy).dir : 'Center';
    const avgClusterPull = cluster.items.reduce((s, m) => s + m.avgRatio * m.weight, 0) / (cluster.totalW || 1);
    const labelPrefix = rank === 1 ? 'Primary Pull' : avgClusterPull > 0.62 ? 'Hard Shift' : 'Alt Shift';

    const topMatchWeight = projected[0]?.weight || 1;
    const activeMatchCount = Math.max(
      1,
      cluster.items.filter((m) => m.weight >= topMatchWeight * 0.05).length
    );

    return {
      rank,
      title: `${labelPrefix} • ${netDir}`,
      color: branchPalette[rank - 1] || '#94A3B8',
      prob,
      matchCount: activeMatchCount,
      phases
    };
  };

  // Assign integer probabilities summing to 100% strictly from cluster similarity weights
  let remainingPct = 100;
  const topPaths = clusters.map((cluster, idx) => {
    const pct = idx === clusters.length - 1
      ? Math.max(1, remainingPct)
      : Math.max(1, Math.round((cluster.totalW / totalClusterW) * 100));
    remainingPct -= pct;
    return buildBranchFromCluster(cluster, idx + 1, pct);
  });

  // Build empirical P2 candidate cloud from top P1-matched real matches (sorted by similarity)
  const cloudCircles = projected.slice(0, 18).map((m) => ({
    phase: 2,
    nx: m.phases[2]?.nx ?? p1.nx,
    ny: m.phases[2]?.ny ?? p1.ny,
    nr: m.phases[2]?.nr ?? (p1.nr * PHASE_SHRINK_RATIOS[2])
  }));

  // Build spatial density hotspots from projected endgame centers of P1-similar matches
  const cellMap = new Map();
  const gridRes = 40;
  projected.slice(0, Math.min(projected.length, 150)).forEach((m) => {
    const gx = clamp(Math.floor(m.endX * gridRes), 0, gridRes - 1);
    const gy = clamp(Math.floor(m.endY * gridRes), 0, gridRes - 1);
    const key = `${gx},${gy}`;
    const entry = cellMap.get(key) || { w: 0, sx: 0, sy: 0 };
    entry.w += m.weight;
    entry.sx += m.endX * m.weight;
    entry.sy += m.endY * m.weight;
    cellMap.set(key, entry);
  });
  const sortedCells = [...cellMap.values()].sort((a, b) => b.w - a.w).slice(0, 18);
  const maxCellW = sortedCells[0]?.w || 1;
  const hotspots = sortedCells.map((c) => ({
    nx: c.sx / c.w,
    ny: c.sy / c.w,
    weight: clamp(c.w / maxCellW, 0.1, 1),
    color: topPaths[0]?.color || '#F43F5E'
  }));

/**
 * Builds detailed historical match cards (sorted by closest P1 circle placement)
 * including each match's exact observed circles and phase-by-phase shifts.
 */
function buildMatchedHistoryEntries(sim, p1, mapInfo, limit = 10) {
  const closeThreshold = Math.max(0.09, p1.nr * 0.45);
  const byClosestP1 = sim.weighted.slice().sort((a, b) => a.d1 - b.d1).slice(0, limit);

  return byClosestP1.map((item) => {
    const { traj, d1 } = item;
    const p1DistMeters = Math.round((d1 * mapInfo.sizeCm) / 100);
    const similarityPct = Math.round(Math.exp(-0.5 * (d1 / Math.max(0.03, sim.sigma)) ** 2) * 100);
    const phases = traj.sorted.map((ph, idx) => {
      if (idx === 0) {
        return {
          phase: ph.phase,
          nx: ph.nx,
          ny: ph.ny,
          nr: ph.nr,
          radiusMeters: Math.round((ph.nr * mapInfo.sizeCm) / 100),
          grid: getGridSquare(ph.nx, ph.ny, mapInfo),
          shiftMeters: 0,
          shiftRatio: 0,
          bearing: { deg: 0, dir: '—' }
        };
      }
      const prev = traj.sorted[idx - 1];
      const dx = ph.nx - prev.nx;
      const dy = ph.ny - prev.ny;
      const dist = Math.hypot(dx, dy);
      const maxShift = Math.max(0.0001, prev.nr - ph.nr);
      return {
        phase: ph.phase,
        nx: ph.nx,
        ny: ph.ny,
        nr: ph.nr,
        radiusMeters: Math.round((ph.nr * mapInfo.sizeCm) / 100),
        grid: getGridSquare(ph.nx, ph.ny, mapInfo),
        shiftMeters: Math.round((dist * mapInfo.sizeCm) / 100),
        shiftRatio: Math.min(100, Math.round((dist / maxShift) * 100)),
        bearing: dist > 0.0002 ? getCompassBearing(dx, dy) : { deg: 0, dir: 'Hold' }
      };
    });

    const p2 = phases[1] || phases[0];
    const last = phases[phases.length - 1];
    return {
      id: traj.id,
      label: traj.label,
      sourceTag: traj.sourceTag,
      matchDate: traj.matchDate,
      p1DistMeters,
      isClose: d1 <= closeThreshold,
      similarityPct,
      p1Grid: phases[0]?.grid || '--',
      p2Summary: p2 ? `P2 ${p2.grid} (${p2.shiftMeters}m ${p2.bearing.dir})` : '--',
      endSummary: last ? `P${last.phase} ${last.grid}` : '--',
      phases
    };
  });
}

  const matchedMatches = buildMatchedHistoryEntries(sim, p1, mapInfo, 10);

  state.prediction.results = {
    cloudCircles,
    topPaths,
    hotspots,
    matchedMatches,
    modelStats: model,
    matchSummary: {
      closeCount: sim.closeCount,
      nearestMeters: sim.nearestMeters,
      sigmaMeters: Math.round((sim.sigma * mapInfo.sizeCm) / 100)
    },
    maxDepth
  };
  state.prediction.selectedBranch = 0;
  state.prediction.selectedMatchId = null;
  state.prediction.isAnimating = true;
  state.prediction.animStartTs = performance.now();
  state.prediction.animProgress = 0;

  renderPredictionResultsCard();
  renderPredictionRightPanel();
  updatePredictFooter();
  zoomToCircle(p1.nx, p1.ny, p1.nr * 1.15);
  requestRender();
}

function selectPredictionBranch(rank) {
  state.prediction.selectedBranch = state.prediction.selectedBranch === rank ? 0 : rank;
  state.prediction.selectedMatchId = null;
  renderPredictionResultsCard();
  renderPredictionRightPanel();
  requestRender();
}

function selectMatchedHistoryMatch(matchId) {
  state.prediction.selectedMatchId = state.prediction.selectedMatchId === matchId ? null : matchId;
  renderPredictionResultsCard();
  renderPredictionRightPanel();
  requestRender();
}

function renderPredictionResultsCard() {
  const res = state.prediction.results;
  const card = document.getElementById('predictionResultsCard');
  if (!res) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');

  const n = res.modelStats.selectedCount;
  const closeN = res.matchSummary?.closeCount ?? 0;
  document.getElementById('predConfidenceBadge').textContent = closeN
    ? `${closeN} close / ${n} matches`
    : `${n} real match${n === 1 ? '' : 'es'}`;

  const selected = state.prediction.selectedBranch || 0;
  const listEl = document.getElementById('predictionBranchesList');
  listEl.innerHTML = res.topPaths.map((branch) => {
    const p2 = branch.phases[1];
    const last = branch.phases[branch.phases.length - 1];
    const isFocused = selected === branch.rank;
    const isDimmed = selected !== 0 && !isFocused;
    return `
      <button onclick="selectPredictionBranch(${branch.rank})" class="w-full text-left p-2 rounded-xl bg-pubg-dark/90 border transition space-y-1 ${isFocused
        ? 'border-pubg-amber ring-1 ring-amber-500/40'
        : isDimmed
          ? 'border-pubg-border opacity-45 hover:opacity-85'
          : 'border-pubg-border hover:border-slate-500'
      }">
        <div class="flex items-center justify-between gap-1">
          <span class="text-[11px] font-bold flex items-center gap-1.5" style="color:${branch.color}">
            <span class="w-2 h-2 rounded-full" style="background:${branch.color}"></span>
            #${branch.rank} ${escapeHtml(branch.title)} ${isFocused ? '(Solo)' : ''}
          </span>
          <span class="text-xs font-mono font-extrabold text-white">${branch.prob}%</span>
        </div>
        <div class="flex items-center justify-between text-[10px] font-mono text-slate-400">
          <span>P2: <strong class="text-slate-200">${p2.grid}</strong> (${p2.shiftMeters}m ${p2.bearing.dir})</span>
          <span>End P${last.phase}: <strong class="text-pubg-amber">${last.grid}</strong> • ${branch.matchCount ?? 0}m</span>
        </div>
        <div class="w-full h-1 rounded-full bg-pubg-panel overflow-hidden">
          <div class="h-full rounded-full" style="width:${branch.prob}%; background:${branch.color}"></div>
        </div>
      </button>
    `;
  }).join('');

  const primaryEnd = res.topPaths[0]?.phases[res.topPaths[0].phases.length - 1];
  const nearestText = res.matchSummary ? ` • Nearest P1: ${res.matchSummary.nearestMeters}m` : '';
  document.getElementById('predictionHotspotSummary').innerHTML =
    `Top Endgame Anchor: <strong class="text-emerald-400">Grid ${primaryEnd?.grid || '--'}</strong>${nearestText} • Click scenario to isolate`;

  // Render matching historical P1 matches list
  const histSection = document.getElementById('matchedMatchesSection');
  const histBadge = document.getElementById('matchedMatchesCountBadge');
  const histList = document.getElementById('matchedMatchesList');
  const matched = res.matchedMatches || [];
  if (histSection && histList && histBadge) {
    if (!matched.length) {
      histSection.classList.add('hidden');
    } else {
      histSection.classList.remove('hidden');
      const closeItems = matched.filter((m) => m.isClose);
      histBadge.textContent = closeItems.length
        ? `${closeItems.length} exact/close`
        : `Top ${matched.length} closest`;

      const activeId = state.prediction.selectedMatchId;
      histList.innerHTML = matched.map((m) => {
        const isActive = activeId === m.id;
        const distBadge = m.p1DistMeters <= 150
          ? `Exact (${m.p1DistMeters}m)`
          : `Δ ${m.p1DistMeters}m`;
        return `
          <button data-match-id="${escapeHtml(m.id)}" onclick="selectMatchedHistoryMatch(this.dataset.matchId)"
            class="w-full text-left p-2 rounded-xl bg-pubg-dark/80 border transition space-y-1 ${isActive
              ? 'border-fuchsia-400 ring-1 ring-fuchsia-400/50 bg-fuchsia-950/20'
              : 'border-pubg-border hover:border-fuchsia-500/50'
            }">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-[11px] font-semibold text-white truncate" title="${escapeHtml(m.label)}">
                ${escapeHtml(m.label)}
              </span>
              <span class="shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded ${m.isClose
                ? 'bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/35'
                : 'bg-slate-800 text-slate-300'
              }">${distBadge}</span>
            </div>
            <div class="flex items-center justify-between text-[10px] font-mono text-slate-400 gap-1">
              <span class="truncate">P1 ${m.p1Grid} → ${escapeHtml(m.p2Summary)}</span>
              <span class="shrink-0 text-fuchsia-300">${escapeHtml(m.endSummary)}</span>
            </div>
          </button>
        `;
      }).join('');
    }
  }
}

function renderPredictionRightPanel() {
  const container = document.getElementById('phaseCardsContainer');
  const res = state.prediction.results;
  const stats = computeMapModelStats(state.prediction.mapKey);

  if (!res) {
    document.getElementById('rightPanelTitle').textContent = 'Predicted Zone Sequence';
    document.getElementById('rightPanelSubtitle').textContent = 'Projected from selected real matches';
    document.getElementById('phaseCountBadge').textContent = stats.selectedCount ? 'Ready' : 'No Real Data';
    document.getElementById('zoneSummaryStrip').classList.add('hidden');
    container.innerHTML = stats.selectedCount ? `
      <div class="p-4 rounded-xl bg-pubg-dark/70 border border-pubg-border text-center space-y-2">
        <div class="text-xs font-bold text-emerald-400">Ready for Zone Prediction</div>
        <p class="text-[11px] text-slate-400 leading-relaxed">
          1. Click <strong>+ Place P1</strong><br/>
          2. Drop your Phase 1 circle on the empty map<br/>
          3. Click <strong>Analyze Zones</strong> (${stats.selectedCount} real match${stats.selectedCount === 1 ? '' : 'es'} active)
        </p>
      </div>
    ` : `
      <div class="p-4 rounded-xl bg-pubg-dark/70 border border-rose-500/30 text-center space-y-2">
        <div class="text-xs font-bold text-rose-400">No Real Match Data Selected</div>
        <p class="text-[11px] text-slate-400 leading-relaxed">
          Synthetic/demo prediction data has been disabled so zones are never hallucinated.<br/>
          Unlock <strong>Admin</strong> to load and select real matches for this map.
        </p>
      </div>
    `;
    return;
  }

  // If a matched historical match is selected, show its actual zone shifts in the right panel
  const matched = state.prediction.selectedMatchId && Array.isArray(res.matchedMatches)
    ? res.matchedMatches.find((m) => m.id === state.prediction.selectedMatchId)
    : null;
  if (matched) {
    document.getElementById('rightPanelTitle').textContent = 'Matched Historical Shifts';
    document.getElementById('rightPanelSubtitle').textContent = `${matched.label} (P1 Δ ${matched.p1DistMeters}m)`;
    document.getElementById('phaseCountBadge').textContent = `${matched.similarityPct}% Match`;
    document.getElementById('zoneSummaryStrip').classList.remove('hidden');

    const hardShifts = matched.phases.filter((p) => p.shiftRatio > 70).length;
    const totalDrift = matched.phases.reduce((a, p) => a + p.shiftMeters, 0);
    const endGrid = matched.phases[matched.phases.length - 1]?.grid || '--';
    document.getElementById('sumHardShifts').textContent = hardShifts;
    document.getElementById('sumTotalDrift').textContent = `${totalDrift}m`;
    document.getElementById('sumEndGrid').textContent = endGrid;

    container.innerHTML = `
      <button onclick="selectMatchedHistoryMatch(state.prediction.selectedMatchId)"
        class="w-full py-1.5 px-2.5 rounded-lg bg-fuchsia-500/15 hover:bg-fuchsia-500/25 border border-fuchsia-500/40 text-[11px] font-bold text-fuchsia-300 transition mb-1">
        ← Back to Predicted Sequence
      </button>
    ` + matched.phases.map((p, idx) => `
      <div class="p-2.5 rounded-xl bg-pubg-dark/80 border border-fuchsia-500/30 space-y-1">
        <div class="flex items-center justify-between">
          <span class="text-xs font-mono font-bold text-fuchsia-300">P${p.phase} • Grid ${p.grid}</span>
          <span class="text-[10px] font-mono text-slate-300">${idx === 0 ? `HIST P1 (Δ ${matched.p1DistMeters}m)` : `${p.shiftRatio}% Pull`}</span>
        </div>
        <div class="flex items-center justify-between text-[11px] font-mono text-slate-400">
          <span>Radius: <strong class="text-slate-200">${p.radiusMeters}m</strong></span>
          <span>${idx === 0 ? 'Match Start' : `${p.shiftMeters}m ${p.bearing.dir}`}</span>
        </div>
      </div>
    `).join('');
    return;
  }

  document.getElementById('rightPanelTitle').textContent = 'Predicted Zone Sequence';
  document.getElementById('rightPanelSubtitle').textContent = res?.matchSummary
    ? `P1-matched from ${res.matchSummary.closeCount} close / ${stats.selectedCount} real matches`
    : 'Projected from selected real matches';

  const activeRank = state.prediction.selectedBranch || 1;
  const branch = res.topPaths.find((b) => b.rank === activeRank) || res.topPaths[0];
  document.getElementById('phaseCountBadge').textContent = `#${branch.rank} • ${branch.prob}%`;
  document.getElementById('zoneSummaryStrip').classList.remove('hidden');

  const hardShifts = branch.phases.filter((p) => p.shiftRatio > 70).length;
  const totalDrift = branch.phases.reduce((a, p) => a + p.shiftMeters, 0);
  const endGrid = branch.phases[branch.phases.length - 1]?.grid || '--';
  document.getElementById('sumHardShifts').textContent = hardShifts;
  document.getElementById('sumTotalDrift').textContent = `${totalDrift}m`;
  document.getElementById('sumEndGrid').textContent = endGrid;

  container.innerHTML = branch.phases.map((p, idx) => `
    <div class="p-2.5 rounded-xl bg-pubg-dark/80 border border-pubg-border space-y-1">
      <div class="flex items-center justify-between">
        <span class="text-xs font-mono font-bold" style="color:${branch.color}">P${p.phase} • Grid ${p.grid}</span>
        <span class="text-[10px] font-mono text-slate-300">${idx === 0 ? 'PLACED P1' : `${p.shiftRatio}% Pull`}</span>
      </div>
      <div class="flex items-center justify-between text-[11px] font-mono text-slate-400">
        <span>Radius: <strong class="text-slate-200">${p.radiusMeters}m</strong></span>
        <span>${idx === 0 ? 'Anchor' : `${p.shiftMeters}m ${p.bearing.dir}`}</span>
      </div>
    </div>
  `).join('');
}

async function handleBatchTelemetryUpload(event) {
  if (!state.isAdmin) return;
  const files = Array.from(event.target.files || []);
  if (!files.length) return;
  setLoading(true, `Importing ${files.length} real telemetry file(s)...`);
  let addedCount = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (i % 5 === 0) setLoading(true, `Importing ${i + 1}/${files.length} telemetry files...`);
    try {
      const text = await file.text();
      const raw = JSON.parse(text);
      if (!Array.isArray(raw)) continue;
      const extracted = extractZonePhasesFromTelemetry(raw);
      if (extracted.mapKey && extracted.elevCells) {
        mergeElevationSamplesIntoDB(extracted.mapKey, extracted.elevCells);
      }
      if (!extracted.mapKey || extracted.phases.length < 3) continue;
      if (state.sync.minYear > 0 && !isDateAllowedByMinYear(extracted.matchDate, state.sync.minYear)) continue;
      const matchId = file.name.replace(/\.json$/i, '');
      if (recordMatchIntoZoneDB(extracted.mapKey, matchId, extracted.phases, 'live', matchId, 'BATCH', extracted.matchDate)) {
        addedCount++;
      }
    } catch (_) { }
  }
  setLoading(false);
  updatePredictionStatsUI();
  renderAdminDbMatchesList();
  renderPredictionRightPanel();
  showToast(`Added ${addedCount} real match(es) to Prediction DB.`);
  event.target.value = '';
}

function exportZoneModelJson() {
  if (!state.isAdmin) return;
  const blob = new Blob([JSON.stringify(state.zoneHistoryDB, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pubg-zone-model-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Exported real match zone DB JSON.');
}

function handleImportModelJson(event) {
  if (!state.isAdmin) return;
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const imported = JSON.parse(e.target.result);
      if (typeof imported !== 'object' || Array.isArray(imported)) throw new Error('Invalid DB file.');
      let added = 0;
      Object.keys(imported).forEach((k) => {
        if (Array.isArray(imported[k])) {
          const existing = state.zoneHistoryDB[k] || [];
          const ids = new Set(existing.map((r) => r.id));
          imported[k].forEach((rec) => {
            // Reject legacy synthetic seed records and matches older than minYear during import
            if (!rec || rec.source === 'seed' || String(rec.id || '').startsWith('seed-')) return;
            if (!Array.isArray(rec.phases) || rec.phases.length < 3) return;
            const mDate = extractRecordMatchDate(rec);
            if (state.sync.minYear > 0 && !isDateAllowedByMinYear(mDate, state.sync.minYear)) return;
            if (!ids.has(rec.id)) {
              existing.push({
                id: rec.id,
                label: rec.label || rec.id,
                source: rec.source || 'live',
                sourceTag: rec.sourceTag || 'IMPORT',
                enabled: rec.enabled !== false,
                matchDate: mDate,
                addedAt: rec.addedAt || new Date().toISOString().slice(0, 10),
                phases: rec.phases
              });
              ids.add(rec.id);
              added++;
            }
          });
          state.zoneHistoryDB[k] = existing;
        }
      });
      saveZoneHistoryDB();
      updatePredictionStatsUI();
      renderAdminDbMatchesList();
      renderPredictionRightPanel();
      showToast(`Imported ${added} real match(es) into Prediction DB.`);
    } catch (err) {
      showToast(`Import failed: ${err.message}`);
    }
  };
  reader.readAsText(file);
  event.target.value = '';
}

