// =========================================================================
// 5. OFFICIAL HIGH-RES PUBG MAP ASSET LOADER (8x8 TILED PYRAMID + IDB CACHE)
// =========================================================================
const MAP_8K_IDB_PREFIX = 'map_8k_v1_';
const MAP_8K_TILE_META_PREFIX = 'map_8k_tiles_meta_v2_';
const MAP_8K_TILE_PREFIX = 'map_8k_tile_v2_';
const MAP_TILE_GRID = 8; // 8x8 grid -> 64 tiles of 1024x1024 px matching A1..H8

let _active8kLoad = {
  canonFile: null,
  mapKey: null,
  controller: null
};
const _inflightLowLoads = new Set();
const _cached8kFiles = new Set();
const _tilePyramids = {}; // canonHigh -> { canonHigh, mapBase, grid, size, tiles[], active:Set, readyCount, source, ext, visSet:Set, cx, cy, pumping, aborted }

function isMapAssetReady(asset) {
  if (!asset) return false;
  if (typeof ImageBitmap !== 'undefined' && asset instanceof ImageBitmap) {
    return asset.width > 0 && asset.height > 0;
  }
  if (typeof HTMLCanvasElement !== 'undefined' && asset instanceof HTMLCanvasElement) {
    return asset.width > 0 && asset.height > 0;
  }
  return Boolean(asset.complete && asset.naturalWidth > 0);
}

function getMapAssetSize(asset) {
  if (!asset) return { width: 0, height: 0 };
  return {
    width: asset.naturalWidth || asset.width || 0,
    height: asset.naturalHeight || asset.height || 0
  };
}

function getSiblingMapKeys(quality, canonFile) {
  const keys = [];
  for (const [k, info] of Object.entries(PUBG_MAPS)) {
    if (info?.[quality]?.[0] === canonFile) keys.push(k);
  }
  return keys;
}

function getCanonicalMapBase(canonHigh) {
  return String(canonHigh || '').replace(/_High_Res\.(png|jpg|jpeg|webp)$/i, '');
}

function storeLoadedMapAsset(mapKey, quality, asset, canonFile = null) {
  state.mapImages[`${mapKey}_${quality}`] = asset;
  if (canonFile) {
    getSiblingMapKeys(quality, canonFile).forEach((k) => {
      state.mapImages[`${k}_${quality}`] = asset;
    });
  }
}

// Keep memory usage bounded when switching across multiple 8K maps (Erangel -> Miramar -> Taego -> Rondo):
// Release heavy 8K GPU bitmaps for inactive maps that are already safely persisted in IndexedDB.
function releaseInactiveHighResMaps(activeCanonHigh) {
  const kept = new Set();
  for (const [k, info] of Object.entries(PUBG_MAPS)) {
    const canon = info?.high?.[0];
    if (!canon || canon === activeCanonHigh) continue;

    // Only evict heavy GPU textures if cached in IndexedDB so re-opening is still <400ms
    if (_cached8kFiles.has(canon)) {
      const highKey = `${k}_high`;
      const asset = state.mapImages[highKey];
      if (asset) {
        if (typeof ImageBitmap !== 'undefined' && asset._mip2k instanceof ImageBitmap) {
          try { asset._mip2k.close(); } catch (_) { }
        }
        if (typeof ImageBitmap !== 'undefined' && asset instanceof ImageBitmap && !kept.has(asset)) {
          try { asset.close(); } catch (_) { }
        }
        delete state.mapImages[highKey];
      }

      const pyr = _tilePyramids[canon];
      if (pyr && !pyr.slicing) {
        pyr.aborted = true;
        pyr.tiles.forEach((t) => {
          if (typeof ImageBitmap !== 'undefined' && t instanceof ImageBitmap) {
            try { t.close(); } catch (_) { }
          }
        });
        delete _tilePyramids[canon];
      }
    }
  }
}

function getActiveTilePyramid(mapKey) {
  const info = PUBG_MAPS[mapKey];
  const canonHigh = info?.high?.[0];
  const pyr = canonHigh ? (_tilePyramids[canonHigh] || null) : null;
  if (!pyr || pyr.aborted) return null;
  return pyr;
}

function setMapLoadHud(visible, text = '', pct = 0) {
  const pill = document.getElementById('hudMapLoadPill');
  const textEl = document.getElementById('hudMapLoadText');
  const barEl = document.getElementById('hudMapLoadBar');
  if (!pill) return;
  if (!visible) {
    pill.classList.add('hidden');
    if (barEl) barEl.style.width = '0%';
    return;
  }
  pill.classList.remove('hidden');
  if (textEl) textEl.textContent = text;
  if (barEl) barEl.style.width = `${clamp(Math.round(pct), 0, 100)}%`;
}

function cancelActive8kDownload(switchToLow = false) {
  if (_active8kLoad.controller) {
    try { _active8kLoad.controller.abort(); } catch (_) { }
  }
  if (_active8kLoad.canonFile && _tilePyramids[_active8kLoad.canonFile]) {
    const pyr = _tilePyramids[_active8kLoad.canonFile];
    if (pyr.source === 'net_tiles' && pyr.readyCount < pyr.grid * pyr.grid) {
      pyr.aborted = true;
      delete _tilePyramids[_active8kLoad.canonFile];
    }
  }
  _active8kLoad = { canonFile: null, mapKey: null, controller: null };
  setMapLoadHud(false);
  if (switchToLow && state.mapQuality === 'high') {
    setMapQuality('low');
    showToast('Switched to HD map.');
  }
}

function update8kButtonBadge(mapKey) {
  const btnHigh = document.getElementById('btnQualityHigh');
  if (!btnHigh) return;
  const info = PUBG_MAPS[mapKey] || PUBG_MAPS.Baltic_Main;
  const canonHigh = info.high?.[0];
  const pyrReady = canonHigh && _tilePyramids[canonHigh]?.readyCount > 0;
  const isCached = Boolean(
    isMapAssetReady(state.mapImages[`${mapKey}_high`]) ||
    pyrReady ||
    (canonHigh && _cached8kFiles.has(canonHigh))
  );
  btnHigh.textContent = isCached ? '8K ⚡' : '8K';
  btnHigh.title = isCached
    ? `8K ${info.name} tiled cache ready (viewport-first instant load)`
    : `Load 8K ${info.name} map (cached as 8×8 WebP tiles after first load)`;
}

async function probe8kLocalCache(mapKey) {
  const info = PUBG_MAPS[mapKey] || PUBG_MAPS.Baltic_Main;
  const canonHigh = info.high?.[0];
  if (!canonHigh || _cached8kFiles.has(canonHigh) || typeof idbGetKey !== 'function') {
    update8kButtonBadge(mapKey);
    return false;
  }
  try {
    const meta = await idbGetKey(MAP_8K_TILE_META_PREFIX + canonHigh);
    if (meta?.grid) {
      _cached8kFiles.add(canonHigh);
      update8kButtonBadge(mapKey);
      return true;
    }
    const legacy = await idbGetKey(MAP_8K_IDB_PREFIX + canonHigh);
    if (legacy?.blob) {
      _cached8kFiles.add(canonHigh);
      update8kButtonBadge(mapKey);
      return true;
    }
  } catch (_) { }
  update8kButtonBadge(mapKey);
  return false;
}

function attachMipmap2K(asset) {
  const dims = getMapAssetSize(asset);
  if (dims.width <= 2400 || asset._mip2k || asset._mipPending) return;
  asset._mipPending = true;

  const finishMip = (mip) => {
    asset._mipPending = false;
    if (mip) {
      asset._mip2k = mip;
      requestRender();
    }
  };

  setTimeout(async () => {
    if (!isMapAssetReady(asset)) {
      asset._mipPending = false;
      return;
    }
    try {
      if (typeof createImageBitmap === 'function') {
        const mip = await createImageBitmap(asset, {
          resizeWidth: 2048,
          resizeHeight: 2048,
          resizeQuality: 'high'
        });
        finishMip(mip);
        return;
      }
    } catch (_) { }

    try {
      const c = document.createElement('canvas');
      c.width = 2048;
      c.height = 2048;
      const cx = c.getContext('2d');
      cx.imageSmoothingEnabled = true;
      cx.imageSmoothingQuality = 'high';
      cx.drawImage(asset, 0, 0, 2048, 2048);
      finishMip(c);
    } catch (_) {
      asset._mipPending = false;
    }
  }, 40);
}

function loadImageElementFromUrl(url, useCors = true) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = async () => {
      try {
        if (typeof img.decode === 'function') await img.decode();
      } catch (_) { }
      resolve(img);
    };
    img.onerror = () => reject(new Error(`Image load failed: ${url}`));
    img.src = url;
  });
}

async function decodeBlobToMapAsset(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob);
    } catch (_) { }
  }
  const objUrl = URL.createObjectURL(blob);
  try {
    return await loadImageElementFromUrl(objUrl, false);
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

const _activeSlicers = new Set();

// Slices a decoded 8K map cleanly into 64 WebP tiles (1024x1024) using one small 4MB canvas,
// saving directly to IndexedDB without spinning a tile decode queue mid-slice.
function sliceAndCache8kTilesInBackground(canonHigh, fullAsset) {
  if (!canonHigh || typeof idbPutKey !== 'function') return;
  const dims = getMapAssetSize(fullAsset);
  if (dims.width < 1024 || dims.height < 1024) return;
  if (_activeSlicers.has(canonHigh)) return;
  _activeSlicers.add(canonHigh);

  const grid = MAP_TILE_GRID;
  const outTilePx = Math.round(dims.width / grid);
  const srcStepX = dims.width / grid;
  const srcStepY = dims.height / grid;

  let scratchCanvas = null;
  let scratchCtx = null;
  try {
    if (typeof OffscreenCanvas !== 'undefined' && typeof OffscreenCanvas.prototype.convertToBlob === 'function') {
      scratchCanvas = new OffscreenCanvas(outTilePx, outTilePx);
    } else {
      scratchCanvas = document.createElement('canvas');
      scratchCanvas.width = outTilePx;
      scratchCanvas.height = outTilePx;
    }
    scratchCtx = scratchCanvas.getContext('2d');
  } catch (_) {
    _activeSlicers.delete(canonHigh);
    return;
  }

  let nextIdx = 0;
  let savedCount = 0;

  const encodeOneTile = async (idx) => {
    if (!isMapAssetReady(fullAsset)) return;
    const gx = idx % grid;
    const gy = Math.floor(idx / grid);
    scratchCtx.clearRect(0, 0, outTilePx, outTilePx);
    scratchCtx.drawImage(
      fullAsset,
      gx * srcStepX, gy * srcStepY, srcStepX, srcStepY,
      0, 0, outTilePx, outTilePx
    );

    let blob = null;
    if (typeof OffscreenCanvas !== 'undefined' && scratchCanvas instanceof OffscreenCanvas) {
      blob = await scratchCanvas.convertToBlob({ type: 'image/webp', quality: 0.90 }).catch(() => null);
      if (!blob || blob.size < 200) {
        blob = await scratchCanvas.convertToBlob({ type: 'image/png' }).catch(() => null);
      }
    } else {
      blob = await new Promise((res) => scratchCanvas.toBlob(res, 'image/webp', 0.90));
      if (!blob || blob.size < 200) {
        blob = await new Promise((res) => scratchCanvas.toBlob(res, 'image/png'));
      }
    }
    if (blob) {
      await idbPutKey(`${MAP_8K_TILE_PREFIX}${canonHigh}_${gx}_${gy}`, blob);
      savedCount++;
    }
  };

  const cleanup = () => {
    _activeSlicers.delete(canonHigh);
    if (scratchCanvas) {
      try { scratchCanvas.width = 0; scratchCanvas.height = 0; } catch (_) { }
    }
  };

  const stepBatch = async () => {
    try {
      const batchEnd = Math.min(grid * grid, nextIdx + 4);
      while (nextIdx < batchEnd) {
        if (!isMapAssetReady(fullAsset)) {
          cleanup();
          return;
        }
        await encodeOneTile(nextIdx++);
      }
      if (nextIdx < grid * grid) {
        setTimeout(stepBatch, 25);
      } else {
        if (savedCount === grid * grid) {
          await idbPutKey(MAP_8K_TILE_META_PREFIX + canonHigh, {
            grid,
            size: dims.width,
            tilePx: outTilePx,
            cachedAt: Date.now()
          });
          _cached8kFiles.add(canonHigh);
          update8kButtonBadge(getActiveMapKey());
        }
        cleanup();
      }
    } catch (_) {
      cleanup();
    }
  };

  setTimeout(stepBatch, 180);
}

// Prioritize visible zoomed tiles first, expanding radially outward until all 64 tiles finish.
function prioritizeTilesForViewport(canonHigh, visIndices, centerGx, centerGy) {
  const pyr = _tilePyramids[canonHigh];
  if (!pyr || pyr.aborted) return;
  pyr.visSet = new Set(visIndices);
  pyr.cx = centerGx;
  pyr.cy = centerGy;
  if (!pyr.pumping && pyr.readyCount < pyr.grid * pyr.grid) {
    pumpTileQueue(pyr);
  }
}

function pickNextTileIndices(pyr, maxCount) {
  const total = pyr.grid * pyr.grid;
  const candidates = [];
  for (let i = 0; i < total; i++) {
    if (pyr.tiles[i] || pyr.active.has(i) || pyr.failed?.has(i)) continue;
    const gx = i % pyr.grid;
    const gy = Math.floor(i / pyr.grid);
    const inView = pyr.visSet.has(i) ? 0 : 1;
    const dx = gx + 0.5 - pyr.cx;
    const dy = gy + 0.5 - pyr.cy;
    const dist2 = dx * dx + dy * dy;
    candidates.push({ i, inView, dist2 });
  }
  candidates.sort((a, b) => (a.inView - b.inView) || (a.dist2 - b.dist2));
  return candidates.slice(0, maxCount).map((c) => c.i);
}

async function pumpTileQueue(pyr) {
  if (pyr.pumping || pyr.aborted) return;
  pyr.pumping = true;
  if (!pyr.failed) pyr.failed = new Set();

  const isNet = pyr.source === 'net_tiles';
  const concurrency = isNet ? 6 : 4;
  const total = pyr.grid * pyr.grid;
  const info = PUBG_MAPS[getActiveMapKey()] || {};

  try {
    while (!pyr.aborted && pyr.readyCount < total) {
      const batch = pickNextTileIndices(pyr, concurrency);
      if (!batch.length) break;

      await Promise.all(batch.map(async (idx) => {
        pyr.active.add(idx);
        const gx = idx % pyr.grid;
        const gy = Math.floor(idx / pyr.grid);
        try {
          let bitmap = null;
          if (typeof idbGetKey === 'function') {
            const cachedBlob = await idbGetKey(`${MAP_8K_TILE_PREFIX}${pyr.canonHigh}_${gx}_${gy}`).catch(() => null);
            if (cachedBlob) {
              bitmap = await decodeBlobToMapAsset(cachedBlob);
            }
          }
          if (!bitmap && isNet && !pyr.aborted) {
            const tileUrl = `assets/tiles/${pyr.mapBase}/${gx}_${gy}.${pyr.ext || 'webp'}`;
            const signal = _active8kLoad.canonFile === pyr.canonHigh ? _active8kLoad.controller?.signal : undefined;
            const res = await fetch(tileUrl, { signal });
            if (res.ok) {
              const blob = await res.blob();
              if (typeof idbPutKey === 'function') {
                idbPutKey(`${MAP_8K_TILE_PREFIX}${pyr.canonHigh}_${gx}_${gy}`, blob).catch(() => { });
              }
              bitmap = await decodeBlobToMapAsset(blob);
            }
          }
          if (isMapAssetReady(bitmap)) {
            pyr.tiles[idx] = bitmap;
            pyr.readyCount++;
          } else {
            pyr.failed.add(idx);
          }
        } catch (_) {
          pyr.failed.add(idx);
        } finally {
          pyr.active.delete(idx);
        }
      }));

      if (pyr.aborted) break;

      if (isNet && state.mapQuality === 'high' && getCanonicalMapBase(PUBG_MAPS[getActiveMapKey()]?.high?.[0]) === pyr.mapBase) {
        const pct = Math.round((pyr.readyCount / total) * 100);
        if (pyr.readyCount < total && pyr.failed.size + pyr.readyCount < total) {
          setMapLoadHud(true, `8K ${info.name || ''} tiles: ${pyr.readyCount}/${total} (${pct}%)`, pct);
        } else {
          setMapLoadHud(false);
          if (pyr.readyCount === total) {
            _cached8kFiles.add(pyr.canonHigh);
            if (typeof idbPutKey === 'function') {
              idbPutKey(MAP_8K_TILE_META_PREFIX + pyr.canonHigh, {
                grid: pyr.grid,
                size: pyr.size,
                tilePx: Math.round(pyr.size / pyr.grid),
                cachedAt: Date.now()
              }).catch(() => { });
            }
            update8kButtonBadge(getActiveMapKey());
          }
        }
      }

      requestRender();
      await new Promise((r) => setTimeout(r, isNet ? 8 : 12));
    }
  } finally {
    pyr.pumping = false;
  }
}

async function fetchBlobWithProgress(url, signal, onProgress) {
  const res = await fetch(url, { mode: 'cors', signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const totalBytes = Number(res.headers.get('content-length')) || 0;
  if (!res.body || typeof res.body.getReader !== 'function') {
    const blob = await res.blob();
    onProgress?.(blob.size, totalBytes || blob.size, 0);
    return blob;
  }

  const reader = res.body.getReader();
  const chunks = [];
  let loadedBytes = 0;
  const startMs = performance.now();
  let lastReportMs = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loadedBytes += value.byteLength;
    const now = performance.now();
    if (now - lastReportMs >= 110) {
      lastReportMs = now;
      const elapsedSec = Math.max(0.15, (now - startMs) / 1000);
      const mbPerSec = loadedBytes / 1048576 / elapsedSec;
      onProgress?.(loadedBytes, totalBytes, mbPerSec);
    }
  }

  const elapsedSec = Math.max(0.1, (performance.now() - startMs) / 1000);
  onProgress?.(loadedBytes, totalBytes || loadedBytes, loadedBytes / 1048576 / elapsedSec);
  const contentType = res.headers.get('content-type') || 'image/png';
  return new Blob(chunks, { type: contentType });
}

function loadLowResMapNow(mapKey) {
  const info = PUBG_MAPS[mapKey] || PUBG_MAPS.Baltic_Main;
  if (isMapAssetReady(state.mapImages[`${mapKey}_low`])) return;
  const canonLow = info.low?.[0];
  if (!canonLow || _inflightLowLoads.has(canonLow)) return;
  _inflightLowLoads.add(canonLow);

  const urls = (info.low || []).map((f) => ASSET_BASE_LOW + f);
  (async () => {
    try {
      for (const url of urls) {
        try {
          let asset = null;
          try {
            const res = await fetch(url, { mode: 'cors' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const blob = await res.blob();
            asset = await decodeBlobToMapAsset(blob);
          } catch (_) {
            asset = await loadImageElementFromUrl(url, true).catch(() => loadImageElementFromUrl(url, false));
          }
          if (isMapAssetReady(asset)) {
            storeLoadedMapAsset(mapKey, 'low', asset, canonLow);
            requestRender();
            return;
          }
        } catch (_) { }
      }
    } finally {
      _inflightLowLoads.delete(canonLow);
    }
  })();
}

async function trySelfHostedNetworkTiles(mapKey, canonHigh) {
  if (typeof window === 'undefined' || window.location?.protocol === 'file:') return null;
  const mapBase = getCanonicalMapBase(canonHigh);
  try {
    const res = await fetch(`assets/tiles/${mapBase}/manifest.json`, { cache: 'no-cache' });
    if (!res.ok) return null;
    const manifest = await res.json();
    if (!manifest?.grid) return null;
    return {
      canonHigh,
      mapBase,
      grid: manifest.grid || MAP_TILE_GRID,
      size: manifest.size || 8192,
      tiles: new Array((manifest.grid || MAP_TILE_GRID) ** 2).fill(null),
      active: new Set(),
      failed: new Set(),
      readyCount: 0,
      source: 'net_tiles',
      ext: manifest.ext || 'webp',
      visSet: new Set(),
      cx: (manifest.grid || MAP_TILE_GRID) / 2,
      cy: (manifest.grid || MAP_TILE_GRID) / 2,
      pumping: false,
      aborted: false
    };
  } catch (_) {
    return null;
  }
}

async function loadHighResMapAccelerated(mapKey) {
  const info = PUBG_MAPS[mapKey] || PUBG_MAPS.Baltic_Main;
  const canonHigh = info.high?.[0];
  if (!canonHigh) return;

  if (_active8kLoad.canonFile === canonHigh && _active8kLoad.controller) return;

  // Release heavy GPU textures from inactive maps already saved in IndexedDB before allocating a new 8K map
  releaseInactiveHighResMaps(canonHigh);

  // 1. Check 8x8 IndexedDB tile cache FIRST (decodes zoomed viewport tiles first -> low RAM & instant local load)
  if (typeof idbGetKey === 'function') {
    try {
      const tileMeta = await idbGetKey(MAP_8K_TILE_META_PREFIX + canonHigh);
      if (state.mapQuality !== 'high' || getActiveMapKey() !== mapKey) return;
      if (tileMeta?.grid) {
        _cached8kFiles.add(canonHigh);
        const grid = tileMeta.grid || MAP_TILE_GRID;
        if (!_tilePyramids[canonHigh] || _tilePyramids[canonHigh].aborted) {
          _tilePyramids[canonHigh] = {
            canonHigh,
            mapBase: getCanonicalMapBase(canonHigh),
            grid,
            size: tileMeta.size || 8192,
            tiles: new Array(grid * grid).fill(null),
            active: new Set(),
            failed: new Set(),
            readyCount: 0,
            source: 'idb',
            ext: 'webp',
            visSet: new Set(),
            cx: grid / 2,
            cy: grid / 2,
            pumping: false,
            aborted: false
          };
        }
        update8kButtonBadge(mapKey);
        showToast(`8K ${info.name} streaming zoomed tiles from local cache ⚡`);
        requestRender();
        pumpTileQueue(_tilePyramids[canonHigh]);
        return;
      }

      // Migrate legacy single-blob cache (v1) if present
      const legacyRec = await idbGetKey(MAP_8K_IDB_PREFIX + canonHigh);
      if (state.mapQuality !== 'high' || getActiveMapKey() !== mapKey) return;
      if (legacyRec?.blob) {
        const asset = await decodeBlobToMapAsset(legacyRec.blob);
        if (isMapAssetReady(asset)) {
          _cached8kFiles.add(canonHigh);
          asset._is8k = true;
          asset._fromCache = true;
          storeLoadedMapAsset(mapKey, 'high', asset, canonHigh);
          attachMipmap2K(asset);
          sliceAndCache8kTilesInBackground(canonHigh, asset);
          update8kButtonBadge(mapKey);
          const dims = getMapAssetSize(asset);
          showToast(`8K ${info.name} loaded from cache (${dims.width}×${dims.height}) ⚡`);
          requestRender();
          return;
        }
      }
    } catch (_) { }
  }

  if (state.mapQuality !== 'high' || getActiveMapKey() !== mapKey) return;

  // 2. Check optional self-hosted viewport-first HTTP tile manifest (assets/tiles/<MapBase>/manifest.json)
  const netPyr = await trySelfHostedNetworkTiles(mapKey, canonHigh);
  if (state.mapQuality !== 'high' || getActiveMapKey() !== mapKey) return;
  if (netPyr) {
    if (_active8kLoad.controller) {
      try { _active8kLoad.controller.abort(); } catch (_) { }
    }
    const controller = new AbortController();
    _active8kLoad = { canonFile: canonHigh, mapKey, controller };
    _tilePyramids[canonHigh] = netPyr;
    setMapLoadHud(true, `8K ${info.name} tiles: prioritizing zoomed area...`, 5);
    requestRender();
    pumpTileQueue(netPyr);
    return;
  }

  // 3. Official GitHub LFS PNG download (streamed once with retry, decoded off-thread, then sliced into 8x8 WebP tiles)
  if (_active8kLoad.controller) {
    try { _active8kLoad.controller.abort(); } catch (_) { }
  }
  const controller = new AbortController();
  _active8kLoad = { canonFile: canonHigh, mapKey, controller };

  const urls = (info.high || []).map((f) => ASSET_BASE_HIGH + f);
  setMapLoadHud(true, `8K ${info.name}: Connecting...`, 4);

  let decodedAsset = null;
  let lastErrMsg = '';

  for (const url of urls) {
    if (controller.signal.aborted) break;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (controller.signal.aborted) break;
      let downloadedBlob = null;
      try {
        downloadedBlob = await fetchBlobWithProgress(url, controller.signal, (loaded, total, mbps) => {
          const loadedMB = (loaded / 1048576).toFixed(1);
          if (total > 0) {
            const totalMB = (total / 1048576).toFixed(1);
            const pct = Math.min(99, Math.round((loaded / total) * 100));
            const speedTxt = mbps > 0.05 ? ` • ${mbps.toFixed(1)} MB/s` : '';
            setMapLoadHud(true, `8K ${info.name}: ${pct}% (${loadedMB}/${totalMB} MB${speedTxt})`, pct);
          } else {
            setMapLoadHud(true, `8K ${info.name}: ${loadedMB} MB`, 50);
          }
        });

        if (controller.signal.aborted) return;
        setMapLoadHud(true, `8K ${info.name}: Decoding pixels...`, 99);
        decodedAsset = await decodeBlobToMapAsset(downloadedBlob);
        downloadedBlob = null; // Free 90-118 MB download buffer immediately
        if (isMapAssetReady(decodedAsset)) break;
      } catch (err) {
        downloadedBlob = null;
        if (controller.signal.aborted || err?.name === 'AbortError') return;
        lastErrMsg = err?.message || 'Download error';
        if (attempt === 0) {
          setMapLoadHud(true, `8K ${info.name}: Retrying stream...`, 10);
          await new Promise((r) => setTimeout(r, 400));
          continue;
        }
        // Final fallback via <img> tag if fetch/createImageBitmap hit CORS or memory constraint
        try {
          setMapLoadHud(true, `8K ${info.name}: Fallback image load...`, 35);
          decodedAsset = await loadImageElementFromUrl(url, true).catch(() => loadImageElementFromUrl(url, false));
          if (isMapAssetReady(decodedAsset)) break;
        } catch (imgErr) {
          lastErrMsg = imgErr?.message || lastErrMsg;
        }
      }
    }
    if (isMapAssetReady(decodedAsset)) break;
  }

  if (_active8kLoad.controller === controller) {
    _active8kLoad = { canonFile: null, mapKey: null, controller: null };
  }
  setMapLoadHud(false);

  if (controller.signal.aborted) return;
  if (!isMapAssetReady(decodedAsset)) {
    showToast(`Failed to load 8K ${info.name} (${lastErrMsg || 'network/memory error'}) — using HD map.`, 4500);
    requestRender();
    return;
  }

  decodedAsset._is8k = true;
  storeLoadedMapAsset(mapKey, 'high', decodedAsset, canonHigh);
  attachMipmap2K(decodedAsset);
  sliceAndCache8kTilesInBackground(canonHigh, decodedAsset);
  update8kButtonBadge(mapKey);

  const dims = getMapAssetSize(decodedAsset);
  showToast(`8K ${info.name} loaded (${dims.width}×${dims.height}) • Caching as 8×8 WebP tiles`);
  requestRender();
}

function syncMapSelectUI(mapKey) {
  const headerSel = document.getElementById('headerMapSelect');
  if (headerSel && headerSel.querySelector(`option[value="${mapKey}"]`)) {
    headerSel.value = mapKey;
  }
  const predSel = document.getElementById('predMapSelect');
  if (predSel && predSel.querySelector(`option[value="${mapKey}"]`)) {
    predSel.value = mapKey;
  }
}

function changeActiveMap(mapKey) {
  if (!PUBG_MAPS[mapKey]) return;
  state.customMapImg = null;
  syncMapSelectUI(mapKey);

  if (isPredictMode()) {
    changePredictionMap(mapKey);
    return;
  }

  if (isMortarMode()) {
    state.mortar.mapKey = mapKey;
    loadMapAsset(mapKey);
    updateMortarTelemetryUI();
    renderMortarRightPanel();
    requestRender();
    return;
  }

  const info = PUBG_MAPS[mapKey];
  if (state.match) {
    state.match.mapKey = mapKey;
    state.match.mapInfo = info;
    state.match.phases.forEach((p) => {
      p.grid = getGridSquare(p.nx, p.ny, info);
    });
    document.getElementById('headerMapSubtitle').textContent = `${info.name} (${info.sizeKm}×${info.sizeKm} km) • ${state.match.teams.length} Squads`;
    renderPhaseCards();
  } else {
    document.getElementById('headerMapSubtitle').textContent = `${info.name} (${info.sizeKm}×${info.sizeKm} km) • Ready`;
  }

  loadMapAsset(mapKey);
  requestRender();
}

function setMapQuality(quality) {
  state.mapQuality = quality === 'high' ? 'high' : 'low';
  const btnLow = document.getElementById('btnQualityLow');
  const btnHigh = document.getElementById('btnQualityHigh');
  if (state.mapQuality === 'low') {
    cancelActive8kDownload(false);
    btnLow.className = 'px-2.5 py-1 rounded-lg bg-pubg-amber text-slate-950 transition';
    btnHigh.className = 'px-2.5 py-1 rounded-lg text-slate-400 hover:text-white transition';
  } else {
    btnHigh.className = 'px-2.5 py-1 rounded-lg bg-pubg-amber text-slate-950 transition';
    btnLow.className = 'px-2.5 py-1 rounded-lg text-slate-400 hover:text-white transition';
  }
  loadMapAsset(getActiveMapKey());
}

function loadMapAsset(mapKey) {
  const requestedQuality = state.mapQuality;
  const cacheKey = `${mapKey}_${requestedQuality}`;

  probe8kLocalCache(mapKey);

  const pyr = requestedQuality === 'high' ? getActiveTilePyramid(mapKey) : null;
  if (isMapAssetReady(state.mapImages[cacheKey]) || pyr) {
    if (pyr) {
      if (pyr.readyCount < pyr.grid * pyr.grid && !pyr.aborted) {
        pumpTileQueue(pyr);
      }
    }
    requestRender();
    return;
  }

  // Always ensure fast HD (~1.1 MB) map displays immediately so 8K mode never shows a blank canvas
  loadLowResMapNow(mapKey);

  if (requestedQuality === 'high') {
    loadHighResMapAccelerated(mapKey);
  }
}

function handleCustomMapUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      state.customMapImg = img;
      showToast(`Custom map image loaded (${file.name}).`);
      requestRender();
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
  event.target.value = '';
}
