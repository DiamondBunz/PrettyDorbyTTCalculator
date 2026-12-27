const Config = Object.freeze({
  STORAGE_KEY: 'uma_tt_optimizer_pro_v5',
  UI_STORAGE_KEY: 'uma_tt_ui_v5',
  SCHEMA_VERSION: 5,
  TRACKS: ['Sprint', 'Mile', 'Medium', 'Long', 'Dirt'],
  STYLES: ['Front Runner', 'Pace Chaser', 'Late Surger', 'End Closer'],
  STYLE_SHORT: {
    'Front Runner': 'Front',
    'Pace Chaser': 'Pace',
    'Late Surger': 'Late',
    'End Closer': 'End'
  },
  WINSTREAK_BY_COUNT: [0, 0, 0.02, 0.03, 0.04, 0.05],
  WIN_MARGINS: [[0,'None (+0)'],[1000,'1/2 Length (+1,000)'],[1100,'3/4 Length (+1,100)'],[1200,'1 Length (+1,200)'],[1300,'1 1/4 Lengths (+1,300)'],[1400,'1 1/2 Lengths (+1,400)'],[1500,'1 3/4 Lengths (+1,500)'],[1600,'2 Lengths (+1,600)'],[1700,'2 1/2 Lengths (+1,700)'],[1800,'3 Lengths (+1,800)'],[1900,'3 1/2 Lengths (+1,900)'],[2000,'4 Lengths / Neck (+2,000)'],[2100,'5 Lengths (+2,100)'],[2200,'6 Lengths (+2,200)'],[2300,'7 Lengths (+2,300)'],[2400,'8 Lengths (+2,400)'],[2500,'9 Lengths (+2,500)'],[2600,'10 Lengths (+2,600)'],[3000,'Distance / Head (+3,000)'],[5000,'Nose (+5,000)']],
  APT_LABELS: { 8: 'S', 7: 'A', 6: 'B', 5: 'C', 4: 'D', 3: 'E', 2: 'F', 1: 'G' },
  APT_SURF_DIST_MOD: { 8: 0.02, 7: 0.00, 6: -0.10, 5: -0.20, 4: -0.30, 3: -0.40, 2: -0.50, 1: -0.70 },
  APT_STYLE_MOD: { 8: 0.02, 7: 0.00, 6: -0.05, 5: -0.10, 4: -0.15, 3: -0.20, 2: -0.25, 1: -0.30 },
  WHITE_ENDING_IN_1: new Set([200961, 201241, 201251])
});

function safeNum(v, fb = 0) {
  if (v === '' || v === null || v === undefined) return fb;
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
}
function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }
function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function aptGrade(n) { return Config.APT_LABELS[clamp(Math.round(safeNum(n, 7)), 1, 8)] || 'A'; }
function aptCls(n) {
  const v = Math.round(safeNum(n, 7));
  if (v >= 8) return 'grade-s';
  if (v === 7) return 'grade-a';
  if (v === 6) return 'grade-b';
  return 'grade-low';
}
function normStartSkill(u) {
  if (u.startSkill === 'conc' || u.startSkill === 'focus' || u.startSkill === 'none') return u.startSkill;
  return u.conc ? 'conc' : 'none';
}
function getTeamRank(r) {
  const v = Math.floor(safeNum(r, 0));
  if (v <= 0) return { label: 'UNRANKED', cls: 'warn' };
  if (v >= 490000) return { label: 'UD', cls: 'danger' };
  if (v >= 425000) { const s = Math.min(9, Math.floor((v - 425000) / 6500)); return { label: s ? `UE${s}` : 'UE', cls: 'violet' }; }
  if (v >= 360000) { const s = Math.min(9, Math.floor((v - 360000) / 6500)); return { label: s ? `UF${s}` : 'UF', cls: 'cyan' }; }
  if (v >= 295000) { const s = Math.min(9, Math.floor((v - 295000) / 6500)); return { label: s ? `UG${s}` : 'UG', cls: 'warn' }; }
  if (v >= 265000) { const s = Math.min(5, Math.floor((v - 265000) / 5000)); return { label: s ? `SS${s}` : 'SS', cls: 'warn' }; }
  if (v >= 220000) { const s = Math.min(5, Math.floor((v - 220000) / 8000)); return { label: s <= 1 ? 'S' : `S${s}`, cls: 'warn' }; }
  if (v >= 145000) return { label: 'A+', cls: 'ok' };
  return { label: 'A', cls: 'ok' };
}
function createEmptyPinned() {
  return { Sprint: [null, null, null], Mile: [null, null, null], Medium: [null, null, null], Long: [null, null, null], Dirt: [null, null, null] };
}
function createDefaultPresets() {
  return [
    { id: 'preset-1', name: 'Preset A (Main)', snapshot: null },
    { id: 'preset-2', name: 'Preset B (High Wit)', snapshot: null },
    { id: 'preset-3', name: 'Preset C (Max Rating)', snapshot: null },
    { id: 'preset-4', name: 'Preset D (Test)', snapshot: null }
  ];
}

const SkillMechanics = Object.freeze({
  DIST_CODE: { Sprint: 1, Mile: 2, Medium: 3, Long: 4, Dirt: 2 },
  GROUND_CODE: { Sprint: 1, Mile: 1, Medium: 1, Long: 1, Dirt: 2 },
  STYLE_CODE: { 'Front Runner': 1, 'Pace Chaser': 2, 'Late Surger': 3, 'End Closer': 4 },
  STAMINA_REQ: { Sprint: 600, Mile: 750, Medium: 950, Long: 1200, Dirt: 750 },
  STAMINA_STYLE_MULT: { 'Front Runner': 0.96, 'Pace Chaser': 1.05, 'Late Surger': 0.98, 'End Closer': 0.95 },
  STAMINA_REF_HP: { Sprint: 2600, Mile: 3000, Medium: 3400, Long: 3800, Dirt: 3000 },
  getDb() { return typeof MasterDB === 'object' && MasterDB ? MasterDB : null; },
  getSkill(sid) {
    const db = this.getDb();
    return db && db.skills ? db.skills[String(sid)] || null : null;
  },
  getChara(cid) {
    const db = this.getDb();
    return db && db.charas ? db.charas[String(cid)] || null : null;
  },
  cmp(actual, op, rawVal) {
    const v = Number(rawVal);
    if (!Number.isFinite(v)) return true;
    if (op === '==') return actual === v;
    if (op === '!=') return actual !== v;
    if (op === '>=') return actual >= v;
    if (op === '<=') return actual <= v;
    if (op === '>') return actual > v;
    if (op === '<') return actual < v;
    return true;
  },
  exprMatches(expr, dist, ground, style) {
    if (!expr) return true;
    const orParts = String(expr).split('@');
    for (let i = 0; i < orParts.length; i++) {
      const andParts = orParts[i].split('&');
      let ok = true;
      for (let j = 0; j < andParts.length; j++) {
        const m = andParts[j].match(/^(distance_type|ground_type|running_style)(==|!=|>=|<=|>|<)(-?\d+)/);
        if (!m) continue;
        const actual = m[1] === 'distance_type' ? dist : m[1] === 'ground_type' ? ground : style;
        if (!this.cmp(actual, m[2], m[3])) { ok = false; break; }
      }
      if (ok) return true;
    }
    return false;
  },
  matchingBranch(meta, track, styleName) {
    if (!meta || !track) return 1;
    const dist = this.DIST_CODE[track] ?? 2;
    const ground = this.GROUND_CODE[track] ?? 1;
    const style = this.STYLE_CODE[styleName] ?? 2;
    const b1Ok = this.exprMatches(meta.p1, dist, ground, style) && this.exprMatches(meta.c1, dist, ground, style);
    if (b1Ok) return 1;
    if (meta.c2 || meta.p2 || (meta.ef2 && meta.ef2.length)) {
      const b2Ok = this.exprMatches(meta.p2, dist, ground, style) && this.exprMatches(meta.c2, dist, ground, style);
      if (b2Ok) return 2;
    }
    return 0;
  },
  isNegative(meta) {
    if (!meta) return false;
    const efs = meta.ef1 || [];
    if (!efs.length) return false;
    let hasSelf = false, hasPos = false, hasNeg = false;
    for (let i = 0; i < efs.length; i++) {
      const [t, v, tgt] = efs[i];
      if (tgt !== 1 && t !== 10) continue;
      hasSelf = true;
      if (t === 10) {
        if (v > 10000) hasNeg = true;
        else if (v > 0) hasPos = true;
      } else if (v > 0) hasPos = true;
      else if (v < 0) hasNeg = true;
    }
    return hasSelf && hasNeg && !hasPos;
  },
  recoveryPct(meta, branch) {
    if (!meta || !branch) return 0;
    const efs = branch === 2 ? (meta.ef2 || []) : (meta.ef1 || []);
    let pct = 0;
    for (let i = 0; i < efs.length; i++) {
      if (efs[i][0] === 9 && efs[i][2] === 1 && efs[i][1] > 0) pct += efs[i][1] / 10000;
    }
    return pct;
  },
  startSkillType(meta) {
    if (!meta) return null;
    const efs = meta.ef1 || [];
    for (let i = 0; i < efs.length; i++) {
      if (efs[i][0] === 10) {
        if (efs[i][1] > 0 && efs[i][1] <= 5000) return 'conc';
        if (efs[i][1] > 5000 && efs[i][1] <= 10000) return 'focus';
      }
    }
    return null;
  },
  classifySkill(meta, sid) {
    if (meta) {
      if (this.isNegative(meta)) return 'negative';
      if (meta.r >= 3 && meta.r <= 5) return 'unique';
      if (sid >= 900000 && sid < 1000000) return 'inherited';
      if (meta.r === 2 || meta.r === 6) return 'gold';
      if (meta.cat === 0) return 'green';
      return 'white';
    }
    if (sid >= 100000 && sid < 200000) return 'unique';
    if (sid >= 900000 && sid < 1000000) return 'inherited';
    if (sid >= 200010 && sid <= 200329) return 'green';
    if (sid >= 200330 && sid < 300000) {
      const d = sid % 10;
      return ((d === 1 || d === 3) && !Config.WHITE_ENDING_IN_1.has(sid)) ? 'gold' : 'white';
    }
    return 'white';
  },
  evaluateRosterSkills(uma, track, styleName, witProb, mode) {
    const list = Array.isArray(uma.decodedSkills) ? uma.decodedSkills : null;
    if (!list || !list.length || !this.getDb()) return null;
    let uniqueActive = false, uniqueLvl = clamp(Math.round(safeNum(uma.uniqueLvl, 1)), 1, 10);
    let gold = 0, white = 0, green = 0, activeCount = 0, inactiveCount = 0, recCount = 0, recPct = 0;
    let startSkill = 'none';
    for (let i = 0; i < list.length; i++) {
      const sk = list[i];
      const sid = Math.round(safeNum(sk?.id, 0));
      if (sid <= 0) continue;
      const meta = this.getSkill(sid);
      const cat = this.classifySkill(meta, sid);
      if (cat === 'negative') continue;
      const branch = (track && meta) ? this.matchingBranch(meta, track, styleName) : 1;
      if (!branch) { inactiveCount++; continue; }
      activeCount++;
      const rp = this.recoveryPct(meta, branch);
      if (rp > 0) { recCount++; recPct += rp; }
      const stType = meta ? this.startSkillType(meta) : null;
      if (stType === 'conc') startSkill = 'conc';
      else if (stType === 'focus' && startSkill === 'none') startSkill = 'focus';
      if (cat === 'unique') { uniqueActive = true; uniqueLvl = Math.max(uniqueLvl, clamp(Math.round(safeNum(sk.level, 1)), 1, 10)); }
      else if (cat === 'gold') gold++;
      else if (cat === 'green') green++;
      else white++;
    }
    const { stats } = ScoringEngine.normalizeAptStats(uma);
    const reqStamina = track ? Math.round((this.STAMINA_REQ[track] ?? 750) * (this.STAMINA_STYLE_MULT[styleName] ?? 1)) : 0;
    const refHp = track ? (this.STAMINA_REF_HP[track] ?? 3000) : 0;
    const recStamina = recPct * refHp * (mode === 'ceiling' ? 1.0 : witProb);
    const effStamina = Math.round(stats.stamina + stats.guts * 0.15 + recStamina);
    const staminaDeficit = track ? Math.max(0, reqStamina - effStamina) : 0;
    const staminaPen = staminaDeficit > 0 ? Math.min(4500, Math.round(staminaDeficit * 6)) : 0;
    return { uniqueActive, uniqueLvl, gold, white, green, startSkill, activeCount, inactiveCount, recCount, effStamina, reqStamina, staminaDeficit, staminaPen };
  }
});

const ScoringEngine = {
  normalizeAptStats(uma) {
    const elig = Array.isArray(uma.eligible) && uma.eligible.length ? uma.eligible : ['Medium'];
    const witVal = clamp(Math.round(safeNum(uma.wit, 1200)), 1, 2000);
    const s = uma.stats && typeof uma.stats === 'object' ? uma.stats : {};
    const a = uma.aptitudes && typeof uma.aptitudes === 'object' ? uma.aptitudes : {};
    const activeStyle = Config.STYLES.includes(uma.style) ? uma.style : 'Pace Chaser';
    return {
      stats: {
        speed: clamp(Math.round(safeNum(s.speed, 1200)), 1, 2000),
        stamina: clamp(Math.round(safeNum(s.stamina, 950)), 1, 2000),
        power: clamp(Math.round(safeNum(s.power, 1150)), 1, 2000),
        guts: clamp(Math.round(safeNum(s.guts, 900)), 1, 2000),
        wit: witVal
      },
      aptitudes: {
        turf: clamp(Math.round(safeNum(a.turf, elig.some(t => t !== 'Dirt') ? 7 : 4)), 1, 8),
        dirt: clamp(Math.round(safeNum(a.dirt, elig.includes('Dirt') ? 7 : 1)), 1, 8),
        Sprint: clamp(Math.round(safeNum(a.Sprint, elig.includes('Sprint') ? 7 : 5)), 1, 8),
        Mile: clamp(Math.round(safeNum(a.Mile, (elig.includes('Mile') || elig.includes('Dirt')) ? 7 : 6)), 1, 8),
        Medium: clamp(Math.round(safeNum(a.Medium, elig.includes('Medium') ? 7 : 5)), 1, 8),
        Long: clamp(Math.round(safeNum(a.Long, elig.includes('Long') ? 7 : 4)), 1, 8),
        'Front Runner': clamp(Math.round(safeNum(a['Front Runner'], activeStyle === 'Front Runner' ? 7 : 5)), 1, 8),
        'Pace Chaser': clamp(Math.round(safeNum(a['Pace Chaser'], activeStyle === 'Pace Chaser' ? 7 : 5)), 1, 8),
        'Late Surger': clamp(Math.round(safeNum(a['Late Surger'], activeStyle === 'Late Surger' ? 7 : 5)), 1, 8),
        'End Closer': clamp(Math.round(safeNum(a['End Closer'], activeStyle === 'End Closer' ? 7 : 5)), 1, 8)
      }
    };
  },

  effectiveTeamRating(uma, track = null, styleOverride = null) {
    const rawRating = Math.max(0, safeNum(uma?.rating, 0));
    if (!uma || rawRating <= 0) return { rawRating: 0, effectiveRating: 0, aptDelta: 0, totalMod: 0, surfGrade: 7, distGrade: 7, styleGrade: 7 };
    const { aptitudes } = this.normalizeAptStats(uma);
    const t = track || (Array.isArray(uma.eligible) && uma.eligible[0]) || 'Medium';
    const surfGrade = aptitudes[t === 'Dirt' ? 'dirt' : 'turf'] ?? 7;
    const distGrade = aptitudes[t === 'Dirt' ? 'Mile' : t] ?? 7;
    const st = styleOverride || uma.style;
    const styleGrade = aptitudes[Config.STYLES.includes(st) ? st : 'Pace Chaser'] ?? 7;
    const totalMod = (Config.APT_SURF_DIST_MOD[surfGrade] ?? 0) + (Config.APT_SURF_DIST_MOD[distGrade] ?? 0) + (Config.APT_STYLE_MOD[styleGrade] ?? 0);
    const effectiveRating = Math.max(0, Math.round(rawRating * (1 + totalMod)));
    return { rawRating, effectiveRating, aptDelta: effectiveRating - rawRating, totalMod, surfGrade, distGrade, styleGrade };
  },

  offAptWarning(uma, track, styleOverride = null) {
    if (!uma || !track) return null;
    const { aptitudes } = this.normalizeAptStats(uma);
    const st = styleOverride || uma.style;
    const stNum = aptitudes[st] ?? 7;
    const stText = stNum < 7 ? ` • ${Config.STYLE_SHORT[st] || st} ${aptGrade(stNum)}` : '';
    if (track === 'Dirt') {
      if (aptitudes.dirt < 7 || aptitudes.Mile < 7 || stNum < 7) {
        return `Dirt ${aptGrade(aptitudes.dirt)} • Mile ${aptGrade(aptitudes.Mile)}${stText}`;
      }
      return null;
    }
    const dNum = aptitudes[track] ?? 7;
    if (aptitudes.turf < 7 || dNum < 7 || stNum < 7) {
      return `Turf ${aptGrade(aptitudes.turf)} • ${track} ${aptGrade(dNum)}${stText}`;
    }
    return null;
  },

  offAptPenalty(uma, track, styleOverride = null) {
    if (!uma || !track) return 0;
    const { aptitudes } = this.normalizeAptStats(uma);
    const sG = track === 'Dirt' ? aptitudes.dirt : aptitudes.turf;
    const dG = track === 'Dirt' ? aptitudes.Mile : (aptitudes[track] ?? 7);
    const stG = aptitudes[styleOverride || uma.style] ?? 7;
    let p = 0;
    if (sG < 7) p += (7 - sG) * 2500;
    if (dG < 7) p += (7 - dG) * 2500;
    if (stG < 6) p += (6 - stG) * 1200;
    return p;
  },

  finishPoints(place) {
    const p = clamp(Math.round(safeNum(place, 6)), 1, 12);
    if (p === 1) return 10000;
    if (p === 2) return 8000;
    if (p === 3) return 7000;
    if (p === 4) return 6000;
    if (p === 5) return 5000;
    if (p <= 7) return 4000;
    if (p <= 9) return 3000;
    return 2000;
  },

  oppBonus(ownRating, oppRating) {
    if (oppRating <= 0) return 0;
    return oppRating / Math.max(10000, ownRating + 200000 - oppRating);
  },

  evaluateSingle(uma, hasOverlap, mode, track = null, override = null) {
    const wit = clamp(safeNum(uma.wit, 1000), 1, 2000);
    const rawWitProb = clamp(Math.max(0.20, 1 - 90 / Math.max(1, wit)), 0.20, 1.0);
    const witProb = mode === 'ceiling' ? 1.0 : rawWitProb;
    const place = clamp(Math.round(safeNum(override?.finish ?? uma.finish, 6)), 1, 12);
    const finishPts = this.finishPoints(place);
    const winMarginPts = place === 1 ? clamp(safeNum(override?.winMargin ?? uma.winMargin, 0), 0, 5000) : 0;

    const effStyle = (override && Config.STYLES.includes(override.style)) ? override.style : uma.style;
    const skillFit = track ? SkillMechanics.evaluateRosterSkills(uma, track, effStyle, rawWitProb, mode) : null;
    const lvl = skillFit ? skillFit.uniqueLvl : clamp(Math.round(safeNum(uma.uniqueLvl, 1)), 1, 10);
    const baseStart = safeNum(uma.rarity, 3) >= 3 ? 2000 : 1500;
    const uniqueRaw = (lvl === 1 ? baseStart : baseStart + 200 + (lvl - 2) * 100) * witProb;
    const uniquePts = (skillFit && !skillFit.uniqueActive) ? 0 : uniqueRaw;

    const goldCnt = skillFit ? skillFit.gold : Math.max(0, safeNum(uma.gold, 0));
    const whiteCnt = skillFit ? skillFit.white : Math.max(0, safeNum(uma.white, 0));
    const greenCnt = skillFit ? skillFit.green : Math.max(0, safeNum(uma.green, 0));
    const goldPts = goldCnt * 1200 * witProb;
    const whitePts = whiteCnt * 500 * witProb;
    const greenPts = greenCnt * 500 * (mode === 'ceiling' ? 1.0 : 0.90);

    const st = skillFit ? skillFit.startSkill : normStartSkill(uma);
    const startProb = mode === 'ceiling' ? 1.0
      : st === 'conc' ? (0.50 * rawWitProb + 0.20 * (1 - rawWitProb))
      : st === 'focus' ? ((0.20 / 0.9) * rawWitProb + 0.20 * (1 - rawWitProb))
      : 0.20;
    const startPts = 1000 * startProb;
    const posPts = hasOverlap ? 0 : 2000;
    const timePts = clamp(safeNum(uma.timeBonus, 0), 0, 2000);
    const aptPen = track ? this.offAptPenalty(uma, track, effStyle) : 0;
    const staminaPen = skillFit ? skillFit.staminaPen : 0;
    const baseScore = Math.max(0, finishPts + winMarginPts + uniquePts + goldPts + whitePts + greenPts + startPts + posPts + timePts - aptPen - staminaPen);
    const rushedPenalty = (mode !== 'ceiling' && uma.rushed) ? (500 + 100 * clamp(safeNum(uma.rushedSec, 0), 0, 30)) : 0;

    return { witProb: rawWitProb, finishPts, winMarginPts, uniquePts, goldPts, whitePts, greenPts, startPts, posPts, timePts, aptPen, staminaPen, skillFit, baseScore, rushedPenalty };
  },

  getNumbers(lineup, byId, overrideMap = null, rawOpp = '', rawSup = '0', rawRet = '0', rawOppOvr = '') {
    let rawOwnRating = 0, ownRating = 0, activeCount = 0, surfS = 0, distS = 0, styleS = 0;
    Config.TRACKS.forEach(t => {
      (lineup[t] || []).forEach(id => {
        const u = byId.get(id);
        if (!u) return;
        const ov = overrideMap?.[id];
        const eff = this.effectiveTeamRating(u, t, ov && Config.STYLES.includes(ov.style) ? ov.style : null);
        rawOwnRating += eff.rawRating;
        ownRating += eff.effectiveRating;
        if (eff.surfGrade >= 8) surfS++;
        if (eff.distGrade >= 8) distS++;
        if (eff.styleGrade >= 8) styleS++;
        activeCount++;
      });
    });
    const oppRating = clamp(safeNum(rawOpp, 0), 0, 2000000);
    const supportBonus = clamp(safeNum(rawSup, 0), 0, 200) / 100;
    const retentionTarget = Math.max(0, safeNum(rawRet, 1150000));
    const ovrTrim = String(rawOppOvr ?? '').trim();
    const hasOppOverride = ovrTrim !== '' && Number.isFinite(Number(ovrTrim)) && Number(ovrTrim) >= 0;
    const estOppBonus = this.oppBonus(ownRating, oppRating);
    const oppBonus = hasOppOverride ? clamp(Number(ovrTrim), 0, 500) / 100 : estOppBonus;
    return { rawOwnRating, ownRating, aptDelta: ownRating - rawOwnRating, surfS, distS, styleS, totalS: surfS + distS + styleS, activeCount, oppRating, supportBonus, retentionTarget, oppBonus, estOppBonus, hasOppOverride };
  },

  evaluateTrack(track, ids, nums, mode, byId, overrideMap = null, prevStreakCount = 0) {
    const trackIdx = Config.TRACKS.indexOf(track);
    const groups = {};
    (ids || []).forEach((id, slotIdx) => {
      const u = byId.get(id);
      if (!u) return;
      const ov = overrideMap?.[id];
      const st = (ov && Config.STYLES.includes(ov.style)) ? ov.style : u.style;
      (groups[st] ||= []).push({ uma: u, slotIdx, ov });
    });
    const preEval = new Map();
    Object.values(groups).forEach(list => {
      list.forEach(item => {
        preEval.set(item.uma.id, this.evaluateSingle(item.uma, false, mode, track, item.ov));
      });
    });
    const dupIds = new Set();
    const dupStyles = [];
    Object.entries(groups).forEach(([st, list]) => {
      if (list.length > 1) {
        dupStyles.push(st);
        const sorted = [...list].sort((a, b) =>
          preEval.get(b.uma.id).baseScore * (1 + (b.slotIdx === 0 ? 0.1 : 0)) -
          preEval.get(a.uma.id).baseScore * (1 + (a.slotIdx === 0 ? 0.1 : 0))
        );
        for (let i = 1; i < sorted.length; i++) dupIds.add(sorted[i].uma.id);
      }
    });
    const runners = (ids || []).map(id => byId.get(id)).filter(Boolean);
    const fCounts = {};
    runners.forEach(u => {
      const p = clamp(Math.round(safeNum(overrideMap?.[u.id]?.finish ?? u.finish, 6)), 1, 12);
      fCounts[p] = (fCounts[p] || 0) + 1;
    });
    const hasDupFinish = Object.values(fCounts).some(c => c > 1);

    const sortedFinishes = runners.map(u => clamp(Math.round(safeNum(overrideMap?.[u.id]?.finish ?? u.finish, 6)), 1, 12)).sort((a, b) => a - b);
    const wonTrack = sortedFinishes.length > 0 && sortedFinishes[0] === 1;
    const streakCount = wonTrack ? Math.min(5, Math.max(0, prevStreakCount) + 1) : 0;
    const streakBonus = Config.WINSTREAK_BY_COUNT[streakCount] || 0;

    let sweepBonus = 0;
    let sweepLabel = '';
    if (runners.length === 3) {
      if (sortedFinishes[0] === 1 && sortedFinishes[1] === 2 && sortedFinishes[2] === 3) { sweepBonus = 5000; sweepLabel = 'Trio'; }
      else if (sortedFinishes.every(f => f <= 5)) { sweepBonus = 4000; sweepLabel = 'Top 5'; }
    } else if (runners.length === 2) {
      if (sortedFinishes[0] === 1 && sortedFinishes[1] === 2) { sweepBonus = 3000; sweepLabel = 'Quinella'; }
    }
    const sweepShare = runners.length ? sweepBonus / runners.length : 0;

    let trackTotal = 0, placementTotal = 0, skillsTotal = 0, posStartTimeTotal = 0, multBonusTotal = 0;
    const slots = [0, 1, 2].map(slotIdx => {
      const id = (ids || [])[slotIdx];
      const uma = id ? byId.get(id) : null;
      if (!uma) return { uma: null, slotIdx, isAce: slotIdx === 0 };
      const ov = overrideMap?.[uma.id];
      const isAce = slotIdx === 0;
      const aceBonus = isAce ? 0.10 : 0;
      const hasOverlap = dupIds.has(uma.id);
      const ev = hasOverlap ? this.evaluateSingle(uma, true, mode, track, ov) : preEval.get(uma.id);
      const mult = 1 + nums.oppBonus + nums.supportBonus + aceBonus + streakBonus;
      const rawSum = ev.baseScore + sweepShare;
      const finalScore = Math.max(0, rawSum * mult - ev.rushedPenalty);
      trackTotal += finalScore;
      placementTotal += (ev.finishPts + ev.winMarginPts);
      skillsTotal += (ev.uniquePts + ev.goldPts + ev.whitePts + ev.greenPts);
      posStartTimeTotal += (ev.startPts + ev.posPts + ev.timePts);
      multBonusTotal += rawSum * (mult - 1) - ev.rushedPenalty;
      return { uma, slotIdx, isAce, hasOverlap, ev, mult, finalScore };
    });

    return { track, trackIdx, streakCount, streakBonus, slots, dupStyles, hasDupFinish, sweepBonus, sweepLabel, wonTrack, trackTotal, placementTotal, skillsTotal, posStartTimeTotal, multBonusTotal };
  },

  createEmptyTrack(track) {
    return {
      track,
      trackIdx: Config.TRACKS.indexOf(track),
      streakCount: 0,
      streakBonus: 0,
      slots: [0, 1, 2].map(slotIdx => ({ uma: null, slotIdx, isAce: slotIdx === 0 })),
      dupStyles: [],
      hasDupFinish: false,
      sweepBonus: 0,
      sweepLabel: '',
      wonTrack: false,
      trackTotal: 0,
      placementTotal: 0,
      skillsTotal: 0,
      posStartTimeTotal: 0,
      multBonusTotal: 0
    };
  },

  createEmptyMatch(nums) {
    const tracks = {};
    Config.TRACKS.forEach(t => { tracks[t] = this.createEmptyTrack(t); });
    return {
      nums,
      tracks,
      wins: 0,
      overlapCount: 0,
      victoryBonus: 0,
      grandTotal: 0,
      components: { placement: 0, skills: 0, posStartTime: 0, multAndVictory: 0 }
    };
  },

  evaluateMatch(lineup, mode, byId, overrideMap = null, rawOpp = '', rawSup = '0', rawRet = '0', rawOppOvr = '') {
    const nums = this.getNumbers(lineup, byId, overrideMap, rawOpp, rawSup, rawRet, rawOppOvr);
    if (nums.activeCount === 0) return this.createEmptyMatch(nums);
    const tracks = {};
    let sumTracks = 0, wins = 0, overlapCount = 0, runStreak = 0;
    let totPlace = 0, totSkills = 0, totPos = 0, totMult = 0;
    Config.TRACKS.forEach(t => {
      const res = this.evaluateTrack(t, lineup[t] || [], nums, mode, byId, overrideMap, runStreak);
      runStreak = res.streakCount;
      tracks[t] = res;
      sumTracks += res.trackTotal;
      if (res.wonTrack) wins++;
      overlapCount += res.dupStyles.length;
      totPlace += res.placementTotal;
      totSkills += res.skillsTotal;
      totPos += res.posStartTimeTotal;
      totMult += res.multBonusTotal;
    });
    const victoryBonus = wins >= 3 ? 10000 * (1 + nums.oppBonus) : 0;
    const grandTotal = Math.round(sumTracks + victoryBonus);
    return {
      nums, tracks, wins, overlapCount, victoryBonus, grandTotal,
      components: { placement: Math.round(totPlace), skills: Math.round(totSkills), posStartTime: Math.round(totPos), multAndVictory: Math.max(0, Math.round(totMult + victoryBonus)) }
    };
  }
};

const CharaImporter = {
  resolveName(cardId, charaId) {
    const cid = Math.round(safeNum(cardId, 0));
    const base = cid >= 100000 ? Math.floor(cid / 100) : Math.round(safeNum(charaId, 0));
    const outfit = cid >= 100000 ? cid % 100 : 1;
    const dbChara = SkillMechanics.getChara(base);
    const label = dbChara?.n || (base > 0 ? `Uma #${base}` : 'Trained Uma');
    return outfit > 1 ? `${label} (Alt ${outfit})` : label;
  },

  resolveSkillLabel(sid, cat, lvl) {
    const dbSkill = SkillMechanics.getSkill(sid);
    if (dbSkill?.n) return dbSkill.n;
    if (cat === 'unique' || cat === 'inherited') {
      const base = Math.floor((sid % 100000) / 100) + 1000;
      const owner = SkillMechanics.getChara(base)?.n;
      if (owner) return `${owner} (${cat === 'inherited' ? 'Inh' : 'Lv.' + lvl})`;
    }
    return `Skill #${sid}`;
  },

  parseRaw(raw, opts = {}) {
    const aptMin = clamp(safeNum(opts.aptMin, 7), 1, 8);
    const defFin = opts.defaultFinish || 'auto';
    const cardId = Math.round(safeNum(raw.card_id, 0));
    const charaBaseId = cardId >= 100000 ? Math.floor(cardId / 100) : Math.round(safeNum(raw.single_mode_chara_id || raw.chara_id, 0));
    const tcId = raw.trained_chara_id != null ? Math.round(safeNum(raw.trained_chara_id, 0)) : 0;

    const styleMap = { 1: 'Front Runner', 2: 'Pace Chaser', 3: 'Late Surger', 4: 'End Closer' };
    let style = styleMap[Math.round(safeNum(raw.running_style, 0))];
    if (!style) {
      const cands = [
        { n: 'Front Runner', v: safeNum(raw.proper_running_style_nige, 0) },
        { n: 'Pace Chaser', v: safeNum(raw.proper_running_style_senko, 0) },
        { n: 'Late Surger', v: safeNum(raw.proper_running_style_sashi, 0) },
        { n: 'End Closer', v: safeNum(raw.proper_running_style_oikomi, 0) }
      ].sort((a, b) => b.v - a.v);
      style = cands[0].v > 0 ? cands[0].n : 'Pace Chaser';
    }

    const aptitudes = {
      turf: clamp(Math.round(safeNum(raw.proper_ground_turf, 7)), 1, 8),
      dirt: clamp(Math.round(safeNum(raw.proper_ground_dirt, 1)), 1, 8),
      Sprint: clamp(Math.round(safeNum(raw.proper_distance_short, 1)), 1, 8),
      Mile: clamp(Math.round(safeNum(raw.proper_distance_mile, 1)), 1, 8),
      Medium: clamp(Math.round(safeNum(raw.proper_distance_middle, 1)), 1, 8),
      Long: clamp(Math.round(safeNum(raw.proper_distance_long, 1)), 1, 8),
      'Front Runner': clamp(Math.round(safeNum(raw.proper_running_style_nige, 7)), 1, 8),
      'Pace Chaser': clamp(Math.round(safeNum(raw.proper_running_style_senko, 7)), 1, 8),
      'Late Surger': clamp(Math.round(safeNum(raw.proper_running_style_sashi, 7)), 1, 8),
      'End Closer': clamp(Math.round(safeNum(raw.proper_running_style_oikomi, 7)), 1, 8)
    };

    const eligible = [];
    if (aptitudes.turf >= aptMin) {
      ['Sprint', 'Mile', 'Medium', 'Long'].forEach(d => { if (aptitudes[d] >= aptMin) eligible.push(d); });
    }
    if (aptitudes.dirt >= aptMin && aptitudes.Mile >= Math.min(aptMin, 6)) eligible.push('Dirt');
    if (!eligible.length) {
      eligible.push(aptitudes.dirt > aptitudes.turf ? 'Dirt' : ['Sprint', 'Mile', 'Medium', 'Long'].sort((a, b) => aptitudes[b] - aptitudes[a])[0]);
    }

    const rating = clamp(Math.round(safeNum(raw.rank_score, 18000)), 0, 50000);
    const wit = clamp(Math.round(safeNum(raw.wiz ?? raw.wit, 1000)), 1, 2000);
    let uniqueLvl = 1, gold = 0, white = 0, green = 0, startSkill = 'none';
    const decodedSkills = [];
    (Array.isArray(raw.skill_array) ? raw.skill_array : []).forEach(sk => {
      const sid = Math.round(safeNum(sk?.skill_id, 0));
      if (sid <= 0) return;
      const slv = clamp(Math.round(safeNum(sk.level, 1)), 1, 10);
      const meta = SkillMechanics.getSkill(sid);
      const cat = SkillMechanics.classifySkill(meta, sid);
      if (cat === 'negative') return;
      const stType = meta ? SkillMechanics.startSkillType(meta) : null;
      if (stType === 'conc') startSkill = 'conc';
      else if (stType === 'focus' && startSkill === 'none') startSkill = 'focus';
      if (cat === 'unique') uniqueLvl = Math.max(uniqueLvl, slv);
      else if (cat === 'gold') gold++;
      else if (cat === 'green') green++;
      else white++;
      decodedSkills.push({ id: sid, category: cat, level: slv, name: this.resolveSkillLabel(sid, cat, slv) });
    });
    const order = { unique: 0, gold: 1, inherited: 2, white: 3, green: 4 };
    decodedSkills.sort((a, b) => (order[a.category] ?? 9) - (order[b.category] ?? 9));

    let finish = 2;
    if (defFin === 'auto') finish = rating >= 21500 ? 1 : rating >= 18500 ? 2 : rating >= 15500 ? 3 : 4;
    else finish = clamp(Math.round(safeNum(defFin, 2)), 1, 12);

    return {
      id: tcId > 0 ? `tc-${tcId}` : `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      trainedCharaId: tcId || null,
      charaBaseId: charaBaseId || null,
      name: this.resolveName(cardId, charaBaseId),
      rating, eligible, aptitudes,
      stats: {
        speed: clamp(Math.round(safeNum(raw.speed, 1100)), 1, 2000),
        stamina: clamp(Math.round(safeNum(raw.stamina, 900)), 1, 2000),
        power: clamp(Math.round(safeNum(raw.power, 1050)), 1, 2000),
        guts: clamp(Math.round(safeNum(raw.guts, 850)), 1, 2000),
        wit
      },
      style, rarity: Math.round(safeNum(raw.rarity, 3)) >= 3 ? 3 : 2,
      uniqueLvl, wit, gold, white, green, startSkill, conc: startSkill !== 'none',
      decodedSkills, finish, winMargin: finish === 1 ? 1400 : 0,
      timeBonus: rating >= 21000 ? 1500 : rating >= 17500 ? 1200 : 900,
      rushed: false, rushedSec: 3, excludedFromSolver: false
    };
  },

  disambiguate(list, keepPreserved = false) {
    const counts = {};
    list.forEach(u => { counts[u.name] = (counts[u.name] || 0) + 1; });
    return list.map(u => {
      if (keepPreserved && u._preserved) return u;
      if (counts[u.name] > 1 && u.trainedCharaId && !u.name.includes(`#${u.trainedCharaId}`)) {
        return { ...u, name: `${u.name} #${u.trainedCharaId}` };
      }
      return u;
    });
  },

  extractPayload(rawText, opts = {}) {
    const parsed = JSON.parse(rawText);
    if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.umas)) {
      return {
        kind: 'backup', umas: parsed.umas, lineup: parsed.lineup || null,
        oppRatingRaw: parsed.oppRatingRaw, oppBonusOverrideRaw: parsed.oppBonusOverrideRaw, supportBonusRaw: parsed.supportBonusRaw,
        retentionTargetRaw: parsed.retentionTargetRaw, pinnedSlots: parsed.pinnedSlots, presets: parsed.presets
      };
    }
    const list = Array.isArray(parsed) ? parsed
      : parsed?.trained_chara_array || parsed?.data?.trained_chara_array || parsed?.trained_chara || null;
    if (!list) throw new Error('JSON must be a trained_chara_data.json array or an optimizer backup object.');
    const valid = list.filter(x => x && typeof x === 'object' && ('card_id' in x || 'rank_score' in x || 'skill_array' in x));
    if (!valid.length) throw new Error('No valid trained character entries found in JSON.');
    return { kind: 'game_dump', umas: this.disambiguate(valid.map(x => this.parseRaw(x, opts))), lineup: null };
  }
};

function getCharaKey(u) {
  return (u.charaBaseId && safeNum(u.charaBaseId, 0) > 0) ? `c:${u.charaBaseId}` : `id:${u.id}`;
}

function runSolver(ctx = {}) {
  const t0 = performance.now();
  const mode = ctx.mode || 'expected';
  const pool = Array.isArray(ctx.umas) ? ctx.umas : [];
  if (pool.length < 2) return null;
  const byId = ctx.byId instanceof Map ? ctx.byId : new Map(pool.map(u => [u.id, u]));
  const curLineup = ctx.lineup || { Sprint: [], Mile: [], Medium: [], Long: [], Dirt: [] };
  const curPinned = ctx.pinnedSlots || createEmptyPinned();
  const rawOpp = ctx.oppRatingRaw ?? '';
  const rawSup = ctx.supportBonusRaw ?? '0';
  const rawRet = ctx.retentionTargetRaw ?? '0';
  const rawOppOvr = ctx.oppBonusOverrideRaw ?? '';

  const pinnedByTrack = createEmptyPinned();
  const allPinnedIds = new Set();
  Config.TRACKS.forEach(t => {
    for (let i = 0; i < 3; i++) {
      const pid = curPinned?.[t]?.[i];
      if (pid && curLineup?.[t]?.[i] === pid && byId.has(pid)) {
        pinnedByTrack[t][i] = pid;
        allPinnedIds.add(pid);
      }
    }
  });

  const keyToBit = new Map();
  let bitIdx = 0n;
  const bitMask = new Map();
  const baseScores = new Map();
  const activePool = [];

  pool.forEach(u => {
    const k = getCharaKey(u);
    if (!keyToBit.has(k)) { keyToBit.set(k, 1n << bitIdx++); }
    bitMask.set(u.id, keyToBit.get(k));
    const ev = ScoringEngine.evaluateSingle(u, false, mode);
    baseScores.set(u.id, ev.baseScore - ev.rushedPenalty);
    if (!u.excludedFromSolver || allPinnedIds.has(u.id)) activePool.push(u);
  });
  activePool.sort((a, b) => baseScores.get(b.id) - baseScores.get(a.id));

  let globalPinMask = 0n;
  allPinnedIds.forEach(pid => { globalPinMask |= bitMask.get(pid) || 0n; });

  const baseNums = ScoringEngine.getNumbers(curLineup, byId, null, rawOpp, rawSup, rawRet, rawOppOvr);
  const baseEffRatings = new Map();
  activePool.forEach(u => baseEffRatings.set(u.id, ScoringEngine.effectiveTeamRating(u).effectiveRating));
  const top15Rating = [...activePool]
    .sort((a, b) => baseEffRatings.get(b.id) - baseEffRatings.get(a.id))
    .slice(0, 15).reduce((s, u) => s + baseEffRatings.get(u.id), 0);
  const refNums = { ...baseNums, oppBonus: baseNums.hasOppOverride ? baseNums.oppBonus : ScoringEngine.oppBonus(baseNums.ownRating > 0 ? baseNums.ownRating : top15Rating, baseNums.oppRating) };

  const candidatesByTrack = {};
  const trackMetaByTrack = {};
  Config.TRACKS.forEach(track => {
    const pins = pinnedByTrack[track];
    const pinnedEntries = [];
    let trackPinMask = 0n;
    for (let i = 0; i < 3; i++) {
      if (pins[i]) {
        const u = byId.get(pins[i]);
        if (u) { pinnedEntries.push({ slotIdx: i, uma: u }); trackPinMask |= bitMask.get(u.id); }
      }
    }
    const forbiddenOther = globalPinMask ^ trackPinMask;
    const openSlots = [0, 1, 2].filter(i => !pins[i]);
    const needed = openSlots.length;
    const isGradeB = u => {
      const { aptitudes } = ScoringEngine.normalizeAptStats(u);
      return (track === 'Dirt' ? aptitudes.dirt : aptitudes.turf) >= 6 && (track === 'Dirt' ? aptitudes.Mile : aptitudes[track]) >= 6;
    };

    let rawElig = activePool.filter(u => !u.excludedFromSolver && u.eligible?.includes(track) && isGradeB(u) && ((bitMask.get(u.id) & globalPinMask) === 0n));
    if (rawElig.length < needed) {
      const extra = activePool.filter(u => !u.excludedFromSolver && isGradeB(u) && ((bitMask.get(u.id) & globalPinMask) === 0n) && !rawElig.some(e => e.id === u.id));
      rawElig = [...rawElig, ...extra].slice(0, 18);
    }
    if (rawElig.length < needed && activePool.length <= 4) {
      const extra = activePool.filter(u => !u.excludedFromSolver && ((bitMask.get(u.id) & globalPinMask) === 0n) && !rawElig.some(e => e.id === u.id));
      rawElig = [...rawElig, ...extra].slice(0, 18);
    }

    const trackCache = new Map();
    trackMetaByTrack[track] = trackCache;
    const getTrackMeta = u => {
      let m = trackCache.get(u.id);
      if (!m) {
        const ev = ScoringEngine.evaluateSingle(u, false, mode, track);
        m = {
          net: ev.baseScore - ev.rushedPenalty,
          effectiveRating: ScoringEngine.effectiveTeamRating(u, track).effectiveRating,
          rushedPenalty: ev.rushedPenalty
        };
        trackCache.set(u.id, m);
      }
      return m;
    };
    const trackNet = u => getTrackMeta(u).net;
    const bestByCS = new Map();
    rawElig.forEach(u => {
      const k = `${getCharaKey(u)}|${u.style}`;
      if (!bestByCS.has(k) || trackNet(u) > trackNet(bestByCS.get(k))) bestByCS.set(k, u);
    });
    const deduped = Array.from(bestByCS.values()).sort((a, b) => trackNet(b) - trackNet(a));

    const capped = [];
    const seen = new Set();
    Config.STYLES.forEach(st => {
      deduped.filter(u => u.style === st).slice(0, 4).forEach(u => { if (!seen.has(u.id)) { seen.add(u.id); capped.push(u); } });
    });
    for (let i = 0; i < deduped.length && capped.length < 18; i++) {
      if (!seen.has(deduped[i].id)) { seen.add(deduped[i].id); capped.push(deduped[i]); }
    }

    const k = Math.min(needed, capped.length);
    const groups = [];
    (function comb(start, chosen, mask) {
      if (chosen.length === k) { groups.push([...chosen]); return; }
      for (let i = start; i < capped.length; i++) {
        const b = bitMask.get(capped[i].id);
        if (((mask | forbiddenOther) & b) !== 0n) continue;
        chosen.push(capped[i]); comb(i + 1, chosen, mask | b); chosen.pop();
      }
    })(0, [], trackPinMask);
    if (!groups.length) groups.push([]);

    function permute(arr) {
      if (arr.length <= 1) return [arr];
      const out = [];
      for (let i = 0; i < arr.length; i++) {
        const rest = arr.filter((_, idx) => idx !== i);
        for (const p of permute(rest)) out.push([arr[i], ...p]);
      }
      return out;
    }

    const triples = groups.map(grp => {
      const full = [...pinnedEntries.map(pe => pe.uma), ...grp];
      const distinctStyles = new Set(full.map(u => u.style)).size;
      let bestIds = [], bestScore = -1, wonTrack = false;
      for (const p of permute(grp)) {
        const slots = [null, null, null];
        pinnedEntries.forEach(pe => { slots[pe.slotIdx] = pe.uma.id; });
        let cur = 0;
        openSlots.forEach(si => { if (cur < p.length) slots[si] = p[cur++].id; });
        const compact = slots.filter(Boolean);
        const ev = ScoringEngine.evaluateTrack(track, compact, refNums, mode, byId);
        if (ev.trackTotal > bestScore) { bestScore = ev.trackTotal; bestIds = compact; wonTrack = ev.wonTrack; }
      }
      let mask = trackPinMask, ratingSum = 0, rushedSum = 0;
      full.forEach(u => { const m = getTrackMeta(u); mask |= bitMask.get(u.id); ratingSum += m.effectiveRating; rushedSum += m.rushedPenalty; });
      return { ids: bestIds, mask, ratingSum, rushedSum, distinctStyles, score: bestScore, wonTrack };
    });

    triples.sort((a, b) => (b.distinctStyles - a.distinctStyles) || (b.score - a.score));
    candidatesByTrack[track] = triples.slice(0, 18);
  });

  const order = [...Config.TRACKS].sort((a, b) => candidatesByTrack[a].length - candidatesByTrack[b].length);
  const maxRem = new Array(order.length + 1).fill(0);
  const maxRemRushed = new Array(order.length + 1).fill(0);
  const minRemR = new Array(order.length + 1).fill(0);
  for (let j = order.length - 1; j >= 0; j--) {
    const opts = candidatesByTrack[order[j]];
    let ms = 0, mru = 0, mr = Infinity;
    opts.forEach(o => {
      if (o.score > ms) ms = o.score;
      if (o.rushedSum > mru) mru = o.rushedSum;
      if (o.ratingSum < mr) mr = o.ratingSum;
    });
    maxRem[j] = maxRem[j + 1] + ms;
    maxRemRushed[j] = maxRemRushed[j + 1] + mru;
    minRemR[j] = minRemR[j + 1] + (Number.isFinite(mr) ? mr : 0);
  }

  let bestGrand = -1, bestLineup = null, nodes = 0;
  const MAX_NODES = 6000;

  function search(depth, used, map, approx, wins, rSum, rushed) {
    if (nodes++ > MAX_NODES) return;
    if (depth === order.length) {
      const exactOpp = baseNums.hasOppOverride ? baseNums.oppBonus : ScoringEngine.oppBonus(rSum, baseNums.oppRating);
      const exactNums = { ...baseNums, oppBonus: exactOpp };
      let total = wins >= 3 ? 10000 * (1 + exactOpp) : 0;
      let runStreak = 0;
      for (let i = 0; i < Config.TRACKS.length; i++) {
        const trName = Config.TRACKS[i];
        const res = ScoringEngine.evaluateTrack(trName, map[trName], exactNums, mode, byId, null, runStreak);
        runStreak = res.streakCount;
        total += res.trackTotal;
      }
      if (total > bestGrand) { bestGrand = total; bestLineup = { ...map }; }
      return;
    }
    const t = order[depth], opts = candidatesByTrack[t], remTracks = order.length - depth;
    const maxOpp = baseNums.hasOppOverride ? baseNums.oppBonus : ScoringEngine.oppBonus(rSum + minRemR[depth], baseNums.oppRating);
    const maxStreak = Config.WINSTREAK_BY_COUNT[Math.min(5, wins + remTracks)] || 0;
    const oppRatio = Math.max(1, (1 + maxOpp + maxStreak) / (1 + refNums.oppBonus));
    const maxVic = (wins + remTracks >= 3) ? 10000 * (1 + maxOpp) : 0;
    if ((approx + maxRem[depth]) * oppRatio + (rushed + maxRemRushed[depth]) * (oppRatio - 1) + maxVic <= bestGrand) return;

    let found = false;
    for (let i = 0; i < opts.length; i++) {
      if (nodes > MAX_NODES) break;
      const o = opts[i];
      if ((used & o.mask) !== 0n) continue;
      found = true;
      map[t] = o.ids;
      search(depth + 1, used | o.mask, map, approx + o.score, wins + (o.wonTrack ? 1 : 0), rSum + o.ratingSum, rushed + o.rushedSum);
    }
    if (!found) {
      const pins = pinnedByTrack[t];
      const slots = [null, null, null];
      let fMask = 0n, fR = 0, fRu = 0;
      const tCache = trackMetaByTrack[t] || new Map();
      const getFallbackMeta = u => {
        let m = tCache.get(u.id);
        if (!m) {
          const ev = ScoringEngine.evaluateSingle(u, false, mode, t);
          m = {
            net: ev.baseScore - ev.rushedPenalty,
            effectiveRating: ScoringEngine.effectiveTeamRating(u, t).effectiveRating,
            rushedPenalty: ev.rushedPenalty
          };
          tCache.set(u.id, m);
        }
        return m;
      };
      for (let i = 0; i < 3; i++) {
        if (pins[i] && byId.has(pins[i])) {
          const pu = byId.get(pins[i]);
          const m = getFallbackMeta(pu);
          slots[i] = pins[i]; fMask |= bitMask.get(pins[i]); fR += m.effectiveRating; fRu += m.rushedPenalty;
        }
      }
      for (let i = 0; i < 3; i++) {
        if (slots[i]) continue;
        for (const u of activePool) {
          if (u.excludedFromSolver) continue;
          const b = bitMask.get(u.id);
          if (((used | fMask | globalPinMask) & b) === 0n) {
            const m = getFallbackMeta(u);
            slots[i] = u.id; fMask |= b; fR += m.effectiveRating; fRu += m.rushedPenalty; break;
          }
        }
      }
      const compact = slots.filter(Boolean);
      const ev = ScoringEngine.evaluateTrack(t, compact, refNums, mode, byId);
      map[t] = compact;
      search(depth + 1, used | fMask, map, approx + ev.trackTotal, wins + (ev.wonTrack ? 1 : 0), rSum + fR, rushed + fRu);
    }
  }

  search(0, 0n, {}, 0, 0, 0, 0);
  if (!bestLineup) return null;

  const before = ScoringEngine.evaluateMatch(curLineup, mode, byId, null, rawOpp, rawSup, rawRet, rawOppOvr);
  const after = ScoringEngine.evaluateMatch(bestLineup, mode, byId, null, rawOpp, rawSup, rawRet, rawOppOvr);
  return {
    proposedLineup: bestLineup,
    pinnedCount: allPinnedIds.size,
    hitNodeCap: nodes > MAX_NODES,
    nodes,
    solveMs: Math.max(0.1, +(performance.now() - t0).toFixed(1)),
    before, after,
    delta: after.grandTotal - before.grandTotal
  };
}