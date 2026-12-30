// =========================================================================
// 12. CANVAS COORDINATES, CAMERA & INTERACTION
// =========================================================================
function resizeCanvas() {
  const container = document.getElementById('canvasContainer');
  const dpr = window.devicePixelRatio || 1;
  const w = container.clientWidth;
  const h = container.clientHeight;
  canvas.width = Math.max(1, Math.floor(w * dpr));
  canvas.height = Math.max(1, Math.floor(h * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  requestRender();
}

function getMapRect() {
  const container = document.getElementById('canvasContainer');
  const cw = container.clientWidth;
  const ch = container.clientHeight;
  const baseSize = Math.min(cw, ch) * 0.94;
  const size = baseSize * state.camera.scale;
  const x = (cw - size) / 2 + state.camera.offsetX;
  const y = (ch - size) / 2 + state.camera.offsetY;
  return { x, y, size, cw, ch };
}

function mapToScreen(nx, ny, rect) {
  return { x: rect.x + nx * rect.size, y: rect.y + ny * rect.size };
}

function screenToMap(sx, sy, rect) {
  return { nx: (sx - rect.x) / rect.size, ny: (sy - rect.y) / rect.size };
}

function zoomCanvas(factor, pivotX = null, pivotY = null) {
  const container = document.getElementById('canvasContainer');
  const cx = pivotX ?? container.clientWidth / 2;
  const cy = pivotY ?? container.clientHeight / 2;
  const oldRect = getMapRect();
  const mapPt = screenToMap(cx, cy, oldRect);

  const newScale = clamp(state.camera.scale * factor, 0.85, 12);
  state.camera.scale = newScale;

  const newRect = getMapRect();
  const newScreen = mapToScreen(mapPt.nx, mapPt.ny, newRect);
  state.camera.offsetX += cx - newScreen.x;
  state.camera.offsetY += cy - newScreen.y;
  requestRender();
}

function resetCamera() {
  state.camera.scale = 1;
  state.camera.offsetX = 0;
  state.camera.offsetY = 0;
  requestRender();
}

function zoomToCircle(nx, ny, nr) {
  const targetScale = clamp(0.32 / Math.max(0.03, nr), 1.15, 7.5);
  state.camera.scale = targetScale;
  state.camera.offsetX = 0;
  state.camera.offsetY = 0;
  const rect = getMapRect();
  const pt = mapToScreen(nx, ny, rect);
  state.camera.offsetX = rect.cw / 2 - pt.x;
  state.camera.offsetY = rect.ch / 2 - pt.y;
  requestRender();
}

function zoomToActiveZone() {
  if (isPredictMode()) {
    if (state.prediction.p1) zoomToCircle(state.prediction.p1.nx, state.prediction.p1.ny, state.prediction.p1.nr);
    else resetCamera();
    return;
  }
  if (isMortarMode()) {
    const info = PUBG_MAPS[state.mortar.mapKey] || PUBG_MAPS.Baltic_Main;
    const maxR = 70000 / info.sizeCm;
    if (state.mortar.mortarPos && state.mortar.targetPos) {
      const mx = (state.mortar.mortarPos.nx + state.mortar.targetPos.nx) / 2;
      const my = (state.mortar.mortarPos.ny + state.mortar.targetPos.ny) / 2;
      zoomToCircle(mx, my, maxR * 0.9);
    } else if (state.mortar.mortarPos) {
      zoomToCircle(state.mortar.mortarPos.nx, state.mortar.mortarPos.ny, maxR);
    } else {
      resetCamera();
    }
    return;
  }
  const pNum = getActivePhaseNumber(state.currentTime);
  const phase = state.match?.phases?.find((p) => p.phase === pNum) || state.match?.phases?.[0];
  if (phase) zoomToCircle(phase.nx, phase.ny, phase.nr);
}

function setupCanvasEvents() {
  const getLocalPos = (e) => {
    const r = canvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return { x: clientX - r.left, y: clientY - r.top };
  };

  const onPointerDown = (e) => {
    const pos = getLocalPos(e);
    const rect = getMapRect();

    // Predict Mode: Place P1 or Drag Existing P1 Center Handle
    if (isPredictMode()) {
      if (state.prediction.placingP1) {
        const m = screenToMap(pos.x, pos.y, rect);
        if (m.nx >= 0 && m.nx <= 1 && m.ny >= 0 && m.ny <= 1) {
          const info = PUBG_MAPS[state.prediction.mapKey] || PUBG_MAPS.Baltic_Main;
          state.prediction.p1 = {
            nx: clamp(m.nx, 0.05, 0.95),
            ny: clamp(m.ny, 0.05, 0.95),
            nr: info.p1RadiusNorm[state.prediction.p1SizeMode] || 0.23
          };
          state.prediction.placingP1 = false;
          state.prediction.results = null;
          canvas.style.cursor = 'grab';
          updatePlaceP1ButtonUI();
          updatePredictFooter();
          renderPredictionResultsCard();
          renderPredictionRightPanel();
          requestRender();
        }
        return;
      }

      if (state.prediction.p1) {
        const c = mapToScreen(state.prediction.p1.nx, state.prediction.p1.ny, rect);
        if (Math.hypot(pos.x - c.x, pos.y - c.y) <= 16) {
          state.prediction.draggingP1 = true;
          canvas.style.cursor = 'move';
          return;
        }
      }
    }

    // Mortar Mode: Place Mortar/Target or Drag Existing Pins
    if (isMortarMode()) {
      if (state.mortar.pickMode) {
        const m = screenToMap(pos.x, pos.y, rect);
        if (m.nx >= 0 && m.nx <= 1 && m.ny >= 0 && m.ny <= 1) {
          const clampedPt = { nx: clamp(m.nx, 0.02, 0.98), ny: clamp(m.ny, 0.02, 0.98) };
          if (state.mortar.pickMode === 'mortar') {
            state.mortar.mortarPos = clampedPt;
            state.mortar.pickMode = state.mortar.targetPos ? null : 'target';
          } else {
            state.mortar.targetPos = clampedPt;
            state.mortar.pickMode = null;
          }
          canvas.style.cursor = state.mortar.pickMode ? 'crosshair' : 'grab';
          updateMortarPickButtonsUI();
          updateMortarTelemetryUI();
          requestRender();
        }
        return;
      }

      if (state.mortar.targetPos) {
        const tp = mapToScreen(state.mortar.targetPos.nx, state.mortar.targetPos.ny, rect);
        if (Math.hypot(pos.x - tp.x, pos.y - tp.y) <= 16) {
          state.mortar.draggingPin = 'target';
          canvas.style.cursor = 'move';
          return;
        }
      }
      if (state.mortar.mortarPos) {
        const mp = mapToScreen(state.mortar.mortarPos.nx, state.mortar.mortarPos.ny, rect);
        if (Math.hypot(pos.x - mp.x, pos.y - mp.y) <= 16) {
          state.mortar.draggingPin = 'mortar';
          canvas.style.cursor = 'move';
          return;
        }
      }
    }

    state.camera.isDragging = true;
    state.camera.dragStartX = pos.x;
    state.camera.dragStartY = pos.y;
    state.camera.startOffsetX = state.camera.offsetX;
    state.camera.startOffsetY = state.camera.offsetY;
  };

  const onPointerMove = (e) => {
    const pos = getLocalPos(e);
    const rect = getMapRect();
    const m = screenToMap(pos.x, pos.y, rect);

    if (m.nx >= 0 && m.nx <= 1 && m.ny >= 0 && m.ny <= 1) {
      const gridStr = getGridSquare(m.nx, m.ny, getActiveMapInfo());
      document.getElementById('hudCursorGrid').textContent = `Grid ${gridStr}`;
      if (isMortarMode()) {
        const elevEl = document.getElementById('hudMortarCursorElev');
        if (elevEl) {
          const zInfo = lookupTelemetryElevation(state.mortar.mapKey, m.nx, m.ny);
          elevEl.textContent = zInfo ? `${gridStr} • Elev: ${zInfo.zMeters}m` : `${gridStr} • Elev: --`;
        }
      }
    }

    if (state.prediction.draggingP1 && state.prediction.p1) {
      state.prediction.p1.nx = clamp(m.nx, 0.05, 0.95);
      state.prediction.p1.ny = clamp(m.ny, 0.05, 0.95);
      updatePredictFooter();
      requestRender();
      return;
    }

    if (state.mortar.draggingPin) {
      const clampedPt = { nx: clamp(m.nx, 0.02, 0.98), ny: clamp(m.ny, 0.02, 0.98) };
      if (state.mortar.draggingPin === 'mortar') state.mortar.mortarPos = clampedPt;
      else if (state.mortar.draggingPin === 'target') state.mortar.targetPos = clampedPt;
      updateMortarTelemetryUI();
      requestRender();
      return;
    }

    if (state.camera.isDragging) {
      state.camera.offsetX = state.camera.startOffsetX + (pos.x - state.camera.dragStartX);
      state.camera.offsetY = state.camera.startOffsetY + (pos.y - state.camera.dragStartY);
      requestRender();
    }
  };

  const onPointerUp = () => {
    if (state.prediction.draggingP1) {
      state.prediction.draggingP1 = false;
      canvas.style.cursor = 'grab';
      if (state.prediction.results) runZonePrediction();
    }
    if (state.mortar.draggingPin) {
      state.mortar.draggingPin = null;
      canvas.style.cursor = 'grab';
      updateMortarTelemetryUI();
    }
    state.camera.isDragging = false;
  };

  canvas.addEventListener('mousedown', onPointerDown);
  window.addEventListener('mousemove', onPointerMove);
  window.addEventListener('mouseup', onPointerUp);

  canvas.addEventListener('touchstart', (e) => { if (e.touches.length === 1) onPointerDown(e); }, { passive: true });
  canvas.addEventListener('touchmove', (e) => { if (e.touches.length === 1) { e.preventDefault(); onPointerMove(e); } }, { passive: false });
  window.addEventListener('touchend', onPointerUp);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const pos = getLocalPos(e);
    zoomCanvas(e.deltaY < 0 ? 1.18 : 0.85, pos.x, pos.y);
  }, { passive: false });
}

// =========================================================================
// 13. CANVAS RENDERING ENGINE (MAP, ZONES, SQUAD TRAILS, TAGS, PREDICTOR)
// =========================================================================
function requestRender() {
  if (!renderScheduled) {
    renderScheduled = true;
    requestAnimationFrame(mainLoop);
  }
}

function mainLoop(now) {
  renderScheduled = false;

  // Advance Match Playback
  if (state.isPlaying && state.match && !isPredictMode() && !isMortarMode()) {
    const dt = Math.min(0.1, (now - state.lastFrameTs) / 1000);
    state.lastFrameTs = now;
    const prevPhase = getActivePhaseNumber(state.currentTime);
    state.currentTime += dt * state.playSpeed;
    if (state.currentTime >= state.match.duration) {
      state.currentTime = state.match.duration;
      state.isPlaying = false;
      updatePlayButtonUI();
    }
    document.getElementById('timelineSlider').value = state.currentTime;
    updatePlaybackHUD();
    if (getActivePhaseNumber(state.currentTime) !== prevPhase) renderPhaseCards();
  }

  // Advance Prediction Drop-in Animation
  if (state.prediction.isAnimating) {
    const elapsed = (now - state.prediction.animStartTs) / 950;
    if (elapsed >= 1) {
      state.prediction.animProgress = 1;
      state.prediction.isAnimating = false;
    } else {
      state.prediction.animProgress = elapsed;
    }
  }

  renderFrame();

  if ((state.isPlaying && !isPredictMode() && !isMortarMode()) || state.prediction.isAnimating) {
    requestRender();
  }
}

function renderFrame() {
  const rect = getMapRect();
  ctx.clearRect(0, 0, rect.cw, rect.ch);

  // 1. Background Map Image (or clean tactical fallback grid)
  drawMapBackground(rect);

  // 2. Tactical 1km Coordinate Grid (+ 100m subgrid in Mortar Lab when zoomed)
  const showGrid = (isPredictMode() || isMortarMode()) ? true : document.getElementById('layerGrid').checked;
  if (showGrid) drawTacticalGrid(rect, getActiveMapInfo());

  // 3. Separate Workspaces: PREDICT, MORTAR LAB, or MATCH REPLAY
  if (isPredictMode()) {
    drawPredictionWorkspace(rect);
    return;
  }
  if (isMortarMode()) {
    drawMortarWorkspace(rect);
    return;
  }

  if (!state.match) return;

  const showFlight = document.getElementById('layerFlight').checked;
  const showAllZones = document.getElementById('layerAllZones').checked;
  const showVectors = document.getElementById('layerVectors').checked;
  const showPhaseLabels = document.getElementById('layerPhaseLabels').checked;
  const showLiveZones = document.getElementById('layerLiveZones').checked;
  const showTrails = document.getElementById('layerTrails').checked;
  const showTags = document.getElementById('layerTags').checked;
  const showKills = document.getElementById('layerKills').checked;
  const showAirdrops = document.getElementById('layerAirdrops').checked;

  if (showFlight && state.match.flightPath) drawFlightPath(rect, state.match.flightPath);
  if (showAllZones) drawAllPhases(rect, state.match.phases, showVectors, showPhaseLabels);
  if (showLiveZones) drawLiveZones(rect, getActiveGameState(state.currentTime));
  if (showAirdrops) drawAirdrops(rect, state.match.airdrops, state.currentTime);
  if (showKills) drawKills(rect, state.match.kills, state.currentTime);
  drawSquadsAndTags(rect, state.match.teams, state.currentTime, showTrails, showTags);
}

function drawMapBackground(rect) {
  const mapKey = getActiveMapKey();
  const cacheKey = `${mapKey}_${state.mapQuality}`;
  const fallbackKey = `${mapKey}_${state.mapQuality === 'high' ? 'low' : 'high'}`;
  const img = state.customMapImg || state.mapImages[cacheKey] || state.mapImages[fallbackKey];

  ctx.save();
  ctx.fillStyle = '#0D1420';
  ctx.fillRect(rect.x, rect.y, rect.size, rect.size);

  const pyr = (!state.customMapImg && state.mapQuality === 'high' && typeof getActiveTilePyramid === 'function')
    ? getActiveTilePyramid(mapKey)
    : null;
  const hasAnyBase = isMapAssetReady(img);
  const hasAnyTiles = Boolean(pyr && pyr.readyCount > 0);

  if (hasAnyBase || hasAnyTiles) {
    const dpr = window.devicePixelRatio || 1;
    const drawnPx = rect.size * dpr;

    if (hasAnyBase) {
      if (isMapAssetReady(img._mip2k) && drawnPx <= 2300) {
        ctx.drawImage(img._mip2k, rect.x, rect.y, rect.size, rect.size);
      } else {
        const dims = getMapAssetSize(img);
        if (dims.width > 2500 && rect.size > 0 && (!pyr || pyr.readyCount === 0)) {
          const vx0 = Math.max(0, rect.x);
          const vy0 = Math.max(0, rect.y);
          const vx1 = Math.min(rect.cw, rect.x + rect.size);
          const vy1 = Math.min(rect.ch, rect.y + rect.size);
          const vw = vx1 - vx0;
          const vh = vy1 - vy0;
          if (vw > 0 && vh > 0) {
            const sx = ((vx0 - rect.x) / rect.size) * dims.width;
            const sy = ((vy0 - rect.y) / rect.size) * dims.height;
            const sw = (vw / rect.size) * dims.width;
            const sh = (vh / rect.size) * dims.height;
            ctx.drawImage(img, sx, sy, sw, sh, vx0, vy0, vw, vh);
          }
        } else {
          ctx.drawImage(img, rect.x, rect.y, rect.size, rect.size);
        }
      }
    }

    // Viewport-first 8x8 spatial tiles (draws zoomed-in visible tiles sharply & prioritizes nearby tiles)
    if (pyr && rect.size > 0) {
      const grid = pyr.grid || 8;
      const tileSizeCss = rect.size / grid;
      const gxMin = clamp(Math.floor((0 - rect.x) / tileSizeCss), 0, grid - 1);
      const gyMin = clamp(Math.floor((0 - rect.y) / tileSizeCss), 0, grid - 1);
      const gxMax = clamp(Math.floor((rect.cw - rect.x) / tileSizeCss), 0, grid - 1);
      const gyMax = clamp(Math.floor((rect.ch - rect.y) / tileSizeCss), 0, grid - 1);
      const centerGx = clamp(((rect.cw * 0.5) - rect.x) / tileSizeCss, 0, grid);
      const centerGy = clamp(((rect.ch * 0.5) - rect.y) / tileSizeCss, 0, grid);

      const visIndices = [];
      const drawTilesOnTop = !isMapAssetReady(img?._mip2k) || drawnPx > 1600;
      for (let gy = gyMin; gy <= gyMax; gy++) {
        for (let gx = gxMin; gx <= gxMax; gx++) {
          const idx = gy * grid + gx;
          visIndices.push(idx);
          const tileBmp = pyr.tiles[idx];
          if (drawTilesOnTop && isMapAssetReady(tileBmp)) {
            const dx = rect.x + gx * tileSizeCss;
            const dy = rect.y + gy * tileSizeCss;
            const dw = tileSizeCss + (gx < grid - 1 ? 0.5 : 0);
            const dh = tileSizeCss + (gy < grid - 1 ? 0.5 : 0);
            ctx.drawImage(tileBmp, dx, dy, dw, dh);
          }
        }
      }
      if (typeof prioritizeTilesForViewport === 'function') {
        prioritizeTilesForViewport(pyr.canonHigh, visIndices, centerGx, centerGy);
      }
    }

    // Subtle contrast vignette for high overlay legibility
    ctx.fillStyle = 'rgba(6, 10, 16, 0.14)';
    ctx.fillRect(rect.x, rect.y, rect.size, rect.size);
  } else {
    // Fallback tactical radar canvas if GitHub assets are unreachable
    ctx.fillStyle = '#111B2B';
    ctx.fillRect(rect.x, rect.y, rect.size, rect.size);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.45)';
    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`Loading ${getActiveMapInfo().name} official map asset...`, rect.x + rect.size / 2, rect.y + rect.size / 2);
  }

  ctx.strokeStyle = '#2A374E';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(rect.x, rect.y, rect.size, rect.size);
  ctx.restore();
}

function drawTacticalGrid(rect, mapInfo) {
  const g = mapInfo.gridCount || 8;
  const letters = 'ABCDEFGHIJ';
  const step = rect.size / g;

  ctx.save();
  if (isMortarMode() && state.mortar.showSubgrid && state.camera.scale >= 1.25) {
    const subDivs = Math.max(10, Math.round((mapInfo.sizeKm || 8) * 10));
    const subStep = rect.size / subDivs;
    ctx.strokeStyle = state.camera.scale >= 2.2 ? 'rgba(255, 255, 255, 0.12)' : 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    for (let i = 1; i < subDivs; i++) {
      const px = rect.x + i * subStep;
      const py = rect.y + i * subStep;
      ctx.moveTo(px, rect.y); ctx.lineTo(px, rect.y + rect.size);
      ctx.moveTo(rect.x, py); ctx.lineTo(rect.x + rect.size, py);
    }
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1;
  for (let i = 1; i < g; i++) {
    const px = rect.x + i * step;
    const py = rect.y + i * step;
    ctx.beginPath(); ctx.moveTo(px, rect.y); ctx.lineTo(px, rect.y + rect.size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(rect.x, py); ctx.lineTo(rect.x + rect.size, py); ctx.stroke();
  }

  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let i = 0; i < g; i++) {
    ctx.fillText(letters[i], rect.x + i * step + step / 2, rect.y + 4);
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < g; i++) {
    ctx.fillText(String(i + 1), rect.x + 5, rect.y + i * step + step / 2);
  }
  ctx.restore();
}

function drawFlightPath(rect, fp) {
  const p1 = mapToScreen(fp.x1, fp.y1, rect);
  const p2 = mapToScreen(fp.x2, fp.y2, rect);
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.size, rect.size);
  ctx.clip();

  ctx.beginPath();
  ctx.moveTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.55)';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([7, 6]);
  ctx.stroke();
  ctx.restore();
}

function drawAllPhases(rect, phases, showVectors, showLabels) {
  if (!phases || !phases.length) return;
  const activePhase = getActivePhaseNumber(state.currentTime);
  const placedLabelBoxes = [];

  ctx.save();
  phases.forEach((p, idx) => {
    const c = mapToScreen(p.nx, p.ny, rect);
    const r = p.nr * rect.size;
    const isCurrent = p.phase === activePhase;
    const isPast = p.phase < activePhase;
    const isHard = p.shiftRatio > 70;

    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.strokeStyle = isCurrent
      ? '#F2A900'
      : isPast
        ? 'rgba(226, 232, 240, 0.22)'
        : isHard
          ? 'rgba(244, 63, 94, 0.72)'
          : 'rgba(248, 250, 252, 0.48)';
    ctx.lineWidth = isCurrent ? 2.4 : isPast ? 1.0 : 1.35;
    if (isPast) ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    if (showVectors && idx > 0) {
      const prev = mapToScreen(phases[idx - 1].nx, phases[idx - 1].ny, rect);
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(c.x, c.y);
      ctx.strokeStyle = isHard ? 'rgba(244, 63, 94, 0.85)' : isPast ? 'rgba(242, 169, 0, 0.45)' : '#F2A900';
      ctx.lineWidth = isCurrent ? 2.2 : isHard ? 1.8 : 1.25;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(c.x, c.y, isCurrent ? 3.5 : 2.4, 0, Math.PI * 2);
      ctx.fillStyle = isHard ? '#F43F5E' : '#F2A900';
      ctx.fill();
    }

    if (showLabels && (isCurrent || r > 22)) {
      const text = idx === 0 ? `P${p.phase}` : `P${p.phase} • ${p.shiftRatio}%`;
      ctx.font = '700 9.5px "JetBrains Mono", monospace';
      const tw = ctx.measureText(text).width + 8;
      const th = 15;
      const lx = c.x - tw / 2;
      const ly = c.y - r - 8;

      const overlaps = placedLabelBoxes.some(
        (b) => lx < b.x + b.w + 3 && lx + tw + 3 > b.x && ly < b.y + b.h + 2 && ly + th + 2 > b.y
      );
      if (!isCurrent && overlaps) return;
      placedLabelBoxes.push({ x: lx, y: ly, w: tw, h: th });

      ctx.fillStyle = isCurrent ? '#F2A900' : 'rgba(10, 14, 22, 0.85)';
      drawRoundedRect(ctx, lx, ly, tw, th, 4);
      ctx.fill();
      ctx.fillStyle = isCurrent ? '#0A0D12' : '#E2E8F0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, c.x, ly + th / 2);
    }
  });
  ctx.restore();
}

function drawLiveZones(rect, gs) {
  if (!gs) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.size, rect.size);
  ctx.clip();

  // Blue Zone (Shrinking Boundary + Subtle Outer Blue Gas Tint)
  if (gs.blue && gs.blue.nr > 0) {
    const bc = mapToScreen(gs.blue.nx, gs.blue.ny, rect);
    const br = gs.blue.nr * rect.size;

    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.size, rect.size);
    ctx.arc(bc.x, bc.y, br, 0, Math.PI * 2, true);
    ctx.fillStyle = 'rgba(37, 99, 235, 0.22)';
    ctx.fill('evenodd');

    ctx.beginPath();
    ctx.arc(bc.x, bc.y, br, 0, Math.PI * 2);
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }

  // White Safe Zone (Next Target Circle)
  if (gs.white && gs.white.nr > 0) {
    const wc = mapToScreen(gs.white.nx, gs.white.ny, rect);
    const wr = gs.white.nr * rect.size;
    ctx.beginPath();
    ctx.arc(wc.x, wc.y, wr, 0, Math.PI * 2);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }
  ctx.restore();
}

function drawAirdrops(rect, airdrops, t) {
  if (!airdrops?.length) return;
  ctx.save();
  airdrops.forEach((drop) => {
    if (drop.t > t) return;
    const p = mapToScreen(drop.nx, drop.ny, rect);
    ctx.fillStyle = '#EF4444';
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.2;
    ctx.fillRect(p.x - 4, p.y - 4, 8, 8);
    ctx.strokeRect(p.x - 4, p.y - 4, 8, 8);
  });
  ctx.restore();
}

function drawKills(rect, kills, t) {
  if (!kills?.length) return;
  ctx.save();
  kills.forEach((k) => {
    if (k.t > t || t - k.t > 120) return;
    const p = mapToScreen(k.nx, k.ny, rect);
    ctx.strokeStyle = '#FB7185';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(p.x - 4, p.y - 4); ctx.lineTo(p.x + 4, p.y + 4);
    ctx.moveTo(p.x + 4, p.y - 4); ctx.lineTo(p.x - 4, p.y + 4);
    ctx.stroke();
  });
  ctx.restore();
}

function getPlayerPosAtTime(player, t) {
  const path = player.path;
  if (!path?.length) return null;
  if (t < path[0].t) return null;
  if (t >= player.deathTime) return null;

  let lo = 0, hi = path.length - 1;
  if (t >= path[hi].t) return path[hi];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (path[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  const a = path[lo];
  const b = path[Math.min(path.length - 1, lo + 1)];
  if (!b || b.t <= a.t) return a;
  const frac = clamp((t - a.t) / (b.t - a.t), 0, 1);
  return {
    nx: a.nx + (b.nx - a.nx) * frac,
    ny: a.ny + (b.ny - a.ny) * frac,
    inVehicle: a.inVehicle
  };
}

function drawSquadsAndTags(rect, teams, t, showTrails, showTags) {
  if (!teams?.length) return;
  const pendingTags = [];

  ctx.save();
  teams.forEach((team) => {
    if (!state.selectedTeams.has(team.teamId)) return;

    let aliveCount = 0;
    let sumX = 0, sumY = 0;
    let anyVehicle = false;

    team.players.forEach((player) => {
      // 1. Rotation Trail
      if (showTrails && player.path.length > 1) {
        ctx.beginPath();
        let started = false;
        const maxT = Math.min(t, player.deathTime);
        for (let i = 0; i < player.path.length; i++) {
          const pt = player.path[i];
          if (pt.t > maxT) break;
          const sp = mapToScreen(pt.nx, pt.ny, rect);
          if (!started) { ctx.moveTo(sp.x, sp.y); started = true; }
          else ctx.lineTo(sp.x, sp.y);
        }
        if (started) {
          ctx.strokeStyle = team.color + '88';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
      }

      // 2. Live Player Dot
      const cur = getPlayerPosAtTime(player, t);
      if (!cur) return;
      aliveCount++;
      const sp = mapToScreen(cur.nx, cur.ny, rect);
      sumX += sp.x;
      sumY += sp.y;
      if (cur.inVehicle) anyVehicle = true;

      ctx.beginPath();
      ctx.arc(sp.x, sp.y, cur.inVehicle ? 5 : 3.8, 0, Math.PI * 2);
      ctx.fillStyle = team.color;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#090C10';
      ctx.stroke();

      if (showTags && state.tagStyle === 'players') {
        pendingTags.push({
          anchorX: sp.x,
          anchorY: sp.y,
          color: team.color,
          text: player.name,
          badge: `#${team.rank}`,
          veh: cur.inVehicle
        });
      }
    });

    // 3. Squad-level Tag Pill (Team Pill or Compact)
    if (showTags && aliveCount > 0 && state.tagStyle !== 'players') {
      const cx = sumX / aliveCount;
      const cy = sumY / aliveCount;
      pendingTags.push({
        anchorX: cx,
        anchorY: cy,
        color: team.color,
        text: state.tagStyle === 'compact' ? `${team.label}` : `${team.label} (${aliveCount}/${team.players.length})`,
        badge: `#${team.rank}`,
        veh: state.tagStyle === 'team' && anyVehicle
      });
    }
  });

  // 4. Anti-Overlap Smart Tag Placement with Subtle Leader Lines
  if (showTags && pendingTags.length) {
    const placed = [];
    ctx.font = '700 10px "Inter", sans-serif';

    pendingTags.forEach((tag) => {
      const fullText = `${tag.badge} ${tag.text}${tag.veh ? ' • VEH' : ''}`;
      const tw = ctx.measureText(fullText).width + 14;
      const th = 18;
      let bx = tag.anchorX - tw / 2;
      let by = tag.anchorY - th - 9;

      // Nudge vertically if colliding with an already placed tag
      for (let tries = 0; tries < 6; tries++) {
        const hit = placed.some(
          (p) => bx < p.x + p.w + 4 && bx + tw + 4 > p.x && by < p.y + p.h + 3 && by + th + 3 > p.y
        );
        if (!hit) break;
        by -= th + 4;
      }
      placed.push({ x: bx, y: by, w: tw, h: th });

      // Leader line back to squad/player anchor
      ctx.beginPath();
      ctx.moveTo(tag.anchorX, tag.anchorY - 4);
      ctx.lineTo(bx + tw / 2, by + th);
      ctx.strokeStyle = tag.color + 'AA';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Shadowed Pill Background
      ctx.fillStyle = 'rgba(9, 12, 18, 0.90)';
      drawRoundedRect(ctx, bx, by, tw, th, 5);
      ctx.fill();
      ctx.strokeStyle = tag.color;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Color Accent Bar
      ctx.fillStyle = tag.color;
      drawRoundedRect(ctx, bx + 2, by + 3, 3, th - 6, 1.5);
      ctx.fill();

      // Tag Label Text
      ctx.fillStyle = '#F8FAFC';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(fullText, bx + 8, by + th / 2 + 0.5);
    });
  }
  ctx.restore();
}

// =========================================================================
// 14. CLEAN PREDICTION WORKSPACE RENDERER
// =========================================================================
function drawPredictionWorkspace(rect) {
  const pred = state.prediction;
  const p1 = pred.p1;
  if (!p1) return;

  ctx.save();
  const c1 = mapToScreen(p1.nx, p1.ny, rect);
  const r1 = p1.nr * rect.size;

  // 1. Placed Phase 1 Circle
  ctx.beginPath();
  ctx.arc(c1.x, c1.y, r1, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(16, 185, 129, 0.06)';
  ctx.fill();
  ctx.strokeStyle = '#10B981';
  ctx.lineWidth = 2.6;
  ctx.stroke();

  // 2. Prediction Results (if Analyzed)
  const res = pred.results;
  if (res) {
    const animP = pred.animProgress;

    // 2A. Endgame Probability Heatmap Glow
    if (pred.showHeat && res.hotspots?.length) {
      res.hotspots.forEach((h) => {
        const hp = mapToScreen(h.nx, h.ny, rect);
        const hr = Math.max(26, r1 * 0.28);
        const grad = ctx.createRadialGradient(hp.x, hp.y, 2, hp.x, hp.y, hr);
        grad.addColorStop(0, `rgba(244, 63, 94, ${0.42 * h.weight * animP})`);
        grad.addColorStop(0.55, `rgba(242, 169, 0, ${0.18 * h.weight * animP})`);
        grad.addColorStop(1, 'rgba(242, 169, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, hr, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // 2B. Optional P2 Candidate Cloud
    if (pred.showCloud && res.cloudCircles?.length) {
      res.cloudCircles.forEach((cc) => {
        const cp = mapToScreen(cc.nx, cc.ny, rect);
        ctx.beginPath();
        ctx.arc(cp.x, cp.y, cc.nr * rect.size, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.25)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      });
    }

    // 2C. Top 3 Predicted Shift Branches (or single isolated branch)
    if (pred.showPaths) {
      const soloBranch = pred.selectedBranch || 0;
      [...res.topPaths].reverse().forEach((branch) => {
        if (soloBranch !== 0 && branch.rank !== soloBranch) return;
        const isPrimary = soloBranch === branch.rank || (soloBranch === 0 && branch.rank === 1);
        const maxVisiblePhase = Math.max(2, Math.ceil(1 + (branch.phases.length - 1) * animP));

        branch.phases.forEach((ph, idx) => {
          if (idx === 0 || ph.phase > maxVisiblePhase) return;
          const cur = mapToScreen(ph.nx, ph.ny, rect);
          const prev = mapToScreen(branch.phases[idx - 1].nx, branch.phases[idx - 1].ny, rect);
          const r = ph.nr * rect.size;

          // Shift Vector
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(cur.x, cur.y);
          ctx.strokeStyle = isPrimary ? branch.color : branch.color + '88';
          ctx.lineWidth = isPrimary ? 2.2 : 1.3;
          ctx.stroke();

          // Nested Zone Circle
          ctx.beginPath();
          ctx.arc(cur.x, cur.y, r, 0, Math.PI * 2);
          ctx.strokeStyle = isPrimary ? branch.color : branch.color + '77';
          ctx.lineWidth = isPrimary ? 2.0 : 1.25;
          if (!isPrimary) ctx.setLineDash([5, 4]);
          ctx.stroke();
          ctx.setLineDash([]);

          // Label End Zone & Primary Phase 2
          if (idx === branch.phases.length - 1 || (isPrimary && idx === 1)) {
            const tag = idx === branch.phases.length - 1
              ? `#${branch.rank} (${branch.prob}%) • ${ph.grid}`
              : `P${ph.phase}`;
            ctx.font = '700 9.5px "JetBrains Mono", monospace';
            const tw = ctx.measureText(tag).width + 10;
            const th = 16;
            const lx = cur.x - tw / 2;
            const ly = cur.y - r - 18;
            ctx.fillStyle = 'rgba(9, 12, 18, 0.90)';
            drawRoundedRect(ctx, lx, ly, tw, th, 4);
            ctx.fill();
            ctx.strokeStyle = branch.color;
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = branch.color;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(tag, cur.x, ly + th / 2);
          }
        });
      });
    }

    // 2D. Highlighted Historical Match Overlay (Exact P1-matched match circles & shifts)
    if (pred.selectedMatchId && Array.isArray(res.matchedMatches)) {
      const matched = res.matchedMatches.find((m) => m.id === pred.selectedMatchId);
      if (matched && Array.isArray(matched.phases) && matched.phases.length) {
        const histColor = '#E879F9';
        matched.phases.forEach((ph, idx) => {
          const cur = mapToScreen(ph.nx, ph.ny, rect);
          const r = ph.nr * rect.size;

          if (idx > 0) {
            const prev = mapToScreen(matched.phases[idx - 1].nx, matched.phases[idx - 1].ny, rect);
            ctx.beginPath();
            ctx.moveTo(prev.x, prev.y);
            ctx.lineTo(cur.x, cur.y);
            ctx.strokeStyle = histColor;
            ctx.lineWidth = 2.2;
            ctx.stroke();

            ctx.fillStyle = histColor;
            ctx.beginPath();
            ctx.arc(cur.x, cur.y, 3, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.beginPath();
          ctx.arc(cur.x, cur.y, r, 0, Math.PI * 2);
          ctx.strokeStyle = idx === 0 ? 'rgba(232, 121, 249, 0.7)' : histColor;
          ctx.lineWidth = idx === 0 ? 1.8 : 1.6;
          if (idx === 0) ctx.setLineDash([6, 4]);
          ctx.stroke();
          ctx.setLineDash([]);

          if (idx === 0 || idx === 1 || idx === matched.phases.length - 1) {
            const tag = idx === matched.phases.length - 1
              ? `Hist P${ph.phase} • ${ph.grid}`
              : `Hist P${ph.phase}`;
            ctx.font = '700 9.5px "JetBrains Mono", monospace';
            const tw = ctx.measureText(tag).width + 10;
            const th = 16;
            const lx = cur.x - tw / 2;
            const ly = cur.y + r + 4;
            ctx.fillStyle = 'rgba(9, 12, 18, 0.92)';
            drawRoundedRect(ctx, lx, ly, tw, th, 4);
            ctx.fill();
            ctx.strokeStyle = histColor;
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = histColor;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(tag, cur.x, ly + th / 2);
          }
        });
      }
    }
  }

  // 3. Draggable P1 Center Handle
  ctx.beginPath();
  ctx.arc(c1.x, c1.y, 7, 0, Math.PI * 2);
  ctx.fillStyle = '#10B981';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#090C10';
  ctx.stroke();

  ctx.font = '800 10px "JetBrains Mono", monospace';
  ctx.fillStyle = '#10B981';
  ctx.textAlign = 'center';
  ctx.fillText('P1 CENTER', c1.x, c1.y + 18);

  ctx.restore();
}

// =========================================================================
// 14B. MORTAR RANGEFINDER & TRAINING WORKSPACE RENDERER
// =========================================================================
function drawMortarWorkspace(rect) {
  const mPos = state.mortar.mortarPos;
  const tPos = state.mortar.targetPos;
  const mapKey = state.mortar.mapKey;
  const info = PUBG_MAPS[mapKey] || PUBG_MAPS.Baltic_Main;
  const pxPerMeter = rect.size / (info.sizeCm / 100);
  const hiddenForDrill = state.mortar.drillActive && !state.mortar.drillSolved;

  ctx.save();

  // Optional Official Telemetry Elevation Coverage Overlay
  if (state.mortar.showElevOverlay && state.elevationDB?.[mapKey]?.cells) {
    const db = state.elevationDB[mapKey];
    const gRes = db.gridRes || 160;
    const cellPx = Math.max(2.5, rect.size / gRes);
    Object.entries(db.cells).forEach(([key, val]) => {
      const [gxStr, gyStr] = key.split(',');
      const gx = Number(gxStr);
      const gy = Number(gyStr);
      const z = val[0];
      // Color scale: <=15m blue/teal, ~50m emerald, ~100m amber, >=150m rose
      const ratio = clamp(z / 160, 0, 1);
      const hue = Math.round(195 - ratio * 195); // cyan (low) -> green -> yellow -> red (high)
      ctx.fillStyle = `hsla(${hue}, 85%, 52%, 0.42)`;
      const sx = rect.x + (gx / gRes) * rect.size;
      const sy = rect.y + (gy / gRes) * rect.size;
      ctx.fillRect(sx, sy, cellPx, cellPx);
    });
  }

  if (!mPos && !tPos) {
    ctx.restore();
    return;
  }

  if (mPos) {
    const mc = mapToScreen(mPos.nx, mPos.ny, rect);
    const rMin = 121 * pxPerMeter;
    const rMax = 700 * pxPerMeter;

    // 700m Maximum Range Circle
    ctx.beginPath();
    ctx.arc(mc.x, mc.y, rMax, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(249, 115, 22, 0.05)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.78)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Intermediate 200m–600m range rings (hidden during unsolved drill)
    if (!hiddenForDrill) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      [200, 300, 400, 500, 600].forEach((meters) => {
        ctx.beginPath();
        ctx.arc(mc.x, mc.y, meters * pxPerMeter, 0, Math.PI * 2);
        ctx.stroke();
      });
      ctx.setLineDash([]);
    }

    // 121m Minimum Dead-Zone Circle
    ctx.beginPath();
    ctx.arc(mc.x, mc.y, rMin, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(244, 63, 94, 0.10)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const shot = computeMortarShot();

  if (mPos && tPos && shot && !shot.incomplete) {
    const mc = mapToScreen(mPos.nx, mPos.ny, rect);
    const tc = mapToScreen(tPos.nx, tPos.ny, rect);
    const lineColor = hiddenForDrill
      ? '#F97316'
      : shot.inRange
        ? '#10B981'
        : '#F43F5E';

    // Line of Fire
    ctx.beginPath();
    ctx.moveTo(mc.x, mc.y);
    ctx.lineTo(tc.x, tc.y);
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 2.4;
    ctx.setLineDash([7, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Mid-line Distance, Bearing & Auto Elevation Pill
    const midX = (mc.x + tc.x) / 2;
    const midY = (mc.y + tc.y) / 2;
    const labelText = hiddenForDrill
      ? `??? m • ${shot.bearing.deg}° ${shot.bearing.dir}`
      : shot.usedAutoElev
      ? `Dial ${shot.dialMeters}m (${shot.distMeters}m, Δh ${shot.elevDiff >= 0 ? '+' : ''}${shot.elevDiff}m) • ${shot.bearing.deg}° ${shot.bearing.dir}`
      : `${shot.distMeters}m • ${shot.bearing.deg}° ${shot.bearing.dir}`;
    ctx.font = '700 10.5px "JetBrains Mono", monospace';
    const tw = ctx.measureText(labelText).width + 14;
    const th = 19;
    ctx.fillStyle = 'rgba(9, 12, 18, 0.92)';
    drawRoundedRect(ctx, midX - tw / 2, midY - th / 2, tw, th, 5);
    ctx.fill();
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText, midX, midY + 0.5);
  }

  // Draw Mortar Pin (M)
  if (mPos) {
    const mc = mapToScreen(mPos.nx, mPos.ny, rect);
    ctx.beginPath();
    ctx.arc(mc.x, mc.y, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#F97316';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#090C10';
    ctx.stroke();
    ctx.font = '800 9.5px "JetBrains Mono", monospace';
    ctx.fillStyle = '#090C10';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('M', mc.x, mc.y + 0.5);

    if (!hiddenForDrill && shot?.mElev) {
      ctx.font = '700 9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = '#FDBA74';
      ctx.fillText(`${shot.mElev.zMeters}m`, mc.x, mc.y + 16);
    }
  }

  // Draw Target Pin (T) & ~5m Dispersion Indicator
  if (tPos) {
    const tc = mapToScreen(tPos.nx, tPos.ny, rect);
    const spreadR = Math.max(10, 5 * pxPerMeter);
    ctx.beginPath();
    ctx.arc(tc.x, tc.y, spreadR, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(tc.x, tc.y, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#F43F5E';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#090C10';
    ctx.stroke();
    ctx.font = '800 9.5px "JetBrains Mono", monospace';
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('T', tc.x, tc.y + 0.5);

    if (!hiddenForDrill && shot?.tElev) {
      ctx.font = '700 9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = '#FDA4AF';
      ctx.fillText(`${shot.tElev.zMeters}m`, tc.x, tc.y + 16);
    }
  }

  ctx.restore();
}

// =========================================================================
// 15. EXPORTS (PNG SNAPSHOT & CSV ZONE TABLE)
// =========================================================================
function exportSnapshotPng() {
  try {
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `pubg-zone-${getActiveMapInfo().name.toLowerCase()}-${Date.now()}.png`;
    a.click();
    showToast('Exported PNG snapshot.');
  } catch (_) {
    showToast('PNG export blocked by cross-origin map image. Upload a local Custom Map to export clean PNGs.', 4500);
  }
}

function exportZonesCsv() {
  const phases = isPredictMode()
    ? (state.prediction.results?.topPaths?.[0]?.phases || [])
    : (state.match?.phases || []);
  if (!phases.length) {
    showToast('No zone phases available to export.');
    return;
  }
  const rows = [
    ['Phase', 'Grid', 'CenterX_Norm', 'CenterY_Norm', 'Radius_Meters', 'Shift_Meters', 'Shift_Pull_Pct', 'Bearing']
  ];
  phases.forEach((p) => {
    rows.push([
      `P${p.phase}`,
      p.grid,
      p.nx.toFixed(4),
      p.ny.toFixed(4),
      p.radiusMeters,
      p.shiftMeters,
      `${p.shiftRatio}%`,
      p.bearing?.dir || '-'
    ]);
  });
  const csv = rows.map((r) => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pubg-zones-${getActiveMapInfo().name.toLowerCase()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Exported zone telemetry CSV.');
}

// =========================================================================
// 16. INITIALIZATION ON WINDOW LOAD
// =========================================================================
window.addEventListener('resize', resizeCanvas);
window.onload = async function () {
  initSavedPreferences();
  loadAutoSyncSettings();
  await initZoneHistoryDB();
  await initElevationDB();
  if (typeof probe8kLocalCache === 'function') probe8kLocalCache(getActiveMapKey());
  syncAdminUI();
  initTournamentAutoSync();
  calcManualGridMortar();
  setupCanvasEvents();
  resizeCanvas();
  loadDemoMatch();
};
