// =========================================================================
// 3. UTILITY HELPERS (MATH, GRIDS, COMPASS, TOASTS)
// =========================================================================
function showToast(msg, duration = 3200) {
  const el = document.getElementById('toastNotification');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hashPasscode(str) {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

function getStoredAdminHash() {
  try {
    const h = localStorage.getItem(STORAGE_KEYS.ADMIN_HASH);
    if (h && h.trim()) return h.trim();
  } catch (_) { }
  return DEFAULT_ADMIN_HASH;
}

function syncAdminUI() {
  const apiCard = document.getElementById('apiKeyCard');
  const predDbPanel = document.getElementById('adminPredictDbPanel');
  const btn = document.getElementById('btnAdminAccess');
  const txt = document.getElementById('adminStatusText');

  if (apiCard) apiCard.classList.toggle('hidden', !state.isAdmin);
  if (predDbPanel) predDbPanel.classList.toggle('hidden', !state.isAdmin);

  if (btn && txt) {
    if (state.isAdmin) {
      btn.className = 'px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[11px] font-semibold text-pubg-amber transition flex items-center gap-1';
      btn.title = 'Admin Unlocked (Click to Lock)';
      txt.classList.remove('hidden');
      txt.textContent = 'Admin';
    } else {
      btn.className = 'px-2 py-1.5 rounded-xl bg-pubg-dark hover:bg-slate-800 border border-pubg-border text-[11px] font-semibold text-slate-400 hover:text-white transition flex items-center gap-1';
      btn.title = 'Admin Access (Ctrl+Shift+A)';
      txt.classList.add('hidden');
    }
  }

  const syncListedBtn = document.getElementById('btnSyncListedMatches');
  if (syncListedBtn) {
    syncListedBtn.classList.toggle('hidden', !(state.isAdmin && state.sync.lastListedMatches?.length));
  }

  if (state.isAdmin) {
    state.autoRecordAdminMatches = true;
    const chk = document.getElementById('adminAutoAddChk');
    if (chk) {
      chk.checked = true;
      chk.disabled = true;
    }
    if (typeof syncTournamentControlsUI === 'function') syncTournamentControlsUI();
    if (typeof renderAdminMapCountsStrip === 'function') renderAdminMapCountsStrip();
    renderAdminDbMatchesList();
  }

  syncPredictLockUI();
  if (state.activeTab === 'predict' && typeof switchLeftTab === 'function') {
    switchLeftTab(isPredictTabLocked() ? 'api' : 'predict');
  }
}

function syncPredictLockUI() {
  const locked = isPredictTabLocked();
  const devNotice = document.getElementById('predictUnderDevNotice');
  const inner = document.getElementById('predictWorkspaceInner');
  const predBtn = document.getElementById('tabBtn-predict');
  const tabsBar = document.getElementById('leftSidebarTabs');

  if (devNotice) devNotice.classList.toggle('hidden', !locked);
  if (inner) inner.classList.toggle('hidden', locked);
  if (tabsBar) {
    tabsBar.classList.toggle('grid-cols-4', locked);
    tabsBar.classList.toggle('grid-cols-5', !locked);
  }

  if (predBtn) {
    predBtn.classList.toggle('hidden', locked);
    if (locked) {
      predBtn.title = 'Zone Prediction — Under Development (Locked)';
      predBtn.innerHTML = `
        <svg class="w-3 h-3 text-amber-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
        </svg>
        <span>Predict</span>`;
    } else {
      predBtn.title = 'Zone Prediction Workspace';
      predBtn.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span><span>Predict</span>`;
    }
  }
}

function onAdminButtonClick() {
  if (state.isAdmin) {
    lockAdminMode();
  } else {
    openAdminModal();
  }
}

function openAdminModal() {
  const modal = document.getElementById('adminAuthModal');
  const inp = document.getElementById('adminPasscodeInput');
  const err = document.getElementById('adminAuthError');
  if (!modal || !inp) return;
  err.classList.add('hidden');
  inp.value = '';
  modal.classList.remove('hidden');
  setTimeout(() => inp.focus(), 30);
}

function closeAdminModal() {
  document.getElementById('adminAuthModal')?.classList.add('hidden');
}

function submitAdminLogin() {
  const inp = document.getElementById('adminPasscodeInput');
  const err = document.getElementById('adminAuthError');
  const val = inp?.value || '';
  if (hashPasscode(val) !== getStoredAdminHash()) {
    err.textContent = 'Incorrect admin passcode.';
    err.classList.remove('hidden');
    inp?.select();
    return;
  }
  state.isAdmin = true;
  closeAdminModal();
  syncAdminUI();
  showToast('Admin mode unlocked.');
}

function lockAdminMode() {
  state.isAdmin = false;
  toggleChangeAdminPin(false);
  syncAdminUI();
  showToast('Admin mode locked.');
}

function toggleChangeAdminPin(show) {
  const box = document.getElementById('adminChangePinBox');
  if (!box) return;
  box.classList.toggle('hidden', !show);
  if (show) {
    const inp = document.getElementById('newAdminPinInput');
    if (inp) { inp.value = ''; inp.focus(); }
  }
}

function saveNewAdminPin() {
  const inp = document.getElementById('newAdminPinInput');
  const val = (inp?.value || '').trim();
  if (val.length < 4) {
    showToast('Passcode must be at least 4 characters.');
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEYS.ADMIN_HASH, hashPasscode(val));
  } catch (_) { }
  toggleChangeAdminPin(false);
  showToast('Admin passcode updated.');
}

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    onAdminButtonClick();
  }
});

function setLoading(isLoading, text = 'Loading...') {
  const overlay = document.getElementById('loadingOverlay');
  document.getElementById('loadingText').textContent = text;
  overlay.classList.toggle('hidden', !isLoading);
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function getGridSquare(nx, ny, mapInfo) {
  const g = mapInfo?.gridCount || 8;
  const letters = 'ABCDEFGHIJ';
  const col = Math.min(g - 1, Math.max(0, Math.floor(nx * g)));
  const row = Math.min(g - 1, Math.max(0, Math.floor(ny * g)));
  return `${letters[col]}${row + 1}`;
}

function getCompassBearing(dx, dy) {
  const deg = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const dir = dirs[Math.round(deg / 45) % 8];
  return { deg: Math.round(deg), dir };
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function drawRoundedRect(c, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + radius, y);
  c.lineTo(x + w - radius, y);
  c.quadraticCurveTo(x + w, y, x + w, y + radius);
  c.lineTo(x + w, y + h - radius);
  c.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  c.lineTo(x + radius, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - radius);
  c.lineTo(x, y + radius);
  c.quadraticCurveTo(x, y, x + radius, y);
  c.closePath();
}

function isPredictTabLocked() {
  return Boolean(typeof LOCK_PREDICT_UNDER_DEV !== 'undefined' && LOCK_PREDICT_UNDER_DEV && !state.isAdmin);
}

function isPredictMode() {
  return state.activeTab === 'predict' && !isPredictTabLocked();
}

function isMortarMode() {
  return state.activeTab === 'mortar';
}

function getActiveMapKey() {
  if (isPredictMode()) return state.prediction.mapKey;
  if (isMortarMode()) return state.mortar.mapKey;
  return state.match?.mapKey || 'Baltic_Main';
}

function getActiveMapInfo() {
  return PUBG_MAPS[getActiveMapKey()] || PUBG_MAPS.Baltic_Main;
}

// =========================================================================
// 4. API KEY & PREFERENCES MANAGEMENT
// =========================================================================
function initSavedPreferences() {
  try {
    const storedKey = localStorage.getItem(STORAGE_KEYS.API_KEY);
    state.apiKey = (storedKey && storedKey.trim()) ? storedKey.trim() : DEFAULT_PUBG_API_KEY;
    const storedShard = localStorage.getItem(STORAGE_KEYS.SHARD);
    if (storedShard) state.shard = storedShard;
    const storedPlayer = localStorage.getItem(STORAGE_KEYS.PLAYER);
    if (storedPlayer) document.getElementById('playerNameInput').value = storedPlayer;
  } catch (_) {
    state.apiKey = DEFAULT_PUBG_API_KEY;
  }

  document.getElementById('shardSelect').value = state.shard;
  document.getElementById('apiKeyInput').value = state.apiKey;
  updateApiKeyUI();
  onShardChange(true);
}

function updateApiKeyUI() {
  const hasKey = Boolean(state.apiKey && state.apiKey.length > 20);
  const pill = document.getElementById('apiKeySavedPill');
  const box = document.getElementById('apiKeyInputBox');
  if (hasKey) {
    pill.classList.remove('hidden');
    pill.classList.add('flex');
    box.classList.add('hidden');
  } else {
    pill.classList.add('hidden');
    pill.classList.remove('flex');
    box.classList.remove('hidden');
  }
}

function toggleApiKeyEdit(show) {
  const box = document.getElementById('apiKeyInputBox');
  if (show) {
    document.getElementById('apiKeyInput').value = state.apiKey || '';
    box.classList.remove('hidden');
    document.getElementById('apiKeyInput').focus();
  } else {
    updateApiKeyUI();
  }
}

function saveApiKeyFromInput() {
  const val = document.getElementById('apiKeyInput').value.trim();
  if (!val || val.length < 20) {
    showToast('Please paste a valid PUBG Developer API key.');
    return;
  }
  state.apiKey = val;
  try { localStorage.setItem(STORAGE_KEYS.API_KEY, val); } catch (_) { }
  updateApiKeyUI();
  showToast('PUBG API key saved & connected.');
}

function onShardChange(silent = false) {
  state.shard = document.getElementById('shardSelect').value;
  try { localStorage.setItem(STORAGE_KEYS.SHARD, state.shard); } catch (_) { }

  const lbl = document.getElementById('playerSearchLabel');
  const inp = document.getElementById('playerNameInput');
  const btn = document.getElementById('btnSearchPlayer');
  if (state.shard === 'tournament') {
    lbl.textContent = 'Esports Tournament Filter (Optional)';
    inp.placeholder = 'Leave blank to list latest tournaments...';
    btn.textContent = 'List';
  } else {
    lbl.textContent = 'Player Name (Exact Case) or Account ID';
    inp.placeholder = 'e.g. TGLTN, Shrimzy...';
    btn.textContent = 'Search';
  }
  if (!silent) setApiStatus('', 'hidden');
}

function renderInlineStatus(boxId, msg, type = 'info') {
  const box = document.getElementById(boxId);
  if (!box) return;
  if (type === 'hidden' || !msg) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  const styles = {
    info: 'bg-sky-500/10 border-sky-500/30 text-sky-300',
    success: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
    error: 'bg-rose-500/10 border-rose-500/35 text-rose-300'
  };
  box.className = `text-[11px] px-2.5 py-1.5 rounded-lg border font-medium leading-snug ${styles[type] || styles.info}`;
  box.textContent = msg;
}

function setApiStatus(msg, type = 'info') {
  renderInlineStatus('apiStatusBox', msg, type);
}

function setSuggestionStatus(msg, type = 'info') {
  renderInlineStatus('suggestionStatusBox', msg, type);
}

async function submitSuggestion() {
  const nameEl = document.getElementById('suggestionNameInput');
  const msgEl = document.getElementById('suggestionMessageInput');
  const btn = document.getElementById('btnSubmitSuggestion');
  const name = (nameEl?.value || '').trim();
  const message = (msgEl?.value || '').trim();

  if (!name) {
    setSuggestionStatus('Please enter your name.', 'error');
    nameEl?.focus();
    return;
  }
  if (message.length < 3) {
    setSuggestionStatus('Please enter a suggestion message (at least 3 characters).', 'error');
    msgEl?.focus();
    return;
  }
  if (window.location?.protocol === 'file:') {
    setSuggestionStatus('Suggestions require the hosted Vercel site (cannot POST from file://).', 'error');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Sending...';
  }
  setSuggestionStatus('Sending suggestion...', 'info');

  try {
    const resp = await fetch('/api/suggestions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, message })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data?.ok === false) {
      throw new Error(data?.error || `HTTP ${resp.status}`);
    }
    if (msgEl) msgEl.value = '';
    setSuggestionStatus('Suggestion sent to the sheet! Thank you.', 'success');
    if (typeof showToast === 'function') showToast('Suggestion sent! Thank you.');
  } catch (err) {
    setSuggestionStatus(err?.message || 'Failed to send suggestion.', 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Send Suggestion';
    }
  }
}

