// =========================================================================
// 8. REALISTIC DEMO SCRIM MATCH GENERATOR
// =========================================================================
function loadDemoMatch() {
  const mapKey = 'Baltic_Main';
  const mapInfo = PUBG_MAPS[mapKey];
  const sizeCm = mapInfo.sizeCm;

  // Realistic 7-phase Erangel esports scrim (Pochinki -> Farm -> Mylta West hard shift)
  const rawPhaseSpec = [
    { t: 90, nx: 0.51, ny: 0.49, nr: 0.230 },
    { t: 360, nx: 0.57, ny: 0.52, nr: 0.130 },
    { t: 620, nx: 0.62, ny: 0.55, nr: 0.070 },
    { t: 860, nx: 0.648, ny: 0.572, nr: 0.037 },
    { t: 1080, nx: 0.659, ny: 0.584, nr: 0.019 },
    { t: 1270, nx: 0.665, ny: 0.590, nr: 0.0095 },
    { t: 1450, nx: 0.668, ny: 0.593, nr: 0.0045 }
  ];

  const phases = rawPhaseSpec.map((p, idx) => {
    const prev = idx > 0 ? rawPhaseSpec[idx - 1] : null;
    let shiftMeters = 0;
    let shiftRatio = 0;
    let bearing = { deg: 0, dir: '—' };
    if (prev) {
      const dx = p.nx - prev.nx;
      const dy = p.ny - prev.ny;
      const distNorm = Math.hypot(dx, dy);
      shiftMeters = Math.round((distNorm * sizeCm) / 100);
      shiftRatio = Math.min(100, Math.round((distNorm / Math.max(0.0001, prev.nr - p.nr)) * 100));
      bearing = getCompassBearing(dx, dy);
    }
    return {
      phase: idx + 1,
      officialPhase: idx + 1,
      t: p.t,
      nx: p.nx,
      ny: p.ny,
      nr: p.nr,
      radiusCm: p.nr * sizeCm,
      radiusMeters: Math.round((p.nr * sizeCm) / 100),
      grid: getGridSquare(p.nx, p.ny, mapInfo),
      shiftMeters,
      shiftRatio,
      bearing
    };
  });

  const duration = 1620;
  const gameStates = [];
  for (let t = 0; t <= duration; t += 10) {
    let pIdx = 0;
    for (let i = 0; i < phases.length; i++) {
      if (t >= phases[i].t) pIdx = i;
    }
    const currWhite = phases[pIdx];
    const prevCircle = pIdx > 0 ? phases[pIdx - 1] : { nx: 0.5, ny: 0.5, nr: 0.68 };
    const nextT = pIdx + 1 < phases.length ? phases[pIdx + 1].t : duration;
    const shrinkStart = currWhite.t + (nextT - currWhite.t) * 0.45;
    const frac = t <= shrinkStart ? 0 : clamp((t - shrinkStart) / Math.max(1, nextT - shrinkStart), 0, 1);

    const blue = {
      nx: prevCircle.nx + (currWhite.nx - prevCircle.nx) * frac,
      ny: prevCircle.ny + (currWhite.ny - prevCircle.ny) * frac,
      nr: prevCircle.nr + (currWhite.nr - prevCircle.nr) * frac
    };
    const alivePlayers = Math.max(4, Math.round(64 * Math.pow(1 - t / (duration * 1.06), 1.25)));
    const aliveTeams = Math.max(1, Math.ceil(alivePlayers / 3.4));
    gameStates.push({
      t,
      numAlivePlayers: alivePlayers,
      numAliveTeams: aliveTeams,
      white: t < phases[0].t ? { nx: 0.5, ny: 0.5, nr: 0 } : { nx: currWhite.nx, ny: currWhite.ny, nr: currWhite.nr },
      blue: t < phases[0].t ? { nx: 0.5, ny: 0.5, nr: 0 } : blue
    });
  }

  const squadConfigs = [
    { tag: 'SQ', drop: [0.46, 0.50], deathT: Infinity, names: ['SQ_TGLTN', 'SQ_Shrimzy', 'SQ_hwinn', 'SQ_Kickstart'] },
    { tag: 'TWIS', drop: [0.64, 0.42], deathT: 1580, names: ['TWIS_BatulinS', 'TWIS_Lu', 'TWIS_Perfect1ks', 'TWIS_xmpl'] },
    { tag: 'NAVI', drop: [0.36, 0.36], deathT: 1490, names: ['NAVI_Feyerist', 'NAVI_Hakatory', 'NAVI_SoseD', 'NAVI_DIFX'] },
    { tag: 'FAZE', drop: [0.74, 0.62], deathT: 1410, names: ['FAZE_Fexx', 'FAZE_Gustav', 'FAZE_jeemzz', 'FAZE_curexi'] },
    { tag: '17', drop: [0.42, 0.62], deathT: 1320, names: ['17_Shou', '17_LilGhost', '17_SuJiu', '17_Xbei'] },
    { tag: 'DNW', drop: [0.56, 0.30], deathT: 1210, names: ['DNW_seoul', 'DNW_Inonix', 'DNW_Loki', 'DNW_Salute'] },
    { tag: 'CES', drop: [0.70, 0.72], deathT: 1090, names: ['CES_Himass', 'CES_HaiSaki', 'CES_Taikonn', 'CES_Sololzy'] },
    { tag: 'TL', drop: [0.30, 0.48], deathT: 980, names: ['TL_ibiza', 'TL_jeem', 'TL_Clib', 'TL_mxey'] }
  ];

  const teams = squadConfigs.map((sc, idx) => {
    const players = sc.names.map((name, pIdx) => {
      const path = [];
      const endT = Math.min(duration, sc.deathT === Infinity ? duration : sc.deathT - pIdx * 28);
      const angleSeed = idx * 0.9 + pIdx * 1.4;
      for (let t = 45; t <= endT; t += 15) {
        const prog = clamp((t - 45) / (duration - 45), 0, 1);
        const target = phases[Math.min(phases.length - 1, Math.floor(prog * phases.length))];
        const pull = Math.pow(prog, 1.35);
        const spread = (1 - prog * 0.75) * 0.012;
        const nx = sc.drop[0] + (target.nx - sc.drop[0]) * pull + Math.cos(angleSeed + t * 0.008) * spread;
        const ny = sc.drop[1] + (target.ny - sc.drop[1]) * pull + Math.sin(angleSeed + t * 0.007) * spread;
        path.push({
          t,
          nx: clamp(nx, 0.05, 0.95),
          ny: clamp(ny, 0.05, 0.95),
          inVehicle: prog > 0.14 && prog < 0.58 && (t % 45 !== 0)
        });
      }
      return { name, accountId: `demo-${idx}-${pIdx}`, deathTime: sc.deathT === Infinity ? Infinity : endT, path };
    });
    return {
      teamId: idx + 1,
      rank: idx + 1,
      label: sc.tag,
      color: TEAM_COLORS[idx % TEAM_COLORS.length],
      players
    };
  });

  const kills = [
    { t: 540, nx: 0.53, ny: 0.49, victim: 'TL_mxey', killer: 'NAVI_Hakatory' },
    { t: 880, nx: 0.62, ny: 0.53, victim: 'CES_Sololzy', killer: 'FAZE_Fexx' },
    { t: 1120, nx: 0.64, ny: 0.56, victim: 'DNW_Loki', killer: 'TWIS_xmpl' },
    { t: 1380, nx: 0.66, ny: 0.585, victim: 'FAZE_jeemzz', killer: 'SQ_TGLTN' },
    { t: 1550, nx: 0.668, ny: 0.592, victim: 'TWIS_BatulinS', killer: 'SQ_Shrimzy' }
  ];

  const airdrops = [
    { t: 430, nx: 0.56, ny: 0.51 },
    { t: 780, nx: 0.635, ny: 0.562 },
    { t: 1140, nx: 0.661, ny: 0.585 }
  ];

  const matchObj = {
    id: 'demo-erangel-scrim',
    mapKey,
    mapInfo,
    sourceLabel: 'DEMO SCRIM',
    duration,
    phases,
    gameStates,
    teams,
    kills,
    airdrops,
    flightPath: { x1: 0.06, y1: 0.78, x2: 0.92, y2: 0.20 }
  };

  applyLoadedMatch(matchObj, true);
}

function applyLoadedMatch(matchObj, isDemo = false) {
  state.match = matchObj;
  state.isPlaying = false;
  updatePlayButtonUI();

  // Default to showing Top 4 squads for clean legibility
  state.selectedTeams = new Set(matchObj.teams.slice(0, Math.min(6, matchObj.teams.length)).map((t) => t.teamId));

  // Jump timeline to Phase 1 appearance (or start)
  state.currentTime = matchObj.phases[0]?.t || 0;
  const slider = document.getElementById('timelineSlider');
  slider.max = matchObj.duration;
  slider.value = state.currentTime;
  document.getElementById('timeTotalLabel').textContent = formatTime(matchObj.duration);

  // Update top header badges
  document.getElementById('headerSourceBadge').textContent = matchObj.sourceLabel;
  document.getElementById('headerMapSubtitle').textContent = `${matchObj.mapInfo.name} (${matchObj.mapInfo.sizeKm}×${matchObj.mapInfo.sizeKm} km) • ${matchObj.teams.length} Squads`;

  // Only record into prediction DB if Admin enabled auto-record (curated real matches only)
  matchObj.isDemo = Boolean(isDemo);
  if (!isDemo && state.isAdmin && state.autoRecordAdminMatches && matchObj.phases.length >= 3) {
    const added = recordMatchIntoZoneDB(
      matchObj.mapKey,
      matchObj.id,
      matchObj.phases,
      'live',
      `${matchObj.mapInfo.name} (${matchObj.sourceLabel})`
    );
    if (added) showToast(`Added ${matchObj.phases.length} real zones into ${matchObj.mapInfo.name} prediction DB.`);
  }

  loadMapAsset(matchObj.mapKey);
  syncMapSelectUI(matchObj.mapKey);
  renderTeamsList();
  renderPhaseCards();
  updatePlaybackHUD();
  resetCamera();
}

// =========================================================================
// 9. UI TABS, TEAM FILTERS, TAG TOGGLES & PHASE CARDS
// =========================================================================
function switchLeftTab(tabName) {
  state.activeTab = tabName;
  const predictLocked = isPredictTabLocked();
  const tabs = ['api', 'teams', 'layers', 'predict', 'mortar'];
  tabs.forEach((t) => {
    const btn = document.getElementById(`tabBtn-${t}`);
    const panel = document.getElementById(`tabPanel-${t}`);
    const isActive = t === tabName;
    panel.classList.toggle('hidden', !isActive);

    if (t === 'predict') {
      if (predictLocked) {
        btn.className = isActive
          ? 'py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-pubg-amber font-extrabold transition flex items-center justify-center gap-1'
          : 'py-1.5 rounded-lg text-slate-400 hover:text-amber-300 hover:bg-pubg-card transition flex items-center justify-center gap-1';
      } else {
        btn.className = isActive
          ? 'py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-extrabold transition flex items-center justify-center gap-1'
          : 'py-1.5 rounded-lg text-emerald-400 hover:text-emerald-300 hover:bg-pubg-card transition flex items-center justify-center gap-1';
      }
    } else if (t === 'mortar') {
      btn.className = isActive
        ? 'py-1.5 rounded-lg bg-orange-500 text-slate-950 font-extrabold transition'
        : 'py-1.5 rounded-lg text-orange-400 hover:text-orange-300 hover:bg-pubg-card transition';
    } else {
      btn.className = isActive
        ? 'py-1.5 rounded-lg bg-pubg-amber text-slate-950 transition'
        : 'py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-pubg-card transition';
    }
  });

  const inPredict = tabName === 'predict' && !predictLocked;
  const inMortar = tabName === 'mortar';
  const inReplay = !inPredict && !inMortar;

  if (tabName === 'predict' && predictLocked) {
    if (typeof syncPredictLockUI === 'function') syncPredictLockUI();
    showToast('Zone Prediction is under development and locked in this build.');
  }

  document.getElementById('hudMatchBanner').classList.toggle('hidden', !inReplay);
  document.getElementById('hudTagsControls').classList.toggle('hidden', !inReplay);
  document.getElementById('hudPredictBanner').classList.toggle('hidden', !inPredict);
  document.getElementById('hudMortarBanner').classList.toggle('hidden', !inMortar);
  document.getElementById('replayControlBar').classList.toggle('hidden', !inReplay);
  document.getElementById('predictControlBar').classList.toggle('hidden', !inPredict);
  document.getElementById('mortarControlBar').classList.toggle('hidden', !inMortar);

  if (inPredict) {
    state.isPlaying = false;
    state.mortar.pickMode = null;
    updateMortarPickButtonsUI();
    updatePlayButtonUI();
    syncMapSelectUI(state.prediction.mapKey);
    loadMapAsset(state.prediction.mapKey);
    updatePredictionStatsUI();
    renderPredictionRightPanel();
  } else if (inMortar) {
    state.isPlaying = false;
    state.prediction.placingP1 = false;
    updatePlaceP1ButtonUI();
    updatePlayButtonUI();
    if (state.match?.mapKey && !state.mortar.mortarPos) {
      state.mortar.mapKey = state.match.mapKey;
    }
    syncMapSelectUI(state.mortar.mapKey);
    loadMapAsset(state.mortar.mapKey);
    updateMortarTelemetryUI();
    calcManualGridMortar();
    renderMortarRightPanel();
  } else {
    state.prediction.placingP1 = false;
    state.mortar.pickMode = null;
    updatePlaceP1ButtonUI();
    updateMortarPickButtonsUI();
    if (state.match) {
      syncMapSelectUI(state.match.mapKey);
      loadMapAsset(state.match.mapKey);
    }
    renderPhaseCards();
  }

  resetCamera();
  requestRender();
}

function syncTagToggleUI(enabled) {
  const chk = document.getElementById('layerTags');
  if (chk) chk.checked = Boolean(enabled);

  const btn = document.getElementById('hudTagsToggleBtn');
  const dot = document.getElementById('hudTagsDot');
  const lbl = document.getElementById('hudTagsLabel');
  if (btn && dot && lbl) {
    if (enabled) {
      btn.className = 'px-2.5 py-1 rounded-xl bg-pubg-panel/90 hover:bg-pubg-card backdrop-blur border border-amber-500/40 text-[11px] font-semibold text-pubg-amber shadow-lg flex items-center gap-1.5 transition active:scale-95';
      dot.className = 'w-2 h-2 rounded-full bg-pubg-amber';
      lbl.textContent = 'Tags: ON';
    } else {
      btn.className = 'px-2.5 py-1 rounded-xl bg-pubg-panel/90 hover:bg-pubg-card backdrop-blur border border-pubg-border text-[11px] font-semibold text-slate-400 shadow-lg flex items-center gap-1.5 transition active:scale-95';
      dot.className = 'w-2 h-2 rounded-full bg-slate-500';
      lbl.textContent = 'Tags: OFF';
    }
  }
  requestRender();
}

function toggleTagsQuick() {
  const chk = document.getElementById('layerTags');
  syncTagToggleUI(!(chk ? chk.checked : true));
}

function setTagStyle(style) {
  state.tagStyle = style;
  ['team', 'players', 'compact'].forEach((s) => {
    const b = document.getElementById(`tagStyleBtn-${s}`);
    if (!b) return;
    b.className = s === style
      ? 'py-1.5 rounded-lg bg-pubg-amber text-slate-950 transition'
      : 'py-1.5 rounded-lg bg-pubg-dark border border-pubg-border text-slate-300 hover:text-white transition';
  });
  const labelMap = { team: 'Style: Team', players: 'Style: Players', compact: 'Style: Compact' };
  const hudBtn = document.getElementById('hudTagStyleBtn');
  if (hudBtn) hudBtn.textContent = labelMap[style] || 'Style: Team';
  requestRender();
}

function cycleTagStyle() {
  const order = ['team', 'players', 'compact'];
  const next = order[(order.indexOf(state.tagStyle) + 1) % order.length];
  setTagStyle(next);
}

function syncAllZonesToggleUI(showAll) {
  const chk = document.getElementById('layerAllZones');
  if (chk) chk.checked = Boolean(showAll);

  const btn = document.getElementById('hudZonesToggleBtn');
  const dot = document.getElementById('hudZonesDot');
  const lbl = document.getElementById('hudZonesLabel');
  if (btn && dot && lbl) {
    if (showAll) {
      btn.className = 'px-2.5 py-1 rounded-xl bg-pubg-panel/90 hover:bg-pubg-card backdrop-blur border border-sky-500/40 text-[11px] font-semibold text-sky-300 shadow-lg flex items-center gap-1.5 transition active:scale-95';
      dot.className = 'w-2 h-2 rounded-full bg-sky-400';
      lbl.textContent = 'Zones: All';
    } else {
      btn.className = 'px-2.5 py-1 rounded-xl bg-pubg-panel/90 hover:bg-pubg-card backdrop-blur border border-pubg-border text-[11px] font-semibold text-slate-300 shadow-lg flex items-center gap-1.5 transition active:scale-95';
      dot.className = 'w-2 h-2 rounded-full bg-white';
      lbl.textContent = 'Zones: Live Only';
    }
  }
  requestRender();
}

function toggleAllZonesQuick() {
  const chk = document.getElementById('layerAllZones');
  syncAllZonesToggleUI(!(chk ? chk.checked : true));
}

function selectTeamPreset(preset) {
  if (!state.match) return;
  state.selectedTeams.clear();
  if (preset === 'all') state.match.teams.forEach((t) => state.selectedTeams.add(t.teamId));
  else if (preset === 'top4') state.match.teams.slice(0, 4).forEach((t) => state.selectedTeams.add(t.teamId));
  else if (preset === 'top8') state.match.teams.slice(0, 8).forEach((t) => state.selectedTeams.add(t.teamId));
  renderTeamsList();
  requestRender();
}

function toggleTeamSelection(teamId) {
  if (state.selectedTeams.has(teamId)) state.selectedTeams.delete(teamId);
  else state.selectedTeams.add(teamId);
  renderTeamsList();
  requestRender();
}

function renderTeamsList() {
  const container = document.getElementById('teamsListContainer');
  if (!state.match?.teams?.length) {
    container.innerHTML = `<div class="text-xs text-slate-400 text-center py-4">No squad data loaded.</div>`;
    return;
  }
  const q = (document.getElementById('teamSearchInput')?.value || '').trim().toLowerCase();
  const filtered = state.match.teams.filter((team) => {
    if (!q) return true;
    return team.label.toLowerCase().includes(q) || team.players.some((p) => p.name.toLowerCase().includes(q));
  });

  container.innerHTML = filtered.map((team) => {
    const checked = state.selectedTeams.has(team.teamId);
    const memberNames = team.players.map((p) => p.name).join(', ');
    return `
      <button onclick="toggleTeamSelection(${team.teamId})" class="w-full text-left p-2 rounded-xl border transition flex items-start gap-2 ${checked ? 'bg-pubg-card border-pubg-border' : 'bg-pubg-dark/50 border-pubg-border/50 opacity-55 hover:opacity-90'
      }">
        <span class="w-2.5 h-2.5 rounded-full mt-1 shrink-0" style="background:${team.color}"></span>
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between gap-1">
            <span class="text-xs font-bold text-white truncate">#${team.rank} ${team.label}</span>
            <span class="text-[10px] font-mono ${checked ? 'text-pubg-amber' : 'text-slate-500'}">${checked ? 'ON' : 'OFF'}</span>
          </div>
          <div class="text-[10px] text-slate-400 truncate">${memberNames}</div>
        </div>
      </button>
    `;
  }).join('');
}

function renderPhaseCards() {
  if (isPredictMode()) {
    renderPredictionRightPanel();
    return;
  }
  if (isMortarMode()) {
    renderMortarRightPanel();
    return;
  }
  const container = document.getElementById('phaseCardsContainer');
  const phases = state.match?.phases || [];

  document.getElementById('rightPanelTitle').textContent = 'Zone Shift Telemetry';
  document.getElementById('rightPanelSubtitle').textContent = 'Click any phase to jump & zoom';
  document.getElementById('phaseCountBadge').textContent = `${phases.length} Phases`;
  document.getElementById('zoneSummaryStrip').classList.remove('hidden');

  const hardCount = phases.filter((p) => p.shiftRatio > 70).length;
  const totalShift = phases.reduce((acc, p) => acc + (p.shiftMeters || 0), 0);
  const lastGrid = phases[phases.length - 1]?.grid || '--';
  document.getElementById('sumHardShifts').textContent = hardCount;
  document.getElementById('sumTotalDrift').textContent = `${totalShift}m`;
  document.getElementById('sumEndGrid').textContent = lastGrid;

  if (!phases.length) {
    container.innerHTML = `<div class="text-xs text-slate-400 text-center py-6">No zone phases detected in telemetry.</div>`;
    return;
  }

  const activePhaseNum = getActivePhaseNumber(state.currentTime);
  container.innerHTML = phases.map((p, idx) => {
    const isActive = p.phase === activePhaseNum;
    const shiftBadgeClass =
      idx === 0
        ? 'bg-slate-700/60 text-slate-300'
        : p.shiftRatio > 70
          ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
          : p.shiftRatio > 40
            ? 'bg-amber-500/20 text-pubg-amber border border-amber-500/35'
            : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/35';

    const shiftLabel = idx === 0 ? 'FIRST CIRCLE' : p.shiftRatio > 70 ? `HARD ${p.shiftRatio}%` : `PULL ${p.shiftRatio}%`;
    return `
      <button onclick="jumpToPhase(${idx})" class="w-full text-left p-2.5 rounded-xl border transition space-y-1.5 ${isActive ? 'bg-pubg-card border-pubg-amber shadow-lg shadow-amber-500/10' : 'bg-pubg-dark/70 border-pubg-border hover:border-slate-500'
      }">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <span class="px-1.5 py-0.5 rounded bg-pubg-amber/20 text-pubg-amber font-mono text-[11px] font-extrabold">P${p.phase}</span>
            <span class="text-xs font-mono font-bold text-white">Grid ${p.grid}</span>
          </div>
          <span class="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold ${shiftBadgeClass}">${shiftLabel}</span>
        </div>
        <div class="flex items-center justify-between text-[11px] font-mono text-slate-400">
          <span>R: <strong class="text-slate-200">${p.radiusMeters}m</strong></span>
          <span>${idx === 0 ? `t=${formatTime(p.t)}` : `${p.shiftMeters}m ${p.bearing.dir}`}</span>
        </div>
      </button>
    `;
  }).join('');
}

function jumpToPhase(phaseIdx) {
  const p = state.match?.phases?.[phaseIdx];
  if (!p) return;
  state.currentTime = p.t;
  document.getElementById('timelineSlider').value = p.t;
  updatePlaybackHUD();
  renderPhaseCards();
  zoomToCircle(p.nx, p.ny, p.nr);
}

