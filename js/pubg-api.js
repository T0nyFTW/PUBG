// =========================================================================
// 6. PUBG LIVE API CLIENT (PLAYERS, SAMPLES, TOURNAMENTS, MATCHES)
// =========================================================================
async function pubgApiFetch(url) {
  if (!state.apiKey) throw new Error('Missing PUBG API key.');
  const resp = await fetch(url, {
    headers: {
      Authorization: `Bearer ${state.apiKey}`,
      Accept: 'application/vnd.api+json'
    }
  });

  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const errJson = await resp.json();
      if (errJson?.errors?.[0]?.detail) detail = errJson.errors[0].detail;
      else if (errJson?.errors?.[0]?.title) detail = errJson.errors[0].title;
    } catch (_) { }
    if (resp.status === 401) detail = 'Unauthorized (401) — Check your PUBG API key.';
    if (resp.status === 404) detail = `Not Found (404) — ${detail}. Names are case-sensitive.`;
    if (resp.status === 429) detail = 'Rate limit reached (10 req/min). Wait a few seconds and retry.';
    throw new Error(detail);
  }
  return resp.json();
}

async function fetchPlayerMatches() {
  const rawInput = document.getElementById('playerNameInput').value.trim();

  // If user pasted a Match UUID directly into the player box, load it right away
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawInput)) {
    document.getElementById('matchIdInput').value = rawInput;
    loadMatchFromPubgApi(rawInput, state.shard === 'tournament' ? 'tournament' : state.shard);
    return;
  }

  // Tournament shard uses /tournaments endpoint instead of /players
  if (state.shard === 'tournament') {
    await fetchTournamentsList(rawInput);
    return;
  }

  if (!rawInput) {
    setApiStatus('Enter an exact PUBG player name (case-sensitive) or click "Browse Recent Live Sample Matches".', 'error');
    return;
  }

  try { localStorage.setItem(STORAGE_KEYS.PLAYER, rawInput); } catch (_) { }

  const tokens = rawInput.split(',').map((s) => s.trim()).filter(Boolean);
  const hasInvalidSpaces = tokens.some((t) => /\s/.test(t));
  if (hasInvalidSpaces) {
    setApiStatus('PUBG player names cannot contain spaces. Use exact IGN (separate multiple names with commas).', 'error');
    return;
  }

  const isAccountId = tokens[0].startsWith('account.');
  const paramKey = isAccountId ? 'filter[playerIds]' : 'filter[playerNames]';
  const encodedList = tokens.map((t) => encodeURIComponent(t)).join(',');
  const url = `https://api.pubg.com/shards/${state.shard}/players?${paramKey}=${encodedList}`;

  setApiStatus(`Searching "${rawInput}" on ${state.shard}...`, 'info');
  try {
    const data = await pubgApiFetch(url);
    const players = data?.data || [];
    if (!players.length) {
      setApiStatus(`No player found for "${rawInput}" on ${state.shard}.`, 'error');
      return;
    }
    const player = players[0];
    const matchRefs = player.relationships?.matches?.data || [];
    if (!matchRefs.length) {
      setApiStatus(`Found ${player.attributes.name}, but no matches played in the last 14 days.`, 'info');
      renderRecentMatches([], `${player.attributes.name} (0 matches)`);
      return;
    }
    setApiStatus(`Found ${player.attributes.name} — ${matchRefs.length} recent matches ready.`, 'success');
    renderRecentMatches(
      matchRefs.slice(0, 20).map((m, idx) => ({
        id: m.id,
        label: `Match #${idx + 1}`,
        sub: m.id,
        shard: state.shard
      })),
      `${player.attributes.name}'s Matches`
    );
  } catch (err) {
    setApiStatus(err.message, 'error');
  }
}

async function fetchTournamentsList(filterText = '') {
  setApiStatus('Fetching official PUBG esports tournaments...', 'info');
  try {
    const data = await pubgApiFetch('https://api.pubg.com/tournaments');
    let list = (data?.data || []).slice().sort((a, b) =>
      String(b.attributes?.createdAt || '').localeCompare(String(a.attributes?.createdAt || ''))
    );
    if (filterText) {
      const q = filterText.toLowerCase();
      list = list.filter((t) => t.id.toLowerCase().includes(q));
    }
    setApiStatus(`Loaded ${list.length} tournaments. Click one to view its matches.`, 'success');

    const wrapper = document.getElementById('recentMatchesWrapper');
    const listEl = document.getElementById('recentMatchesList');
    document.getElementById('recentMatchesTitle').textContent = 'Esports Tournaments';
    document.getElementById('recentMatchesCount').textContent = list.length;
    wrapper.classList.remove('hidden');

    listEl.innerHTML = list.slice(0, 100).map((t) => `
      <button onclick="loadTournamentMatches('${escapeHtml(t.id)}')" class="w-full text-left px-2.5 py-2 rounded-lg bg-pubg-dark hover:bg-slate-800 border border-pubg-border hover:border-pubg-amber/50 transition flex items-center justify-between gap-2">
        <div class="min-w-0">
          <div class="text-xs font-bold text-white truncate">${escapeHtml(t.id)}</div>
          <div class="text-[10px] font-mono text-slate-400">${escapeHtml((t.attributes?.createdAt || '').slice(0, 10))}</div>
        </div>
        <span class="text-[10px] font-bold text-pubg-amber shrink-0">Open →</span>
      </button>
    `).join('');
  } catch (err) {
    setApiStatus(err.message, 'error');
  }
}

async function loadTournamentMatches(tournamentId) {
  setApiStatus(`Loading matches for tournament ${tournamentId}...`, 'info');
  try {
    const data = await pubgApiFetch(`https://api.pubg.com/tournaments/${encodeURIComponent(tournamentId)}`);
    const matches = data?.data?.relationships?.matches?.data || [];
    const includedMap = new Map();
    (data?.included || []).forEach((inc) => includedMap.set(inc.id, inc));

    const items = matches.map((m, idx) => {
      const meta = includedMap.get(m.id);
      const dateStr = meta?.attributes?.createdAt ? meta.attributes.createdAt.replace('T', ' ').slice(0, 16) : m.id;
      return {
        id: m.id,
        label: `${tournamentId} • Game #${idx + 1}`,
        sub: dateStr,
        shard: 'tournament'
      };
    });
    setApiStatus(`Found ${matches.length} matches in ${tournamentId}.`, 'success');
    renderRecentMatches(items, `${tournamentId} Matches`);
  } catch (err) {
    setApiStatus(err.message, 'error');
  }
}

async function loadSampleMatches() {
  const shard = state.shard === 'tournament' ? 'steam' : state.shard;
  setApiStatus(`Pulling recent live sample matches from ${shard}...`, 'info');
  try {
    const data = await pubgApiFetch(`https://api.pubg.com/shards/${shard}/samples`);
    const matches = data?.data?.relationships?.matches?.data || [];
    if (!matches.length) {
      setApiStatus('No live sample matches returned right now.', 'error');
      return;
    }
    setApiStatus(`Loaded ${matches.length} live ${shard} sample matches. Click any match to analyze.`, 'success');
    renderRecentMatches(
      matches.slice(0, 20).map((m, idx) => ({
        id: m.id,
        label: `Live Sample #${idx + 1} (${shard})`,
        sub: m.id,
        shard
      })),
      `Live ${shard.toUpperCase()} Samples`
    );
  } catch (err) {
    setApiStatus(err.message, 'error');
  }
}

function renderRecentMatches(items, title) {
  const wrapper = document.getElementById('recentMatchesWrapper');
  const listEl = document.getElementById('recentMatchesList');
  const syncBtn = document.getElementById('btnSyncListedMatches');
  state.sync.lastListedMatches = items || [];
  document.getElementById('recentMatchesTitle').textContent = title;
  document.getElementById('recentMatchesCount').textContent = items.length;
  if (syncBtn) syncBtn.classList.toggle('hidden', !(state.isAdmin && items.length));
  wrapper.classList.remove('hidden');

  if (!items.length) {
    listEl.innerHTML = `<div class="text-[11px] text-slate-400 p-2 text-center">No matches available.</div>`;
    return;
  }

  listEl.innerHTML = items.map((item) => `
    <button onclick="loadMatchFromPubgApi('${escapeHtml(item.id)}', '${escapeHtml(item.shard)}')" class="w-full text-left px-2.5 py-2 rounded-lg bg-pubg-dark hover:bg-slate-800 border border-pubg-border hover:border-pubg-amber/60 transition flex items-center justify-between gap-2">
      <div class="min-w-0">
        <div class="text-xs font-semibold text-white truncate">${escapeHtml(item.label)}</div>
        <div class="text-[10px] font-mono text-slate-400 truncate">${escapeHtml(item.sub)}</div>
      </div>
      <span class="px-2 py-0.5 rounded bg-pubg-amber/15 text-pubg-amber text-[10px] font-bold shrink-0">Load</span>
    </button>
  `).join('');
}

function resolvePubgMapKey(rawName) {
  if (!rawName) return null;
  if (PUBG_MAPS[rawName]) return rawName;
  const lower = String(rawName).toLowerCase();
  return Object.keys(PUBG_MAPS).find((k) => k.toLowerCase() === lower) || null;
}

const ELEV_GRID_RES = 160;

function collectGroundElevationSample(cellMap, loc, sizeCm) {
  if (!loc || typeof loc.x !== 'number' || typeof loc.y !== 'number' || typeof loc.z !== 'number') return;
  if (loc.x <= 0 || loc.y <= 0 || loc.x >= sizeCm || loc.y >= sizeCm) return;
  if (loc.z < -500 || loc.z > 90000) return; // -5m to 900m terrain bounds
  const zMeters = Math.round(loc.z / 100);
  const gx = clamp(Math.floor((loc.x / sizeCm) * ELEV_GRID_RES), 0, ELEV_GRID_RES - 1);
  const gy = clamp(Math.floor((loc.y / sizeCm) * ELEV_GRID_RES), 0, ELEV_GRID_RES - 1);
  const key = `${gx},${gy}`;
  const cur = cellMap[key];
  if (!cur) {
    cellMap[key] = [zMeters, 1];
  } else {
    // Reject sudden elevated outliers (tall towers/bridges/glitch) once ground cell exists
    if (zMeters > cur[0] + 28) return;
    const n = Math.min(cur[1] + 1, 50);
    cellMap[key] = [Math.round((cur[0] * (n - 1) + zMeters) / n), n];
  }
}

// Lightweight zone-only telemetry extractor (+ ground elevation Z) for fast bulk & tournament ingestion
function extractZonePhasesFromTelemetry(rawEvents, fallbackMap = '') {
  let detectedMap = null;
  let matchStartMs = null;

  for (let i = 0; i < rawEvents.length; i++) {
    const ev = rawEvents[i];
    if (ev._T === 'LogMatchStart' || ev._T === 'LogMatchDefinition') {
      if (ev.mapName) detectedMap = ev.mapName;
      if (ev._D && !matchStartMs) matchStartMs = Date.parse(ev._D);
      if (ev._T === 'LogMatchStart') break;
    }
  }
  const mapKey = resolvePubgMapKey(detectedMap) || resolvePubgMapKey(fallbackMap);
  if (!mapKey) return { mapKey: null, mapInfo: null, matchDate: '', phases: [], elevCells: {} };

  const mapInfo = PUBG_MAPS[mapKey];
  const sizeCm = mapInfo.sizeCm;
  let matchDateIso = '';
  for (let i = 0; i < rawEvents.length; i++) {
    if (rawEvents[i]?._D) {
      matchDateIso = String(rawEvents[i]._D).slice(0, 10);
      if (rawEvents[i]._T === 'LogMatchStart') break;
    }
  }
  if (!matchStartMs && rawEvents[0]?._D) matchStartMs = Date.parse(rawEvents[0]._D);

  const phases = [];
  const elevCells = {};
  for (let i = 0; i < rawEvents.length; i++) {
    const ev = rawEvents[i];
    const isGame = typeof ev.common?.isGame === 'number' ? ev.common.isGame : null;
    if (isGame !== null && isGame === 0) continue;

    // Collect official ground elevation Z samples
    if (ev._T === 'LogParachuteLanding' && ev.character?.location) {
      collectGroundElevationSample(elevCells, ev.character.location, sizeCm);
    } else if (ev._T === 'LogCarePackageLand' && ev.itemPackage?.location) {
      collectGroundElevationSample(elevCells, ev.itemPackage.location, sizeCm);
    } else if ((ev._T === 'LogPlayerKillV2' || ev._T === 'LogPlayerKill') && ev.victim?.location && (isGame === null || isGame >= 1)) {
      collectGroundElevationSample(elevCells, ev.victim.location, sizeCm);
    } else if (
      ev._T === 'LogPlayerPosition' &&
      ev.character?.location &&
      (isGame === null || isGame >= 1.0) &&
      ev.vehicle?.vehicleType !== 'TransportAircraft' &&
      ev.vehicle?.vehicleType !== 'Parachute'
    ) {
      collectGroundElevationSample(elevCells, ev.character.location, sizeCm);
    }

    if (ev._T !== 'LogGameStatePeriodic' || !ev.gameState) continue;

    const gs = ev.gameState;
    const whitePos = gs.poisonGasWarningPosition || {};
    const whiteR = Number(gs.poisonGasWarningRadius) || 0;
    if (whiteR <= 0 || (whitePos.x <= 0 && whitePos.y <= 0)) continue;

    const nx = whitePos.x / sizeCm;
    const ny = whitePos.y / sizeCm;
    const nr = whiteR / sizeCm;
    const prev = phases[phases.length - 1];
    const officialPhase = isGame !== null && isGame >= 1 ? Math.floor(isGame) : null;
    const prevCenterDistCm = prev ? Math.hypot((nx - prev.nx) * sizeCm, (ny - prev.ny) * sizeCm) : Infinity;
    const prevRadiusDiffCm = prev ? Math.abs(whiteR - prev.radiusCm) : Infinity;
    const isSameOfficialPhase = prev && officialPhase !== null && prev.officialPhase === officialPhase;
    const isMeaningfulWhiteChange = !prev || prevRadiusDiffCm > 1500 || prevCenterDistCm > 1500;

    if (!isSameOfficialPhase && isMeaningfulWhiteChange) {
      phases.push({
        phase: phases.length + 1,
        officialPhase: officialPhase || phases.length + 1,
        nx,
        ny,
        nr,
        radiusCm: whiteR
      });
    }
  }
  return { mapKey, mapInfo, matchDate: matchDateIso, phases, elevCells };
}

function loadMatchByIdInput() {
  const id = document.getElementById('matchIdInput').value.trim();
  if (!id) {
    showToast('Enter a Match UUID first.');
    return;
  }
  loadMatchFromPubgApi(id, state.shard);
}

async function loadMatchFromPubgApi(matchId, shardOverride = null) {
  const shard = shardOverride || state.shard;
  setLoading(true, `Fetching match metadata (${matchId.slice(0, 8)}...)`);

  try {
    const matchData = await pubgApiFetch(`https://api.pubg.com/shards/${shard}/matches/${encodeURIComponent(matchId)}`);
    const included = matchData?.included || [];
    const matchAttr = matchData?.data?.attributes || {};

    // Find telemetry asset URL
    const assetRefs = matchData?.data?.relationships?.assets?.data || [];
    const assetId = assetRefs[0]?.id;
    const assetObj = included.find((x) => x.type === 'asset' && (!assetId || x.id === assetId));
    const telemetryUrl = assetObj?.attributes?.URL;
    if (!telemetryUrl) throw new Error('Telemetry asset URL not found in this match.');

    // Build exact placement rank lookup by accountId & playerName from match roster/participants
    const placementsByAccount = {};
    const participantById = new Map();
    included.forEach((item) => {
      if (item.type === 'participant') participantById.set(item.id, item);
    });
    included.forEach((item) => {
      if (item.type === 'roster') {
        const rank = item.attributes?.stats?.rank || 99;
        const members = item.relationships?.participants?.data || [];
        members.forEach((ref) => {
          const p = participantById.get(ref.id);
          const stats = p?.attributes?.stats;
          if (stats?.playerId) placementsByAccount[stats.playerId] = rank;
          if (stats?.name) placementsByAccount[stats.name] = rank;
        });
      }
    });

    setLoading(true, 'Downloading live PUBG telemetry JSON...');
    const telResp = await fetch(telemetryUrl, {
      headers: { Accept: 'application/json' }
    });
    if (!telResp.ok) throw new Error(`Failed to download telemetry file (HTTP ${telResp.status}).`);

    const rawEvents = await telResp.json();
    setLoading(true, `Parsing ${rawEvents.length.toLocaleString()} telemetry events...`);

    const parsed = parsePubgTelemetry(rawEvents, {
      matchId,
      fallbackMap: matchAttr.mapName || 'Baltic_Main',
      sourceLabel: `LIVE • ${shard.toUpperCase()}`,
      placementsByAccount
    });

    applyLoadedMatch(parsed);
    setApiStatus(`Loaded live match on ${parsed.mapInfo.name} (${parsed.phases.length} zones, ${parsed.teams.length} squads).`, 'success');
  } catch (err) {
    setApiStatus(err.message, 'error');
    showToast(`Error: ${err.message}`, 4500);
  } finally {
    setLoading(false);
  }
}

function handleTelemetryFileUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  setLoading(true, `Parsing ${file.name}...`);
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const rawEvents = JSON.parse(e.target.result);
      if (!Array.isArray(rawEvents)) throw new Error('File must be a PUBG telemetry JSON array.');
      const parsed = parsePubgTelemetry(rawEvents, {
        matchId: file.name.replace(/\.json$/i, ''),
        sourceLabel: 'LOCAL JSON'
      });
      applyLoadedMatch(parsed);
      showToast(`Loaded ${file.name} (${parsed.phases.length} zones).`);
    } catch (err) {
      showToast(`JSON parse error: ${err.message}`, 4500);
    } finally {
      setLoading(false);
    }
  };
  reader.readAsText(file);
  event.target.value = '';
}

// =========================================================================
// 7. PUBG TELEMETRY PARSER (ACCURATE WHITE/BLUE ZONES, PATHS, FLIGHT, KILLS)
// =========================================================================
function parsePubgTelemetry(rawEvents, meta = {}) {
  let mapKey = meta.fallbackMap || 'Baltic_Main';
  let matchStartMs = null;

  // Detect official mapName and exact match start timestamp (plane liftoff)
  for (let i = 0; i < rawEvents.length; i++) {
    const ev = rawEvents[i];
    if (ev._T === 'LogMatchStart') {
      if (ev.mapName) mapKey = ev.mapName;
      if (ev._D) matchStartMs = Date.parse(ev._D);
      break;
    }
  }
  if (!PUBG_MAPS[mapKey]) {
    const matchedKey = Object.keys(PUBG_MAPS).find((k) => k.toLowerCase() === String(mapKey).toLowerCase());
    mapKey = matchedKey || 'Baltic_Main';
  }
  const mapInfo = PUBG_MAPS[mapKey];
  const sizeCm = mapInfo.sizeCm;

  if (!matchStartMs && rawEvents[0]?._D) {
    matchStartMs = Date.parse(rawEvents[0]._D);
  }

  const gameStates = [];
  const phases = [];
  const teamMap = new Map();
  const playerByAccount = new Map();
  const kills = [];
  const airdrops = [];
  const planeSamples = [];
  const elevCells = {};

  let lastPlaneSampleT = -999;
  let maxTime = 0;

  for (let i = 0; i < rawEvents.length; i++) {
    const ev = rawEvents[i];
    const evMs = ev._D ? Date.parse(ev._D) : null;
    const isGame = typeof ev.common?.isGame === 'number' ? ev.common.isGame : null;

    // Skip pre-match warmup / spawn-island events before plane liftoff
    if (isGame !== null && isGame === 0 && ev._T !== 'LogMatchStart' && ev._T !== 'LogMatchDefinition') {
      continue;
    }
    if (matchStartMs && evMs !== null && evMs < matchStartMs - 1000 && ev._T === 'LogPlayerPosition') {
      continue;
    }

    // Resolve accurate match clock in seconds
    let t = 0;
    if (typeof ev.gameState?.elapsedTime === 'number' && ev.gameState.elapsedTime > 0) {
      t = ev.gameState.elapsedTime;
    } else if (typeof ev.elapsedTime === 'number' && ev.elapsedTime > 0) {
      t = ev.elapsedTime;
    } else if (evMs !== null && matchStartMs) {
      t = Math.max(0, (evMs - matchStartMs) / 1000);
    }
    if (t > maxTime) maxTime = t;

    // 1. Zone & Game State Periodic
    // PUBG Telemetry Schema:
    //   - safetyZonePosition / safetyZoneRadius             = BLUE ZONE (current shrinking playable boundary)
    //   - poisonGasWarningPosition / poisonGasWarningRadius = WHITE ZONE (next discrete phase target circle)
    if (ev._T === 'LogGameStatePeriodic' && ev.gameState) {
      const gs = ev.gameState;
      const bluePos = gs.safetyZonePosition || {};
      const whitePos = gs.poisonGasWarningPosition || {};
      const blueR = Number(gs.safetyZoneRadius) || 0;
      const whiteR = Number(gs.poisonGasWarningRadius) || 0;

      const hasValidBlue = blueR > 0 && (bluePos.x > 0 || bluePos.y > 0);
      const hasValidWhite = whiteR > 0 && (whitePos.x > 0 || whitePos.y > 0);

      const snap = {
        t,
        isGame: isGame ?? 0,
        numAlivePlayers: gs.numAlivePlayers ?? 0,
        numAliveTeams: gs.numAliveTeams ?? 0,
        blue: hasValidBlue
          ? { nx: bluePos.x / sizeCm, ny: bluePos.y / sizeCm, nr: blueR / sizeCm }
          : { nx: 0.5, ny: 0.5, nr: 0 },
        white: hasValidWhite
          ? { nx: whitePos.x / sizeCm, ny: whitePos.y / sizeCm, nr: whiteR / sizeCm }
          : { nx: 0.5, ny: 0.5, nr: 0 }
      };
      gameStates.push(snap);

      // Record each discrete match phase ONCE from the White Zone (poisonGasWarning)
      if (hasValidWhite) {
        const prev = phases[phases.length - 1];
        const officialPhase = isGame !== null && isGame >= 1 ? Math.floor(isGame) : null;
        const prevCenterDistCm = prev
          ? Math.hypot((snap.white.nx - prev.nx) * sizeCm, (snap.white.ny - prev.ny) * sizeCm)
          : Infinity;
        const prevRadiusDiffCm = prev ? Math.abs(whiteR - prev.radiusCm) : Infinity;

        const isSameOfficialPhase = prev && officialPhase !== null && prev.officialPhase === officialPhase;
        const isMeaningfulWhiteChange = !prev || prevRadiusDiffCm > 1500 || prevCenterDistCm > 1500;

        if (!isSameOfficialPhase && isMeaningfulWhiteChange) {
          const pNum = phases.length + 1;
          let shiftMeters = 0;
          let shiftRatio = 0;
          let bearing = { deg: 0, dir: '—' };

          if (prev) {
            const dx = snap.white.nx - prev.nx;
            const dy = snap.white.ny - prev.ny;
            const distNorm = Math.hypot(dx, dy);
            shiftMeters = Math.round((distNorm * sizeCm) / 100);
            const maxPossibleShift = Math.max(0.0001, prev.nr - snap.white.nr);
            shiftRatio = Math.min(100, Math.round((distNorm / maxPossibleShift) * 100));
            bearing = getCompassBearing(dx, dy);
          }

          phases.push({
            phase: pNum,
            officialPhase: officialPhase || pNum,
            t,
            nx: snap.white.nx,
            ny: snap.white.ny,
            nr: snap.white.nr,
            radiusCm: whiteR,
            radiusMeters: Math.round(whiteR / 100),
            grid: getGridSquare(snap.white.nx, snap.white.ny, mapInfo),
            shiftMeters,
            shiftRatio,
            bearing
          });
        }
      }
    }

    // 2. Player Positions (Squad Paths & Plane Trajectory)
    else if (ev._T === 'LogPlayerPosition' && ev.character?.location) {
      const ch = ev.character;
      const loc = ch.location;
      if ((loc.x === 0 && loc.y === 0) || ch.teamId == null) continue;
      if (loc.x < -sizeCm * 0.1 || loc.x > sizeCm * 1.1 || loc.y < -sizeCm * 0.1 || loc.y > sizeCm * 1.1) continue;

      // Sample airplane trajectory spread across actual flight time
      const onPlane = ev.vehicle?.vehicleType === 'TransportAircraft' || (isGame !== null && isGame > 0 && isGame < 0.4);
      if (onPlane) {
        if (t - lastPlaneSampleT >= 3 && loc.x > 0 && loc.y > 0) {
          planeSamples.push({ t, nx: loc.x / sizeCm, ny: loc.y / sizeCm });
          lastPlaneSampleT = t;
        }
        continue;
      }

      if (typeof ch.health === 'number' && ch.health <= 0) continue;

      if ((isGame === null || isGame >= 1.0) && ev.vehicle?.vehicleType !== 'Parachute') {
        collectGroundElevationSample(elevCells, loc, sizeCm);
      }

      let team = teamMap.get(ch.teamId);
      if (!team) {
        team = {
          teamId: ch.teamId,
          rank: meta.placementsByAccount?.[ch.accountId] || meta.placementsByAccount?.[ch.name] || 99,
          label: '',
          color: TEAM_COLORS[teamMap.size % TEAM_COLORS.length],
          playersMap: new Map()
        };
        teamMap.set(ch.teamId, team);
      }

      const pKey = ch.accountId || ch.name;
      let player = team.playersMap.get(pKey);
      if (!player) {
        player = {
          name: ch.name,
          accountId: ch.accountId,
          deathTime: Infinity,
          path: []
        };
        team.playersMap.set(pKey, player);
        if (ch.accountId) playerByAccount.set(ch.accountId, player);
        if (ch.name) playerByAccount.set(ch.name, player);
      }

      const lastPt = player.path[player.path.length - 1];
      if (!lastPt || t - lastPt.t >= 4) {
        player.path.push({
          t,
          nx: loc.x / sizeCm,
          ny: loc.y / sizeCm,
          inVehicle: Boolean(ev.vehicle?.vehicleId && ev.vehicle?.vehicleType !== 'Parachute')
        });
      }
    }

    // 3. Kills
    else if ((ev._T === 'LogPlayerKillV2' || ev._T === 'LogPlayerKill') && ev.victim?.location) {
      const v = ev.victim;
      const killer = ev.finisher || ev.killer;
      if (v.location.x > 0 || v.location.y > 0) {
        kills.push({
          t,
          nx: v.location.x / sizeCm,
          ny: v.location.y / sizeCm,
          victim: v.name,
          killer: killer?.name || 'Blue Zone'
        });
      }
      const p = playerByAccount.get(v.accountId) || playerByAccount.get(v.name);
      if (p) p.deathTime = Math.min(p.deathTime, t);
    }

    // 4. Airdrops & Landing Elevation
    else if (ev._T === 'LogCarePackageLand' && ev.itemPackage?.location) {
      const loc = ev.itemPackage.location;
      if (loc.x > 0 || loc.y > 0) {
        airdrops.push({ t, nx: loc.x / sizeCm, ny: loc.y / sizeCm });
        collectGroundElevationSample(elevCells, loc, sizeCm);
      }
    } else if (ev._T === 'LogParachuteLanding' && ev.character?.location) {
      collectGroundElevationSample(elevCells, ev.character.location, sizeCm);
    }
  }

  if (typeof mergeElevationSamplesIntoDB === 'function') {
    mergeElevationSamplesIntoDB(mapKey, elevCells);
  }

  gameStates.sort((a, b) => a.t - b.t);
  phases.sort((a, b) => a.t - b.t);

  // Finalize squads & assign placement order
  const teams = Array.from(teamMap.values()).map((team) => {
    const players = Array.from(team.playersMap.values());
    players.forEach((p) => p.path.sort((a, b) => a.t - b.t));
    const firstName = players[0]?.name || `T${team.teamId}`;
    const tagMatch = firstName.match(/^([A-Za-z0-9]{2,5})[_\-\s]/);
    const label = tagMatch ? tagMatch[1].toUpperCase() : `TEAM ${team.teamId}`;
    return {
      teamId: team.teamId,
      rank: team.rank,
      label,
      color: team.color,
      players
    };
  });

  teams.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const maxDeathA = Math.max(...a.players.map((p) => (p.deathTime === Infinity ? maxTime + 100 : p.deathTime)));
    const maxDeathB = Math.max(...b.players.map((p) => (p.deathTime === Infinity ? maxTime + 100 : p.deathTime)));
    return maxDeathB - maxDeathA;
  });
  teams.forEach((team, idx) => {
    if (team.rank === 99) team.rank = idx + 1;
    team.color = TEAM_COLORS[idx % TEAM_COLORS.length];
  });

  // Extrapolate flight path across map from chronologically spaced samples
  let flightPath = null;
  if (planeSamples.length >= 2) {
    planeSamples.sort((a, b) => a.t - b.t);
    const pA = planeSamples[0];
    const pB = planeSamples[planeSamples.length - 1];
    const dx = pB.nx - pA.nx;
    const dy = pB.ny - pA.ny;
    const len = Math.hypot(dx, dy);
    if (len > 0.03) {
      const ux = dx / len;
      const uy = dy / len;
      flightPath = {
        x1: pA.nx - ux * 1.4,
        y1: pA.ny - uy * 1.4,
        x2: pA.nx + ux * 1.4,
        y2: pA.ny + uy * 1.4
      };
    }
  }

  return {
    id: meta.matchId || `match-${Date.now()}`,
    mapKey,
    mapInfo,
    sourceLabel: meta.sourceLabel || 'LIVE API',
    duration: Math.max(60, Math.ceil(maxTime)),
    phases,
    gameStates,
    teams,
    kills,
    airdrops,
    flightPath
  };
}

