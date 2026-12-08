/**
 * Deterministic Harness Tools exposed to DeepSeek Function Calling.
 * Includes:
 *  - Match state overview & live reveal tracking
 *  - Lieutenant & open-weapon elimination analyzer
 *  - Single & Multi-Marker Combination Solver + Marker Nature Diagnosis
 *  - Bilingual local unit/skill/weapon search across enemy or any faction
 *  - Offline N5.3 & ITS18 rules search + Live Infinity Wiki N5 search
 */

import { getFactionData, getGlossary, flattenFactionOptions, resolveFaction } from '../data/db.js';
import {
  computeBudgetSnapshot,
  getOptionAvaRemaining,
  isDeploymentPhaseCombatJump,
  isIllegalLoneGJumper,
} from '../engine/match-state.js';
import { analyzeLieutenants, isOpenSignatureCompatible } from '../engine/lt-analyzer.js';
import { solveMarkerQuery, extractPerimeterDeployables } from '../engine/marker-solver.js';
import { searchRulesAndMissions } from '../engine/rules-search.js';
import { vectorSearch, stripDiacritics, compactKey } from '../engine/vector-search.js';

// Colloquial Chinese tactical slang -> English search terms for unit/skill lookup
const SLANG_TO_EN = [
  ['迷彩', 'camouflage'],
  ['隐身', 'camouflage'],
  ['无拟态', 'mimetism0'],
  ['拟态', 'mimetism'],
  ['布雷', 'minelayer'],
  ['地雷', 'mine'],
  ['雷手', 'minelayer'],
  ['诱饵', 'decoy'],
  ['假标', 'decoy'],
  ['狂怒捕手', 'madtraps'],
  ['疯夹', 'madtraps'],
  ['考拉', 'crazykoala'],
  ['鹦鹉', 'wildparrot'],
  ['中继器', 'repeater'],
  ['快熊猫', 'fastpanda'],
  ['炮台', 'armed turret'],
  ['胸雷', 'chest mine'],
  ['空投熊', 'drop bears'],
  ['迪斯科', 'disco baller'],
  ['布雷器', 'mine dispenser'],
  ['警戒', 'perimeter'],
  ['全息幻影', 'holoprojector'],
  ['全息投影', 'holoprojector'],
  ['全息伪装', 'holomask'],
  ['全息', 'holo'],
  ['冒充', 'impersonation'],
  ['隐藏部署', 'hidden deployment'],
  ['隐蔽部署', 'hidden deployment'],
  ['桌下', 'hidden deployment'],
  ['空降', 'combat jump'],
  ['伞兵', 'parachutist'],
  ['伞降', 'parachutist'],
  ['跳伞', 'parachutist'],
  ['前布', 'forward deployment'],
  ['深入部署', 'forward deployment'],
  ['渗透', 'infiltration'],
  ['指挥链', 'chain of command'],
  ['反情报', 'counterintelligence'],
  ['多光谱', 'multispectral visor'],
  ['多光', 'multispectral visor'],
  ['传感器', 'sensor'],
  ['生物目镜', 'biometric visor'],
  ['生体识别', 'biometric visor'],
  ['狙击', 'sniper'],
  ['狙', 'sniper'],
  ['机枪', 'machine gun'],
  ['吐火', 'spitfire'],
  ['速射', 'spitfire'],
  ['霰弹', 'shotgun'],
  ['冲锋枪', 'submachine gun'],
  ['喷火', 'flamethrower'],
  ['导弹', 'missile launcher'],
  ['火箭', 'rocket'],
  ['黑客', 'hacker'],
  ['医生', 'doctor'],
  ['军医', 'paramedic'],
  ['工程', 'engineer'],
  ['观测', 'forward observer'],
  ['尉官', 'lieutenant'],
  // High-frequency Chinese unit nicknames (DeepSeek handles all 46 factions semantically!)
  ['雷公', 'lei gong'],
  ['虎兵', 'tiger soldiers'],
  ['鬼狼', 'guilang'],
  ['浑沌', 'hundun'],
  ['混沌', 'hundun'],
  ['龙牙', 'long ya'],
  ['道匪', 'daofei'],
  ['黑道', 'hac tao'],
  ['古丹', 'gudan'],
  ['孤胆', 'gudan'],
  ['苏尔萨', 'sulsa'],
  ['天狗', 'tian gou'],
  ['陆端', 'lu duan'],
  ['鹿端', 'lu duan'],
  ['银蛇', 'silver snakes'],
  ['野兽猎人', 'beasthunters'],
  ['高强', 'qiang gao'],
  ['辟邪', 'bixie'],
  ['少林', 'shaolin'],
  ['梁凯', 'liang kai'],
  ['差役', 'chaiyi'],
  ['鬼怪', 'dokkaebi'],
  ['暗鸦', 'shadowcrow'],
  ['黑鸦', 'shadowcrow'],
  ['耕月', 'moonraker'],
  ['月耕', 'moonraker'],
  ['夜影', 'nightshade'],
  ['剃刀', 'razor'],
  ['鸦眼', 'raveneye'],
  ['宁录', 'nimrod'],
  ['埃普西隆', 'epsilon'],
  ['黑衣', 'ment agent'],
  ['匪帮', 'gangbuster'],
  ['天狼星', 'sirius'],
  ['赛博幽灵', 'cyberghost'],
  ['瓦兰吉', 'varangian'],
  ['阿雅尔', 'ayyar'],
  ['法赞', 'farzan'],
  ['费达伊', 'fiday'],
  ['戴拉米', 'daylami'],
  ['巴里德', 'barid'],
  ['狮身人面', 'sphinx'],
  ['斯芬克斯', 'sphinx'],
  ['裹尸布', 'shrouded'],
  ['夜魔', 'noctifer'],
  ['卡利班', 'caliban'],
  ['娜迦', 'naga'],
  ['达修', 'dasyu'],
  ['阿修罗', 'asura'],
  ['后人类', 'post humans'],
  ['达特', 'dart'],
  ['斯特列洛克', 'streloks'],
  ['坦克猎手', 'tankhunters'],
  ['老兵哥萨克', 'veteran kazaks'],
  ['华莱士', 'wallace'],
  ['萨拉丁', 'saladin'],
  ['目付', 'metsuke'],
  ['阿依达', 'aida'],
];

const SIDEARM_WEAPON_RE = /^(?:pistol|heavy pistol|breaker pistol|viral pistol|stun pistol|ap heavy pistol|cc weapon|shock cc weapon|ap cc weapon|knife|flash pulse|smoke grenades|eclipse grenades|grenades|d-charges|para cc weapon)$/i;

function pickKeyWeapons(weapons, limit = 4) {
  const list = [...new Set(weapons || [])];
  const primary = list.filter((w) => !SIDEARM_WEAPON_RE.test(w.trim()));
  const sidearms = list.filter((w) => SIDEARM_WEAPON_RE.test(w.trim()));
  return [...primary, ...sidearms].slice(0, limit);
}

function buildOptionRoleTags(o) {
  const f = o?.flags || {};
  const tags = [];
  if (f.lt) tags.push(f.ltExtra ? `Lt(${f.ltExtra})` : 'Lt');
  if (f.coc) tags.push('CoC');
  if (f.hiddenDeploy) tags.push('HD');
  if (f.camo) tags.push(f.camoOneUse ? 'Camo(1Use)' : 'Camo');
  if (f.seedEmbryo) tags.push('Hatching');
  if (f.decoy > 0) tags.push(`Decoy(${f.decoy})`);
  if (f.holoprojector) tags.push('Holoprojector');
  if (f.holomask) tags.push('HoloMask');
  if (f.impersonation) tags.push(f.impersonation);
  if (f.minelayer) {
    const mlCnt = f.minelayerCount || 1;
    const mlItems = f.mines?.length ? f.mines.join('/') : (extractPerimeterDeployables(o).join('/') || '雷');
    tags.push(`${mlCnt > 1 ? `Minelayer(${mlCnt})` : 'Minelayer'}:${mlItems}`);
  }
  if (f.infiltration) tags.push(f.superiorInfil ? 'Superior Infil' : f.inferiorInfil ? 'Inferior Infil' : 'Infil');
  else if (f.fdInches > 0) tags.push(`FD+${f.fdInches}"`);
  if (isDeploymentPhaseCombatJump(f, o.unitId)) tags.push('部署阶段CJ(T1产令)');
  else if (f.combatJump) tags.push('Combat Jump');
  else if (f.parachutist) tags.push('Parachutist');
  if (f.tacticalAwareness) tags.push('TA+1');
  if (f.nco) tags.push('NCO');
  if (f.camo || f.seedEmbryo || f.hiddenDeploy || f.decoy > 0) {
    if ((f.mimetism || 0) <= -6) tags.push('Mim-6');
    else if ((f.mimetism || 0) <= -3) tags.push('Mim-3');
    else tags.push('无拟态(0)');
  }
  return tags;
}

function collectMarkerMeta(rec, f, opt = null) {
  if (f.camo) rec.markerRoles.add(f.camoOneUse ? '迷彩(1Use)' : '迷彩');
  if (f.seedEmbryo) rec.markerRoles.add('孵卵迷彩(S2标)');
  if (f.camo || f.seedEmbryo || f.hiddenDeploy || f.decoy > 0) {
    if ((f.mimetism || 0) <= -6) rec.markerRoles.add('拟态-6');
    else if ((f.mimetism || 0) <= -3) rec.markerRoles.add('拟态-3');
    else rec.markerRoles.add('无拟态(0)');
  }
  if (f.minelayer) {
    const mlCnt = f.minelayerCount || 1;
    const mines = f.mines?.length ? f.mines : [];
    const perims = extractPerimeterDeployables(opt || { flags: f });
    if (mines.length) {
      rec.markerRoles.add(`布雷${mlCnt > 1 ? `(${mlCnt})` : ''}(${mines.join('/')})`);
    } else if (perims.length) {
      rec.markerRoles.add(`开局部署${mlCnt > 1 ? `(${mlCnt})` : ''}(${perims.join('/')}·非迷彩)`);
    } else {
      rec.markerRoles.add(`布雷${mlCnt > 1 ? `(${mlCnt})` : ''}`);
    }
  }
  if (f.decoy > 0) rec.markerRoles.add(`Decoy(${f.decoy})诱饵`);
  if (f.holoprojector) rec.markerRoles.add('全息幻影(3标)');
  if (f.holomask) rec.markerRoles.add('全息伪装');
  if (f.impersonation) rec.markerRoles.add(`冒充(${f.impersonation})`);
  if (f.hiddenDeploy) rec.markerRoles.add('隐藏部署HD');
  if (f.fdInches > 0) rec.markerRoles.add(`前布+${f.fdInches}"`);
  if (f.infiltration) rec.markerRoles.add(f.superiorInfil ? '高级渗透' : f.inferiorInfil ? '劣质渗透' : '渗透');
  if (isDeploymentPhaseCombatJump(f, opt?.unitId)) rec.markerRoles.add('部署阶段空投桩(T1产令)');
  else if (f.combatJump) rec.markerRoles.add('战斗突降');
  else if (f.parachutist) rec.markerRoles.add('伞兵');

  const mlCnt = f.minelayer && (f.mines?.length || 0) > 0 ? (f.minelayerCount || 1) : 0;
  let m = 1;
  if (f.camo || f.seedEmbryo) m = 1 + (f.decoy || 0) + mlCnt;
  else if (f.decoy > 0) m = 1 + f.decoy + mlCnt;
  else if (f.holoprojector) m = 3;
  else if (f.impersonation) m = 1 + mlCnt;
  else if (mlCnt > 0) m = mlCnt;
  if (m > rec.maxMarkersPerCopy) rec.maxMarkersPerCopy = m;
}

/**
 * Bilingual search over a faction's units/options (100% space-, case-, diacritic-,
 * and punctuation-insensitive, supporting Chinese slang + English names/weapons/skills).
 */
export async function searchFactionUnits(factionData, query, { includeMercs = false } = {}) {
  const glossary = await getGlossary();
  const raw = stripDiacritics(query).trim().toLowerCase();
  const rawCompact = compactKey(query);
  const opts = flattenFactionOptions(factionData, {
    includeMercs,
    includeSpecOps: false,
    includeTeamOps: true,
  });

  // Detect exact Mim-0 stealth/camo queries ("无拟态", "camo0", "迷彩0", "mimetism0") so "拟态" substring never pollutes them!
  const isStrictMim0Query = /^(?:无拟态|没拟态|0拟态|camo\s*0|迷彩\s*0|mimetism\s*0|mim\s*0)$/i.test(raw);

  // Expand Chinese & compact English query into equivalents
  const expandedTerms = new Set();
  if (isStrictMim0Query) {
    expandedTerms.add('mimetism0');
    expandedTerms.add('无拟态');
  } else {
    if (raw) expandedTerms.add(raw);
    if (rawCompact) expandedTerms.add(rawCompact);
    for (const tok of raw.split(/[\s,，/]+/).filter(Boolean)) {
      expandedTerms.add(tok);
      const tokC = compactKey(tok);
      if (tokC) expandedTerms.add(tokC);
      const hasNoMim = /无拟态|没拟态|0拟态|mimetism\s*0|camo\s*0|迷彩\s*0/i.test(tok);
      for (const [zh, en] of SLANG_TO_EN) {
        if (zh === '拟态' && hasNoMim) continue; // Prevent "无拟态" from matching generic "拟态" -> mimetism!
        if (tok.includes(zh) || rawCompact.includes(compactKey(zh))) {
          expandedTerms.add(en);
          expandedTerms.add(compactKey(en));
        }
      }
      for (const dict of [glossary.skills, glossary.equipment, glossary.weapons, glossary.types]) {
        for (const [zh, en] of Object.entries(dict || {})) {
          const zhC = compactKey(zh);
          if (zhC === '拟态' && hasNoMim) continue;
          if ((zhC && tokC.includes(zhC)) || (zhC && zhC.includes(tokC) && tokC.length >= 2)) {
            expandedTerms.add(en.toLowerCase());
            expandedTerms.add(compactKey(en));
          }
        }
      }
    }
  }

  const terms = [...expandedTerms].filter((t) => t.length >= 2);
  const byUnit = new Map();

  for (const o of opts) {
    const f = o.flags;
    if (isStrictMim0Query) {
      const isStealthMim0 = (f.mimetism || 0) === 0 && (f.camo || f.seedEmbryo || f.hiddenDeploy || f.decoy > 0);
      if (!isStealthMim0) continue;
    }
    const extraTags = [];
    if (f.camo) extraTags.push('camouflage camo 迷彩');
    if (f.seedEmbryo) extraTags.push('seed embryo transmutation hatching camo 迷彩 孵卵');
    if (f.camo || f.seedEmbryo || f.hiddenDeploy || f.decoy > 0) {
      if ((f.mimetism || 0) <= -6) extraTags.push('mimetism-6 mim-6 拟态-6');
      else if ((f.mimetism || 0) <= -3) extraTags.push('mimetism-3 mim-3 拟态-3');
      else extraTags.push('mimetism0 mim0 无拟态');
    }
    if (f.minelayer) extraTags.push('minelayer 布雷 地雷');
    if (extractPerimeterDeployables(o).length > 0) extraTags.push('perimeter deployable 警戒 部署物');
    if (f.decoy > 0) extraTags.push(`decoy 诱饵 假标 decoy(${f.decoy})`);
    if (f.holoprojector) extraTags.push('holoprojector holoecho holo 全息 幻影');
    if (f.holomask) extraTags.push('holomask holo 全息伪装 壳子');
    if (f.impersonation) extraTags.push(`impersonation imp 冒充 ${f.impersonation}`);
    if (f.hiddenDeploy) extraTags.push('hidden deployment hd 隐藏部署 桌下');
    if (f.combatJump || f.parachutist) extraTags.push('combat jump parachutist airborne 空降 伞兵');
    if (f.fdInches > 0) extraTags.push(`forward deployment fd+${f.fdInches} 前布`);
    if (f.infiltration) extraTags.push('infiltration 渗透');
    if (f.lt) extraTags.push('lieutenant lt 尉官');
    if (f.coc) extraTags.push('chain of command coc 指挥链');

    const blobRaw = [o.unitName, o.groupName, o.optionName, o.type, ...o.weapons, ...o.skills, ...o.equip, ...extraTags].join(' ');
    const blob = stripDiacritics(blobRaw).toLowerCase();
    const blobCompact = compactKey(blobRaw);

    let score = 0;
    if (!terms.length) {
      score = 1;
    } else {
      const uLower = stripDiacritics(o.unitName).toLowerCase();
      const uCompact = compactKey(o.unitName);
      const oLower = stripDiacritics(`${o.groupName || ''} ${o.optionName || ''}`).toLowerCase();
      const oCompact = compactKey(`${o.groupName || ''} ${o.optionName || ''}`);
      if (rawCompact.length >= 2) {
        if (uCompact === rawCompact) score += 40;
        else if (oCompact === rawCompact) score += 32;
        else if (uCompact.includes(rawCompact) || rawCompact.includes(uCompact) && uCompact.length >= 4) score += 20;
        else if (oCompact.includes(rawCompact)) score += 16;
      }
      for (const t of terms) {
        const tCompact = compactKey(t);
        if (uLower.includes(t) || (tCompact.length >= 2 && uCompact.includes(tCompact))) score += 12;
        else if (oLower.includes(t) || (tCompact.length >= 2 && oCompact.includes(tCompact))) score += 8;
        else if (blob.includes(t) || (tCompact.length >= 2 && blobCompact.includes(tCompact))) score += 3;
      }
    }
    if (score <= 0) continue;

    if (!byUnit.has(o.unitId)) {
      byUnit.set(o.unitId, {
        unitId: o.unitId,
        unitName: o.unitName,
        type: o.type,
        ava: o.ava != null && Number(o.ava) >= 200 ? 'Total' : o.ava,
        stats: o.stats,
        baseSkills: o.baseSkills,
        baseEquip: o.baseEquip,
        markerRoles: new Set(),
        maxMarkersPerCopy: 1,
        bestScore: 0,
        options: [],
      });
    }
    const rec = byUnit.get(o.unitId);
    if (score > rec.bestScore) rec.bestScore = score;
    collectMarkerMeta(rec, f, o);

    const hasCarryMineWeapon = (o.weapons || []).some((w) => /\bmine\b|\bmines\b|cybermine/i.test(w));
    rec.options.push({
      groupId: o.groupId,
      groupName: o.groupName,
      optionId: o.optionId,
      optionName: o.optionName,
      pts: o.pts,
      swc: o.swc,
      weapons: o.weapons,
      skills: o.skills,
      optionSkills: o.optionSkills,
      equip: o.equip,
      flags: o.flags,
      roleTags: buildOptionRoleTags(o),
      isLt: f.lt,
      isMinelayer: f.minelayer,
      canDeployMineAtStart: Boolean(f.minelayer && (f.mines?.length || 0) > 0),
      mineDeployNote: !f.minelayer && hasCarryMineWeapon ? '仅武器带雷·无Minelayer不可开局埋雷' : undefined,
    });
  }

  // If exact/slang/compactKey matching returns hits, OR if this was a strict Mim-0 filter (0 hits = genuine 0 Mim-0 units!), return directly
  if (byUnit.size > 0 || isStrictMim0Query) {
    return [...byUnit.values()]
      .sort((a, b) => b.bestScore - a.bestScore || a.unitName.localeCompare(b.unitName))
      .map((u) => ({
        ...u,
        markerRoles: [...u.markerRoles],
      }));
  }

  // Fallback: pure vector cosine similarity over all units in faction (with full markerRoles/maxMarkersPerCopy!)
  const groupedAll = new Map();
  for (const o of opts) {
    if (!groupedAll.has(o.unitId)) {
      groupedAll.set(o.unitId, {
        unitId: o.unitId,
        unitName: o.unitName,
        type: o.type,
        ava: o.ava != null && Number(o.ava) >= 200 ? 'Total' : o.ava,
        stats: o.stats,
        baseSkills: o.baseSkills,
        baseEquip: o.baseEquip,
        markerRoles: new Set(),
        maxMarkersPerCopy: 1,
        options: [],
        docParts: [o.unitName, o.groupName || '', o.type, ...(o.baseSkills || []), ...(o.baseEquip || [])],
      });
    }
    const g = groupedAll.get(o.unitId);
    collectMarkerMeta(g, o.flags, o);
    const hasCarryMineWeaponFb = (o.weapons || []).some((w) => /\bmine\b|\bmines\b|cybermine/i.test(w));
    g.options.push({
      groupId: o.groupId,
      groupName: o.groupName,
      optionId: o.optionId,
      optionName: o.optionName,
      pts: o.pts,
      swc: o.swc,
      weapons: o.weapons,
      skills: o.skills,
      optionSkills: o.optionSkills,
      equip: o.equip,
      flags: o.flags,
      roleTags: buildOptionRoleTags(o),
      isLt: o.flags.lt,
      isMinelayer: o.flags.minelayer,
      canDeployMineAtStart: Boolean(o.flags.minelayer && (o.flags.mines?.length || 0) > 0),
      mineDeployNote: !o.flags.minelayer && hasCarryMineWeaponFb ? '仅武器带雷·无Minelayer不可开局埋雷' : undefined,
    });
    g.docParts.push(o.optionName, ...(o.weapons || []), ...(o.optionSkills || []), ...(o.equip || []));
  }
  const docs = [...groupedAll.values()].map((u) => ({
    id: u.unitId,
    text: u.docParts.join(' '),
    payload: u,
  }));
  return vectorSearch(docs, raw || query, 10).map((r) => {
    const { docParts, ...clean } = r.payload;
    return {
      ...clean,
      markerRoles: [...clean.markerRoles],
    };
  });
}

/**
 * Build a compact, complete Hidden Threat & Tactical Index of an entire faction
 * filtered by remaining budget/AVA — used by BOTH the Intel Radar UI and DeepSeek!
 */
export function buildFactionTacticalIndex(
  factionData,
  enemyList = null,
  enemyRevealed = [],
  observedOrders = null
) {
  if (!factionData) return null;
  const budget = computeBudgetSnapshot(enemyList, enemyRevealed, factionData, observedOrders);
  const hasList = Boolean(enemyList);
  const opts = flattenFactionOptions(factionData, {
    includeMercs: false,
    includeSpecOps: false,
    includeTeamOps: true,
  });

  const buckets = {
    hiddenDeployment: new Map(),
    camoAndInfil: new Map(),
    minelayers: new Map(),
    decoysAndHolo: new Map(),
    impersonators: new Map(),
    airborne: new Map(),
    deploymentPhaseDrops: new Map(),
  };

  const addTo = (map, o, { ignoreAvaAndBudget = false, extraTag = null } = {}) => {
    const avaRem = getOptionAvaRemaining(o, budget, hasList);
    if (!ignoreAvaAndBudget && hasList && avaRem <= 0) return;
    const fitsDirect =
      ignoreAvaAndBudget || !hasList || (o.pts <= budget.remainingPtsMax && o.swc <= budget.remainingSwcMax + 0.01);
    const fitsOnlyViaHoloMask =
      !fitsDirect &&
      hasList &&
      (budget.holomaskPtsSlackMax > 0 || budget.holomaskSwcSlackMax > 0) &&
      o.pts <= (budget.holomaskAdjustedPtsMax ?? budget.remainingPtsMax) &&
      o.swc <= (budget.holomaskAdjustedSwcMax ?? budget.remainingSwcMax) + 0.01;
    if (!fitsDirect && !fitsOnlyViaHoloMask) return;
    const effExtraTag = extraTag || (fitsOnlyViaHoloMask ? '🎭需HoloMask伪装壳省分' : null);

    const mapKey = budget?.multiGroupUnitIds?.has?.(o.unitId) ? `${o.unitId}:${o.groupId}` : String(o.unitId);
    const displayName =
      budget?.multiGroupUnitIds?.has?.(o.unitId) && o.optionName && o.optionName !== o.unitName
        ? `${o.unitName} · ${o.optionName}`
        : o.unitName;

    if (!map.has(mapKey)) {
      map.set(mapKey, {
        unitId: o.unitId,
        groupId: o.groupId,
        unitName: displayName,
        type: o.type,
        avaRemaining: avaRem,
        s: o.flags.seedEmbryo ? 2 : (o.stats?.s ?? null),
        minPts: o.pts,
        maxPts: o.pts,
        minSwc: o.swc,
        maxSwc: o.swc,
        tags: new Set(),
        weapons: new Set(),
      });
    }
    const r = map.get(mapKey);
    r.minPts = Math.min(r.minPts, o.pts);
    r.maxPts = Math.max(r.maxPts, o.pts);
    r.minSwc = Math.min(r.minSwc, o.swc);
    r.maxSwc = Math.max(r.maxSwc, o.swc);
    if (o.flags.strategicDeployment) r.tags.add('StrategicDeploy(+4")');
    else if (o.flags.fdInches > 0) r.tags.add(`FD+${o.flags.fdInches}"`);
    if (o.flags.superiorInfil) r.tags.add('Superior Infil');
    else if (o.flags.inferiorInfil) r.tags.add('Inferior Infil');
    else if (o.flags.infiltration) {
      const iExtra = o.flags.infilPh ? `(PH=${o.flags.infilPh})` : o.flags.infilReRoll ? '(ReRoll)' : '';
      r.tags.add(`Infiltration${iExtra}`);
    }
    if (o.flags.camo) r.tags.add(o.flags.camoOneUse ? 'Camo(1Use)' : 'Camo');
    if (o.flags.seedEmbryo) r.tags.add('Hatching(S2标)');
    if (o.flags.hiddenDeploy) r.tags.add('HD');
    if (o.flags.camo || o.flags.seedEmbryo || o.flags.hiddenDeploy || o.flags.decoy > 0) {
      if ((o.flags.mimetism || 0) <= -6) r.tags.add('Mim-6');
      else if ((o.flags.mimetism || 0) <= -3) r.tags.add('Mim-3');
      else r.tags.add('无拟态(0)');
    }
    if (o.flags.minelayer) {
      const mlCnt = o.flags.minelayerCount || 1;
      const mlZoneTag = o.flags.impersonation
        ? 'IMP全场除敌DZ'
        : o.flags.infiltration
          ? '渗透区'
          : o.flags.fdInches > 0
            ? `0-${12 + o.flags.fdInches}"内`
            : '仅限DZ(0-12")';
      const mlPrefix = mlCnt > 1 ? `Minelayer(${mlCnt})` : 'Minelayer';
      if (o.flags.mines?.length) {
        r.tags.add(`${mlPrefix}(${o.flags.mines.join('/')}·雷-3,${mlZoneTag})`);
      } else {
        r.tags.add(`${mlPrefix}(${(o.flags.deployables || []).join('/') || '部署物'}·非迷彩标,${mlZoneTag})`);
      }
    }
    if (o.flags.decoy > 0) r.tags.add(`Decoy(${o.flags.decoy})`);
    if (o.flags.holoprojector) r.tags.add('Holoprojector(3标)');
    if (o.flags.holomask) r.tags.add('HoloMask');
    if (o.flags.impersonation) r.tags.add(o.flags.impersonation);
    if (isDeploymentPhaseCombatJump(o.flags, o.unitId)) r.tags.add('部署阶段Combat Jump(T1产令)');
    else if (o.flags.combatJump) r.tags.add('Combat Jump');
    else if (o.flags.parachutist) r.tags.add('Parachutist');
    if (o.flags.irregular) r.tags.add('Irregular');
    if (o.flags.tacticalAwareness) r.tags.add('TA+1');
    if (o.flags.impetuous) r.tags.add('Impetuous');
    if (o.flags.strategos) r.tags.add(`Strategos L${o.flags.strategos}`);
    if (o.flags.inspiringLeadership) r.tags.add('InspiringLeadership');
    if (o.flags.gJumper) r.tags.add('G:Jumper');
    if (o.flags.lt) r.tags.add(o.flags.ltExtra ? `Lt(${o.flags.ltExtra})` : '可作Lt');
    if (o.flags.coc) r.tags.add('CoC');
    if (effExtraTag) r.tags.add(effExtraTag);
    for (const w of pickKeyWeapons(o.weapons, 3)) r.weapons.add(w);
  };

  const visEntries = (enemyList?.entries || []).filter((e) => !e.isPeripheralCompanion);
  const excludedVisibleMinelayers = new Set();

  const isVisibleOnTableWithCompat = (o) => {
    const sameUnitEntries = visEntries.filter((e) => e.unitId === o.unitId);
    if (!sameUnitEntries.length) return { onTable: false, compat: false };
    const compat = sameUnitEntries.some((e) => {
      const canCheck =
        e.matchMethod === 'army_code' ||
        e.matchMethod === 'stat_fingerprint' ||
        e.matchMethod === 'stat_plus_ai' ||
        e.matchMethod === 'deepseek_semantic' ||
        e.hasOpenWeaponsInSource;
      return !canCheck || isOpenSignatureCompatible(e, o);
    });
    return { onTable: true, compat };
  };

  const classifyMinelayerForList = (o) => {
    const isStealthBody =
      o.flags.camo ||
      o.flags.hiddenDeploy ||
      o.flags.holomask ||
      o.flags.holoprojector ||
      o.flags.decoy > 0 ||
      Boolean(o.flags.impersonation) ||
      o.flags.seedEmbryo;
    if (isStealthBody) return { allowed: true, visibleAlready: false };
    if (!hasList) return { allowed: true, visibleAlready: false };
    // Non-stealth Minelayer (e.g. Silver Snake Boarding Shotgun) MUST appear on Courtesy List with compatible weapons!
    const { onTable, compat } = isVisibleOnTableWithCompat(o);
    if (!onTable) return { allowed: false, visibleAlready: false };
    if (!compat) {
      excludedVisibleMinelayers.add(`${o.unitName} (明面武器与布雷版不符，已排除)`);
      return { allowed: false, visibleAlready: false };
    }
    return { allowed: true, visibleAlready: true };
  };

  for (const o of opts) {
    const f = o.flags;
    if (hasList && isIllegalLoneGJumper(o, opts, enemyList, enemyRevealed)) continue;
    if (f.hiddenDeploy) addTo(buckets.hiddenDeployment, o);
    // When enemy Courtesy List is imported, NEVER leak pure open-info Infiltration units (no Camo/HD/HoloMask/IMP,
    // e.g. OSS Andromeda) into the hidden dark pool — open troopers MUST appear on the Courtesy List!
    const isHiddenCamoOrInfil = hasList
      ? Boolean(f.camo || f.seedEmbryo)
      : Boolean(f.camo || f.seedEmbryo || f.infiltration);
    if (isHiddenCamoOrInfil) addTo(buckets.camoAndInfil, o);
    if (f.minelayer) {
      const mlState = classifyMinelayerForList(o);
      if (mlState.allowed) {
        addTo(buckets.minelayers, o, {
          ignoreAvaAndBudget: mlState.visibleAlready,
          extraTag: mlState.visibleAlready ? '明面已上桌·0分免费布雷' : null,
        });
      }
    }
    if (f.decoy > 0 || f.holoprojector || f.holomask) {
      // Open-info Holoprojector / Decoy (without Camo/HD/HoloMask/AD, e.g. Sforza / Kinnara opt1 / Metsuke):
      // deploys as visible duplicate models (NEVER as Camo Markers or off-table HD/AD)!
      const isStealthHiddenHolo = Boolean(
        f.camo || f.hiddenDeploy || f.holomask || f.impersonation || f.seedEmbryo || f.combatJump || f.parachutist
      );
      const isVisOpenHolo = hasList && !isStealthHiddenHolo && isVisibleOnTableWithCompat(o).onTable;
      addTo(buckets.decoysAndHolo, o, {
        ignoreAvaAndBudget: isVisOpenHolo,
        extraTag: isVisOpenHolo
          ? '明面已上桌·自带假标/全息'
          : hasList && !isStealthHiddenHolo
            ? '明面多模型分身(非迷彩标/非桌下·桌上未见同款多模型可排除)'
            : null,
      });
    }
    if (f.impersonation) addTo(buckets.impersonators, o);
    if (isDeploymentPhaseCombatJump(f, o.unitId)) {
      addTo(buckets.deploymentPhaseDrops, o);
    } else if (f.combatJump || f.parachutist) {
      addTo(buckets.airborne, o);
    }
  }

  const fmt = (map) =>
    [...map.values()]
      .map((r) => ({
        unitId: r.unitId,
        groupId: r.groupId ?? null,
        unitName: r.unitName,
        type: r.type,
        s: r.s,
        avaRemaining: r.avaRemaining,
        ptsRange: r.minPts === r.maxPts ? `${r.minPts}` : `${r.minPts}-${r.maxPts}`,
        swcRange: r.minSwc === r.maxSwc ? `${r.minSwc}` : `${r.minSwc}-${r.maxSwc}`,
        tags: [...r.tags],
        keyWeapons: pickKeyWeapons([...r.weapons], 4),
      }))
      .sort((a, b) => Number(a.ptsRange.split('-')[0]) - Number(b.ptsRange.split('-')[0]));

  return {
    factionId: factionData.id,
    factionName: factionData.name,
    budget: hasList
      ? {
          remainingPts: `${budget.remainingPtsMin}-${budget.remainingPtsMax}`,
          remainingSwc: `${budget.remainingSwcMin}-${budget.remainingSwcMax}`,
          holomaskPtsSlackMax: budget.holomaskPtsSlackMax || 0,
          holomaskAdjustedPtsMax: budget.holomaskAdjustedPtsMax ?? budget.remainingPtsMax,
          holomaskAdjustedSwcMax: budget.holomaskAdjustedSwcMax ?? budget.remainingSwcMax,
          holomaskUnitSummaries: budget.holomaskUnitSummaries || [],
          isOrderPoolObserved: Boolean(budget.isOrderPoolObserved),
          turnObservationMode: budget.turnObservationMode || 'going_first_blind',
          strategosExtraRegular: budget.strategosExtraRegular || 0,
          strategosExtraRegularRange: budget.strategosExtraRegularRange || null,
          orderGapTotal: budget.orderGapTotal,
          orderGapSource: budget.orderGapSource,
          observedTotalOrders: budget.observedTotalOrders,
          observedG1: budget.observedG1,
          observedG2: budget.observedG2,
          observedIrregular: budget.observedIrregular,
          observedLtOrders: budget.observedLtOrders,
          observedTacAware: budget.observedTacAware,
          observedImpetuous: budget.observedImpetuous,
          visibleCount: budget.visibleCount,
          visibleOrderGeneratingCount: budget.visibleOrderGeneratingCount,
          visibleNonOrderPeripheralCount: budget.visibleNonOrderPeripheralCount || 0,
          visibleRegularCount: budget.visibleRegularCount,
          visibleIrregularCount: budget.visibleIrregularCount,
          visibleTacAwareCount: budget.visibleTacAwareCount,
          visibleImpetuousCount: budget.visibleImpetuousCount,
          itsSlotsRemaining: budget.itsSlotsRemaining,
          specialOrderInsights: budget.specialOrderInsights,
          groupGaps: budget.groupGaps,
          deploymentPhaseDropUnits: budget.deploymentPhaseDropUnits,
          lockedLtUnit: budget.lockedLtUnit,
        }
      : null,
    hiddenDeployment: fmt(buckets.hiddenDeployment),
    camoAndInfil: fmt(buckets.camoAndInfil),
    minelayers: fmt(buckets.minelayers),
    excludedVisibleMinelayers: [...excludedVisibleMinelayers],
    decoysAndHolo: fmt(buckets.decoysAndHolo),
    impersonators: fmt(buckets.impersonators),
    airborne: fmt(buckets.airborne),
    deploymentPhaseDrops: fmt(buckets.deploymentPhaseDrops),
  };
}

export const HARNESS_TOOL_SCHEMAS = [
  {
    type: 'function',
    function: {
      name: 'get_match_overview',
      description: '获取当前对局状态：双方阵营、ITS18任务、敌方暗表明面单位、已翻开单位、剩余隐藏PTS/SWC与令数缺口。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'analyze_enemy_lieutenants',
      description: '确定性推演敌方暗表的可能尉官（含公开武器排假、壳子游戏数量、SWC约束、暗面迷彩/全息尉官、CoC/Holomask/反情报/NCO预警）。也可设 target="my_self_audit" 自检己方暗表。',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            enum: ['enemy', 'my_self_audit'],
            description: '默认 enemy 分析敌方；my_self_audit 模拟暗表反查己方尉官暴露度。',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'solve_marker_or_zone',
      description: '按敌方阵营、部署区域、标记类型、剪影尺寸、标记总数量和剩余预算/AVA，确定性输出：①标记定性诊断（真身/地雷/Decoy诱饵/全息/冒充）、②多标记组合拆解（如4个标=2×Moonraker+2颗雷！）、③单单位合法候选、④额外可能性与我方反制工具。凡用户提到多个迷彩标（如2个/3个/4个/一堆）务必准确传入 clusterCount！',
      parameters: {
        type: 'object',
        properties: {
          zone: {
            type: 'string',
            enum: ['dz', 'fd4', 'fd8', 'mid_own', 'outside_dz', 'enemy_half', 'airborne', 'any'],
            description: 'dz=0-12"(家/后排), fd4=12-16"(前布+4"区，自然含只放前4的FD+8与不冒险己半场渗透), fd8=16-20"(前布+8"区，自然含己半场渗透), mid_own=20-24"(中线/敌方己半场不冒险渗透), outside_dz=12-24"(部署区外到中线跨区散落), enemy_half=>24"(过线进我方半场), airborne=空降/侧翼, any=全场(0-48")',
          },
          markerType: {
            type: 'string',
            enum: ['camo', 'decoy', 'perimeter', 'hd', 'holo', 'imp', 'airborne', 'any'],
            description: 'camo=迷彩标/豆, decoy=诱饵(含明面与迷彩Decoy), perimeter=明面警戒/部署物(Madtrap/CrazyKoala/WildParrot/中继器/炮台), hd=隐藏部署/桌下, holo=全息/假人, imp=冒充, airborne=空降, any=不限',
          },
          silhouette: {
            type: 'integer',
            description: '剪影尺寸 S（0/1/2/3/4/5/6/7/8；Madtrap/Koala等部署物=S1，Long Ya=S3，Sphinx=S6，Cutters=S7，Maghariba=S8，Seed-Embryo迷彩标=S2），迷彩标未指明时通常填 2，不确定可传 null',
          },
          mimetism: {
            type: 'integer',
            enum: [0, -3, -6],
            description: '可选：Discover 时对手报出的拟态修正！0=无拟态迷彩（100%排除自带-3的地雷！）, -3=拟态-3（涵盖-3本体与自带-3的地雷）, -6=拟态-6（100%排除地雷，直锁重隐蔽本体！）。玩家未提拟态时省略或传 null。',
          },
          clusterCount: {
            type: 'integer',
            description: '用户看到的标记总数量（1~24）。非常关键！例如“前场散落5个迷彩标”传 5，“场上总共12个迷彩标”传 12，引擎会自动算多单位+地雷/诱饵骨架组合！',
          },
          proximityMode: {
            type: 'string',
            enum: ['unknown', 'clustered', 'dispersed'],
            description: '标记之间的 8" ZoC 间距关系！桌面默认填 unknown（玩家没量尺子看不出哪些标在彼此 8" 内，或分不清是地雷还是凑巧放一起）；明显贴得很近/扎堆时填 clustered（注意：<8" 只是不排除同源雷/诱饵，绝不排除多个独立迷彩真身扎堆！）；玩家明确说离得很远/超过8"时填 dispersed（引擎会硬排单兵多标组合）。',
          },
          respectBudget: {
            type: 'boolean',
            description: '是否按敌方暗表估算剩余PTS/SWC/AVA过滤，默认 true',
          },
        },
        required: ['zone'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_faction_tactical_index',
      description: '一次性获取敌方当前阵营/分队在剩余预算与AVA内的全部隐藏部署(HD)、迷彩/渗透、布雷(Minelayer)、诱饵(Decoy)/全息(Holo)、冒充(IMP)、空降(AD)总览！当玩家提问非常口语化、涉及跨区域反推、或询问“对面还藏着啥阴间东西”时优先调用。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lookup_faction_unit',
      description: '中英文模糊搜索敌方（或指定阵营）的单位、武器、技能或诡计类型（如 "迷彩", "诱饵", "布雷", "全息", "耕月", "Razor", "MSV"），返回精确属性与每个单位最多可产生几个标记。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '英文名、中文译名、口语黑话（如 "诱饵", "布雷", "迷彩", "全息", "耕月", "Razor"）',
          },
          factionQuery: {
            type: 'string',
            description: '可选，指定阵营名/ID；省略则默认查当前敌方阵营',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_n5_rules_and_its18',
      description: '检索内置离线的 Infinity N5.3 规则卡片与 ITS Season 18 (Overheat) 20个比赛任务规则。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '规则或任务关键词（如 "Discover", "Minelayer", "Decoy", "Double Bind", "N5.3"）',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_infinity_wiki_live',
      description: '当本地离线规则卡片未覆盖某条冷门 N5 细则/技能交互时，实时联网检索官方 Infinity Wiki (infinitythewiki.com) 获取最新条款摘要。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '英文官方规则或技能词条（例如 "Decoy", "Holoprojector", "Minelayer", "Cybermask", "Intuitive Attack"）',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'record_enemy_reveal',
      description: '当玩家口头告知战中翻出/跳下/确认或模糊占位某个敌方单位（如“跳下来个雷公”、“先模糊记着有个虎兵，武器不确定”、“翻出个鬼狼带雷”、“刚才那个虎兵确认是吐火”、“撤回刚才记的雷公”）时调用！支持精确登记、多配置模糊范围登记(PTS/SWC区间)、将已有模糊登记细化为精确配置、以及撤回登记，并自动扣减预算/AVA/坑位。请尽量把玩家的中文绰号翻译成该分队的官方英文 unitName 传入 unitQuery！',
      parameters: {
        type: 'object',
        properties: {
          unitQuery: {
            type: 'string',
            description: '官方英文单位名（优先，如 "LÉI GŌNG", "TIGER SOLDIERS", "GŬILÁNG", "MOONRAKERS"）或中文名',
          },
          loadoutHint: {
            type: 'string',
            description: '可选：已知的部分武器或技能线索（如 "Parachutist", "Minelayer", "Spitfire", "MULTI Sniper", "Hacker"）。配置不确定时留空，引擎会自动按模糊范围登记！',
          },
          mode: {
            type: 'string',
            enum: ['auto', 'fuzzy_all', 'update_existing', 'remove'],
            description: 'auto(默认): 新增登记（同单位 AVA>1 且新出现的是另一只，如原已记桌上迷彩标、现又从桌下 HD 跳出第二只时务必用 auto！）；fuzzy_all: 强制按全部配置给宽范围；update_existing: 仅用于把同一只已有模糊条目细化为精确配置；remove: 撤回最近一条该单位的登记。',
          },
          quantity: {
            type: 'integer',
            description: '一次性登记几只同款单位（1~4，默认 1；如确认 2 根 Netrods 或 2 只 Yaksha Madtraps 时直接传 2，避免漏记第二只！）',
          },
          status: {
            type: 'string',
            enum: ['confirmed', 'suspected'],
            description: 'confirmed(默认)=已确认翻出/显形；suspected=玩家先模糊占位推演剩余分',
          },
          offTableAtStart: {
            type: 'boolean',
            description: '该单位开局是否在桌下 HD 隐藏部署或天上空降（第1回合不占桌面主令）？若玩家说从桌下破隐/HD/天上跳下，务必传 true；若从桌上迷彩标翻出则传 false！',
          },
          note: {
            type: 'string',
            description: '简短备注（如“桌下HD跳出”、“伞降待确认武器”、“前8迷彩标翻出”）',
          },
        },
        required: ['unitQuery'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_enemy_table_orders',
      description: '同步记录对手桌面实测的「主命令数（只统计常规+不规则，绝不含尉官/战术意识/鲁莽）」以及玩家提到的任何「特殊命令线索」（如几个尉官令、几个 Tactical Awareness、几个鲁莽 Impetuous、几个不规则令）。支持增量合并（只传新说的字段，不覆盖已有字段），并立刻返回特殊命令反推结论（如2尉官令锁死+1令尉官、多出TA/不规则/鲁莽令锁定暗棋或HoloMask）！',
      parameters: {
        type: 'object',
        properties: {
          total: {
            type: 'integer',
            description: '可选：对手桌面实测【主命令总数】（只统计常规+不规则，不含尉官令、TA、鲁莽、也不含桌下HD与天上空降）',
          },
          g1: {
            type: 'integer',
            description: '可选：第一战斗组实测主命令数',
          },
          g2: {
            type: 'integer',
            description: '可选：第二战斗组实测主命令数',
          },
          irregular: {
            type: 'integer',
            description: '可选：其中不规则主令（Irregular）的数量',
          },
          ltOrders: {
            type: 'integer',
            description: '可选：对手桌面亮出的尉官命令（Lieutenant Order）数量（如 1 或 2；2 个会立刻排除所有普通1令尉官并锁定 +1 Order 尉官！）',
          },
          tacAware: {
            type: 'integer',
            description: '可选：对手桌面的 Tactical Awareness（战术意识）额外令数量',
          },
          impetuous: {
            type: 'integer',
            description: '可选：对手桌面的鲁莽（Impetuous）令数量',
          },
          note: {
            type: 'string',
            description: '可选简短备注',
          },
        },
      },
    },
  },
];

async function queryInfinityWikiLive(query) {
  const q = String(query || '').trim();
  if (!q) return { error: '搜索词为空' };
  try {
    const searchUrl =
      `https://infinitythewiki.com/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=3&format=json&origin=*`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const resp = await fetch(searchUrl, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!resp.ok) return { error: `Infinity Wiki HTTP ${resp.status}` };
    const data = await resp.json();
    const hits = (data?.query?.search || []).map((s) => ({
      title: s.title,
      snippet: String(s.snippet || '').replace(/<[^>]+>/g, ''),
      url: `https://infinitythewiki.com/${encodeURIComponent(s.title.replace(/\s+/g, '_'))}`,
    }));
    return { source: 'infinitythewiki.com (live)', query: q, results: hits };
  } catch (err) {
    return { error: `实时 Wiki 检索超时或无网络：${err.message}` };
  }
}

export async function executeHarnessTool(name, args = {}, context) {
  const { matchState, onStateMutated } = context;

  const getEnemyFactionData = async () => {
    if (!matchState?.enemyList?.factionId) return null;
    return getFactionData(matchState.enemyList.factionId);
  };

  if (name === 'get_match_overview') {
    const enemyFactionData = await getEnemyFactionData();
    const budget = computeBudgetSnapshot(
      matchState.enemyList,
      matchState.enemyRevealed,
      enemyFactionData,
      matchState.enemyObservedOrders
    );
    return {
      mission: matchState.missionName || '未指定 ITS 18 任务',
      myList: matchState.myList
        ? {
            faction: matchState.myList.factionName,
            maxPoints: matchState.myList.maxPoints,
            unitCount: matchState.myList.entries.filter((e) => !e.isPeripheralCompanion).length,
            units: matchState.myList.entries
              .filter((e) => !e.isPeripheralCompanion)
              .map((e) => `${e.unitName} (${e.pts}pt/${e.swc}swc)`),
          }
        : null,
      enemyList: matchState.enemyList
        ? {
            faction: matchState.enemyList.factionName,
            listType: matchState.enemyList.listType,
            maxPoints: matchState.enemyList.maxPoints,
            observedOrders: matchState.enemyObservedOrders || null,
            visibleUnits: matchState.enemyList.entries
              .filter((e) => !e.isPeripheralCompanion)
              .map((e) => `G${e.groupNo}: ${e.unitName}${e.ptsVisibleInSource ? ` (${e.pts}pt/${e.swc}swc)` : ''}`),
            revealedMidGame: (matchState.enemyRevealed || []).map((r) => `${r.unitName} (${r.pts}pt/${r.swc}swc) ${r.note || ''}`),
            budget,
          }
        : null,
    };
  }

  if (name === 'analyze_enemy_lieutenants') {
    const isSelf = args.target === 'my_self_audit';
    const targetList = isSelf ? matchState.myList : matchState.enemyList;
    if (!targetList?.factionId) {
      return { error: isSelf ? '尚未导入己方军表' : '尚未导入敌方暗表或未选定敌方阵营' };
    }
    const fdata = await getFactionData(targetList.factionId);
    return analyzeLieutenants(
      targetList,
      fdata,
      isSelf ? [] : matchState.enemyRevealed,
      {
        simulateCourtesy: isSelf || targetList.listType === 'courtesy',
        observedOrders: isSelf ? null : matchState.enemyObservedOrders,
      }
    );
  }

  if (name === 'solve_marker_or_zone') {
    const enemyFactionData = await getEnemyFactionData();
    if (!enemyFactionData) {
      return { error: '尚未导入敌方暗表或未选定敌方阵营，请先在「导表」页导入或选定阵营。' };
    }
    const res = solveMarkerQuery({
      enemyFactionData,
      enemyList: matchState.enemyList,
      enemyRevealed: matchState.enemyRevealed,
      observedOrders: matchState.enemyObservedOrders,
      myList: matchState.myList,
      zone: args.zone || 'fd8',
      markerType: args.markerType || 'camo',
      silhouette: args.silhouette != null ? Number(args.silhouette) : null,
      mimetism: args.mimetism != null ? Number(args.mimetism) : null,
      clusterCount: args.clusterCount ? Number(args.clusterCount) : 1,
      proximityMode: args.proximityMode || 'unknown',
      respectBudget: args.respectBudget !== false,
    });
    return {
      factionName: res.factionName,
      query: res.query,
      budget: res.budget
        ? {
            remainingPts: `${res.budget.remainingPtsMin}-${res.budget.remainingPtsMax}`,
            remainingSwc: `${res.budget.remainingSwcMin}-${res.budget.remainingSwcMax}`,
            holomaskPtsSlackMax: res.budget.holomaskPtsSlackMax || 0,
            holomaskAdjustedPtsMax: res.budget.holomaskAdjustedPtsMax ?? res.budget.remainingPtsMax,
            turnObservationMode: res.budget.turnObservationMode || 'going_first_blind',
            orderGapTotal: res.budget.orderGapTotal,
            observedTotalOrders: res.budget.observedTotalOrders,
            itsSlotsRemaining: res.budget.itsSlotsRemaining,
            groupGaps: res.budget.groupGaps,
            deploymentPhaseDropUnits: res.budget.deploymentPhaseDropUnits,
          }
        : null,
      natureDiagnosis: res.natureDiagnosis,
      multiMarkerCombos: res.multiMarkerCombos,
      directCandidates: res.directCandidates.slice(0, 15).map((u) => ({
        unitName: u.unitName,
        type: u.type,
        s: u.s,
        ava: u.ava,
        avaRemaining: u.avaRemaining,
        maxMarkersPerCopy: u.maxMarkersPerCopy,
        ptsRange: u.ptsRange,
        swcRange: u.swcRange,
        tags: u.tags,
        threatBadges: u.threatBadges,
        keyWeapons: u.keyWeapons,
        loadouts: (u.options || []).slice(0, 6).map((o) => {
          const perOptTags = [...new Set([...(o.tags || []), ...(o.isLt ? ['Lt'] : [])])];
          return `${o.pts}pt/${o.swc}swc: ${(o.weapons || []).slice(0, 3).join(', ')}${perOptTags.length ? ` [${perOptTags.join(', ')}]` : ''}`;
        }),
      })),
      overBudgetCandidates: res.overBudgetCandidates.slice(0, 8).map((u) => ({
        unitName: u.unitName,
        ptsRange: u.ptsRange,
        swcRange: u.swcRange,
        tags: u.tags,
      })),
      adjacentZoneNote: res.adjacentZoneNote,
      adjacentZoneCandidates: res.adjacentZoneCandidates.slice(0, 8).map((u) => ({
        unitName: u.unitName,
        ptsRange: u.ptsRange,
        swcRange: u.swcRange,
        tags: u.tags,
      })),
      extraPossibilities: res.extraPossibilities.map((ep) => ({
        category: ep.category,
        priority: ep.priority,
        headline: ep.headline,
        items: ep.items.slice(0, 8),
      })),
      myCounters: res.myCounters.slice(0, 8),
    };
  }

  if (name === 'get_faction_tactical_index') {
    const enemyFactionData = await getEnemyFactionData();
    if (!enemyFactionData) return { error: '尚未导入敌方暗表或未选定敌方阵营。' };
    return buildFactionTacticalIndex(
      enemyFactionData,
      matchState.enemyList,
      matchState.enemyRevealed,
      matchState.enemyObservedOrders
    );
  }

  if (name === 'lookup_faction_unit') {
    let fdata = null;
    if (args.factionQuery) {
      const fmeta = await resolveFaction(args.factionQuery);
      if (fmeta) fdata = await getFactionData(fmeta.id);
    } else {
      fdata = await getEnemyFactionData();
    }
    if (!fdata) return { error: '未指定阵营且尚未导入敌方暗表。' };
    const units = await searchFactionUnits(fdata, args.query || '');
    return {
      faction: fdata.name,
      query: args.query,
      matchCount: units.length,
      units: units.slice(0, 12),
    };
  }

  if (name === 'search_n5_rules_and_its18') {
    return searchRulesAndMissions(args.query || '', 5);
  }

  if (name === 'search_infinity_wiki_live') {
    return queryInfinityWikiLive(args.query || '');
  }

  if (name === 'record_enemy_reveal') {
    const enemyFactionData = await getEnemyFactionData();
    if (!enemyFactionData) return { error: '尚未导入敌方暗表。' };
    const hits = await searchFactionUnits(enemyFactionData, args.unitQuery || '');
    if (!hits.length) {
      return { error: `在 ${enemyFactionData.name} 中未找到匹配单位 "${args.unitQuery}"。` };
    }
    const u = hits[0];
    const mode = args.mode || 'auto';
    const status = args.status === 'suspected' ? 'suspected' : 'confirmed';

    // Handle undo / remove via chat
    if (mode === 'remove') {
      const list = [...(matchState.enemyRevealed || [])];
      let rmIdx = -1;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].unitId === u.unitId) {
          rmIdx = i;
          break;
        }
      }
      if (rmIdx < 0) {
        return { error: `当前战中登记列表里没有找到 ${u.unitName}。` };
      }
      const [removed] = list.splice(rmIdx, 1);
      matchState.enemyRevealed = list;
      if (typeof onStateMutated === 'function') onStateMutated();
      const newBudget = computeBudgetSnapshot(
        matchState.enemyList,
        matchState.enemyRevealed,
        enemyFactionData,
        matchState.enemyObservedOrders
      );
      return {
        removed,
        updatedBudget: {
          remainingPts: `${newBudget.remainingPtsMin}-${newBudget.remainingPtsMax}`,
          remainingSwc: `${newBudget.remainingSwcMin}-${newBudget.remainingSwcMax}`,
          orderGapTotal: newBudget.orderGapTotal,
          itsSlotsRemaining: newBudget.itsSlotsRemaining,
        },
      };
    }

    const allOpts = u.options || [];
    const allPtsMin = Math.min(...allOpts.map((o) => o.pts));
    const allPtsMax = Math.max(...allOpts.map((o) => o.pts));
    const allSwcMin = Math.min(...allOpts.map((o) => o.swc));
    const allSwcMax = Math.max(...allOpts.map((o) => o.swc));

    // Match optional loadout clue — prevent unitName self-collision (e.g. "COMBINED ARMY TEAM-OPS" matching /combi/i
    // or "LIEUTENANT STEPHEN RAO" matching /lieutenant/i) by stripping unitName words from inline unitQuery clues!
    const allSkillText = (o) => [...(o.skills || []), ...(o.optionSkills || []), ...(o.equip || [])].join(' ');
    const LOADOUT_PATTERNS = [
      { re: /madtrap|狂怒捕手|疯夹/i, test: (o) => (o.weapons || []).some((w) => /madtrap/i.test(w)) || /madtrap/i.test(allSkillText(o)) },
      { re: /koala|考拉/i, test: (o) => (o.weapons || []).some((w) => /koala/i.test(w)) || /koala/i.test(allSkillText(o)) },
      { re: /布雷|minelayer/i, test: (o) => o.isMinelayer || o.flags?.minelayer },
      { re: /带雷|地雷|\bmine\b/i, test: (o) => o.flags?.minelayer || (o.flags?.mines?.length || 0) > 0 || (o.weapons || []).some((w) => /mine/i.test(w)) },
      { re: /尉官|\blt\b|lieutenant/i, test: (o) => o.isLt || o.flags?.lt },
      { re: /指挥链|\bcoc\b|chain of command/i, test: (o) => o.flags?.coc },
      { re: /伞降|伞兵|parachutist/i, test: (o) => o.flags?.parachutist },
      { re: /突降|空降|combat\s*jump/i, test: (o) => o.flags?.combatJump || o.flags?.parachutist },
      { re: /杀手黑客|\bkhd\b|killer hacker/i, test: (o) => /killer hacker/i.test(allSkillText(o)) },
      { re: /升级黑客|\bhd\+|hacking device plus/i, test: (o) => /hacking device plus/i.test(allSkillText(o)) },
      { re: /进化黑客|\bevo\b/i, test: (o) => /evo hacking/i.test(allSkillText(o)) },
      { re: /黑客|hacker/i, test: (o) => o.flags?.hacker },
      { re: /工程|engineer/i, test: (o) => /engineer/i.test(allSkillText(o)) },
      { re: /军医|paramedic/i, test: (o) => /paramedic/i.test(allSkillText(o)) },
      { re: /医生|doctor/i, test: (o) => /doctor/i.test(allSkillText(o)) },
      { re: /观测|forward observer|\bfo\b/i, test: (o) => /forward observer/i.test(allSkillText(o)) },
      { re: /导弹|missile/i, test: (o) => (o.weapons || []).some((w) => /missile/i.test(w)) },
      { re: /狙击|狙|sniper/i, test: (o) => (o.weapons || []).some((w) => /sniper/i.test(w)) },
      { re: /吐火|速射|spitfire/i, test: (o) => (o.weapons || []).some((w) => /spitfire/i.test(w)) },
      { re: /重机枪|\bhmg\b|heavy machine gun/i, test: (o) => (o.weapons || []).some((w) => /heavy machine gun/i.test(w)) },
      { re: /霰弹|shotgun/i, test: (o) => (o.weapons || []).some((w) => /shotgun/i.test(w)) },
      { re: /冲锋枪|\bsmg\b|submachine/i, test: (o) => (o.weapons || []).some((w) => /submachine/i.test(w)) },
      { re: /射手|marksman/i, test: (o) => (o.weapons || []).some((w) => /marksman/i.test(w)) },
      { re: /火箭|rocket|panzerfaust/i, test: (o) => (o.weapons || []).some((w) => /rocket|panzerfaust|flammenspeer/i.test(w)) },
      { re: /重喷|heavy flamethrower/i, test: (o) => (o.weapons || []).some((w) => /heavy flamethrower/i.test(w)) },
      { re: /喷火|flamethrower/i, test: (o) => (o.weapons || []).some((w) => /flamethrower/i.test(w)) },
      { re: /链步枪|chain rifle/i, test: (o) => (o.weapons || []).some((w) => /chain rifle/i.test(w)) },
      { re: /电浆|plasma/i, test: (o) => (o.weapons || []).some((w) => /plasma/i.test(w)) },
      { re: /病毒|viral/i, test: (o) => (o.weapons || []).some((w) => /viral/i.test(w)) },
      { re: /dazer/i, test: (o) => /dazer/i.test(allSkillText(o) + ' ' + (o.weapons || []).join(' ')) },
      { re: /multi\s*rifle|多用途步枪/i, test: (o) => (o.weapons || []).some((w) => /multi rifle/i.test(w)) },
      { re: /\bcombi\b|组合步枪/i, test: (o) => (o.weapons || []).some((w) => /combi/i.test(w)) },
      { re: /red fury|红怒/i, test: (o) => (o.weapons || []).some((w) => /red fury/i.test(w)) },
      { re: /mk12/i, test: (o) => (o.weapons || []).some((w) => /mk12/i.test(w)) },
    ];

    // Strip unitName words from inline unitQuery before applying loadout patterns (prevents self-collision!)
    const uNameWords = new Set(
      stripDiacritics(u.unitName)
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 2)
    );
    const extraFromQuery = stripDiacritics(args.unitQuery || '')
      .split(/\s+/)
      .filter((tok) => {
        const cleanTok = tok.toLowerCase().replace(/[^a-z0-9]/g, '');
        return !cleanTok || !uNameWords.has(cleanTok);
      })
      .join(' ');
    const hintStr = `${args.loadoutHint || ''} ${extraFromQuery}`.trim();
    const rawQueryCompact = compactKey(`${args.unitQuery || ''} ${args.loadoutHint || ''}`);
    let matchedOpts = allOpts;

    if (mode !== 'fuzzy_all') {
      // 0. Exact group/option name match (e.g., "Proxy Mk.1" / "proxymk2" on multi-group units!)
      let narrowedByGroup = false;
      const distinctOptNames = new Set(allOpts.map((o) => compactKey(o.groupName || o.optionName)));
      if (distinctOptNames.size > 1 && rawQueryCompact.length >= 4) {
        const grpMatches = allOpts.filter((o) => {
          const ok1 = compactKey(o.groupName);
          const ok2 = compactKey(o.optionName);
          return (
            (ok1.length >= 4 && rawQueryCompact.includes(ok1)) ||
            (ok2.length >= 4 && rawQueryCompact.includes(ok2))
          );
        });
        if (grpMatches.length > 0 && grpMatches.length < allOpts.length) {
          matchedOpts = grpMatches;
          narrowedByGroup = true;
        }
      }

      const triggered = LOADOUT_PATTERNS.filter((p) => p.re.test(hintStr));
      if (triggered.length > 0) {
        const narrowed = matchedOpts.filter((o) => triggered.every((p) => p.test(o)));
        if (narrowed.length > 0) {
          matchedOpts = narrowed;
        } else {
          const anyNarrow = matchedOpts.filter((o) => triggered.some((p) => p.test(o)));
          if (anyNarrow.length > 0) matchedOpts = anyNarrow;
        }
      }

      // Also apply direct compactKey text match when loadoutHint contains unpatterned terms (combine, don't skip!)
      if (args.loadoutHint && args.loadoutHint.trim()) {
        const hintCompact = compactKey(args.loadoutHint);
        if (hintCompact.length >= 2) {
          const direct = matchedOpts.filter((o) =>
            compactKey(`${o.groupName || ''} ${o.optionName} ${(o.weapons || []).join(' ')} ${allSkillText(o)}`).includes(
              hintCompact
            )
          );
          if (direct.length > 0) matchedOpts = direct;
        }
      }

      // If STILL completely unnarrowed (no group match, no patterns, no text hint) -> narrow to hidden/stealth/airborne profiles
      if (!narrowedByGroup && triggered.length === 0 && !(args.loadoutHint && args.loadoutHint.trim())) {
        const isHiddenOpt = (o) =>
          Boolean(
            o.flags?.camo ||
            o.flags?.hiddenDeploy ||
            o.flags?.combatJump ||
            o.flags?.parachutist ||
            o.flags?.holomask ||
            o.flags?.holoprojector ||
            o.flags?.impersonation ||
            o.flags?.seedEmbryo
          );
        const hiddenOpts = matchedOpts.filter(isHiddenOpt);
        if (hiddenOpts.length > 0) {
          matchedOpts = hiddenOpts;
        }
      }
    }

    // AVA cap warning check (if adding a new copy exceeds unit/group AVA)
    let avaWarning = null;
    if (mode !== 'update_existing' && matchState.enemyList) {
      const curBudget = computeBudgetSnapshot(
        matchState.enemyList,
        matchState.enemyRevealed,
        enemyFactionData,
        matchState.enemyObservedOrders
      );
      const repForAva = matchedOpts[0];
      const avaRemBefore = getOptionAvaRemaining(
        { unitId: u.unitId, groupId: repForAva?.groupId, ava: u.ava === 'Total' ? 255 : u.ava },
        curBudget,
        true
      );
      if (avaRemBefore <= 0) {
        avaWarning = `⚠️ 提示：${u.unitName} 当前剩余 AVA 已为 0（请确认是否重复登记，或需用 mode="update_existing" 原地细化）。`;
      }
    }

    const ptsMin = Math.min(...matchedOpts.map((o) => o.pts));
    const ptsMax = Math.max(...matchedOpts.map((o) => o.pts));
    const swcMin = Math.min(...matchedOpts.map((o) => o.swc));
    const swcMax = Math.max(...matchedOpts.map((o) => o.swc));
    const isFuzzy = matchedOpts.length > 1 && (ptsMin !== ptsMax || swcMin !== swcMax || !args.loadoutHint);

    // Off-table at Turn-1 start check (Active-Turn Airborne / HD did NOT generate Turn-1 table orders;
    // Deployment-phase Combat Jump beacons like Netrods / Ímetron land BEFORE Turn 1 and DO generate orders!)
    const noteText = `${args.note || ''} ${hintStr}`;
    const allDeploymentPhaseDrop = matchedOpts.every((o) => isDeploymentPhaseCombatJump(o.flags, o.unitId));
    const allAirborne =
      !allDeploymentPhaseDrop &&
      matchedOpts.every((o) => (o.flags?.combatJump && !isDeploymentPhaseCombatJump(o.flags, o.unitId)) || o.flags?.parachutist);
    const allHdOnly = matchedOpts.every((o) => o.flags?.hiddenDeploy && !o.flags?.camo);
    const explicitOffTable = /桌下|隐藏部署|破隐|\bhd\b|空降|伞降|伞兵|天上|跳下来/i.test(noteText);
    const offTableAtStart =
      args.offTableAtStart != null
        ? Boolean(args.offTableAtStart) && !allDeploymentPhaseDrop
        : !allDeploymentPhaseDrop &&
          (allAirborne ||
            allHdOnly ||
            (explicitOffTable &&
              matchedOpts.some(
                (o) =>
                  o.flags?.hiddenDeploy ||
                  (o.flags?.combatJump && !isDeploymentPhaseCombatJump(o.flags, o.unitId)) ||
                  o.flags?.parachutist
              )));

    const repOpt = matchedOpts[0];
    // For fuzzy reveals across options with different stealth/order flags (e.g. Agêma Opt 1 HD vs Opt 3 Camo+Decoy),
    // only mark boolean flags true if ALL matched options agree!
    const effectiveFlags = isFuzzy
      ? {
          ...(repOpt.flags || {}),
          hiddenDeploy: matchedOpts.every((o) => o.flags?.hiddenDeploy),
          camo: matchedOpts.every((o) => o.flags?.camo),
          combatJump: matchedOpts.every((o) => o.flags?.combatJump),
          deploymentPhaseCombatJump: allDeploymentPhaseDrop,
          parachutist: matchedOpts.every((o) => o.flags?.parachutist),
          irregular: matchedOpts.every((o) => o.flags?.irregular),
          tacticalAwareness: matchedOpts.every((o) => o.flags?.tacticalAwareness),
          impetuous: matchedOpts.every((o) => o.flags?.impetuous),
          holomask: matchedOpts.every((o) => o.flags?.holomask),
          generatesOrder: matchedOpts.some((o) => o.flags?.generatesOrder !== false),
        }
      : repOpt.flags || null;
    const ptsRangeStr = ptsMin === ptsMax ? `${ptsMin}` : `${ptsMin}-${ptsMax}`;
    const swcRangeStr = swcMin === swcMax ? `${swcMin}` : `${swcMin}-${swcMax}`;
    const replacesVisibleShell = Boolean(
      matchState.enemyList?.listType === 'courtesy' && effectiveFlags?.holomask && !offTableAtStart
    );

    const revealItem = {
      id: `rev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      unitId: u.unitId,
      unitName: u.unitName,
      s: u.stats?.s ?? null,
      groupId: isFuzzy ? null : repOpt.groupId,
      optionId: isFuzzy ? null : repOpt.optionId,
      optionName: isFuzzy
        ? `模糊范围（${matchedOpts.length}种配置可选：${ptsRangeStr}pt / ${swcRangeStr}swc）`
        : `${repOpt.optionName} (${(repOpt.weapons || []).slice(0, 2).join(', ')})`,
      isFuzzy,
      status,
      pts: ptsMin,
      ptsMin,
      ptsMax,
      swc: swcMin,
      swcMin,
      swcMax,
      matchedOptionCount: matchedOpts.length,
      offTableAtStart,
      replacesVisibleShell,
      flags: effectiveFlags,
      note: args.note || (status === 'suspected' ? '模糊占位推演' : ''),
      timestamp: Date.now(),
    };

    const nextRevealed = [...(matchState.enemyRevealed || [])];
    const qty = Math.min(4, Math.max(1, Math.floor(Number(args.quantity) || 1)));
    let actionDone = 'added';
    let distinctCopyNote = null;
    if (mode === 'update_existing') {
      let updIdx = -1;
      for (let i = nextRevealed.length - 1; i >= 0; i--) {
        if (nextRevealed[i].unitId === u.unitId && nextRevealed[i].isFuzzy) {
          updIdx = i;
          break;
        }
      }
      if (updIdx < 0) {
        for (let i = nextRevealed.length - 1; i >= 0; i--) {
          if (nextRevealed[i].unitId === u.unitId) {
            updIdx = i;
            break;
          }
        }
      }
      // Protect distinct deployment copies! If an existing entry was an ON-TABLE Camo copy
      // (`offTableAtStart === false`) and the new reveal jumped out of OFF-TABLE HD/AD (`offTableAtStart === true`)
      // while AVA still allows another copy, NEVER overwrite the on-table copy — add as a distinct 2nd copy!
      let canAddDistinct = false;
      if (updIdx >= 0 && offTableAtStart && !nextRevealed[updIdx].offTableAtStart && matchState.enemyList) {
        const curB = computeBudgetSnapshot(
          matchState.enemyList,
          matchState.enemyRevealed,
          enemyFactionData,
          matchState.enemyObservedOrders
        );
        const avaRemCheck = getOptionAvaRemaining(
          { unitId: u.unitId, groupId: repOpt?.groupId, ava: u.ava === 'Total' ? 255 : u.ava },
          curB,
          true
        );
        if (avaRemCheck > 0) canAddDistinct = true;
      }
      if (updIdx >= 0 && !canAddDistinct) {
        revealItem.id = nextRevealed[updIdx].id;
        nextRevealed[updIdx] = revealItem;
        actionDone = 'updated_existing';
      } else {
        nextRevealed.push(revealItem);
        if (canAddDistinct) {
          actionDone = 'added_distinct_copy';
          distinctCopyNote = `检测到该 ${u.unitName} 从桌下 HD/空降破隐，与之前已登记的桌上迷彩标属于不同个体，已自动保留原桌上标并新增为独立副本登记！`;
        }
      }
    } else {
      for (let q = 0; q < qty; q++) {
        nextRevealed.push(
          q === 0
            ? revealItem
            : { ...revealItem, id: `rev_${Date.now()}_${q}_${Math.random().toString(36).slice(2, 6)}` }
        );
      }
      if (qty > 1) actionDone = `added_x${qty}`;
    }

    matchState.enemyRevealed = nextRevealed;
    if (typeof onStateMutated === 'function') onStateMutated();

    const newBudget = computeBudgetSnapshot(
      matchState.enemyList,
      matchState.enemyRevealed,
      enemyFactionData,
      matchState.enemyObservedOrders
    );
    return {
      action: actionDone,
      quantity: qty,
      avaWarning,
      distinctCopyNote,
      recorded: {
        unitName: revealItem.unitName,
        isFuzzy: revealItem.isFuzzy,
        status: revealItem.status,
        ptsRange: ptsRangeStr,
        swcRange: swcRangeStr,
        offTableAtStart: revealItem.offTableAtStart,
        replacesVisibleShell: revealItem.replacesVisibleShell,
        shellNote: revealItem.replacesVisibleShell
          ? 'HoloMask 真身替换了明面 1 个同剪影假壳，不额外占用 ITS 15 人坑位和主令，且预算已按替换假壳区间自动松绑！'
          : undefined,
        matchedOptions: matchedOpts.slice(0, 8).map((o) => ({
          optionName: o.optionName,
          pts: o.pts,
          swc: o.swc,
          weapons: (o.weapons || []).slice(0, 3),
          skills: o.optionSkills || [],
        })),
      },
      allUnitOptionsRange: `${allPtsMin === allPtsMax ? allPtsMin : `${allPtsMin}-${allPtsMax}`} PTS / ${allSwcMin === allSwcMax ? allSwcMin : `${allSwcMin}-${allSwcMax}`} SWC (共${allOpts.length}种配置)`,
      updatedBudget: {
        remainingPts: `${newBudget.remainingPtsMin}-${newBudget.remainingPtsMax}`,
        remainingSwc: `${newBudget.remainingSwcMin}-${newBudget.remainingSwcMax}`,
        orderGapTotal: newBudget.orderGapTotal,
        itsSlotsRemaining: newBudget.itsSlotsRemaining,
      },
    };
  }

  if (name === 'set_enemy_table_orders') {
    const enemyFactionData = await getEnemyFactionData();
    const prev = matchState.enemyObservedOrders || {};
    const groupCount = Math.max(1, (matchState.enemyList?.combatGroups || []).length);
    const g1 = args.g1 != null ? Number(args.g1) : (args.total != null ? null : (prev.g1 ?? null));
    const g2 = args.g2 != null ? Number(args.g2) : (args.total != null ? null : (prev.g2 ?? null));
    // Only derive `total` from g1+g2 when BOTH groups are present OR the list only has 1 combat group!
    // Passing only { g1: 10 } on a 2-group list MUST NOT overwrite total to 10 (leaving G2 missing)!
    const canSumGroups = (g1 != null && g2 != null) || (groupCount <= 1 && g1 != null);
    const total =
      args.total != null
        ? Number(args.total)
        : (args.g1 != null || args.g2 != null)
          ? (canSumGroups ? (g1 || 0) + (g2 || 0) : (prev.total ?? null))
          : (prev.total ?? null);
    matchState.enemyObservedOrders = {
      total,
      g1,
      g2,
      irregular: args.irregular != null ? Number(args.irregular) : (prev.irregular ?? null),
      ltOrders: args.ltOrders != null ? Number(args.ltOrders) : (prev.ltOrders ?? null),
      tacAware: args.tacAware != null ? Number(args.tacAware) : (prev.tacAware ?? null),
      impetuous: args.impetuous != null ? Number(args.impetuous) : (prev.impetuous ?? null),
      note: args.note != null ? String(args.note) : (prev.note || ''),
    };
    if (typeof onStateMutated === 'function') onStateMutated();
    const updatedBudget = computeBudgetSnapshot(
      matchState.enemyList,
      matchState.enemyRevealed,
      enemyFactionData,
      matchState.enemyObservedOrders
    );
    const updatedLt =
      enemyFactionData && matchState.enemyList && matchState.enemyObservedOrders.ltOrders != null
        ? analyzeLieutenants(matchState.enemyList, enemyFactionData, matchState.enemyRevealed, {
            simulateCourtesy: matchState.enemyList.listType === 'courtesy',
            observedOrders: matchState.enemyObservedOrders,
          })
        : null;
    const stratExtra = updatedBudget.strategosExtraRegular || 0;
    const visOrdCnt = updatedBudget.visibleOrderGeneratingCount ?? updatedBudget.visibleBaseOrderEstimate ?? 0;
    const revOnCnt = updatedBudget.revealedOnTableCount || 0;
    const orderMathFormula =
      updatedBudget.observedTotalOrders != null
        ? `实测主令 ${updatedBudget.observedTotalOrders} = 明面产令兵 ${visOrdCnt}${revOnCnt > 0 ? ` + 已翻开上桌 ${revOnCnt}` : ''}${stratExtra > 0 ? ` + Strategos 转换常规令 ${stratExtra}` : ''} + 场上未翻开隐藏真身缺口 ${updatedBudget.orderGapTotal}（严禁把 TA 令 / 鲁莽令 / 尉官令 计入这 ${updatedBudget.observedTotalOrders} 个主令！）`
        : '尚未录入实测主令总数';
    return {
      recordedOrders: matchState.enemyObservedOrders,
      updatedOrderAccounting: {
        rule: '主命令只统计常规 + 不规则（不含尉官令、TA、鲁莽）',
        orderMathFormula,
        visibleCount: visOrdCnt,
        visibleNonOrderPeripheralCount: updatedBudget.visibleNonOrderPeripheralCount || 0,
        visibleRegularCount: updatedBudget.visibleRegularCount,
        visibleIrregularCount: updatedBudget.visibleIrregularCount,
        visibleTacAwareCount: updatedBudget.visibleTacAwareCount,
        visibleImpetuousCount: updatedBudget.visibleImpetuousCount,
        strategosExtraRegular: stratExtra,
        strategosExtraRegularRange: updatedBudget.strategosExtraRegularRange || null,
        observedTotalOrders: updatedBudget.observedTotalOrders,
        orderGapTotal: updatedBudget.orderGapTotal,
        groupGaps: updatedBudget.groupGaps,
        deploymentPhaseDropUnits: updatedBudget.deploymentPhaseDropUnits,
        itsSlotsRemaining: updatedBudget.itsSlotsRemaining,
        remainingPts: `${updatedBudget.remainingPtsMin}-${updatedBudget.remainingPtsMax}`,
        remainingSwc: `${updatedBudget.remainingSwcMin}-${updatedBudget.remainingSwcMax}`,
        specialOrderInsights: updatedBudget.specialOrderInsights,
        updatedLtCandidates: updatedLt
          ? {
              visible: updatedLt.visibleCandidates.map((c) => `${c.unitName}(${c.tier})`),
              hidden: updatedLt.hiddenCandidates.slice(0, 6).map((h) => `${h.unitName}(${h.minPts}+pt)`),
            }
          : null,
      },
    };
  }

  return { error: `Unknown tool: ${name}` };
}
