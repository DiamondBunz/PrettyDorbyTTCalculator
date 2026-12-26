let state = {
  activeTab: 'tracks',
  selectedTrack: 'Medium',
  lineupViewMode: 'detail',
  scoreMode: 'expected',
  showPresetsBar: false,
  telemetryOpen: false,
  searchQuery: '',
  filterStyle: 'ALL',
  poolFilterTrack: 'ALL',
  poolSortBy: 'score',
  poolVisibleLimit: 40,
  swapSearchQuery: '',
  swapEligibleOnly: false,
  oppRatingRaw: '315000',
  oppBonusOverrideRaw: '',
  supportBonusRaw: '32',
  retentionTargetRaw: '1150000',
  presets: createDefaultPresets(),
  spTool: { goldCostRaw: '340', white1CostRaw: '140', white2CostRaw: '160' },
  whatIf: { ownRatingDelta: 0, oppRatingDelta: 0 },
  umas: [],
  lineup: { Sprint: [], Mile: [], Medium: [], Long: [], Dirt: [] },
  pinnedSlots: createEmptyPinned(),
  lastOptResult: null
};

let umaById = new Map();
const expandedSkills = new Set();
let clearRosterArmed = false, clearRosterTimer = null;
let clearLineupArmed = false, clearLineupTimer = null;
let undoSnapshot = null, toastTimer = null, persistTimer = null;
let uploadedFileJsonText = null, jsonPreviewTimer = null;
let swapTarget = null;

function rebuildIndex() {
  umaById = new Map();
  state.umas.forEach(u => { if (u?.id) umaById.set(u.id, u); });
}

function sanitizeLineup(raw) {
  const seen = new Set();
  const clean = { Sprint: [], Mile: [], Medium: [], Long: [], Dirt: [] };
  Config.TRACKS.forEach(t => {
    (Array.isArray(raw?.[t]) ? raw[t] : []).forEach(id => {
      if (clean[t].length < 3 && umaById.has(id) && !seen.has(id)) { clean[t].push(id); seen.add(id); }
    });
  });
  return clean;
}

function sanitizePinned(raw, cleanLineup) {
  const clean = createEmptyPinned();
  Config.TRACKS.forEach(t => {
    const arr = cleanLineup[t] || [];
    const r = Array.isArray(raw?.[t]) ? raw[t] : [];
    for (let i = 0; i < 3; i++) {
      if (r[i] && arr[i] === r[i] && umaById.has(r[i])) clean[t][i] = r[i];
    }
  });
  return clean;
}

function isPinned(track, idx) {
  const id = state.lineup?.[track]?.[idx];
  return Boolean(id && state.pinnedSlots?.[track]?.[idx] === id);
}

function countPinned() {
  let c = 0;
  Config.TRACKS.forEach(t => { for (let i = 0; i < 3; i++) if (isPinned(t, i)) c++; });
  return c;
}

function saveUiState() {
  try {
    localStorage.setItem(Config.UI_STORAGE_KEY, JSON.stringify({
      schemaVersion: Config.SCHEMA_VERSION,
      activeTab: state.activeTab,
      selectedTrack: state.selectedTrack,
      lineupViewMode: state.lineupViewMode,
      showPresetsBar: state.showPresetsBar
    }));
  } catch (_) {}
}

function saveState() {
  try {
    localStorage.setItem(Config.STORAGE_KEY, JSON.stringify({
      schemaVersion: Config.SCHEMA_VERSION,
      scoreMode: state.scoreMode,
      oppRatingRaw: state.oppRatingRaw,
      oppBonusOverrideRaw: state.oppBonusOverrideRaw,
      supportBonusRaw: state.supportBonusRaw,
      retentionTargetRaw: state.retentionTargetRaw,
      presets: state.presets,
      spTool: state.spTool,
      umas: state.umas,
      lineup: state.lineup,
      pinnedSlots: state.pinnedSlots
    }));
  } catch (_) {}
  saveUiState();
}

function schedulePersist(immediate = false, persistRoster = true) {
  if (!persistRoster) {
    saveUiState();
    return;
  }
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  if (immediate) saveState();
  else persistTimer = setTimeout(() => { persistTimer = null; saveState(); }, 300);
}

function loadState() {
  try {
    const raw = localStorage.getItem(Config.STORAGE_KEY);
    const uiRaw = localStorage.getItem(Config.UI_STORAGE_KEY);
    const uiParsed = uiRaw ? JSON.parse(uiRaw) : {};
    if (raw) {
      const parsed = JSON.parse(raw);
      state = { ...state, ...parsed, ...uiParsed, lastOptResult: null };
      state.umas = (Array.isArray(state.umas) ? state.umas : []).map(u => {
        const norm = ScoringEngine.normalizeAptStats(u);
        const st = normStartSkill(u);
        return { ...u, stats: norm.stats, aptitudes: norm.aptitudes, startSkill: st, conc: st !== 'none', excludedFromSolver: Boolean(u.excludedFromSolver) };
      });
      if (!Array.isArray(state.presets) || state.presets.length !== 4) state.presets = createDefaultPresets();
      rebuildIndex();
      state.lineup = sanitizeLineup(state.lineup);
      state.pinnedSlots = sanitizePinned(state.pinnedSlots, state.lineup);
      return;
    }
    if (uiRaw) state = { ...state, ...uiParsed, lastOptResult: null };
  } catch (_) {}
  state.umas = [];
  rebuildIndex();
  state.lineup = { Sprint: [], Mile: [], Medium: [], Long: [], Dirt: [] };
  state.pinnedSlots = createEmptyPinned();
  state.presets = createDefaultPresets();
  saveState();
}

function commit({ reindex = false, san = false, invalidate = true, immediate = false, persistRoster = true } = {}) {
  if (reindex) rebuildIndex();
  if (san) { state.lineup = sanitizeLineup(state.lineup); state.pinnedSlots = sanitizePinned(state.pinnedSlots, state.lineup); }
  if (invalidate) state.lastOptResult = null;
  schedulePersist(immediate, persistRoster);
  render();
}

function showToast(msg, allowUndo = false) {
  const bar = document.getElementById('toast-bar');
  const txt = document.getElementById('toast-text');
  const btn = document.getElementById('toast-undo-btn');
  if (!bar || !txt || !btn) return;
  txt.textContent = msg;
  btn.style.display = allowUndo ? 'inline-flex' : 'none';
  bar.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, allowUndo ? 7000 : 3800);
}

function hideToast() {
  const bar = document.getElementById('toast-bar');
  if (bar) bar.classList.remove('show');
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
}

function snapshotForUndo() {
  undoSnapshot = {
    umas: JSON.parse(JSON.stringify(state.umas)),
    lineup: JSON.parse(JSON.stringify(state.lineup)),
    pinnedSlots: JSON.parse(JSON.stringify(state.pinnedSlots))
  };
}

function undoLastAction() {
  if (!undoSnapshot) return;
  state.umas = undoSnapshot.umas;
  state.lineup = undoSnapshot.lineup;
  state.pinnedSlots = undoSnapshot.pinnedSlots || createEmptyPinned();
  undoSnapshot = null;
  hideToast();
  commit({ reindex: true, san: true, immediate: true });
  showToast('Previous state restored.');
}

const Charts = {
  trackStackedBar(match) {
    const w = 620, h = 210, padL = 56, padR = 16, padT = 18, padB = 34;
    const innerW = w - padL - padR, innerH = h - padT - padB;
    const maxVal = Math.max(50000, ...Config.TRACKS.map(t => match.tracks[t].trackTotal)) * 1.12;
    const barW = 58, gap = (innerW - barW * 5) / 6;

    const gridLines = [0, 0.25, 0.5, 0.75, 1].map(frac => {
      const y = padT + innerH * (1 - frac);
      const lbl = `${Math.round((maxVal * frac) / 1000)}k`;
      return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#1e293b" stroke-dasharray="3,3" />
              <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="10" fill="#64748b" font-family="ui-monospace,monospace">${lbl}</text>`;
    }).join('');

    const bars = Config.TRACKS.map((t, i) => {
      const tr = match.tracks[t];
      const x = padL + gap + i * (barW + gap);
      const segs = [
        { val: tr.placementTotal, color: '#10b981' },
        { val: tr.skillsTotal, color: '#f59e0b' },
        { val: tr.posStartTimeTotal, color: '#06b6d4' },
        { val: Math.max(0, tr.multBonusTotal), color: '#a855f7' }
      ];
      const sum = segs.reduce((s, z) => s + z.val, 0) || 1;
      const totalH = (tr.trackTotal / maxVal) * innerH;
      let curY = padT + innerH;
      const rects = segs.map(z => {
        const sh = (z.val / sum) * totalH;
        curY -= sh;
        return `<rect x="${x}" y="${curY.toFixed(1)}" width="${barW}" height="${Math.max(0, sh).toFixed(1)}" fill="${z.color}" rx="2" />`;
      }).join('');
      const topY = Math.max(12, padT + innerH - totalH - 6);
      return `${rects}
        <text x="${x + barW / 2}" y="${topY.toFixed(1)}" text-anchor="middle" font-size="10" font-weight="800" fill="#f8fafc" font-family="ui-monospace,monospace">${Math.round(tr.trackTotal / 1000)}k</text>
        <text x="${x + barW / 2}" y="${h - 12}" text-anchor="middle" font-size="11" font-weight="700" fill="#94a3b8">${t}</text>`;
    }).join('');

    return `
      <div class="chart-wrap">
        <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;max-height:230px;display:block;" role="img" aria-label="Track score breakdown chart">
          ${gridLines}${bars}
        </svg>
      </div>
      <div class="chart-legend">
        <span><span class="legend-dot" style="background:#10b981;"></span>Placement + Margin</span>
        <span><span class="legend-dot" style="background:#f59e0b;"></span>Skills</span>
        <span><span class="legend-dot" style="background:#06b6d4;"></span>Start / Pos / Time</span>
        <span><span class="legend-dot" style="background:#a855f7;"></span>Multipliers</span>
      </div>`;
  },

  oppBonusCurve(ownRating, oppRating) {
    const w = 540, h = 195, padL = 46, padR = 16, padT = 18, padB = 34;
    const innerW = w - padL - padR, innerH = h - padT - padB;
    const baseOwn = Math.max(100000, ownRating || 300000);
    const xMin = Math.max(0, baseOwn - 60000);
    const xMax = baseOwn + 80000;
    const pts = [];
    for (let i = 0; i <= 28; i++) {
      const opp = xMin + (xMax - xMin) * (i / 28);
      pts.push({ opp, bonus: ScoringEngine.oppBonus(baseOwn, opp) * 100 });
    }
    const yMax = Math.max(200, Math.ceil(Math.max(...pts.map(p => p.bonus)) / 50) * 50);
    const sx = v => padL + ((v - xMin) / Math.max(1, xMax - xMin)) * innerW;
    const sy = v => padT + innerH * (1 - clamp(v / yMax, 0, 1));
    const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.opp).toFixed(1)},${sy(p.bonus).toFixed(1)}`).join(' ');
    const areaD = `${pathD} L${sx(xMax).toFixed(1)},${(padT + innerH).toFixed(1)} L${sx(xMin).toFixed(1)},${(padT + innerH).toFixed(1)} Z`;

    const curOpp = clamp(oppRating, xMin, xMax);
    const curB = ScoringEngine.oppBonus(baseOwn, oppRating) * 100;
    const cx = sx(curOpp), cy = sy(curB);

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map(f => {
      const y = padT + innerH * (1 - f);
      return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#1e293b" stroke-dasharray="3,3" />
              <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="10" fill="#64748b" font-family="ui-monospace,monospace">${Math.round(yMax * f)}%</text>`;
    }).join('');

    return `
      <div class="chart-wrap">
        <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;max-height:220px;display:block;" role="img" aria-label="Opponent bonus scaling curve">
          <defs>
            <linearGradient id="oppGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.32" />
              <stop offset="100%" stop-color="#f59e0b" stop-opacity="0.0" />
            </linearGradient>
          </defs>
          ${yTicks}
          <path d="${areaD}" fill="url(#oppGrad)" />
          <path d="${pathD}" fill="none" stroke="#f59e0b" stroke-width="2.5" stroke-linecap="round" />
          <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5.5" fill="#070b12" stroke="#10b981" stroke-width="2.5" />
          <text x="${Math.min(w - 60, Math.max(padL + 10, cx)).toFixed(1)}" y="${Math.max(14, cy - 10).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="800" fill="#6ee7b7" font-family="ui-monospace,monospace">+${curB.toFixed(1)}%</text>
          <text x="${padL}" y="${h - 10}" font-size="10" fill="#64748b" font-family="ui-monospace,monospace">${Math.round(xMin / 1000)}k</text>
          <text x="${(padL + innerW / 2).toFixed(1)}" y="${h - 10}" text-anchor="middle" font-size="10" fill="#94a3b8">Opponent Rating (Active: ${Math.round(baseOwn / 1000)}k)</text>
          <text x="${w - padR}" y="${h - 10}" text-anchor="end" font-size="10" fill="#64748b" font-family="ui-monospace,monospace">${Math.round(xMax / 1000)}k</text>
        </svg>
      </div>`;
  },

  compositionDonut(components) {
    const items = [
      { label: 'Placement + Margin', value: components.placement, color: '#10b981' },
      { label: 'Skills', value: components.skills, color: '#f59e0b' },
      { label: 'Start / Pos / Time', value: components.posStartTime, color: '#06b6d4' },
      { label: 'Multipliers & Victory', value: components.multAndVictory, color: '#a855f7' }
    ];
    const total = items.reduce((s, i) => s + i.value, 0) || 1;
    const r = 56, cx = 74, cy = 74, c = 2 * Math.PI * r;
    let offset = 0;
    const slices = items.map(it => {
      const frac = it.value / total;
      const dash = frac * c;
      const el = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${it.color}" stroke-width="18"
        stroke-dasharray="${dash.toFixed(2)} ${(c - dash).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}"
        transform="rotate(-90 ${cx} ${cy})" />`;
      offset += dash;
      return el;
    }).join('');
    const rows = items.map(it => {
      const pct = ((it.value / total) * 100).toFixed(1);
      return `<div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px solid var(--border);font-size:12px;">
        <span><span class="legend-dot" style="background:${it.color};"></span>${it.label}</span>
        <span class="mono"><strong>${it.value.toLocaleString()}</strong> <span style="color:var(--text-muted);">(${pct}%)</span></span>
      </div>`;
    }).join('');
    return `
      <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;">
        <svg viewBox="0 0 148 148" style="width:140px;height:140px;flex-shrink:0;" role="img" aria-label="Score composition chart">
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#1e293b" stroke-width="18" />
          ${slices}
          <text x="${cx}" y="${cy - 3}" text-anchor="middle" font-size="11" font-weight="800" fill="#94a3b8">TOTAL</text>
          <text x="${cx}" y="${cy + 13}" text-anchor="middle" font-size="13" font-weight="900" fill="#ffffff" font-family="ui-monospace,monospace">${Math.round(total / 1000)}k</text>
        </svg>
        <div style="flex:1;min-width:190px;">${rows}</div>
      </div>`;
  }
};

function renderAptStrip(uma, hlTrack = null) {
  const { stats, aptitudes } = ScoringEngine.normalizeAptStats(uma);
  const st = Config.STYLES.includes(uma.style) ? uma.style : 'Pace Chaser';
  const items = [
    { l: 'Turf', n: aptitudes.turf, a: hlTrack && hlTrack !== 'Dirt' },
    { l: 'Sprint', n: aptitudes.Sprint, a: hlTrack === 'Sprint' },
    { l: 'Mile', n: aptitudes.Mile, a: hlTrack === 'Mile' || hlTrack === 'Dirt' },
    { l: 'Med', n: aptitudes.Medium, a: hlTrack === 'Medium' },
    { l: 'Long', n: aptitudes.Long, a: hlTrack === 'Long' },
    { l: 'Dirt', n: aptitudes.dirt, a: hlTrack === 'Dirt' },
    { l: Config.STYLE_SHORT[st], n: aptitudes[st], a: Boolean(hlTrack) }
  ];
  return `
    <div class="apt-badges">
      ${items.map(x => `<span class="apt-badge ${aptCls(x.n)}" style="${x.a ? 'outline:1px solid #fff;' : ''}">${x.l} ${aptGrade(x.n)}</span>`).join('')}
    </div>
    <div class="stat-strip mono">
      <div class="stat-cell"><span class="stat-cell-lbl">SPD</span><span class="stat-cell-val">${stats.speed}</span></div>
      <div class="stat-cell"><span class="stat-cell-lbl">STA</span><span class="stat-cell-val">${stats.stamina}</span></div>
      <div class="stat-cell"><span class="stat-cell-lbl">PWR</span><span class="stat-cell-val">${stats.power}</span></div>
      <div class="stat-cell"><span class="stat-cell-lbl">GUT</span><span class="stat-cell-val">${stats.guts}</span></div>
      <div class="stat-cell"><span class="stat-cell-lbl">WIT</span><span class="stat-cell-val">${stats.wit}</span></div>
    </div>`;
}

function renderSkillDrawer(uma) {
  const open = expandedSkills.has(uma.id);
  const list = Array.isArray(uma.decodedSkills) ? uma.decodedSkills : [];
  const count = list.length || (1 + safeNum(uma.gold) + safeNum(uma.white) + safeNum(uma.green));
  let panel = '';
  if (open) {
    if (list.length) {
      panel = `<div class="skill-drawer-panel">${list.map(sk => {
        const c = sk.category || 'white';
        const tag = c === 'unique' ? '★' : c === 'gold' ? 'G' : c === 'inherited' ? 'Inh' : c === 'green' ? 'Gr' : 'W';
        return `<span class="sk-chip ${esc(c)}"><strong>[${tag}]</strong> ${esc(sk.name)}</span>`;
      }).join('')}</div>`;
    } else {
      const st = normStartSkill(uma);
      panel = `<div class="skill-drawer-panel">
        <span class="sk-chip unique"><strong>[★]</strong> Unique Lv.${clamp(Math.round(safeNum(uma.uniqueLvl, 5)), 1, 10)}</span>
        <span class="sk-chip gold"><strong>[G]</strong> ${safeNum(uma.gold)} Gold</span>
        <span class="sk-chip white"><strong>[W]</strong> ${safeNum(uma.white)} White</span>
        <span class="sk-chip green"><strong>[Gr]</strong> ${safeNum(uma.green)} Green</span>
        ${st === 'conc' ? '<span class="sk-chip gold"><strong>[Start]</strong> Concentration (50%)</span>' : ''}
        ${st === 'focus' ? '<span class="sk-chip white"><strong>[Start]</strong> Focus (22.2%)</span>' : ''}
      </div>`;
    }
  }
  return `<button type="button" class="chip-btn" style="margin-top:6px;min-height:30px;color:#67e8f9;border-color:var(--border-strong);" data-action="toggle-skills" data-uma-id="${esc(uma.id)}">${open ? '▾ Hide Skills' : '▸ Skills'} (${count})</button>${panel}`;
}

function renderHeader(match) {
  const n = match.nums;
  document.getElementById('hdr-total-score').textContent = match.grandTotal.toLocaleString();
  document.getElementById('hdr-opp-bonus').textContent = `Opp +${(n.oppBonus * 100).toFixed(1)}%`;
  const srcEl = document.getElementById('hdr-opp-src');
  if (srcEl) {
    srcEl.textContent = n.hasOppOverride ? 'MANUAL' : 'EST';
    srcEl.className = `pill ${n.hasOppOverride ? 'cyan' : 'warn'}`;
  }
  const clrBtn = document.getElementById('hdr-opp-ovr-clear');
  if (clrBtn) clrBtn.style.display = n.hasOppOverride ? 'inline-flex' : 'none';
  document.getElementById('hdr-own-rating').textContent = n.ownRating.toLocaleString();
  const sub = document.getElementById('hdr-own-rating-sub');
  sub.textContent = `Raw: ${n.rawOwnRating.toLocaleString()} • Apt: ${n.aptDelta >= 0 ? '+' : ''}${n.aptDelta.toLocaleString()} (${n.totalS} S)`;
  sub.style.color = n.aptDelta > 0 ? '#6ee7b7' : n.aptDelta < 0 ? '#fda4af' : 'var(--text-muted)';

  const rank = getTeamRank(n.ownRating);
  const rEl = document.getElementById('hdr-team-rank');
  rEl.textContent = rank.label;
  rEl.className = `pill ${rank.cls} mono`;

  const vEl = document.getElementById('hdr-validity');
  vEl.textContent = `${n.activeCount}/15 Active`;
  vEl.className = `pill ${n.activeCount === 15 ? 'ok' : 'warn'}`;

  const wEl = document.getElementById('hdr-wins');
  wEl.textContent = `${match.wins}/5 1st${match.wins >= 3 ? ' (+Vic)' : ''}`;
  wEl.className = `pill ${match.wins >= 3 ? 'ok' : 'warn'}`;

  const gap = n.oppRating - n.ownRating;
  const gEl = document.getElementById('hdr-opp-gap');
  gEl.textContent = `${gap >= 0 ? '+' : ''}${gap.toLocaleString()} gap`;
  gEl.style.color = gap >= 0 ? '#6ee7b7' : '#fda4af';

  const delta = match.grandTotal - n.retentionTarget;
  const dEl = document.getElementById('hdr-retention-delta');
  dEl.textContent = `${delta >= 0 ? '+' : ''}${delta.toLocaleString()}`;
  dEl.style.color = delta >= 0 ? '#34d399' : '#fb7185';

  const tp = document.getElementById('hdr-target-pill');
  tp.textContent = delta >= 0 ? 'ABOVE TARGET' : 'BELOW TARGET';
  tp.className = `pill ${delta >= 0 ? 'ok' : 'danger'}`;

  const fill = document.getElementById('hdr-retention-fill');
  fill.style.width = `${n.retentionTarget > 0 ? clamp((match.grandTotal / n.retentionTarget) * 100, 0, 100) : 100}%`;
  fill.classList.toggle('danger', delta < 0);

  document.getElementById('preset-cutoff')?.classList.toggle('active', n.retentionTarget === 1050000);
  document.getElementById('preset-safe')?.classList.toggle('active', n.retentionTarget === 1150000);
}

function renderPresetsPanel(match) {
  const cards = state.presets.map((p, idx) => {
    if (!p.snapshot) {
      return `<div class="preset-card empty">
        <div>
          <input class="input" style="min-height:34px;font-size:12px;" value="${esc(p.name)}" onchange="renamePreset(${idx}, this.value)" aria-label="Preset Name" />
          <div style="font-size:11px;color:var(--text-dim);margin-top:8px;">Empty slot — save current 15 runners to compare A/B builds.</div>
        </div>
        <button type="button" class="btn btn-primary" style="min-height:36px;width:100%;font-size:12px;" onclick="savePreset(${idx})">Save Current</button>
      </div>`;
    }
    const ev = ScoringEngine.evaluateMatch(sanitizeLineup(p.snapshot.lineup), state.scoreMode, umaById, p.snapshot.runnerFinishes || null, state.oppRatingRaw, state.supportBonusRaw, state.retentionTargetRaw, state.oppBonusOverrideRaw);
    const diff = ev.grandTotal - match.grandTotal;
    const tDiff = ev.grandTotal - match.nums.retentionTarget;
    const rk = getTeamRank(ev.nums.ownRating);
    return `<div class="preset-card">
      <div>
        <input class="input" style="min-height:34px;font-size:12px;" value="${esc(p.name)}" onchange="renamePreset(${idx}, this.value)" aria-label="Preset Name" />
        <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:7px;">
          <span class="mono" style="font-size:16px;font-weight:900;">${ev.grandTotal.toLocaleString()}</span>
          <span class="mono" style="font-size:11px;font-weight:800;color:${diff > 0 ? '#34d399' : diff < 0 ? '#fda4af' : 'var(--text-muted)'};">${diff === 0 ? 'Current' : `${diff > 0 ? '+' : ''}${diff.toLocaleString()}`}</span>
        </div>
        <div class="mono" style="font-size:11px;color:var(--text-muted);margin-top:4px;line-height:1.45;">
          <div>Rating: <strong>${ev.nums.ownRating.toLocaleString()}</strong> (${rk.label})</div>
          <div>Opp Bonus: <strong style="color:var(--gold-light);">+${(ev.nums.oppBonus * 100).toFixed(1)}%</strong> • Ov: ${ev.overlapCount}</div>
          <div>Target: <strong style="color:${tDiff >= 0 ? '#34d399' : '#fb7185'};">${tDiff >= 0 ? '+' : ''}${tDiff.toLocaleString()}</strong></div>
        </div>
      </div>
      <div class="grid-2" style="gap:6px;">
        <button type="button" class="btn btn-accent" style="min-height:36px;padding:0 8px;font-size:12px;" onclick="loadPreset(${idx})">Load</button>
        <button type="button" class="btn btn-secondary" style="min-height:36px;padding:0 8px;font-size:12px;" onclick="savePreset(${idx})">Overwrite</button>
      </div>
    </div>`;
  }).join('');
  return `<div class="card" style="border-color:rgba(6,182,212,0.4);">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
      <strong style="font-size:14px;">Saved Lineup Snapshots (A/B Presets)</strong>
      <button type="button" class="chip-btn" onclick="togglePresetsBar()">Hide</button>
    </div>
    <div class="presets-grid">${cards}</div>
  </div>`;
}

function renderTracksView(match) {
  const sel = state.selectedTrack;
  const tr = match.tracks[sel];
  const isMatrix = state.lineupViewMode === 'matrix';
  const pins = countPinned();
  const savedCount = state.presets.filter(p => p.snapshot).length;

  const toolbar = `
    <div class="card" style="padding:10px 12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <div style="display:flex;background:var(--bg-input);border:1px solid var(--border);border-radius:10px;padding:3px;gap:2px;">
          <button type="button" class="chip-btn ${!isMatrix ? 'active' : ''}" style="border:none;" onclick="setLineupViewMode('detail')">Track Detail</button>
          <button type="button" class="chip-btn ${isMatrix ? 'active' : ''}" style="border:none;" onclick="setLineupViewMode('matrix')">All 5 Matrix</button>
        </div>
        <button type="button" class="chip-btn ${state.showPresetsBar ? 'active' : ''}" style="min-height:38px;" onclick="togglePresetsBar()">Presets (${savedCount}/4)</button>
        ${pins > 0 ? `<span class="pill cyan">Locked: ${pins}</span>` : ''}
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <div style="display:flex;background:var(--bg-input);border:1px solid var(--border);border-radius:10px;padding:3px;gap:2px;">
          <button type="button" class="chip-btn ${state.scoreMode === 'expected' ? 'active' : ''}" style="border:none;" onclick="setScoreMode('expected')">Expected EV</button>
          <button type="button" class="chip-btn ${state.scoreMode === 'ceiling' ? 'active' : ''}" style="border:none;" onclick="setScoreMode('ceiling')">Max Ceiling</button>
        </div>
        <button type="button" class="btn btn-accent" style="min-height:38px;font-size:12px;" onclick="normalizeFinishes()">Normalize Finishes</button>
        <button type="button" class="btn btn-danger ${clearLineupArmed ? 'armed' : ''}" style="min-height:38px;font-size:12px;" onclick="clearLineup()">${clearLineupArmed ? 'Confirm Clear?' : 'Clear Active 15'}</button>
      </div>
    </div>
    ${state.showPresetsBar ? renderPresetsPanel(match) : ''}`;

  if (isMatrix) {
    const matrixCards = Config.TRACKS.map((t, ti) => {
      const td = match.tracks[t];
      const warn = td.dupStyles.length > 0 || td.hasDupFinish;
      const rows = td.slots.map(s => {
        if (!s.uma) {
          return `<div class="matrix-row" style="border-style:dashed;">
            <span style="font-size:12px;color:var(--text-dim);">${s.isAce ? 'Ace' : '#' + (s.slotIdx + 1)} Empty</span>
            <button type="button" class="chip-btn" onclick="openSwapModal('${t}', ${s.slotIdx})">+ Assign</button>
          </div>`;
        }
        const pin = isPinned(t, s.slotIdx);
        const p = clamp(Math.round(safeNum(s.uma.finish, 1)), 1, 12);
        const sfx = p === 1 ? 'st' : p === 2 ? 'nd' : p === 3 ? 'rd' : 'th';
        const off = ScoringEngine.offAptWarning(s.uma, t);
        return `<div class="matrix-row ${s.isAce ? 'ace-row' : ''} ${pin ? 'locked-row' : ''}">
          <div style="min-width:0;flex:1;">
            <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
              ${s.isAce ? '<span class="pill warn">ACE</span>' : `<button type="button" class="chip-btn" style="min-height:24px;padding:0 5px;font-size:10px;color:#fcd34d;" onclick="promoteAce('${t}', ${s.slotIdx})" title="Make Ace">Crown</button>`}
              <button type="button" class="chip-btn ${pin ? 'active' : ''}" style="min-height:24px;padding:0 5px;font-size:10px;" onclick="togglePin('${t}', ${s.slotIdx})" title="${pin ? 'Unlock' : 'Lock for solver'}">${pin ? 'Locked' : 'Lock'}</button>
              <strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(s.uma.name)}</strong>
            </div>
            <div style="display:flex;gap:6px;align-items:center;margin-top:3px;font-size:11px;flex-wrap:wrap;">
              <span class="pill ${s.hasOverlap ? 'warn' : 'ok'}">${Config.STYLE_SHORT[s.uma.style] || esc(s.uma.style)}</span>
              <span class="mono" style="color:var(--text-muted);font-weight:800;">${p}${sfx}</span>
              <span class="mono" style="color:var(--text-dim);">R:${safeNum(s.uma.rating).toLocaleString()}</span>
              ${off ? `<span class="pill danger" title="${esc(off)}">Apt!</span>` : ''}
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <span class="mono" style="font-size:13px;font-weight:900;color:${s.isAce ? '#fbbf24' : '#fff'};">${Math.round(s.finalScore).toLocaleString()}</span>
            <button type="button" class="chip-btn" onclick="openSwapModal('${t}', ${s.slotIdx})">Swap</button>
          </div>
        </div>`;
      }).join('');
      return `<article class="card" style="margin-bottom:0;${warn ? 'border-color:rgba(245,158,11,0.7);' : ''}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px;flex-wrap:wrap;">
          <div>
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
              <strong style="font-size:15px;">R${ti + 1} ${t}</strong>
              ${td.wonTrack ? '<span class="pill ok">1st</span>' : ''}
              ${td.sweepBonus > 0 ? `<span class="pill ok">+${td.sweepBonus / 1000}k ${td.sweepLabel || ''}</span>` : ''}
              ${td.dupStyles.length ? '<span class="pill warn">Style Dup</span>' : ''}
              ${td.hasDupFinish ? '<span class="pill warn">Place Dup</span>' : ''}
            </div>
            <div style="font-size:11px;color:var(--text-muted);">${td.streakBonus > 0 ? `Streak ${td.streakCount} (+${(td.streakBonus * 100).toFixed(0)}%)` : (td.wonTrack ? '1st Win (0%)' : 'No Streak')}</div>
          </div>
          <div style="display:flex;align-items:center;gap:5px;">
            <button type="button" class="chip-btn" onclick="quickOrder('${t}', 'rotate')">Rotate</button>
            <button type="button" class="chip-btn" onclick="quickOrder('${t}', 'strength')">Rank</button>
            <span class="mono" style="font-size:15px;font-weight:900;color:#34d399;">${Math.round(td.trackTotal).toLocaleString()}</span>
            <button type="button" class="chip-btn" onclick="state.selectedTrack='${t}'; setLineupViewMode('detail');">Edit</button>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">${rows}</div>
      </article>`;
    }).join('');

    return `<section>${toolbar}
      <div class="card">${Charts.trackStackedBar(match)}</div>
      <div class="matrix-grid">${matrixCards}</div>
    </section>`;
  }

  const pills = Config.TRACKS.map((t, i) => {
    const td = match.tracks[t];
    const tp = [0, 1, 2].filter(idx => isPinned(t, idx)).length;
    const warn = td.dupStyles.length > 0 || td.hasDupFinish;
    return `<button type="button" class="track-pill ${t === sel ? 'active' : ''} ${warn ? 'has-warn' : ''}" onclick="selectTrack('${t}')">
      <div class="track-pill-top"><span>R${i + 1} ${t}</span><span>${tp ? `Lock:${tp}` : ''}${warn ? ' !' : ''}</span></div>
      <div class="track-pill-score mono">${Math.round(td.trackTotal).toLocaleString()}</div>
    </button>`;
  }).join('');

  const warns = `
    ${tr.dupStyles.length ? `<div class="banner warn"><strong>Running Style Overlap (${esc(tr.dupStyles.join(', '))}):</strong> Duplicate runners forfeit the +2,000 base Good Positioning bonuses. Switch a style or run Auto-Optimize.</div>` : ''}
    ${tr.hasDupFinish ? `<div class="banner warn" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;"><span><strong>Duplicate Finish Placement on ${sel}:</strong> Two or more runners share the same finishing rank.</span><button type="button" class="chip-btn active" onclick="normalizeFinishes()">Fix Finishes</button></div>` : ''}`;

  const cards = tr.slots.map(slot => {
    const { uma, slotIdx, isAce, hasOverlap, ev, mult, finalScore } = slot;
    if (!uma) {
      return `<article class="card">
        <div class="slot-head">
          <span style="font-weight:800;color:var(--text-muted);">${isAce ? 'Ace Slot (Empty)' : `Slot ${slotIdx + 1} (Empty)`}</span>
          <button type="button" class="btn btn-primary" onclick="openSwapModal('${sel}', ${slotIdx})">+ Assign Uma</button>
        </div>
        <p style="font-size:13px;color:var(--text-dim);margin:0;">Select a trained Uma from your roster to fill this slot.</p>
      </article>`;
    }
    const safeId = esc(uma.id);
    const pin = isPinned(sel, slotIdx);
    const sCounts = {};
    tr.slots.forEach(s => { if (s.uma) sCounts[s.uma.style] = (sCounts[s.uma.style] || 0) + 1; });
    const stBtns = Config.STYLES.map(st => {
      const act = uma.style === st;
      const dup = act && (sCounts[st] || 0) > 1;
      return `<button type="button" class="style-btn ${act ? 'active' : ''} ${dup ? 'dup' : ''}" data-action="set-style" data-uma-id="${safeId}" data-style="${esc(st)}">${Config.STYLE_SHORT[st]}</button>`;
    }).join('');
    const off = ScoringEngine.offAptWarning(uma, sel);
    const effR = ScoringEngine.effectiveTeamRating(uma, sel);
    const { aptitudes } = ScoringEngine.normalizeAptStats(uma);
    const stApt = aptitudes[Config.STYLES.includes(uma.style) ? uma.style : 'Pace Chaser'] ?? 7;

    return `<article class="card ${isAce ? 'ace' : ''} ${hasOverlap ? 'overlap' : ''} ${pin ? 'locked' : ''}">
      <div class="slot-head">
        <div style="display:flex;gap:5px;flex-wrap:wrap;">
          ${isAce ? '<span class="btn btn-gold" style="min-height:36px;padding:0 10px;font-size:11px;cursor:default;">ACE +10%</span>'
            : `<button type="button" class="btn btn-gold-soft" style="min-height:36px;padding:0 10px;font-size:11px;" onclick="promoteAce('${sel}', ${slotIdx})">Make Ace</button>`}
          <button type="button" class="btn ${pin ? 'btn-accent' : 'btn-secondary'}" style="min-height:36px;padding:0 10px;font-size:11px;" onclick="togglePin('${sel}', ${slotIdx})">${pin ? 'Locked' : 'Lock'}</button>
        </div>
        <div style="display:flex;gap:5px;">
          <button type="button" class="btn btn-secondary" style="min-height:36px;padding:0 10px;font-size:12px;" onclick="openSwapModal('${sel}', ${slotIdx})">Swap</button>
          <button type="button" class="step-btn" style="width:36px;height:36px;font-size:14px;" onclick="unassignSlot('${sel}', ${slotIdx})" title="Unassign">✕</button>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px;">
        <div style="min-width:0;flex:1;">
          <div style="font-size:16px;font-weight:900;line-height:1.25;">${esc(uma.name)}</div>
          ${off ? `<div class="pill danger" style="margin-top:4px;">Off-Aptitude: ${esc(off)}</div>` : ''}
          ${renderAptStrip(uma, sel)}
          ${renderSkillDrawer(uma)}
        </div>
        <div style="text-align:right;flex-shrink:0;">
          <div class="mono" style="font-size:21px;font-weight:900;color:${isAce ? '#fbbf24' : '#fff'};">${Math.round(finalScore).toLocaleString()}</div>
          <div class="mono" style="font-size:11px;color:var(--text-muted);">×${mult.toFixed(2)}</div>
        </div>
      </div>

      <div class="field-group">
        <div class="field-label">
          <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
            <span>Running Style</span>
            <button type="button" class="apt-badge ${aptCls(stApt)}" style="cursor:pointer;" data-action="cycle-style-apt" data-uma-id="${safeId}" title="Cycle style aptitude grade">${Config.STYLE_SHORT[uma.style]} ${aptGrade(stApt)} ↻</button>
          </div>
          <span style="color:${hasOverlap ? '#fbbf24' : '#6ee7b7'};">${hasOverlap ? 'Overlap (-2,000)' : '+2,000 Pos'}</span>
        </div>
        <div class="grid-4">${stBtns}</div>
      </div>

      <div class="grid-2 field-group">
        <div>
          <label class="field-label"><span>Eval Rating</span><span class="mono" style="font-size:10px;color:${effR.aptDelta > 0 ? '#6ee7b7' : effR.aptDelta < 0 ? '#fda4af' : 'var(--text-muted)'};">Team ${effR.effectiveRating.toLocaleString()} (${effR.aptDelta >= 0 ? '+' : ''}${effR.aptDelta.toLocaleString()})</span></label>
          <input type="number" min="0" max="50000" step="100" class="input mono" value="${safeNum(uma.rating)}" data-action="uma-num" data-uma-id="${safeId}" data-field="rating" />
        </div>
        <div>
          <label class="field-label">Base Rarity</label>
          <select class="select" data-action="uma-num" data-uma-id="${safeId}" data-field="rarity">
            <option value="3" ${safeNum(uma.rarity, 3) >= 3 ? 'selected' : ''}>3★+ (2k–2.6k)</option>
            <option value="2" ${safeNum(uma.rarity, 3) < 3 ? 'selected' : ''}>1–2★ (1.5k–2.1k)</option>
          </select>
        </div>
      </div>

      <div class="grid-3 field-group">
        <div>
          <label class="field-label">Finish (1–12)</label>
          <input type="number" min="1" max="12" class="input mono" value="${clamp(Math.round(safeNum(uma.finish, 1)), 1, 12)}" data-action="uma-num" data-uma-id="${safeId}" data-field="finish" />
        </div>
        <div>
          <label class="field-label">Wit (${(ev.witProb * 100).toFixed(1)}%)</label>
          <input type="number" min="1" max="2000" step="10" class="input mono" value="${safeNum(uma.wit, 1000)}" data-action="uma-num" data-uma-id="${safeId}" data-field="wit" />
        </div>
        <div>
          <label class="field-label">Time Bonus</label>
          <input type="number" min="0" max="2000" step="100" class="input mono" value="${safeNum(uma.timeBonus)}" data-action="uma-num" data-uma-id="${safeId}" data-field="timeBonus" />
        </div>
      </div>

      <div class="grid-2 field-group">
        <div class="stepper">
          <button type="button" class="step-btn" data-action="step" data-uma-id="${safeId}" data-field="uniqueLvl" data-delta="-1" data-min="1" data-max="10">−</button>
          <div class="step-val"><span class="step-val-title">Unique Lv</span><span class="step-val-num mono">${clamp(Math.round(safeNum(uma.uniqueLvl, 1)), 1, 10)}</span></div>
          <button type="button" class="step-btn" data-action="step" data-uma-id="${safeId}" data-field="uniqueLvl" data-delta="1" data-min="1" data-max="10">+</button>
        </div>
        <div class="stepper">
          <button type="button" class="step-btn" data-action="step" data-uma-id="${safeId}" data-field="gold" data-delta="-1" data-min="0" data-max="25">−</button>
          <div class="step-val"><span class="step-val-title">Gold (1.2k)</span><span class="step-val-num mono">${safeNum(uma.gold)}</span></div>
          <button type="button" class="step-btn" data-action="step" data-uma-id="${safeId}" data-field="gold" data-delta="1" data-min="0" data-max="25">+</button>
        </div>
        <div class="stepper">
          <button type="button" class="step-btn" data-action="step" data-uma-id="${safeId}" data-field="white" data-delta="-1" data-min="0" data-max="35">−</button>
          <div class="step-val"><span class="step-val-title">White (500)</span><span class="step-val-num mono">${safeNum(uma.white)}</span></div>
          <button type="button" class="step-btn" data-action="step" data-uma-id="${safeId}" data-field="white" data-delta="1" data-min="0" data-max="35">+</button>
        </div>
        <div class="stepper">
          <button type="button" class="step-btn" data-action="step" data-uma-id="${safeId}" data-field="green" data-delta="-1" data-min="0" data-max="15">−</button>
          <div class="step-val"><span class="step-val-title">Green (500)</span><span class="step-val-num mono">${safeNum(uma.green)}</span></div>
          <button type="button" class="step-btn" data-action="step" data-uma-id="${safeId}" data-field="green" data-delta="1" data-min="0" data-max="15">+</button>
        </div>
      </div>

      <div class="field-group">
        <label class="field-label">Start Bonus Skill</label>
        <select class="select" data-action="uma-str" data-uma-id="${safeId}" data-field="startSkill">
          <option value="conc" ${normStartSkill(uma) === 'conc' ? 'selected' : ''}>Concentration (0.4× delay)</option>
          <option value="focus" ${normStartSkill(uma) === 'focus' ? 'selected' : ''}>Focus (0.9× delay)</option>
          <option value="none" ${normStartSkill(uma) === 'none' ? 'selected' : ''}>No Start Skill (20% base)</option>
        </select>
      </div>

      <div class="grid-2 field-group">
        ${safeNum(uma.finish, 1) === 1
          ? `<div><label class="field-label">1st Margin</label><select class="select" data-action="uma-num" data-uma-id="${safeId}" data-field="winMargin">${Config.WIN_MARGINS.map(([v, l]) => `<option value="${v}" ${safeNum(uma.winMargin) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`
          : `<div class="toggle-row" style="opacity:0.55;cursor:default;"><span>1st Margin</span><span>1st Only</span></div>`}
        <button type="button" class="toggle-row ${uma.rushed ? 'warn-on' : ''}" data-action="toggle-bool" data-uma-id="${safeId}" data-field="rushed">
          <span>Rushed Penalty</span><span>${uma.rushed ? 'ON' : 'OFF'}</span>
        </button>
      </div>

      ${uma.rushed ? `<div class="field-group"><label class="field-label"><span>Rushed Duration (s)</span><span class="mono" style="color:#fda4af;">−${500 + 100 * clamp(safeNum(uma.rushedSec, 0), 0, 30)} flat</span></label><input type="number" min="0" max="30" class="input mono" value="${safeNum(uma.rushedSec, 3)}" data-action="uma-num" data-uma-id="${safeId}" data-field="rushedSec" /></div>` : ''}

      <div class="breakdown-box mono">
        <div class="breakdown-line"><span>Base Score</span><strong>${Math.round(ev.baseScore).toLocaleString()}</strong></div>
        <div class="breakdown-line"><span>Place / Margin</span><span>${ev.finishPts.toLocaleString()} / +${ev.winMarginPts.toLocaleString()}</span></div>
        <div class="breakdown-line"><span>Uniq / Gold / W / G</span><span>${Math.round(ev.uniquePts)}/${Math.round(ev.goldPts)}/${Math.round(ev.whitePts)}/${Math.round(ev.greenPts)}</span></div>
        <div class="breakdown-line"><span>Start / Pos / Time</span><span>${Math.round(ev.startPts)} / ${ev.posPts} / ${ev.timePts}</span></div>
        ${ev.aptPen > 0 ? `<div class="breakdown-line" style="color:#fda4af;"><span>Aptitude Penalty</span><strong>−${ev.aptPen.toLocaleString()}</strong></div>` : ''}
        ${ev.rushedPenalty > 0 ? `<div class="breakdown-line" style="color:#fda4af;"><span>Rushed Penalty</span><strong>−${ev.rushedPenalty.toLocaleString()}</strong></div>` : ''}
      </div>
    </article>`;
  }).join('');

  return `<section>
    ${toolbar}
    <div class="track-pills">${pills}</div>
    <div class="card" style="padding:12px 14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
      <div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <strong style="font-size:17px;">R${tr.trackIdx + 1} ${sel}</strong>
          <span class="pill ${tr.streakBonus > 0 ? 'ok' : 'cyan'}">${tr.streakBonus > 0 ? `Streak ${tr.streakCount} (+${(tr.streakBonus * 100).toFixed(0)}%)` : (tr.wonTrack ? 'Win (0%)' : 'No Streak')}</span>
          ${tr.sweepBonus > 0 ? `<span class="pill ok">+${tr.sweepBonus.toLocaleString()} ${tr.sweepLabel || ''}</span>` : ''}
        </div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">Slot 1 = Ace (+10% additive). ${sel} Total: <strong class="mono" style="color:#34d399;">${Math.round(tr.trackTotal).toLocaleString()}</strong></div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button type="button" class="btn btn-secondary" style="min-height:38px;font-size:12px;" onclick="quickOrder('${sel}', 'rotate')">Rotate Ace</button>
        <button type="button" class="btn btn-secondary" style="min-height:38px;font-size:12px;" onclick="quickOrder('${sel}', 'strength')">Rank by Score</button>
      </div>
    </div>
    ${warns}
    <div class="slots-grid">${cards}</div>
  </section>`;
}

function renderPoolView() {
  const assigned = {};
  Config.TRACKS.forEach(t => (state.lineup[t] || []).forEach((id, i) => { assigned[id] = { track: t, slot: i }; }));

  const q = (state.searchQuery || '').trim().toLowerCase();
  const filtered = state.umas.filter(u => {
    if (state.filterStyle !== 'ALL' && u.style !== state.filterStyle) return false;
    if (state.poolFilterTrack === 'ASSIGNED' && !assigned[u.id]) return false;
    if (state.poolFilterTrack === 'BENCHED' && assigned[u.id]) return false;
    if (state.poolFilterTrack === 'EXCLUDED' && !u.excludedFromSolver) return false;
    if (Config.TRACKS.includes(state.poolFilterTrack) && !(u.eligible || []).includes(state.poolFilterTrack)) return false;
    if (q) {
      const hay = `${u.name} ${u.style} ${(u.eligible || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const scoreMap = new Map();
  filtered.forEach(u => {
    const ev = ScoringEngine.evaluateSingle(u, false, state.scoreMode, assigned[u.id]?.track || null);
    scoreMap.set(u.id, ev.baseScore - ev.rushedPenalty);
  });
  filtered.sort((a, b) => {
    if (state.poolSortBy === 'rating') return safeNum(b.rating) - safeNum(a.rating);
    if (state.poolSortBy === 'wit') return safeNum(b.wit) - safeNum(a.wit);
    if (state.poolSortBy === 'name') return a.name.localeCompare(b.name);
    return (scoreMap.get(b.id) || 0) - (scoreMap.get(a.id) || 0);
  });

  const visible = filtered.slice(0, state.poolVisibleLimit);
  const rem = filtered.length - visible.length;

  const body = !state.umas.length
    ? `<div class="empty-state">
        <h3 style="margin:0 0 8px;">Roster Is Empty</h3>
        <p style="font-size:13px;color:var(--text-muted);margin:0 0 14px;">Import your <span class="mono">trained_chara_data.json</span> or add trained Umas manually to get started.</p>
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" onclick="openJsonModal()">Import JSON</button>
          <button type="button" class="btn btn-accent" onclick="openUmaModal(null)">+ Add Uma</button>
        </div>
      </div>`
    : !visible.length
      ? `<div class="empty-state"><p style="margin:0;color:var(--text-muted);">No Umas match your current search/filter.</p></div>`
      : `<div class="pool-grid">${visible.map(u => {
        const loc = assigned[u.id];
        const safeId = esc(u.id);
        const net = Math.round(scoreMap.get(u.id) || 0);
        const off = loc ? ScoringEngine.offAptWarning(u, loc.track) : null;
        const effR = ScoringEngine.effectiveTeamRating(u, loc?.track || null);
        const p = clamp(Math.round(safeNum(u.finish, 1)), 1, 12);
        const sfx = p === 1 ? 'st' : p === 2 ? 'nd' : p === 3 ? 'rd' : 'th';
        return `<article class="card" style="margin-bottom:0;${u.excludedFromSolver ? 'opacity:0.65;border-style:dashed;' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
            <div style="min-width:0;flex:1;">
              <div style="font-size:15px;font-weight:900;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(u.name)}</div>
              <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">
                <span class="pill ${loc ? 'ok' : 'cyan'}">${loc ? `${loc.track}${loc.slot === 0 ? ' ACE' : ''}` : 'Bench'}</span>
                ${u.excludedFromSolver ? '<span class="pill danger">Excluded</span>' : ''}
                ${loc && isPinned(loc.track, loc.slot) ? '<span class="pill cyan">Locked</span>' : ''}
                ${off ? `<span class="pill danger">Off-Apt</span>` : ''}
                <span class="pill violet">${Config.STYLE_SHORT[u.style] || esc(u.style)}</span>
                <span class="pill warn">${p}${sfx}</span>
              </div>
              ${renderAptStrip(u, loc?.track || null)}
              ${renderSkillDrawer(u)}
            </div>
            <div style="text-align:right;flex-shrink:0;">
              <div class="mono" style="font-size:16px;font-weight:900;color:${loc ? '#6ee7b7' : '#fff'};">${net.toLocaleString()}</div>
              <div class="mono" style="font-size:11px;color:var(--text-muted);">Base Net</div>
              <div class="mono" style="font-size:11px;color:#fcd34d;">R:${safeNum(u.rating).toLocaleString()}</div>
              <div class="mono" style="font-size:10px;color:${effR.aptDelta >= 0 ? '#6ee7b7' : '#fda4af'};">Eff:${effR.effectiveRating.toLocaleString()}</div>
            </div>
          </div>
          <div class="chip-row" style="margin-top:8px;">
            <button type="button" class="chip-btn ${u.excludedFromSolver ? 'active' : ''}" data-action="toggle-exclude" data-uma-id="${safeId}">${u.excludedFromSolver ? 'Include in Solver' : 'Exclude'}</button>
            <button type="button" class="chip-btn" onclick="openUmaModal('${safeId}')">Edit</button>
            <button type="button" class="chip-btn" onclick="duplicateUma('${safeId}')">Clone</button>
            <button type="button" class="chip-btn" style="color:#fda4af;" onclick="deleteUma('${safeId}')">Delete</button>
          </div>
        </article>`;
      }).join('')}</div>`;

  return `<section>
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div>
          <h2 style="margin:0;font-size:17px;font-weight:900;">Trained Roster (${state.umas.length} Umas)</h2>
          <div style="font-size:12px;color:var(--text-muted);">Manage aptitude grades, skill inventories, exclusions, and JSON imports.</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" style="min-height:38px;font-size:12px;" onclick="openUmaModal(null)">+ Add Uma</button>
          <button type="button" class="btn btn-accent" style="min-height:38px;font-size:12px;" onclick="openJsonModal()">Import / Export</button>
          <button type="button" class="btn btn-secondary" style="min-height:38px;font-size:12px;" onclick="pruneDuplicates()">Prune Dupes</button>
          <button type="button" class="btn btn-danger ${clearRosterArmed ? 'armed' : ''}" style="min-height:38px;font-size:12px;" onclick="clearRoster()">${clearRosterArmed ? 'Confirm Clear?' : 'Clear Roster'}</button>
        </div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <input id="pool-search-input" type="text" class="input" style="flex:1;min-width:190px;" value="${esc(state.searchQuery)}"
          placeholder="Search name, style, or track..." oninput="handlePoolSearch(this.value)" />
        <select class="select" style="width:140px;" onchange="state.filterStyle=this.value; state.poolVisibleLimit=40; render();">
          <option value="ALL" ${state.filterStyle === 'ALL' ? 'selected' : ''}>All Styles</option>
          ${Config.STYLES.map(st => `<option value="${esc(st)}" ${state.filterStyle === st ? 'selected' : ''}>${Config.STYLE_SHORT[st]}</option>`).join('')}
        </select>
        <select class="select" style="width:145px;" onchange="state.poolSortBy=this.value; render();">
          <option value="score" ${state.poolSortBy === 'score' ? 'selected' : ''}>Sort: Base Net</option>
          <option value="rating" ${state.poolSortBy === 'rating' ? 'selected' : ''}>Sort: Rating</option>
          <option value="wit" ${state.poolSortBy === 'wit' ? 'selected' : ''}>Sort: Wit</option>
          <option value="name" ${state.poolSortBy === 'name' ? 'selected' : ''}>Sort: Name</option>
        </select>
      </div>

      <div class="filter-chips">
        ${[['ALL', 'All'], ['ASSIGNED', 'Active 15'], ['BENCHED', 'Bench'], ['EXCLUDED', 'Excluded'], ...Config.TRACKS.map(t => [t, t])].map(([v, l]) =>
          `<button type="button" class="chip-btn ${state.poolFilterTrack === v ? 'active' : ''}" onclick="state.poolFilterTrack='${v}'; state.poolVisibleLimit=40; render();">${l}</button>`
        ).join('')}
      </div>
    </div>
    ${body}
    ${rem > 0 ? `<div style="text-align:center;margin-top:12px;"><button type="button" class="btn btn-secondary" onclick="state.poolVisibleLimit+=40; render();">Load More (${rem} remaining)</button></div>` : ''}
  </section>`;
}

function renderOptimizeView(match) {
  const res = state.lastOptResult;
  const pins = countPinned();
  const excl = state.umas.filter(u => u.excludedFromSolver).length;
  const header = `
    <div class="card" style="background:linear-gradient(135deg, rgba(16,185,129,0.12), rgba(6,182,212,0.08));border-color:rgba(16,185,129,0.4);">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
        <div style="flex:1;min-width:240px;">
          <h2 style="margin:0 0 4px;font-size:18px;font-weight:900;">15-Uma Combinatorial Solver</h2>
          <p style="margin:0;font-size:13px;color:var(--text-muted);">Enforces 1 unique character per roster across 5 races, maximizes style diversity (+2,000/unique), promotes optimal Aces (+10%), and re-evaluates exact Opp Bonus &amp; Win Streak multipliers via branch-and-bound pruning.</p>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
            <span class="pill cyan">Mode: ${state.scoreMode === 'expected' ? 'Expected EV' : 'Max Ceiling'}</span>
            <span class="pill ${pins ? 'cyan' : 'ok'}">${pins} Slot${pins === 1 ? '' : 's'} Locked</span>
            ${excl ? `<span class="pill warn">${excl} Excluded</span>` : ''}
            ${pins ? `<button type="button" class="chip-btn" style="min-height:24px;font-size:10px;" onclick="unlockAllSlots()">Unlock All</button>` : ''}
          </div>
        </div>
        <button type="button" class="btn btn-primary" style="min-height:48px;padding:0 22px;font-size:14px;" onclick="executeAutoOptimize()">⚡ Run Auto-Optimize</button>
      </div>
    </div>`;

  if (!res) {
    return `<section>${header}
      <div class="card">
        <div style="font-size:13px;color:var(--text-muted);">Click <strong>Run Auto-Optimize</strong> to generate a side-by-side diff preview before applying changes to your active lineup. Current Score: <strong class="mono" style="color:#fff;">${match.grandTotal.toLocaleString()}</strong></div>
      </div>
    </section>`;
  }

  const dColor = res.delta > 0 ? '#34d399' : res.delta < 0 ? '#fb7185' : '#94a3b8';
  const rows = Config.TRACKS.map(t => {
    const b = res.before.tracks[t], a = res.after.tracks[t];
    const bIds = (state.lineup[t] || []), aIds = (res.proposedLineup[t] || []);
    const fmt = (ids, td, other) => ids.map((id, i) => {
      const u = umaById.get(id);
      const chg = other[i] !== id;
      return `<div class="${chg ? 'diff-changed' : ''}" style="padding:2px 4px;font-size:12px;">
        ${i === 0 ? '<strong style="color:#fbbf24;">[A]</strong> ' : ''}${isPinned(t, i) ? '<span style="color:#67e8f9;">[L]</span> ' : ''}${esc(u?.name || 'Empty')}
        <span style="color:var(--text-dim);font-size:11px;">(${u ? Config.STYLE_SHORT[u.style] : '—'})</span>
      </div>`;
    }).join('') || '<div style="font-size:12px;color:var(--text-dim);">Empty</div>';
    const tdDelta = Math.round(a.trackTotal - b.trackTotal);
    return `<div class="card" style="margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:6px;">
        <strong>${t}</strong>
        <div class="mono" style="font-size:12px;font-weight:800;">
          <span>${Math.round(b.trackTotal).toLocaleString()}</span> → <span style="color:#fff;">${Math.round(a.trackTotal).toLocaleString()}</span>
          <span style="color:${tdDelta > 0 ? '#34d399' : tdDelta < 0 ? '#fda4af' : 'var(--text-muted)'};">(${tdDelta >= 0 ? '+' : ''}${tdDelta.toLocaleString()})</span>
        </div>
      </div>
      <div class="grid-2" style="gap:10px;">
        <div style="background:var(--bg-input);border:1px solid var(--border);border-radius:10px;padding:7px;">
          <div style="font-size:10px;font-weight:800;color:var(--text-dim);margin-bottom:4px;">BEFORE</div>
          ${fmt(bIds, b, aIds)}
        </div>
        <div style="background:var(--bg-input);border:1px solid rgba(16,185,129,0.4);border-radius:10px;padding:7px;">
          <div style="font-size:10px;font-weight:800;color:#6ee7b7;margin-bottom:4px;">PROPOSED</div>
          ${fmt(aIds, a, bIds)}
        </div>
      </div>
    </div>`;
  }).join('');

  return `<section>${header}
    ${res.hitNodeCap ? `<div class="banner warn"><strong>Search budget cap reached (${res.nodes} nodes in ${res.solveMs}ms):</strong> Showing best lineup discovered. Pin key runners or exclude low-scoring builds for exhaustive search.</div>` : ''}
    <div class="card" style="border-color:${res.delta >= 0 ? 'rgba(16,185,129,0.55)' : 'rgba(244,63,94,0.5)'};">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <div>
          <div style="font-size:11px;font-weight:800;color:var(--text-muted);text-transform:uppercase;">Solver Result • ${res.nodes.toLocaleString()} nodes • ${res.solveMs}ms</div>
          <div class="mono" style="font-size:20px;font-weight:900;margin-top:2px;">
            ${res.before.grandTotal.toLocaleString()} → <span style="color:#fff;">${res.after.grandTotal.toLocaleString()}</span>
            <span style="color:${dColor};font-size:15px;">(${res.delta >= 0 ? '+' : ''}${res.delta.toLocaleString()})</span>
          </div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">Team Rating: ${res.before.nums.ownRating.toLocaleString()} → ${res.after.nums.ownRating.toLocaleString()} • Overlaps: ${res.before.overlapCount} → ${res.after.overlapCount}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary" onclick="discardOptimization()">Discard</button>
          <button type="button" class="btn btn-primary" onclick="applyOptimization()">Apply Lineup</button>
        </div>
      </div>
    </div>
    ${rows}
  </section>`;
}

function renderAdvisor(match) {
  const items = [];
  Config.TRACKS.forEach(t => {
    const td = match.tracks[t];
    if (td.dupStyles.length) {
      items.push({ cls: 'warn', title: `Style Overlap on ${t}`, body: `Duplicate ${td.dupStyles.join(', ')} drops ~${Math.round(2000 * (1 + match.nums.oppBonus + match.nums.supportBonus)).toLocaleString()} pts after multipliers.` });
    }
    if (td.hasDupFinish) {
      items.push({ cls: 'warn', title: `Duplicate Finish Rank on ${t}`, body: 'Two or more Umas share the same finish rank. Use Normalize Finishes for realistic projections.' });
    }
    const active = td.slots.filter(s => s.uma);
    if (active.length >= 2) {
      const best = [...active].sort((a, b) => (b.ev.baseScore - b.ev.rushedPenalty) - (a.ev.baseScore - a.ev.rushedPenalty))[0];
      if (best && !best.isAce) {
        const gain = Math.round(((best.ev.baseScore - td.slots[0].ev.baseScore) * 0.10));
        if (gain > 50) items.push({ cls: 'roi', title: `Ace Promotion on ${t}`, body: `Move ${esc(best.uma.name)} into Slot 1 (Ace) for ~+${gain.toLocaleString()} pts from the 10% Ace multiplier.` });
      }
    }
    active.forEach(s => {
      const off = ScoringEngine.offAptWarning(s.uma, t);
      if (off) items.push({ cls: 'warn', title: `Off-Aptitude: ${esc(s.uma.name)} (${t})`, body: `${esc(off)}. Team rating & race score penalized.` });
    });
  });

  const avgMult = 1 + match.nums.oppBonus + match.nums.supportBonus + 0.03;
  const gEv = Math.round(1200 * 0.92 * avgMult);
  const wEv = Math.round(500 * 0.92 * avgMult);
  items.push({ cls: 'roi', title: 'Skill Value Benchmarks (Current Multipliers)', body: `1 Gold skill ≈ <strong class="mono">+${gEv.toLocaleString()}</strong> pts • 1 White skill ≈ <strong class="mono">+${wEv.toLocaleString()}</strong> pts (at ~92% Wit proc).` });

  const delta = match.grandTotal - match.nums.retentionTarget;
  if (delta >= 0) items.push({ cls: 'ok', title: 'Retention Target Cleared', body: `Projected lineup exceeds your target by <strong class="mono">+${delta.toLocaleString()}</strong> pts.` });
  else items.push({ cls: 'warn', title: 'Retention Target Gap', body: `Currently <strong class="mono">${Math.abs(delta).toLocaleString()}</strong> pts short. Prioritize higher Opp rating brackets or more Gold skill procs.` });

  return items.map(it => `<div class="advisor-item ${it.cls}"><strong style="display:block;margin-bottom:2px;">${it.title}</strong><span style="color:var(--text-muted);">${it.body}</span></div>`).join('');
}

function buildSpOutput(match) {
  const gC = Math.max(1, safeNum(state.spTool.goldCostRaw, 340));
  const w1C = Math.max(1, safeNum(state.spTool.white1CostRaw, 140));
  const w2C = Math.max(1, safeNum(state.spTool.white2CostRaw, 160));
  const mult = 1 + match.nums.oppBonus + match.nums.supportBonus + 0.03;
  const gPts = Math.round(1200 * 0.925 * mult);
  const wPts = Math.round(1000 * 0.925 * mult);
  const gEff = gPts / gC, wEff = wPts / (w1C + w2C);
  const winG = gEff >= wEff;
  return `<div class="breakdown-box mono">
    <div class="breakdown-line"><span>1 Gold (+${gPts.toLocaleString()} / ${gC} SP)</span><strong style="color:${winG ? '#34d399' : '#fff'};">${gEff.toFixed(2)} pts/SP</strong></div>
    <div class="breakdown-line"><span>2 White (+${wPts.toLocaleString()} / ${w1C + w2C} SP)</span><strong style="color:${!winG ? '#34d399' : '#fff'};">${wEff.toFixed(2)} pts/SP</strong></div>
    <div class="breakdown-line" style="border-top:1px solid var(--border);margin-top:4px;padding-top:5px;">
      <span>Optimal Spend</span><strong style="color:#6ee7b7;">${winG ? 'Take Gold Upgrade' : 'Take 2 White Skills'} (+${Math.abs(gEff - wEff).toFixed(2)}/SP)</strong>
    </div>
  </div>`;
}

function buildWhatIfOutput(match) {
  const ownD = safeNum(state.whatIf.ownRatingDelta, 0);
  const oppD = safeNum(state.whatIf.oppRatingDelta, 0);
  const simOwn = Math.max(0, match.nums.ownRating + ownD);
  const simOpp = Math.max(0, match.nums.oppRating + oppD);
  const simBonus = ScoringEngine.oppBonus(simOwn, simOpp);
  const baseSum = match.components.placement + match.components.skills + match.components.posStartTime + (match.wins >= 3 ? 10000 : 0);
  const estDelta = Math.round((simBonus - match.nums.oppBonus) * baseSum);
  const newTotal = match.grandTotal + estDelta;
  return `<div class="breakdown-box mono">
    <div class="breakdown-line"><span>Simulated Own / Opp</span><strong>${simOwn.toLocaleString()} / ${simOpp.toLocaleString()}</strong></div>
    <div class="breakdown-line"><span>Opp Bonus Shift</span><strong style="color:var(--gold-light);">${(match.nums.oppBonus * 100).toFixed(1)}% → ${(simBonus * 100).toFixed(1)}%</strong></div>
    <div class="breakdown-line"><span>Projected Total</span><strong style="color:${estDelta >= 0 ? '#34d399' : '#fb7185'};">${newTotal.toLocaleString()} (${estDelta >= 0 ? '+' : ''}${estDelta.toLocaleString()})</strong></div>
  </div>`;
}

function renderToolsView(match) {
  return `<section>
    <div class="analytics-grid">
      <div class="card">
        <h3 style="margin:0 0 8px;font-size:15px;font-weight:900;">Score Breakdown by Track</h3>
        ${Charts.trackStackedBar(match)}
      </div>
      <div class="card">
        <h3 style="margin:0 0 8px;font-size:15px;font-weight:900;">Total Score Composition</h3>
        ${Charts.compositionDonut(match.components)}
      </div>
    </div>

    <div class="analytics-grid">
      <div class="card">
        <h3 style="margin:0 0 6px;font-size:15px;font-weight:900;">Opponent Rating Bonus Curve (Est.)</h3>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px;">Estimated curve (<span class="mono">Opp / max(10k, Own + 200k − Opp)</span>) — Cygames' exact server curve is unpublished. Use <strong>Ovr %</strong> in the header for exact observed values.</div>
        ${Charts.oppBonusCurve(match.nums.ownRating, match.nums.oppRating)}
        <div class="grid-2" style="margin-top:10px;">
          <div>
            <label class="field-label"><span>Own Rating Shift</span><span id="wi-own-lbl" class="mono">${state.whatIf.ownRatingDelta >= 0 ? '+' : ''}${state.whatIf.ownRatingDelta.toLocaleString()}</span></label>
            <input type="range" min="-50000" max="50000" step="2500" value="${state.whatIf.ownRatingDelta}" oninput="updateWhatIf('own', this.value)" />
          </div>
          <div>
            <label class="field-label"><span>Opp Rating Shift</span><span id="wi-opp-lbl" class="mono">${state.whatIf.oppRatingDelta >= 0 ? '+' : ''}${state.whatIf.oppRatingDelta.toLocaleString()}</span></label>
            <input type="range" min="-50000" max="50000" step="2500" value="${state.whatIf.oppRatingDelta}" oninput="updateWhatIf('opp', this.value)" />
          </div>
        </div>
        <div id="whatif-output">${buildWhatIfOutput(match)}</div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 8px;font-size:15px;font-weight:900;">SP Activation Efficiency</h3>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">Compares 1 Gold (1,200 base) vs 2 White (1,000 base) at 1,200 Wit (92.5% proc) using your live multipliers.</div>
        <div class="grid-3">
          <div><label class="field-label">Gold SP</label><input type="number" min="1" max="1000" class="input mono" value="${esc(state.spTool.goldCostRaw)}" oninput="updateSpField('goldCostRaw', this.value)" /></div>
          <div><label class="field-label">White 1 SP</label><input type="number" min="1" max="1000" class="input mono" value="${esc(state.spTool.white1CostRaw)}" oninput="updateSpField('white1CostRaw', this.value)" /></div>
          <div><label class="field-label">White 2 SP</label><input type="number" min="1" max="1000" class="input mono" value="${esc(state.spTool.white2CostRaw)}" oninput="updateSpField('white2CostRaw', this.value)" /></div>
        </div>
        <div id="sp-output">${buildSpOutput(match)}</div>
      </div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:6px;">
        <h3 style="margin:0;font-size:15px;font-weight:900;">Actionable Team Trials Advisor</h3>
        <button type="button" class="chip-btn" onclick="openJsonModal()">Backup / Restore JSON</button>
      </div>
      ${renderAdvisor(match)}
    </div>
  </section>`;
}

function render() {
  const match = ScoringEngine.evaluateMatch(state.lineup, state.scoreMode, umaById, null, state.oppRatingRaw, state.supportBonusRaw, state.retentionTargetRaw, state.oppBonusOverrideRaw);
  renderHeader(match);
  ['tracks', 'pool', 'optimize', 'tools'].forEach(tab => {
    document.getElementById(`dnav-${tab}`)?.classList.toggle('active', state.activeTab === tab);
    document.getElementById(`mnav-${tab}`)?.classList.toggle('active', state.activeTab === tab);
  });
  const host = document.getElementById('app-view');
  if (state.activeTab === 'tracks') host.innerHTML = renderTracksView(match);
  else if (state.activeTab === 'pool') host.innerHTML = renderPoolView();
  else if (state.activeTab === 'optimize') host.innerHTML = renderOptimizeView(match);
  else host.innerHTML = renderToolsView(match);
}

function syncHeaderInputs() {
  document.getElementById('hdr-opp-rating').value = state.oppRatingRaw;
  const ovrEl = document.getElementById('hdr-opp-ovr');
  if (ovrEl) ovrEl.value = state.oppBonusOverrideRaw || '';
  document.getElementById('hdr-support-bonus').value = state.supportBonusRaw;
  document.getElementById('hdr-retention-input').value = state.retentionTargetRaw;
}

function setTab(tab) { state.activeTab = tab; commit({ invalidate: false, persistRoster: false }); window.scrollTo({ top: 0, behavior: 'auto' }); }
function toggleTelemetryDrawer() {
  state.telemetryOpen = !state.telemetryOpen;
  document.getElementById('telemetry-drawer').classList.toggle('open', state.telemetryOpen);
}
function selectTrack(t) { state.selectedTrack = t; commit({ invalidate: false, persistRoster: false }); }
function setLineupViewMode(m) { state.lineupViewMode = m; commit({ invalidate: false, persistRoster: false }); }
function setScoreMode(m) { state.scoreMode = m; commit({ invalidate: true }); }
function togglePresetsBar() { state.showPresetsBar = !state.showPresetsBar; commit({ invalidate: false, persistRoster: false }); }

function updateOpponentRating(v) { state.oppRatingRaw = v; commit({ invalidate: true }); }
function updateOppBonusOverride(v) {
  state.oppBonusOverrideRaw = v;
  const ovrEl = document.getElementById('hdr-opp-ovr');
  if (ovrEl && ovrEl.value !== String(v ?? '')) ovrEl.value = v ?? '';
  commit({ invalidate: true });
}
function updateSupportBonus(v) { state.supportBonusRaw = v; commit({ invalidate: true }); }
function updateRetentionTarget(v) { state.retentionTargetRaw = v; commit({ invalidate: false }); }
function setRetentionPreset(val) { state.retentionTargetRaw = String(val); syncHeaderInputs(); commit({ invalidate: false }); }
function applyOppOffset(offset) {
  const nums = ScoringEngine.getNumbers(state.lineup, umaById, null, state.oppRatingRaw, state.supportBonusRaw, state.retentionTargetRaw, state.oppBonusOverrideRaw);
  state.oppRatingRaw = String(Math.max(0, Math.round((nums.ownRating + offset) / 500) * 500));
  state.oppBonusOverrideRaw = '';
  syncHeaderInputs();
  commit({ invalidate: true });
}

function updateSpField(field, val) {
  state.spTool[field] = val;
  schedulePersist(false);
  const match = ScoringEngine.evaluateMatch(state.lineup, state.scoreMode, umaById, null, state.oppRatingRaw, state.supportBonusRaw, state.retentionTargetRaw, state.oppBonusOverrideRaw);
  const out = document.getElementById('sp-output');
  if (out) out.innerHTML = buildSpOutput(match);
}

function updateWhatIf(which, val) {
  const n = safeNum(val, 0);
  if (which === 'own') { state.whatIf.ownRatingDelta = n; document.getElementById('wi-own-lbl').textContent = `${n >= 0 ? '+' : ''}${n.toLocaleString()}`; }
  else { state.whatIf.oppRatingDelta = n; document.getElementById('wi-opp-lbl').textContent = `${n >= 0 ? '+' : ''}${n.toLocaleString()}`; }
  const match = ScoringEngine.evaluateMatch(state.lineup, state.scoreMode, umaById, null, state.oppRatingRaw, state.supportBonusRaw, state.retentionTargetRaw, state.oppBonusOverrideRaw);
  const out = document.getElementById('whatif-output');
  if (out) out.innerHTML = buildWhatIfOutput(match);
}

function renamePreset(idx, name) {
  if (!state.presets[idx]) return;
  state.presets[idx].name = String(name || '').trim() || `Preset ${idx + 1}`;
  schedulePersist(true);
}
function savePreset(idx) {
  if (!state.presets[idx]) return;
  const runnerFinishes = {};
  Config.TRACKS.forEach(t => (state.lineup[t] || []).forEach(id => {
    const u = umaById.get(id);
    if (u) runnerFinishes[id] = { finish: clamp(Math.round(safeNum(u.finish, 6)), 1, 12), winMargin: safeNum(u.winMargin, 0), style: u.style };
  }));
  state.presets[idx].snapshot = { lineup: JSON.parse(JSON.stringify(state.lineup)), runnerFinishes, savedAt: Date.now() };
  commit({ invalidate: false, immediate: true });
  showToast(`Saved "${state.presets[idx].name}".`);
}
function loadPreset(idx) {
  const p = state.presets[idx];
  if (!p?.snapshot) return;
  snapshotForUndo();
  state.lineup = sanitizeLineup(p.snapshot.lineup);
  if (p.snapshot.runnerFinishes) {
    Object.entries(p.snapshot.runnerFinishes).forEach(([id, ov]) => {
      const u = umaById.get(id);
      if (u && ov) { u.finish = clamp(Math.round(safeNum(ov.finish, u.finish)), 1, 12); u.winMargin = safeNum(ov.winMargin, u.winMargin); if (Config.STYLES.includes(ov.style)) u.style = ov.style; }
    });
  }
  state.pinnedSlots = createEmptyPinned();
  commit({ san: true, immediate: true });
  showToast(`Loaded "${p.name}".`, true);
}

function togglePin(track, slotIdx) {
  const id = state.lineup?.[track]?.[slotIdx];
  if (!id) return;
  state.pinnedSlots[track][slotIdx] = state.pinnedSlots[track][slotIdx] === id ? null : id;
  commit({ invalidate: true, immediate: true });
  showToast(state.pinnedSlots[track][slotIdx] ? `Locked ${umaById.get(id)?.name || 'Uma'} on ${track}.` : `Unlocked slot on ${track}.`);
}
function unlockAllSlots() { state.pinnedSlots = createEmptyPinned(); commit({ invalidate: true, immediate: true }); showToast('All locks cleared.'); }

function promoteAce(track, slotIdx) {
  const arr = [...(state.lineup[track] || [])];
  if (slotIdx <= 0 || !arr[slotIdx]) return;
  snapshotForUndo();
  const [m] = arr.splice(slotIdx, 1);
  arr.unshift(m);
  state.lineup[track] = arr;
  state.pinnedSlots[track] = [null, null, null];
  commit({ san: true, immediate: true });
  showToast(`${umaById.get(m)?.name || 'Uma'} promoted to Ace.`, true);
}

function unassignSlot(track, slotIdx) {
  const arr = [...(state.lineup[track] || [])];
  if (!arr[slotIdx]) return;
  snapshotForUndo();
  const rem = umaById.get(arr[slotIdx]);
  arr.splice(slotIdx, 1);
  state.lineup[track] = arr;
  state.pinnedSlots[track] = [null, null, null];
  commit({ san: true, immediate: true });
  showToast(`Removed ${rem?.name || 'Uma'} from ${track}.`, true);
}

function quickOrder(track, mode) {
  const arr = [...(state.lineup[track] || [])].filter(id => umaById.has(id));
  if (arr.length < 2) return;
  snapshotForUndo();
  if (mode === 'rotate') arr.push(arr.shift());
  else arr.sort((a, b) => {
    const ea = ScoringEngine.evaluateSingle(umaById.get(a), false, state.scoreMode, track);
    const eb = ScoringEngine.evaluateSingle(umaById.get(b), false, state.scoreMode, track);
    return (eb.baseScore - eb.rushedPenalty) - (ea.baseScore - ea.rushedPenalty);
  });
  state.lineup[track] = arr;
  state.pinnedSlots[track] = [null, null, null];
  commit({ san: true, immediate: true });
  showToast(mode === 'rotate' ? `Rotated ${track} Ace.` : `Sorted ${track} by net score.`, true);
}

function normalizeFinishes() {
  snapshotForUndo();
  Config.TRACKS.forEach(t => {
    const arr = (state.lineup[t] || []).map(id => umaById.get(id)).filter(Boolean);
    arr.sort((a, b) => safeNum(a.finish, 6) - safeNum(b.finish, 6) || safeNum(b.rating) - safeNum(a.rating));
    arr.forEach((u, i) => {
      u.finish = i + 1;
      u.winMargin = i === 0 ? (safeNum(u.winMargin) > 0 ? u.winMargin : 1400) : 0;
    });
  });
  commit({ immediate: true });
  showToast('Finishes normalized to unique 1st/2nd/3rd per track.', true);
}

function clearLineup() {
  if (!clearLineupArmed) {
    clearLineupArmed = true;
    if (clearLineupTimer) clearTimeout(clearLineupTimer);
    clearLineupTimer = setTimeout(() => { clearLineupArmed = false; render(); }, 4500);
    render();
    return;
  }
  clearLineupArmed = false;
  if (clearLineupTimer) { clearTimeout(clearLineupTimer); clearLineupTimer = null; }
  snapshotForUndo();
  state.lineup = { Sprint: [], Mile: [], Medium: [], Long: [], Dirt: [] };
  state.pinnedSlots = createEmptyPinned();
  commit({ immediate: true });
  showToast('Active 15 cleared.', true);
}

function pruneDuplicates() {
  const active = new Set(Config.TRACKS.flatMap(t => state.lineup[t] || []));
  const groups = new Map();
  state.umas.forEach(u => {
    const k = `${getCharaKey(u)}|${u.style}`;
    (groups.get(k) || groups.set(k, []).get(k)).push(u);
  });
  const keep = new Set(active);
  state.umas.forEach(u => { if (u.excludedFromSolver) keep.add(u.id); });
  groups.forEach(list => {
    [...list]
      .sort((a, b) => ScoringEngine.evaluateSingle(b, false, state.scoreMode).baseScore - ScoringEngine.evaluateSingle(a, false, state.scoreMode).baseScore)
      .slice(0, 2)
      .forEach(u => keep.add(u.id));
  });
  const diff = state.umas.length - keep.size;
  if (diff <= 0) return showToast('No redundant runs found.');
  snapshotForUndo();
  state.umas = state.umas.filter(u => keep.has(u.id));
  commit({ reindex: true, san: true, immediate: true });
  showToast(`Pruned ${diff} redundant run(s).`, true);
}

function clearRoster() {
  if (!clearRosterArmed) {
    clearRosterArmed = true;
    if (clearRosterTimer) clearTimeout(clearRosterTimer);
    clearRosterTimer = setTimeout(() => { clearRosterArmed = false; render(); }, 4500);
    render();
    return;
  }
  clearRosterArmed = false;
  if (clearRosterTimer) { clearTimeout(clearRosterTimer); clearRosterTimer = null; }
  snapshotForUndo();
  state.umas = [];
  state.lineup = { Sprint: [], Mile: [], Medium: [], Long: [], Dirt: [] };
  state.pinnedSlots = createEmptyPinned();
  commit({ reindex: true, immediate: true });
  showToast('Roster cleared.', true);
}

function handlePoolSearch(v) {
  state.searchQuery = v;
  state.poolVisibleLimit = 40;
  const el = document.getElementById('pool-search-input');
  const pos = el ? el.selectionStart : v.length;
  render();
  const next = document.getElementById('pool-search-input');
  if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch (_) {} }
}

function openModal(id) {
  document.getElementById(id)?.classList.add('open');
  document.body.style.overflow = 'hidden';
}
function closeModal(id) {
  document.getElementById(id)?.classList.remove('open');
  if (!['swap-modal', 'uma-modal', 'json-modal'].some(m => document.getElementById(m)?.classList.contains('open'))) {
    document.body.style.overflow = '';
  }
}

function openSwapModal(track, slotIdx) {
  swapTarget = { track, slotIdx };
  state.swapSearchQuery = '';
  state.swapEligibleOnly = false;
  document.getElementById('swap-modal-title').textContent = `Assign ${track} — ${slotIdx === 0 ? 'Ace' : `Slot ${slotIdx + 1}`}`;
  document.getElementById('swap-search-input').value = '';
  document.getElementById('swap-elig-toggle').classList.remove('active');
  renderSwapList();
  openModal('swap-modal');
}

function handleSwapSearch(v) { state.swapSearchQuery = v; renderSwapList(); }
function toggleSwapEligibleOnly() {
  state.swapEligibleOnly = !state.swapEligibleOnly;
  document.getElementById('swap-elig-toggle').classList.toggle('active', state.swapEligibleOnly);
  renderSwapList();
}

function renderSwapList() {
  if (!swapTarget) return;
  const { track, slotIdx } = swapTarget;
  const curId = state.lineup[track]?.[slotIdx] || null;
  const baseTrack = ScoringEngine.evaluateMatch(state.lineup, state.scoreMode, umaById, null, state.oppRatingRaw, state.supportBonusRaw, state.retentionTargetRaw, state.oppBonusOverrideRaw).tracks[track].trackTotal;
  const assigned = {};
  Config.TRACKS.forEach(t => (state.lineup[t] || []).forEach((id, i) => { assigned[id] = { track: t, slot: i }; }));
  const q = (state.swapSearchQuery || '').trim().toLowerCase();

  const items = state.umas
    .filter(u => {
      if (state.swapEligibleOnly && !(u.eligible || []).includes(track)) return false;
      if (q && !`${u.name} ${u.style}`.toLowerCase().includes(q)) return false;
      return true;
    })
    .map(u => {
      const simLineup = JSON.parse(JSON.stringify(state.lineup));
      const loc = assigned[u.id];
      if (loc && loc.track === track) {
        if (curId) simLineup[track][loc.slot] = curId; else simLineup[track].splice(loc.slot, 1);
      } else if (loc) {
        if (curId) simLineup[loc.track][loc.slot] = curId; else simLineup[loc.track].splice(loc.slot, 1);
      }
      simLineup[track][slotIdx] = u.id;
      const simTrack = ScoringEngine.evaluateMatch(sanitizeLineup(simLineup), state.scoreMode, umaById, null, state.oppRatingRaw, state.supportBonusRaw, state.retentionTargetRaw, state.oppBonusOverrideRaw).tracks[track].trackTotal;
      return { u, loc, delta: Math.round(simTrack - baseTrack) };
    })
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 60);

  const host = document.getElementById('swap-modal-list');
  host.innerHTML = items.length ? items.map(({ u, loc, delta }) => {
    const isCur = u.id === curId;
    const off = ScoringEngine.offAptWarning(u, track);
    return `<button type="button" class="matrix-row" style="width:100%;text-align:left;cursor:pointer;${isCur ? 'border-color:var(--emerald);' : ''}" onclick="confirmSwap('${esc(u.id)}')">
      <div style="min-width:0;flex:1;">
        <div style="font-size:14px;font-weight:800;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(u.name)}</div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:3px;">
          <span class="pill violet">${Config.STYLE_SHORT[u.style]}</span>
          <span class="pill ${isCur ? 'ok' : loc ? 'warn' : 'cyan'}">${isCur ? 'Current' : loc ? `In ${loc.track}` : 'Bench'}</span>
          ${off ? `<span class="pill danger">${esc(off)}</span>` : ''}
        </div>
      </div>
      <div class="mono" style="text-align:right;flex-shrink:0;">
        <div style="font-size:14px;font-weight:900;color:${delta > 0 ? '#34d399' : delta < 0 ? '#fda4af' : 'var(--text-muted)'};">${delta === 0 ? '±0' : `${delta > 0 ? '+' : ''}${delta.toLocaleString()}`}</div>
        <div style="font-size:10px;color:var(--text-dim);">R:${safeNum(u.rating).toLocaleString()}</div>
      </div>
    </button>`;
  }).join('') : `<div style="text-align:center;color:var(--text-muted);padding:18px;">No matching Umas found.</div>`;
}

function confirmSwap(newId) {
  if (!swapTarget || !umaById.has(newId)) return;
  const { track, slotIdx } = swapTarget;
  snapshotForUndo();
  const oldId = state.lineup[track]?.[slotIdx] || null;
  let otherT = null, otherI = -1;
  Config.TRACKS.forEach(t => { const i = (state.lineup[t] || []).indexOf(newId); if (i !== -1) { otherT = t; otherI = i; } });
  if (otherT !== null && otherI !== -1) {
    if (oldId) state.lineup[otherT][otherI] = oldId;
    else state.lineup[otherT].splice(otherI, 1);
  }
  const next = [...(state.lineup[track] || [])];
  next[slotIdx] = newId;
  state.lineup[track] = next.filter(Boolean);
  state.pinnedSlots[track][slotIdx] = null;
  if (otherT) state.pinnedSlots[otherT][otherI] = null;
  closeModal('swap-modal');
  commit({ san: true, immediate: true });
  showToast(`Assigned ${umaById.get(newId).name} to ${track}.`, true);
}

function populateFormSelects() {
  const aptOpts = [8, 7, 6, 5, 4, 3, 2, 1].map(n => `<option value="${n}">${Config.APT_LABELS[n]}</option>`).join('');
  ['turf', 'dirt', 'sprint', 'mile', 'medium', 'long', 'front', 'pace', 'late', 'end'].forEach(k => {
    const el = document.getElementById(`f-apt-${k}`);
    if (el) el.innerHTML = aptOpts;
  });
  const wm = document.getElementById('f-win-margin');
  if (wm) wm.innerHTML = Config.WIN_MARGINS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
}

function openUmaModal(id) {
  const u = id ? umaById.get(id) : null;
  document.getElementById('uma-modal-title').textContent = u ? `Edit: ${u.name}` : 'Add Trained Uma';
  document.getElementById('f-id').value = u?.id || '';
  document.getElementById('f-name').value = u?.name || '';
  document.getElementById('f-rating').value = safeNum(u?.rating, 20500);
  document.getElementById('f-style').value = u?.style || 'Pace Chaser';
  document.querySelectorAll('.f-dist').forEach(cb => { cb.checked = u ? (u.eligible || []).includes(cb.value) : cb.value === 'Medium'; });
  document.getElementById('f-rarity').value = safeNum(u?.rarity, 3) >= 3 ? '3' : '2';
  document.getElementById('f-unique').value = clamp(Math.round(safeNum(u?.uniqueLvl, 5)), 1, 10);
  document.getElementById('f-wit').value = safeNum(u?.wit, 1250);
  document.getElementById('f-gold').value = safeNum(u?.gold, 6);
  document.getElementById('f-white').value = safeNum(u?.white, 10);
  document.getElementById('f-green').value = safeNum(u?.green, 3);
  const norm = u ? ScoringEngine.normalizeAptStats(u) : { stats: { speed: 1250, stamina: 950, power: 1150, guts: 900 }, aptitudes: { turf: 7, dirt: 1, Sprint: 5, Mile: 7, Medium: 7, Long: 5, 'Front Runner': 5, 'Pace Chaser': 7, 'Late Surger': 6, 'End Closer': 4 } };
  document.getElementById('f-stat-spd').value = norm.stats.speed;
  document.getElementById('f-stat-sta').value = norm.stats.stamina;
  document.getElementById('f-stat-pwr').value = norm.stats.power;
  document.getElementById('f-stat-gut').value = norm.stats.guts;
  document.getElementById('f-apt-turf').value = norm.aptitudes.turf;
  document.getElementById('f-apt-dirt').value = norm.aptitudes.dirt;
  document.getElementById('f-apt-sprint').value = norm.aptitudes.Sprint;
  document.getElementById('f-apt-mile').value = norm.aptitudes.Mile;
  document.getElementById('f-apt-medium').value = norm.aptitudes.Medium;
  document.getElementById('f-apt-long').value = norm.aptitudes.Long;
  document.getElementById('f-apt-front').value = norm.aptitudes['Front Runner'];
  document.getElementById('f-apt-pace').value = norm.aptitudes['Pace Chaser'];
  document.getElementById('f-apt-late').value = norm.aptitudes['Late Surger'];
  document.getElementById('f-apt-end').value = norm.aptitudes['End Closer'];
  document.getElementById('f-finish').value = clamp(Math.round(safeNum(u?.finish, 2)), 1, 12);
  document.getElementById('f-win-margin').value = safeNum(u?.winMargin, 0);
  document.getElementById('f-time').value = safeNum(u?.timeBonus, 1200);
  document.getElementById('f-start-skill').value = u ? normStartSkill(u) : 'conc';
  document.getElementById('f-rushed').checked = Boolean(u?.rushed);
  document.getElementById('f-rushed-sec').value = safeNum(u?.rushedSec, 3);
  openModal('uma-modal');
}

function handleSaveUma(e) {
  e.preventDefault();
  const id = document.getElementById('f-id').value;
  const elig = Array.from(document.querySelectorAll('.f-dist:checked')).map(cb => cb.value);
  const wit = clamp(Math.round(safeNum(document.getElementById('f-wit').value, 1200)), 1, 2000);
  const st = document.getElementById('f-start-skill').value;
  const prev = id ? umaById.get(id) : null;
  const payload = {
    id: id || `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    charaBaseId: prev?.charaBaseId || null,
    trainedCharaId: prev?.trainedCharaId || null,
    decodedSkills: prev?.decodedSkills || null,
    excludedFromSolver: Boolean(prev?.excludedFromSolver),
    name: document.getElementById('f-name').value.trim() || 'Trained Uma',
    rating: clamp(Math.round(safeNum(document.getElementById('f-rating').value, 0)), 0, 50000),
    eligible: elig.length ? elig : ['Medium'],
    style: document.getElementById('f-style').value,
    rarity: safeNum(document.getElementById('f-rarity').value, 3) >= 3 ? 3 : 2,
    uniqueLvl: clamp(Math.round(safeNum(document.getElementById('f-unique').value, 5)), 1, 10),
    wit,
    gold: clamp(Math.round(safeNum(document.getElementById('f-gold').value, 0)), 0, 25),
    white: clamp(Math.round(safeNum(document.getElementById('f-white').value, 0)), 0, 35),
    green: clamp(Math.round(safeNum(document.getElementById('f-green').value, 0)), 0, 15),
    stats: {
      speed: clamp(Math.round(safeNum(document.getElementById('f-stat-spd').value, 1200)), 1, 2000),
      stamina: clamp(Math.round(safeNum(document.getElementById('f-stat-sta').value, 950)), 1, 2000),
      power: clamp(Math.round(safeNum(document.getElementById('f-stat-pwr').value, 1150)), 1, 2000),
      guts: clamp(Math.round(safeNum(document.getElementById('f-stat-gut').value, 900)), 1, 2000),
      wit
    },
    aptitudes: {
      turf: safeNum(document.getElementById('f-apt-turf').value, 7),
      dirt: safeNum(document.getElementById('f-apt-dirt').value, 1),
      Sprint: safeNum(document.getElementById('f-apt-sprint').value, 5),
      Mile: safeNum(document.getElementById('f-apt-mile').value, 7),
      Medium: safeNum(document.getElementById('f-apt-medium').value, 7),
      Long: safeNum(document.getElementById('f-apt-long').value, 5),
      'Front Runner': safeNum(document.getElementById('f-apt-front').value, 5),
      'Pace Chaser': safeNum(document.getElementById('f-apt-pace').value, 7),
      'Late Surger': safeNum(document.getElementById('f-apt-late').value, 6),
      'End Closer': safeNum(document.getElementById('f-apt-end').value, 4)
    },
    finish: clamp(Math.round(safeNum(document.getElementById('f-finish').value, 2)), 1, 12),
    winMargin: safeNum(document.getElementById('f-win-margin').value, 0),
    timeBonus: clamp(safeNum(document.getElementById('f-time').value, 0), 0, 2000),
    startSkill: st, conc: st !== 'none',
    rushed: document.getElementById('f-rushed').checked,
    rushedSec: clamp(safeNum(document.getElementById('f-rushed-sec').value, 0), 0, 30)
  };
  const idx = state.umas.findIndex(x => x.id === payload.id);
  if (idx !== -1) state.umas[idx] = payload; else state.umas.unshift(payload);
  closeModal('uma-modal');
  commit({ reindex: true, immediate: true });
  showToast(`${idx !== -1 ? 'Updated' : 'Added'} ${payload.name}.`);
}

function duplicateUma(id) {
  const u = umaById.get(id);
  if (!u) return;
  const copy = JSON.parse(JSON.stringify(u));
  copy.id = `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  copy.trainedCharaId = null;
  copy.name = `${u.name} (Copy)`;
  state.umas.unshift(copy);
  commit({ reindex: true, immediate: true });
  showToast(`Cloned ${u.name}.`);
}

function deleteUma(id) {
  const u = umaById.get(id);
  if (!u) return;
  snapshotForUndo();
  state.umas = state.umas.filter(x => x.id !== id);
  commit({ reindex: true, san: true, immediate: true });
  showToast(`Deleted ${u.name}.`, true);
}

function executeAutoOptimize() {
  const res = runSolver({ mode: state.scoreMode, umas: state.umas, lineup: state.lineup, pinnedSlots: state.pinnedSlots, byId: umaById, oppRatingRaw: state.oppRatingRaw, supportBonusRaw: state.supportBonusRaw, retentionTargetRaw: state.retentionTargetRaw, oppBonusOverrideRaw: state.oppBonusOverrideRaw });
  if (!res) { showToast('Need at least 2 active Umas to run the optimizer.'); return; }
  state.lastOptResult = res;
  render();
  showToast(`Solved in ${res.solveMs}ms (${res.delta >= 0 ? '+' : ''}${res.delta.toLocaleString()} pts).`);
}
function applyOptimization() {
  if (!state.lastOptResult) return;
  snapshotForUndo();
  state.lineup = sanitizeLineup(state.lastOptResult.proposedLineup);
  const d = state.lastOptResult.delta;
  state.lastOptResult = null;
  state.activeTab = 'tracks';
  commit({ san: true, immediate: true });
  showToast(`Applied optimized lineup (${d >= 0 ? '+' : ''}${d.toLocaleString()} pts).`, true);
}
function discardOptimization() { state.lastOptResult = null; render(); }

function buildBackupPayload() {
  return JSON.stringify({
    schemaVersion: Config.SCHEMA_VERSION,
    oppRatingRaw: state.oppRatingRaw,
    oppBonusOverrideRaw: state.oppBonusOverrideRaw,
    supportBonusRaw: state.supportBonusRaw,
    retentionTargetRaw: state.retentionTargetRaw,
    presets: state.presets,
    lineup: state.lineup,
    pinnedSlots: state.pinnedSlots,
    umas: state.umas
  }, null, 2);
}

function openJsonModal() {
  uploadedFileJsonText = null;
  document.getElementById('json-file-status').textContent = 'Accepts trained_chara_data.json or backup JSON';
  document.getElementById('json-preview-banner').style.display = 'none';
  document.getElementById('json-box').value = '';
  openModal('json-modal');
}

function loadCurrentRosterIntoJsonBox() {
  uploadedFileJsonText = null;
  document.getElementById('json-box').value = buildBackupPayload();
  previewJsonBuffer();
}

function handleJsonFileSelect(e) { const f = e.target.files?.[0]; if (f) readJsonFile(f); e.target.value = ''; }
function handleJsonFileDrop(e) {
  e.preventDefault();
  document.getElementById('json-dropzone').classList.remove('dragover');
  const f = e.dataTransfer?.files?.[0];
  if (f) readJsonFile(f);
}

function readJsonFile(file) {
  const r = new FileReader();
  r.onload = () => {
    uploadedFileJsonText = String(r.result || '');
    document.getElementById('json-file-status').textContent = `Loaded ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
    document.getElementById('json-box').value = uploadedFileJsonText.length > 150000 ? uploadedFileJsonText.slice(0, 12000) + '\n... [full file buffered in memory]' : uploadedFileJsonText;
    previewJsonBuffer();
  };
  r.readAsText(file);
}

function getActiveJsonText() { return uploadedFileJsonText || document.getElementById('json-box').value.trim(); }
function schedulePreviewJsonBuffer() {
  if (jsonPreviewTimer) clearTimeout(jsonPreviewTimer);
  jsonPreviewTimer = setTimeout(previewJsonBuffer, 180);
}

function previewJsonBuffer() {
  const box = document.getElementById('json-preview-banner');
  const txt = getActiveJsonText();
  if (!txt) { box.style.display = 'none'; return; }
  try {
    const res = CharaImporter.extractPayload(txt, {
      aptMin: safeNum(document.getElementById('imp-apt-min').value, 7),
      defaultFinish: document.getElementById('imp-default-finish').value
    });
    box.className = 'banner info';
    box.style.display = 'block';
    box.innerHTML = `<strong>Ready:</strong> Detected ${res.kind === 'game_dump' ? 'Game Dump' : 'Optimizer Backup'} with <strong>${res.umas.length}</strong> Umas.`;
  } catch (err) {
    box.className = 'banner warn';
    box.style.display = 'block';
    box.textContent = `Parse Error: ${err.message}`;
  }
}

function importJsonPayload(mode) {
  const txt = getActiveJsonText();
  if (!txt) { showToast('Paste JSON or select a file first.'); return; }
  try {
    const opts = {
      aptMin: safeNum(document.getElementById('imp-apt-min').value, 7),
      defaultFinish: document.getElementById('imp-default-finish').value
    };
    const res = CharaImporter.extractPayload(txt, opts);
    snapshotForUndo();
    if (mode === 'replace') {
      state.umas = res.umas;
      if (res.oppRatingRaw != null) state.oppRatingRaw = String(res.oppRatingRaw);
      if (res.oppBonusOverrideRaw != null) state.oppBonusOverrideRaw = String(res.oppBonusOverrideRaw);
      if (res.supportBonusRaw != null) state.supportBonusRaw = String(res.supportBonusRaw);
      if (res.retentionTargetRaw != null) state.retentionTargetRaw = String(res.retentionTargetRaw);
      if (Array.isArray(res.presets) && res.presets.length === 4) state.presets = res.presets;
      rebuildIndex();
      state.lineup = res.lineup ? sanitizeLineup(res.lineup) : { Sprint: [], Mile: [], Medium: [], Long: [], Dirt: [] };
      state.pinnedSlots = res.pinnedSlots ? sanitizePinned(res.pinnedSlots, state.lineup) : createEmptyPinned();
    } else if (mode === 'sync') {
      const byId = new Map(state.umas.map(u => [u.id, u]));
      let added = 0, kept = 0;
      const merged = [];
      res.umas.forEach(inc => {
        if (byId.has(inc.id)) { merged.push({ ...byId.get(inc.id), _preserved: true }); kept++; }
        else { merged.push(inc); added++; }
      });
      state.umas.forEach(ex => { if (!res.umas.some(i => i.id === ex.id)) merged.push({ ...ex, _preserved: true }); });
      state.umas = CharaImporter.disambiguate(merged, true).map(({ _preserved, ...u }) => u);
      rebuildIndex();
      state.lineup = sanitizeLineup(state.lineup);
      state.pinnedSlots = sanitizePinned(state.pinnedSlots, state.lineup);
      showToast(`Smart Sync: +${added} new, ${kept} preserved.`, true);
    } else {
      const byId = new Map(state.umas.map(u => [u.id, u]));
      res.umas.forEach(inc => byId.set(inc.id, inc));
      state.umas = CharaImporter.disambiguate(Array.from(byId.values()));
      rebuildIndex();
      state.lineup = sanitizeLineup(state.lineup);
      state.pinnedSlots = sanitizePinned(state.pinnedSlots, state.lineup);
    }
    syncHeaderInputs();
    closeModal('json-modal');
    const autoOpt = document.getElementById('imp-auto-opt').checked && state.umas.length >= 2 && !(res.kind === 'backup' && mode === 'replace' && res.lineup);
    if (autoOpt) {
      const opt = runSolver({ mode: state.scoreMode, umas: state.umas, lineup: state.lineup, pinnedSlots: state.pinnedSlots, byId: umaById, oppRatingRaw: state.oppRatingRaw, supportBonusRaw: state.supportBonusRaw, retentionTargetRaw: state.retentionTargetRaw, oppBonusOverrideRaw: state.oppBonusOverrideRaw });
      if (opt) state.lineup = sanitizeLineup(opt.proposedLineup);
    }
    commit({ san: true, immediate: true });
    if (mode !== 'sync') showToast(`Imported ${res.umas.length} Umas${autoOpt ? ' & auto-optimized lineup' : ''}.`, true);
  } catch (err) {
    showToast(`Import failed: ${err.message}`);
  }
}

async function copyJsonPayload() {
  const txt = buildBackupPayload();
  const box = document.getElementById('json-box');
  if (box) box.value = txt;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(txt);
      return showToast('Copied backup JSON.');
    }
  } catch (_) {}
  if (box) {
    box.select();
    try {
      if (document.execCommand('copy')) return showToast('Copied backup JSON.');
    } catch (_) {}
  }
  showToast('Select text in box to copy.');
}

function downloadJsonBackup() {
  const blob = new Blob([buildBackupPayload()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `uma-tt-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Backup JSON downloaded.');
}

function bindDelegation() {
  const app = document.getElementById('app-view');
  app.addEventListener('click', e => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const { action, umaId, field, style } = btn.dataset;
    const uma = umaById.get(umaId);
    if (!uma) return;
    if (action === 'toggle-skills') {
      if (expandedSkills.has(umaId)) expandedSkills.delete(umaId); else expandedSkills.add(umaId);
      render();
      return;
    }
    if (action === 'set-style') { uma.style = style; commit({ invalidate: true }); return; }
    if (action === 'toggle-bool') { uma[field] = !uma[field]; commit({ invalidate: true }); return; }
    if (action === 'toggle-exclude') { uma.excludedFromSolver = !uma.excludedFromSolver; commit({ invalidate: true, immediate: true }); return; }
    if (action === 'cycle-style-apt') {
      const norm = ScoringEngine.normalizeAptStats(uma);
      const st = Config.STYLES.includes(uma.style) ? uma.style : 'Pace Chaser';
      const cur = norm.aptitudes[st] ?? 7;
      const next = cur >= 8 ? 5 : cur + 1;
      norm.aptitudes[st] = next;
      uma.aptitudes = norm.aptitudes;
      commit({ invalidate: true, immediate: true });
      return;
    }
    if (action === 'step') {
      const d = safeNum(btn.dataset.delta, 0);
      const min = safeNum(btn.dataset.min, 0);
      const max = safeNum(btn.dataset.max, 99);
      uma[field] = clamp(safeNum(uma[field], min) + d, min, max);
      commit({ invalidate: true });
    }
  });

  const handleField = e => {
    const el = e.target;
    const { action, umaId, field } = el.dataset || {};
    if (!action || !umaId) return;
    const uma = umaById.get(umaId);
    if (!uma) return;
    if (action === 'uma-num') {
      if (el.value === '') return;
      let v = safeNum(el.value, 0);
      if (field === 'finish') v = clamp(Math.round(v), 1, 12);
      else if (field === 'wit') v = clamp(Math.round(v), 1, 2000);
      else if (field === 'rating') v = clamp(Math.round(v), 0, 50000);
      else if (field === 'timeBonus') v = clamp(v, 0, 2000);
      else if (field === 'rushedSec') v = clamp(v, 0, 30);
      else if (field === 'rarity') v = v >= 3 ? 3 : 2;
      uma[field] = v;
      if (field === 'wit' && uma.stats) uma.stats.wit = v;
      if (field === 'finish' && v !== 1) uma.winMargin = 0;
      commit({ invalidate: true });
    } else if (action === 'uma-str' && field === 'startSkill') {
      uma.startSkill = el.value;
      uma.conc = el.value !== 'none';
      commit({ invalidate: true });
    }
  };
  app.addEventListener('change', handleField);
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') ['swap-modal', 'uma-modal', 'json-modal'].forEach(closeModal);
});

(function init() {
  populateFormSelects();
  loadState();
  syncHeaderInputs();
  bindDelegation();
  render();
})();
