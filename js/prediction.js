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

function computeMapModelStats(mapKey) {
  const allReal = (state.zoneHistoryDB[mapKey] || []).filter((r) => r.source !== 'seed');
  const selected = allReal.filter((r) => r.enabled !== false);
  const pullByPhase = {};
  const dirVectors = [];
  let totalPullSum = 0;
  let totalShifts = 0;
  let hardShifts = 0;

  selected.forEach((rec) => {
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
    dirVectors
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
    hint.textContent = state.prediction.results
      ? `Projected from ${state.prediction.results.modelStats.selectedCount} real ${info.name} match(es)`
      : `P1 placed @ Grid ${grid} — Click "Analyze Zones"`;
  }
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
  if (model.selectedCount === 0 || model.dirVectors.length === 0 || model.avgPullRatio === null) {
    state.prediction.results = null;
    renderPredictionResultsCard();
    renderPredictionRightPanel();
    updatePredictFooter();
    requestRender();
    showToast(`No selected real matches in ${mapInfo.name} DB. Ask Admin to add & select real matches.`, 4500);
    return;
  }

  const maxDepth = state.prediction.maxDepth;

  // Compute empirical spatial drift vector strictly from selected real matches near P1
  let sumUx = 0, sumUy = 0, totalW = 0;
  const weightedVectors = model.dirVectors.map((v) => {
    const d = Math.hypot(v.fromX - p1.nx, v.fromY - p1.ny);
    const proxW = v.weight / (0.06 + d * 4.0);
    sumUx += v.ux * proxW;
    sumUy += v.uy * proxW;
    totalW += proxW;
    return { ...v, proxW };
  });

  const baseAngle = (sumUx !== 0 || sumUy !== 0)
    ? Math.atan2(sumUy, sumUx)
    : Math.atan2(model.dirVectors[0].uy, model.dirVectors[0].ux);

  // Group real historical shift vectors into empirical shift regimes
  const buckets = [
    { key: 'primary', title: 'Primary Real Pull', color: '#10B981', w: 0, sumUx: 0, sumUy: 0, sumRatio: 0, byPhase: {} },
    { key: 'hard', title: 'Hard / Edge Shift', color: '#F2A900', w: 0, sumUx: 0, sumUy: 0, sumRatio: 0, byPhase: {} },
    { key: 'hold', title: 'Center / Counter Hold', color: '#38BDF8', w: 0, sumUx: 0, sumUy: 0, sumRatio: 0, byPhase: {} }
  ];

  weightedVectors.forEach((v) => {
    const ang = Math.atan2(v.uy, v.ux);
    const diff = Math.atan2(Math.sin(ang - baseAngle), Math.cos(ang - baseAngle));
    let b;
    if (v.ratio > 0.70 || (Math.abs(diff) > Math.PI / 3 && v.ratio > 0.40)) {
      b = buckets[1];
    } else if (v.ratio <= 0.38 || Math.abs(diff) > (2 * Math.PI) / 3) {
      b = buckets[2];
    } else {
      b = buckets[0];
    }
    b.w += v.proxW;
    b.sumUx += v.ux * v.proxW;
    b.sumUy += v.uy * v.proxW;
    b.sumRatio += v.ratio * v.proxW;
    if (!b.byPhase[v.phase]) b.byPhase[v.phase] = { w: 0, sumUx: 0, sumUy: 0, sumRatio: 0 };
    b.byPhase[v.phase].w += v.proxW;
    b.byPhase[v.phase].sumUx += v.ux * v.proxW;
    b.byPhase[v.phase].sumUy += v.uy * v.proxW;
    b.byPhase[v.phase].sumRatio += v.ratio * v.proxW;
  });

  const activeBuckets = buckets.filter((b) => b.w > 0).sort((a, b) => b.w - a.w);
  const totalBucketW = activeBuckets.reduce((acc, b) => acc + b.w, 0) || 1;

  const buildBranchFromBucket = (bucket, rank, prob) => {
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
    const bucketAngle = (bucket.sumUx !== 0 || bucket.sumUy !== 0)
      ? Math.atan2(bucket.sumUy, bucket.sumUx)
      : baseAngle;
    const bucketAvgRatio = bucket.sumRatio / bucket.w;
    const pullScale = clamp(bucketAvgRatio / Math.max(0.05, model.avgPullRatio), 0.35, 1.55);

    for (let p = 2; p <= maxDepth; p++) {
      const nextR = cur.nr * (PHASE_SHRINK_RATIOS[p] || 0.5);
      const maxShift = Math.max(0.0004, cur.nr - nextR);
      const phaseBucket = bucket.byPhase[p];
      const histEntry = model.pullByPhase[p];

      let pullRatio;
      let stepAngle = bucketAngle;
      if (phaseBucket && phaseBucket.w > 0) {
        pullRatio = clamp(phaseBucket.sumRatio / phaseBucket.w, 0.05, 0.95);
        if (phaseBucket.sumUx !== 0 || phaseBucket.sumUy !== 0) {
          stepAngle = Math.atan2(phaseBucket.sumUy, phaseBucket.sumUx);
        }
      } else {
        const basePhasePull = histEntry && histEntry.w > 0 ? (histEntry.sum / histEntry.w) : model.avgPullRatio;
        pullRatio = clamp(basePhasePull * pullScale, 0.05, 0.95);
      }

      const dist = maxShift * pullRatio;
      let nx = cur.nx + Math.cos(stepAngle) * dist;
      let ny = cur.ny + Math.sin(stepAngle) * dist;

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
    return { rank, title: bucket.title, color: bucket.color, prob, phases };
  };

  // Assign integer probabilities summing to 100% strictly from empirical weights
  let remainingPct = 100;
  const topPaths = activeBuckets.map((bucket, idx) => {
    const pct = idx === activeBuckets.length - 1
      ? Math.max(1, remainingPct)
      : Math.max(1, Math.round((bucket.w / totalBucketW) * 100));
    remainingPct -= pct;
    return buildBranchFromBucket(bucket, idx + 1, pct);
  });

  // Build empirical P2 candidate cloud from actual observed P2 shift vectors
  const cloudCircles = [];
  const hotspots = [];
  const p2R = p1.nr * PHASE_SHRINK_RATIOS[2];
  const maxP2Shift = Math.max(0.0005, p1.nr - p2R);
  const realP2Vectors = model.dirVectors.filter((v) => v.phase === 2);
  const cloudSource = realP2Vectors.length ? realP2Vectors : model.dirVectors;

  cloudSource.slice(0, 12).forEach((v) => {
    const dist = maxP2Shift * clamp(v.ratio, 0.05, 0.95);
    cloudCircles.push({
      phase: 2,
      nx: p1.nx + v.ux * dist,
      ny: p1.ny + v.uy * dist,
      nr: p2R
    });
  });

  topPaths.forEach((branch) => {
    const end = branch.phases[branch.phases.length - 1];
    hotspots.push({ nx: end.nx, ny: end.ny, weight: branch.prob / 100, color: branch.color });
  });

  state.prediction.results = {
    cloudCircles,
    topPaths,
    hotspots,
    modelStats: model,
    maxDepth
  };
  state.prediction.selectedBranch = 0;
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
  document.getElementById('predConfidenceBadge').textContent = `${n} real match${n === 1 ? '' : 'es'}`;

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
          <span>End P${last.phase}: <strong class="text-pubg-amber">${last.grid}</strong></span>
        </div>
        <div class="w-full h-1 rounded-full bg-pubg-panel overflow-hidden">
          <div class="h-full rounded-full" style="width:${branch.prob}%; background:${branch.color}"></div>
        </div>
      </button>
    `;
  }).join('');

  const primaryEnd = res.topPaths[0]?.phases[res.topPaths[0].phases.length - 1];
  document.getElementById('predictionHotspotSummary').innerHTML =
    `Top Endgame Anchor: <strong class="text-emerald-400">Grid ${primaryEnd?.grid || '--'}</strong> • Click a scenario to isolate`;
}

function renderPredictionRightPanel() {
  const container = document.getElementById('phaseCardsContainer');
  const res = state.prediction.results;
  const stats = computeMapModelStats(state.prediction.mapKey);
  document.getElementById('rightPanelTitle').textContent = 'Predicted Zone Sequence';
  document.getElementById('rightPanelSubtitle').textContent = 'Projected from selected real matches';

  if (!res) {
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

