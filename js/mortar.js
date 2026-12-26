// =========================================================================
// 11B. MORTAR CALCULATOR, RANGEFINDER, DRILL & FIELD GUIDE
// =========================================================================
function toggleMortarPickMode(mode) {
  state.mortar.pickMode = state.mortar.pickMode === mode ? null : mode;
  state.mortar.drillActive = false;
  state.mortar.drillSolved = false;
  document.getElementById('mortarDrillControls')?.classList.add('hidden');
  updateMortarPickButtonsUI();
  if (state.mortar.pickMode) {
    canvas.style.cursor = 'crosshair';
    document.getElementById('hudMortarHint').textContent =
      mode === 'mortar'
        ? 'Click anywhere on the map to place your Mortar (M)'
        : 'Click anywhere on the map to place your Target (T)';
  } else {
    canvas.style.cursor = 'grab';
    updateMortarTelemetryUI();
  }
}

function updateMortarPickButtonsUI() {
  const bm = document.getElementById('btnPickMortar');
  const bt = document.getElementById('btnPickTarget');
  if (bm) {
    bm.className = state.mortar.pickMode === 'mortar'
      ? 'py-2 px-2 rounded-xl bg-orange-500/25 border border-orange-400 text-xs font-extrabold text-orange-300 transition ring-2 ring-orange-400/40'
      : 'py-2 px-2 rounded-xl bg-pubg-dark hover:bg-slate-800 border border-orange-500/50 text-xs font-bold text-orange-400 transition';
    bm.textContent = state.mortar.pickMode === 'mortar' ? 'Click Map...' : '+ Set Mortar';
  }
  if (bt) {
    bt.className = state.mortar.pickMode === 'target'
      ? 'py-2 px-2 rounded-xl bg-rose-500/25 border border-rose-400 text-xs font-extrabold text-rose-300 transition ring-2 ring-rose-400/40'
      : 'py-2 px-2 rounded-xl bg-pubg-dark hover:bg-slate-800 border border-rose-500/50 text-xs font-bold text-rose-400 transition';
    bt.textContent = state.mortar.pickMode === 'target' ? 'Click Map...' : '+ Set Target';
  }
}

function toggleMortarSubgrid(enabled) {
  state.mortar.showSubgrid = Boolean(enabled);
  requestRender();
}

function toggleMortarElevOverlay(enabled) {
  state.mortar.showElevOverlay = Boolean(enabled);
  requestRender();
}

function toggleMortarAutoElev(enabled) {
  state.mortar.autoElev = Boolean(enabled);
  updateMortarTelemetryUI();
  requestRender();
}

function getElevationGridStats(mapKey) {
  const db = state.elevationDB?.[mapKey];
  const count = db?.cells ? Object.keys(db.cells).length : 0;
  return { cellCount: count, gridRes: db?.gridRes || 160 };
}

function lookupTelemetryElevation(mapKey, nx, ny) {
  const db = state.elevationDB?.[mapKey];
  if (!db?.cells) return null;
  const gridRes = db.gridRes || 160;
  const info = PUBG_MAPS[mapKey] || PUBG_MAPS.Baltic_Main;
  const mapMeters = (info.sizeCm || 816000) / 100;
  const cx = clamp(Math.floor(nx * gridRes), 0, gridRes - 1);
  const cy = clamp(Math.floor(ny * gridRes), 0, gridRes - 1);

  const searchRadius = (maxCellDist) => {
    let wSum = 0;
    let zSum = 0;
    let hits = 0;
    let minDistM = Infinity;

    for (let dx = -maxCellDist; dx <= maxCellDist; dx++) {
      const gx = cx + dx;
      if (gx < 0 || gx >= gridRes) continue;
      for (let dy = -maxCellDist; dy <= maxCellDist; dy++) {
        const gy = cy + dy;
        if (gy < 0 || gy >= gridRes) continue;
        const entry = db.cells[`${gx},${gy}`];
        if (!entry) continue;
        const cellNx = (gx + 0.5) / gridRes;
        const cellNy = (gy + 0.5) / gridRes;
        const distM = Math.hypot((cellNx - nx) * mapMeters, (cellNy - ny) * mapMeters);
        if (distM < minDistM) minDistM = distM;
        const w = 1 / (20 + distM * distM * 0.015);
        zSum += entry[0] * w;
        wSum += w;
        hits++;
      }
    }
    return hits > 0 ? { zMeters: Math.round(zSum / wSum), hits, nearestDistM: Math.round(minDistM) } : null;
  };

  // Prefer tight local terrain (~150m radius), fallback to ~320m if sparse
  return searchRadius(3) || searchRadius(6);
}

function clearMortarPins() {
  state.mortar.mortarPos = null;
  state.mortar.targetPos = null;
  state.mortar.pickMode = null;
  state.mortar.drillActive = false;
  state.mortar.drillSolved = false;
  document.getElementById('mortarDrillControls')?.classList.add('hidden');
  canvas.style.cursor = 'grab';
  updateMortarPickButtonsUI();
  updateMortarTelemetryUI();
  requestRender();
}

function onMortarElevChange(val) {
  const dh = Number(val) || 0;
  state.mortar.elevDiff = dh;
  // Manual slider adjustment switches off autoElev unless triggered by drill reset
  if (state.mortar.autoElev && !state.mortar._syncingSlider) {
    state.mortar.autoElev = false;
    const chk = document.getElementById('mortarAutoElevChk');
    if (chk) chk.checked = false;
  }
  const lbl = document.getElementById('mortarElevLabel');
  if (lbl) {
    lbl.textContent = dh === 0 ? '0m (Level)' : dh > 0 ? `+${dh}m (Uphill)` : `${dh}m (Downhill)`;
  }
  updateMortarTelemetryUI();
}

function computeMortarShot() {
  const m = state.mortar.mortarPos;
  const t = state.mortar.targetPos;
  const info = PUBG_MAPS[state.mortar.mapKey] || PUBG_MAPS.Baltic_Main;

  const mElev = m ? lookupTelemetryElevation(state.mortar.mapKey, m.nx, m.ny) : null;
  const tElev = t ? lookupTelemetryElevation(state.mortar.mapKey, t.nx, t.ny) : null;
  if (!m || !t) return { mElev, tElev, incomplete: true };

  const dx = t.nx - m.nx;
  const dy = t.ny - m.ny;
  const distMeters = Math.round((Math.hypot(dx, dy) * info.sizeCm) / 100);
  const bearing = getCompassBearing(dx, dy);
  const inRange = distMeters >= 121 && distMeters <= 700;
  const tooClose = distMeters < 121;
  const tooFar = distMeters > 700;

  let activeElevDiff = state.mortar.elevDiff;
  let usedAutoElev = false;
  if (state.mortar.autoElev && mElev && tElev) {
    activeElevDiff = tElev.zMeters - mElev.zMeters;
    state.mortar.elevDiff = activeElevDiff;
    usedAutoElev = true;
  }

  // Approximate rule-of-thumb elevation compensation (~0.75m range per 1m Δh)
  const elevAdjust = Math.round(activeElevDiff * 0.75);
  const dialMeters = Math.max(0, distMeters + elevAdjust);
  const dialInRange = dialMeters >= 121 && dialMeters <= 700;

  // Approximate flight time across PUBG's 121m–700m range (~3.2s to ~6.7s)
  const clampedD = clamp(distMeters, 121, 700);
  const estFlightSec = (3.2 + ((clampedD - 121) / (700 - 121)) * 3.5).toFixed(1);

  return {
    incomplete: false,
    distMeters,
    dialMeters,
    elevDiff: activeElevDiff,
    usedAutoElev,
    mElev,
    tElev,
    bearing,
    inRange,
    dialInRange,
    tooClose,
    tooFar,
    estFlightSec,
    mGrid: getGridSquare(m.nx, m.ny, info),
    tGrid: getGridSquare(t.nx, t.ny, info)
  };
}

function updateMortarTelemetryUI() {
  const shot = computeMortarShot();
  const hiddenForDrill = state.mortar.drillActive && !state.mortar.drillSolved;
  const badge = document.getElementById('mortarRangeBadge');
  const distEl = document.getElementById('mortarDistOut');
  const bearEl = document.getElementById('mortarBearingOut');
  const flightEl = document.getElementById('mortarFlightOut');
  const dialEl = document.getElementById('mortarDialOut');
  const mAltEl = document.getElementById('mortarAltOut');
  const tAltEl = document.getElementById('mortarTargetAltOut');
  const elevLbl = document.getElementById('mortarElevLabel');
  const elevSrc = document.getElementById('mortarElevSourceInfo');
  const slider = document.getElementById('mortarElevSlider');
  const coordsEl = document.getElementById('mortarCoordsInfo');
  const footerEl = document.getElementById('mortarFooterStatus');
  const hintEl = document.getElementById('hudMortarHint');
  const mapStats = getElevationGridStats(state.mortar.mapKey);

  if (mAltEl) mAltEl.textContent = (!hiddenForDrill && shot?.mElev) ? `${shot.mElev.zMeters} m` : '-- m';
  if (tAltEl) tAltEl.textContent = (!hiddenForDrill && shot?.tElev) ? `${shot.tElev.zMeters} m` : '-- m';

  if (!shot || shot.incomplete) {
    if (badge) {
      badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-700/60 text-slate-300';
      badge.textContent = state.mortar.mortarPos ? 'SET TARGET' : 'SET PINS';
    }
    if (distEl) distEl.textContent = '-- m';
    if (bearEl) bearEl.textContent = '--°';
    if (flightEl) flightEl.textContent = '-- s';
    if (dialEl) dialEl.textContent = '-- m';
    if (elevSrc) {
      elevSrc.textContent = mapStats.cellCount
        ? `Telemetry terrain ready: ${mapStats.cellCount.toLocaleString()} grid cells cached`
        : 'No telemetry Z cached for this map yet — load or sync a match';
    }
    if (coordsEl) {
      coordsEl.textContent = state.mortar.mortarPos
        ? 'Mortar placed — Now click "+ Set Target" on the map'
        : 'Place Mortar & Target on the map (or drag pins to adjust)';
    }
    if (footerEl) footerEl.textContent = state.mortar.mortarPos ? 'Mortar set • Click map for Target' : 'Place Mortar & Target • Drag pins to fine-tune';
    if (hintEl && !state.mortar.pickMode) hintEl.textContent = 'Click "+ Set Mortar" then "+ Set Target" on the map';
    return;
  }

  if (hiddenForDrill) {
    if (badge) {
      badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-orange-500/20 text-orange-300 border border-orange-500/40';
      badge.textContent = 'DRILL ACTIVE';
    }
    if (distEl) distEl.textContent = '??? m';
    if (bearEl) bearEl.textContent = `${shot.bearing.deg}° ${shot.bearing.dir}`;
    if (flightEl) flightEl.textContent = '? s';
    if (dialEl) dialEl.textContent = '??? m';
    if (elevSrc) elevSrc.textContent = 'Elevation hidden during drill';
    if (coordsEl) coordsEl.textContent = `Mortar ${shot.mGrid} → Target ${shot.tGrid} • Count 100m squares & submit guess`;
    if (footerEl) footerEl.textContent = `Drill Active (${shot.mGrid} → ${shot.tGrid}) • Count 100m squares`;
    if (hintEl) hintEl.textContent = `Count the 100m subgrid squares from M (${shot.mGrid}) to T (${shot.tGrid})`;
    return;
  }

  if (shot.inRange) {
    badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
    badge.textContent = 'IN RANGE';
  } else if (shot.tooClose) {
    badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40';
    badge.textContent = 'TOO CLOSE (<121m)';
  } else {
    badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40';
    badge.textContent = 'OUT OF RANGE (>700m)';
  }

  if (shot.usedAutoElev && slider) {
    state.mortar._syncingSlider = true;
    slider.value = clamp(shot.elevDiff, -150, 150);
    state.mortar._syncingSlider = false;
  }
  if (elevLbl) {
    const dh = shot.elevDiff;
    const prefix = shot.usedAutoElev ? 'Auto ' : '';
    elevLbl.textContent = dh === 0
      ? `${prefix}0m (Level)`
      : dh > 0
      ? `${prefix}+${dh}m (Uphill)`
      : `${prefix}${dh}m (Downhill)`;
  }
  if (elevSrc) {
    if (shot.usedAutoElev) {
      elevSrc.textContent = `Auto Telemetry Z: M ${shot.mElev.zMeters}m → T ${shot.tElev.zMeters}m (${shot.mElev.hits + shot.tElev.hits} nearby pts)`;
    } else if (!state.mortar.autoElev) {
      elevSrc.textContent = 'Manual Δh override active (check Auto Telemetry Δh to restore)';
    } else {
      const missing = !shot.mElev && !shot.tElev ? 'Mortar & Target' : !shot.mElev ? 'Mortar' : 'Target';
      elevSrc.textContent = mapStats.cellCount
        ? `No telemetry Z near ${missing} yet (${mapStats.cellCount.toLocaleString()} map cells cached)`
        : 'No telemetry Z cached for this map — sync/load matches or use slider';
    }
  }

  distEl.textContent = `${shot.distMeters} m`;
  bearEl.textContent = `${shot.bearing.deg}° ${shot.bearing.dir}`;
  flightEl.textContent = `~${shot.estFlightSec}s`;
  dialEl.textContent = `${shot.dialMeters} m`;
  dialEl.className = shot.dialInRange ? 'text-emerald-400 font-mono text-xs' : 'text-rose-400 font-mono text-xs';
  coordsEl.textContent = `Mortar ${shot.mGrid} → Target ${shot.tGrid} • Drag M or T pins to adjust`;
  footerEl.textContent = `Flat: ${shot.distMeters}m • Dial: ${shot.dialMeters}m (${shot.elevDiff >= 0 ? '+' : ''}${shot.elevDiff}m Δh) • ${shot.bearing.deg}° ${shot.bearing.dir}`;
  if (hintEl && !state.mortar.pickMode) {
    hintEl.textContent = `${shot.mGrid} → ${shot.tGrid}: ${shot.distMeters}m (Dial ${shot.dialMeters}m) @ ${shot.bearing.deg}° ${shot.bearing.dir}`;
  }
}

function calcManualGridMortar() {
  const gx = Math.max(0, Number(document.getElementById('mortarGridX')?.value) || 0);
  const gy = Math.max(0, Number(document.getElementById('mortarGridY')?.value) || 0);
  const dist = Math.round(Math.hypot(gx, gy) * 100);
  const out = document.getElementById('mortarManualResult');
  if (!out) return;
  if (dist >= 121 && dist <= 700) {
    out.className = 'text-xs font-mono font-extrabold text-emerald-400';
    out.textContent = `${dist} m • IN RANGE`;
  } else if (dist < 121) {
    out.className = 'text-xs font-mono font-extrabold text-rose-400';
    out.textContent = `${dist} m • TOO CLOSE`;
  } else {
    out.className = 'text-xs font-mono font-extrabold text-rose-400';
    out.textContent = `${dist} m • TOO FAR`;
  }
}

function setGridPreset(x, y) {
  const ix = document.getElementById('mortarGridX');
  const iy = document.getElementById('mortarGridY');
  if (ix) ix.value = x;
  if (iy) iy.value = y;
  calcManualGridMortar();
}

function startMortarDrill() {
  const info = PUBG_MAPS[state.mortar.mapKey] || PUBG_MAPS.Baltic_Main;
  const b = info.landBounds;
  const mx = b.minX + Math.random() * (b.maxX - b.minX);
  const my = b.minY + Math.random() * (b.maxY - b.minY);
  const targetDistM = 160 + Math.random() * 480; // valid 160m–640m range
  const normDist = (targetDistM * 100) / info.sizeCm;
  const ang = Math.random() * Math.PI * 2;
  const tx = clamp(mx + Math.cos(ang) * normDist, 0.08, 0.92);
  const ty = clamp(my + Math.sin(ang) * normDist, 0.08, 0.92);

  state.mortar.mortarPos = { nx: mx, ny: my };
  state.mortar.targetPos = { nx: tx, ny: ty };
  state.mortar.pickMode = null;
  state.mortar.elevDiff = 0;
  state.mortar._syncingSlider = true;
  const elevSlider = document.getElementById('mortarElevSlider');
  if (elevSlider) elevSlider.value = 0;
  state.mortar._syncingSlider = false;
  onMortarElevChange(0);

  state.mortar.drillActive = true;
  state.mortar.drillSolved = false;
  updateMortarPickButtonsUI();
  document.getElementById('mortarDrillControls')?.classList.remove('hidden');
  const fb = document.getElementById('mortarDrillFeedback');
  if (fb) fb.classList.add('hidden');
  const guessInp = document.getElementById('mortarDrillGuessInput');
  if (guessInp) { guessInp.value = ''; guessInp.focus(); }

  updateMortarTelemetryUI();
  const midX = (mx + tx) / 2;
  const midY = (my + ty) / 2;
  zoomToCircle(midX, midY, Math.max(0.06, (70000 / info.sizeCm) * 0.9));
  requestRender();
}

function checkMortarDrill() {
  const shot = computeMortarShot();
  if (!shot) return;
  const guess = Number(document.getElementById('mortarDrillGuessInput')?.value);
  if (!guess || guess <= 0) {
    showToast('Enter your estimated distance in meters.');
    return;
  }
  state.mortar.drillSolved = true;
  const err = Math.abs(Math.round(guess) - shot.distMeters);
  const fb = document.getElementById('mortarDrillFeedback');
  if (fb) {
    fb.classList.remove('hidden');
    if (err <= 10) {
      fb.className = 'text-[11px] px-2 py-1.5 rounded-lg border font-medium bg-emerald-500/15 border-emerald-500/40 text-emerald-300';
      fb.textContent = `Direct Hit! Exact: ${shot.distMeters}m (off by ${err}m).`;
    } else if (err <= 25) {
      fb.className = 'text-[11px] px-2 py-1.5 rounded-lg border font-medium bg-amber-500/15 border-amber-500/40 text-pubg-amber';
      fb.textContent = `Splash Hit! Exact: ${shot.distMeters}m (off by ${err}m).`;
    } else {
      fb.className = 'text-[11px] px-2 py-1.5 rounded-lg border font-medium bg-rose-500/15 border-rose-500/40 text-rose-300';
      fb.textContent = `Miss — Exact: ${shot.distMeters}m (off by ${err}m). Count 100m squares & try again!`;
    }
  }
  updateMortarTelemetryUI();
  requestRender();
}

function renderMortarRightPanel() {
  const container = document.getElementById('phaseCardsContainer');
  const mapInfo = PUBG_MAPS[state.mortar.mapKey] || PUBG_MAPS.Baltic_Main;
  const mapStats = getElevationGridStats(state.mortar.mapKey);
  document.getElementById('rightPanelTitle').textContent = 'Mortar Field Guide';
  document.getElementById('rightPanelSubtitle').textContent = `${mapInfo.name} • ${mapStats.cellCount.toLocaleString()} telemetry Z cells`;
  document.getElementById('phaseCountBadge').textContent = '121–700m';
  document.getElementById('zoneSummaryStrip').classList.add('hidden');

  container.innerHTML = `
    <div class="p-2.5 rounded-xl bg-orange-500/10 border border-orange-500/30 space-y-1.5">
      <div class="text-xs font-extrabold text-orange-300">1. Core Mortar Specs</div>
      <ul class="text-[11px] text-slate-300 space-y-1 list-disc pl-4 leading-snug">
        <li><strong>Range:</strong> <span class="font-mono text-white">121m</span> min to <span class="font-mono text-white">700m</span> max.</li>
        <li><strong>Flight Time:</strong> ~<span class="font-mono text-white">3.2s</span> (close) to ~<span class="font-mono text-white">6.7s</span> (700m).</li>
        <li><strong>Spread:</strong> Natural dispersion of ~0–5m; shells do not penetrate hard building roofs like C4.</li>
        <li><strong>Weight & Slot:</strong> Uses a primary weapon slot; each shell weighs <strong>20</strong> capacity (use a trunk/Tac Pack).</li>
      </ul>
    </div>

    <div class="p-2.5 rounded-xl bg-pubg-dark/80 border border-pubg-border space-y-1.5">
      <div class="text-xs font-extrabold text-pubg-amber">2. Deployment Rules (~3s Setup)</div>
      <ul class="text-[11px] text-slate-300 space-y-1 list-disc pl-4 leading-snug">
        <li>Can only be placed on <strong>flat natural terrain</strong> (dirt, grass, sand).</li>
        <li><strong>Cannot deploy</strong> indoors, on concrete, wooden floors, metal bridges, steep cliffs, or water.</li>
        <li>Check overhead clearance: trees, balconies, or cliff lips right in front will detonate the shell early.</li>
      </ul>
    </div>

    <div class="p-2.5 rounded-xl bg-pubg-dark/80 border border-pubg-border space-y-1.5">
      <div class="text-xs font-extrabold text-sky-400">3. Counting Map Grid Squares</div>
      <ul class="text-[11px] text-slate-300 space-y-1 list-disc pl-4 leading-snug">
        <li><strong>Large grid (8×8 km maps):</strong> <span class="font-mono text-white">1,000m (1 km)</span>.</li>
        <li><strong>Small white subgrid:</strong> <span class="font-mono text-white">100m × 100m</span>.</li>
        <li><strong>1×1 Diagonal:</strong> <span class="font-mono text-white">141m</span> &nbsp;|&nbsp; <strong>2×2 Diag:</strong> <span class="font-mono text-white">283m</span>.</li>
        <li><strong>Formula:</strong> <span class="font-mono text-emerald-300">100 × √(ΔX² + ΔY²)</span> meters.</li>
      </ul>
    </div>

    <div class="p-2.5 rounded-xl bg-pubg-dark/80 border border-pubg-border space-y-1.5">
      <div class="text-xs font-extrabold text-emerald-400">4. Elevation & Tactical Tips</div>
      <ul class="text-[11px] text-slate-300 space-y-1 list-disc pl-4 leading-snug">
        <li><strong>Firing Uphill:</strong> Target is higher than you → <strong>dial MORE distance</strong> than flat map range.</li>
        <li><strong>Firing Downhill:</strong> Target is lower than you → <strong>dial LESS distance</strong>.</li>
        <li><strong>Late-Game Value:</strong> Strongest in Phases 4–6 to flush squads off rocks, ridges, or smoke resets.</li>
      </ul>
    </div>
  `;
}

