/**
 * Deterministic Tactical Marker, Multi-Marker Combination, & Deployment Zone Solver.
 *
 * Capabilities:
 *  1. Single-unit hard filtering by faction, deployment zone, marker type, silhouette,
 *     remaining PTS, remaining SWC, and remaining AVA.
 *  2. Multi-Marker Combination Solver (e.g. "12-16寸有4个迷彩标" -> automatically
 *     deduces "2× MOONRAKER (Minelayer) = 2 本体 + 2 颗 Shock Mine = 4 标"!).
 *  3. Marker Nature Diagnosis — directly classifies whether markers in this faction & zone
 *     are likely real Camo bodies, Minelayer mines, Decoy fakes, Holoechoes, or Impersonators.
 *  4. Faction-grounded Extra Possibilities + My Counter-Tools.
 */

import { flattenFactionOptions } from '../data/db.js';
import {
  computeBudgetSnapshot,
  isOpenSignatureCompatible,
  getOptionAvaRemaining,
  isDeploymentPhaseCombatJump,
  isIllegalLoneGJumper,
  hasVisibleCompanionGJumper,
} from './match-state.js';

export const ZONE_LABELS = {
  dz: '敌方常规部署区 (0"-12")',
  fd4: '前布 +4" 区域 (12"-16" · 含FD+8/己半场渗透回撤)',
  fd8: '前布 +8" 区域 (16"-20" · 含己半场渗透回撤)',
  mid_own: '渗透·敌方己半场 (20"-24" · 不冒险过线)',
  outside_dz: '部署区外至中线 (12"-24" · 前布+4/+8/渗透)',
  enemy_half: '过线渗透·我方半场 (>24")',
  airborne: '空降 / 侧翼桌边 (Parachutist / Combat Jump)',
  any: '全场任意位置 (0"-48")',
};

function canBodyDeployInZone(flags, zone) {
  switch (zone) {
    case 'dz':
      return true;
    case 'fd4':
    case 'outside_dz':
      return flags.fdInches >= 4 || flags.infiltration || Boolean(flags.impersonation);
    case 'fd8':
      return flags.fdInches >= 8 || flags.infiltration || Boolean(flags.impersonation);
    case 'mid_own':
      return flags.infiltration || Boolean(flags.impersonation);
    case 'enemy_half':
      return (flags.infiltration && !flags.inferiorInfil) || Boolean(flags.impersonation);
    case 'airborne':
      return flags.parachutist || flags.combatJump;
    case 'any':
    default:
      return true;
  }
}

function canMinelayerReachZone(flags, zone) {
  if (!flags.minelayer || zone === 'airborne') return false;
  // Official Infinity N5.3 Minelayer rule:
  // The Mine/Deployable MUST be inside the Minelayer's ZoC (8") AND strictly inside
  // the area where the Minelayer Trooper itself is allowed to deploy!
  //   - DZ-only Minelayer (e.g. Raveneye): 0"-12" (dz) ONLY — CANNOT place mines outside DZ!
  //   - FD +4" Minelayer (e.g. Long Ya):   0"-16" (dz, fd4) ONLY
  //   - FD +8" Minelayer (e.g. Moonraker): 0"-20" (dz, fd4, fd8) ONLY
  //   - Infiltration Minelayer:            0"-24" (dz..mid_own), or >24" if !inferiorInfil
  return canBodyDeployInZone(flags, zone);
}

const PERIMETER_DEPLOYABLE_RE =
  /madtrap|crazykoala|wildparrot|deployable repeater|fastpanda|dazer|armed turret|chest mine|drop bears?|mine dispenser|disco baller|tinbot\s*\(repeater\)/i;

export function extractPerimeterDeployables(opt) {
  const out = new Set();
  for (const d of opt?.flags?.deployables || []) {
    if (d) out.add(d);
  }
  for (const item of [...(opt?.weapons || []), ...(opt?.equip || [])]) {
    if (PERIMETER_DEPLOYABLE_RE.test(String(item || ''))) {
      out.add(String(item));
    }
  }
  return [...out];
}

function matchesMarkerType(flags, markerType, opt = null) {
  switch (markerType) {
    case 'camo':
      return flags.camo || flags.seedEmbryo;
    case 'decoy':
      return (flags.decoy || 0) > 0;
    case 'perimeter':
      return extractPerimeterDeployables(opt || { flags }).length > 0;
    case 'hd':
      return flags.hiddenDeploy;
    case 'holo':
      return flags.holoprojector || flags.holomask;
    case 'imp':
      return Boolean(flags.impersonation);
    case 'airborne':
      return flags.parachutist || flags.combatJump;
    case 'any':
    default:
      return (
        flags.camo ||
        flags.hiddenDeploy ||
        flags.holoprojector ||
        flags.holomask ||
        Boolean(flags.impersonation) ||
        flags.seedEmbryo ||
        flags.decoy > 0 ||
        extractPerimeterDeployables(opt || { flags }).length > 0
      );
  }
}

function summarizeDeploymentTag(flags) {
  const tags = [];
  if (flags.superiorInfil) tags.push('Superior Infiltration');
  else if (flags.inferiorInfil) tags.push('Inferior Infiltration');
  else if (flags.infiltration) {
    const extra = flags.infilPh ? `(PH=${flags.infilPh})` : flags.infilReRoll ? '(ReRoll)' : '';
    tags.push(`Infiltration${extra}`);
  }
  if (flags.strategicDeployment) tags.push('Strategic Deploy(+4")');
  else if (flags.fdInches > 0) tags.push(`FD +${flags.fdInches}"`);
  if (flags.impersonation) tags.push(flags.impersonation);
  if (flags.deploymentPhaseCombatJump) tags.push('部署阶段Combat Jump(T1产令)');
  else if (flags.combatJump) tags.push('Combat Jump');
  else if (flags.parachutist) tags.push('Parachutist');
  if (flags.hiddenDeploy) tags.push('HD');
  if (flags.camo) tags.push(flags.camoOneUse ? 'Camo(1Use)' : 'Camo');
  if (flags.seedEmbryo) tags.push('Transmutation(Hatching·S2标)');
  if (flags.minelayer) {
    const mlCnt = flags.minelayerCount || 1;
    tags.push(mlCnt > 1 ? `Minelayer(${mlCnt})` : 'Minelayer');
  }
  if (flags.decoy > 0) tags.push(`Decoy(${flags.decoy})`);
  if (flags.holoprojector) tags.push('Holoprojector');
  if (flags.holomask) tags.push('Holomask');
  if (flags.irregular) tags.push('Irregular');
  return tags;
}

function matchesMarkerSilhouette(opt, silhouette, markerType = 'camo') {
  if (silhouette == null) return true;
  const targetS = Number(silhouette);
  if (opt.stats?.s === targetS) return true;
  // Official Infinity N5 rule: Transmutation (Hatching) Camo Marker has Silhouette S2!
  if (opt.flags?.seedEmbryo && targetS === 2) return true;
  // Official Infinity N5 rule: Madtraps / CrazyKoalas / WildParrots / Repeaters / Turrets are S1 tokens
  // even though their carrier trooper is S2/S3/S4!
  if (markerType === 'perimeter' && targetS === 1 && extractPerimeterDeployables(opt).length > 0) return true;
  return false;
}

function normalizeMimetismFilter(mimetism) {
  if (mimetism === null || mimetism === undefined || mimetism === '') return null;
  const n = Number(mimetism);
  if (n === 0) return 0;
  if (n === -3 || n === 3) return -3;
  if (n === -6 || n === 6) return -6;
  return null;
}

function matchesMarkerMimetism(opt, mimFilter) {
  if (mimFilter == null) return true;
  return (opt.flags?.mimetism || 0) === mimFilter;
}

function groupOptionsByUnit(opts, budget = null, hasListBudget = false) {
  const map = new Map();
  for (const o of opts) {
    const key = budget?.multiGroupUnitIds?.has?.(o.unitId) ? `${o.unitId}:${o.groupId}` : String(o.unitId);
    if (!map.has(key)) {
      const displayName =
        budget?.multiGroupUnitIds?.has?.(o.unitId) && o.optionName && o.optionName !== o.unitName
          ? `${o.unitName} · ${o.optionName}`
          : o.unitName;
      map.set(key, {
        unitId: o.unitId,
        groupId: o.groupId,
        unitName: displayName,
        type: o.type,
        ava: o.ava != null && Number(o.ava) >= 200 ? 'Total' : o.ava,
        avaRemaining: getOptionAvaRemaining(o, budget, hasListBudget),
        s: o.flags?.seedEmbryo ? 2 : (o.stats?.s ?? null),
        stats: o.stats,
        options: [],
      });
    }
    map.get(key).options.push(o);
  }
  return [...map.values()].map((u) => {
    const minPts = Math.min(...u.options.map((x) => x.pts));
    const maxPts = Math.max(...u.options.map((x) => x.pts));
    const minSwc = Math.min(...u.options.map((x) => x.swc));
    const maxSwc = Math.max(...u.options.map((x) => x.swc));
    const allTags = [...new Set(u.options.flatMap((x) => summarizeDeploymentTag(x.flags)))];
    const threatBadges = [];
    const mimVals = [...new Set(u.options.map((x) => x.flags.mimetism || 0))].sort((a, b) => a - b);
    if (mimVals.includes(-6)) threatBadges.push('Mimetism -6');
    if (mimVals.includes(-3)) threatBadges.push('Mimetism -3');
    if (mimVals.includes(0) && u.options.some((x) => x.flags.camo || x.flags.seedEmbryo || x.flags.hiddenDeploy)) {
      threatBadges.push('无拟态(0)');
    }
    if (u.options.some((x) => x.flags.surprise < 0)) threatBadges.push(`Surprise ${Math.min(...u.options.map((x) => x.flags.surprise || 0))}`);
    if (u.options.some((x) => x.flags.specialist)) threatBadges.push('专家/Specialist');
    if (u.options.some((x) => x.flags.hacker)) threatBadges.push('Hacker');
    if (u.options.some((x) => x.flags.lt)) threatBadges.push('⚠️可作尉官');
    const mines = [...new Set(u.options.flatMap((x) => x.flags.mines || []))];
    if (mines.length) threatBadges.push(`雷(自带-3): ${mines.join('/')}`);

    // Compute exact max markers a single copy of this unit can produce (supports Minelayer(2) & Camo+Decoy+Minelayer!)
    let maxMarkersPerCopy = 1;
    for (const o of u.options) {
      const mlCnt = o.flags.minelayer && (o.flags.mines?.length || 0) > 0 ? (o.flags.minelayerCount || 1) : 0;
      let m = 0;
      if (o.flags.camo || o.flags.seedEmbryo) {
        m = 1 + (o.flags.decoy || 0) + mlCnt;
      } else if (o.flags.decoy > 0) {
        m = 1 + o.flags.decoy + mlCnt;
      } else if (o.flags.holoprojector) {
        m = 3;
      } else if (o.flags.impersonation) {
        m = 1 + mlCnt;
      } else if (o.flags.hiddenDeploy && mlCnt > 0) {
        m = mlCnt;
      } else if (mlCnt > 0) {
        m = mlCnt;
      } else {
        m = 1;
      }
      if (m > maxMarkersPerCopy) maxMarkersPerCopy = m;
    }

    return {
      unitId: u.unitId,
      groupId: u.groupId,
      unitName: u.unitName,
      type: u.type,
      ava: u.ava,
      avaRemaining: u.avaRemaining,
      maxMarkersPerCopy,
      s: u.s,
      ptsRange: minPts === maxPts ? `${minPts}` : `${minPts}-${maxPts}`,
      swcRange: minSwc === maxSwc ? `${minSwc}` : `${minSwc}-${maxSwc}`,
      minPts,
      minSwc,
      tags: allTags,
      threatBadges,
      keyWeapons: [...new Set(u.options.flatMap((x) => x.weapons.slice(0, 3)))].slice(0, 6),
      options: u.options.map((o) => ({
        optionId: o.optionId,
        optionName: o.optionName,
        pts: o.pts,
        swc: o.swc,
        weapons: o.weapons,
        tags: summarizeDeploymentTag(o.flags),
        isLt: o.flags.lt,
        isMinelayer: o.flags.minelayer,
        minelayerCount: o.flags.minelayerCount || (o.flags.minelayer ? 1 : 0),
        mines: o.flags.mines,
      })),
    };
  }).sort((a, b) => a.minPts - b.minPts);
}

/**
 * Solve exact multi-marker combinations (e.g., 4 Camo markers in 12"-16" ->
 * 2x Moonraker Minelayer = 2 bodies + 2 Shock Mines = 4 markers!).
 */
function solveMarkerCombinations({
  allOptions,
  enemyList,
  enemyRevealed = [],
  budget,
  hasListBudget,
  zone,
  markerType,
  silhouette,
  mimetism = null,
  markerCount,
  proximityMode = 'unknown',
  ptsOverrideMax = null,
  swcOverrideMax = null,
  holomaskSlackNote = false,
}) {
  if (!markerCount || markerCount < 2 || markerCount > 24 || zone === 'airborne') return [];
  if (markerType === 'hd' || markerType === 'airborne') return [];

  const mimFilter = normalizeMimetismFilter(mimetism);
  // Official Infinity N5 rule: Camo Mines ALWAYS have Mimetism (-3)!
  // So mimFilter === 0 (无拟态) or mimFilter === -6 100% excludes Mines!
  const mineMatchesMim = mimFilter == null || mimFilter === -3;

  const maxPts = ptsOverrideMax != null ? ptsOverrideMax : (hasListBudget ? budget.remainingPtsMax : 300);
  const maxSwc = swcOverrideMax != null ? swcOverrideMax + 0.01 : (hasListBudget ? budget.remainingSwcMax + 0.01 : 6.01);
  const visibleEntries = (enemyList?.entries || []).filter((e) => !e.isPeripheralCompanion);
  const visibleEntriesByUnit = new Map();
  for (const e of visibleEntries) {
    if (e.unitId != null) {
      if (!visibleEntriesByUnit.has(e.unitId)) visibleEntriesByUnit.set(e.unitId, []);
      visibleEntriesByUnit.get(e.unitId).push(e);
    }
  }

  // Count how many ALREADY-VISIBLE models on the Courtesy List have open weapons compatible with option `o`
  const countCompatibleVisibleModels = (o) => {
    const list = visibleEntriesByUnit.get(o.unitId) || [];
    let cnt = 0;
    for (const e of list) {
      const canCheck =
        e.matchMethod === 'army_code' ||
        e.matchMethod === 'stat_fingerprint' ||
        e.matchMethod === 'stat_plus_ai' ||
        e.matchMethod === 'deepseek_semantic' ||
        e.hasOpenWeaponsInSource;
      if (!canCheck || isOpenSignatureCompatible(e, o)) cnt++;
    }
    return cnt;
  };

  // Deduplicate marker-generator modes per (unitId, modeKey) choosing cheapest legal option
  const genMap = new Map();
  const putGen = (key, gen) => {
    const prev = genMap.get(key);
    if (!prev || gen.pts < prev.pts || (gen.pts === prev.pts && gen.swc < prev.swc)) {
      genMap.set(key, gen);
    }
  };

  for (const o of allOptions) {
    const f = o.flags;
    if (isIllegalLoneGJumper(o, allOptions, enemyList, enemyRevealed)) continue;
    // Active-Turn Airborne troopers (Combat Jump / Parachutist, e.g. Shasvastii Cadmus, Parachutist Decoy units)
    // start OFF-TABLE during Turn-1 Deployment and must NEVER hijack Turn-1 on-table Camo/Decoy marker combos!
    if ((f.combatJump && !isDeploymentPhaseCombatJump(f, o.unitId)) || f.parachutist) continue;
    const isNonOrderBody = Boolean(
      f.generatesOrder === false ||
      (f.peripheral && f.peripheralType != null) ||
      hasVisibleCompanionGJumper(o, enemyList, enemyRevealed)
    );
    const bodyOrderCount = isNonOrderBody ? 0 : 1;
    const sOk = matchesMarkerSilhouette(o, silhouette, markerType);
    const sMineOk = silhouette == null || Number(silhouette) === 2;
    const mimBodyOk = matchesMarkerMimetism(o, mimFilter);
    // Allow mixed-silhouette Camo+Minelayer (e.g., S3 Long Ya body + S2 AP Mine) when user queries S3 or null!
    const sComboMineOk = sOk && (sMineOk || (o.stats?.s != null && o.stats.s !== 2 && Number(silhouette) === o.stats.s));
    const avaRem = getOptionAvaRemaining(o, budget, hasListBudget);
    const avaKey = budget?.multiGroupUnitIds?.has?.(o.unitId) ? `${o.unitId}:${o.groupId}` : String(o.unitId);
    const mlCount = f.minelayerCount || (f.minelayer ? 1 : 0);
    const isIrregular = Boolean(f.irregular);

    // 1. Already-visible Minelayer on the Courtesy List (ONLY if open weapons match the Minelayer loadout!)
    //    Supports Minelayer(2) like Victor Messer (up to 2 free Cybermines per visible model)!
    //    Mines ALWAYS have Mimetism (-3), so only legal when mineMatchesMim is true!
    const hasCamoMine = (f.mines?.length || 0) > 0;
    const minelayerDropsMarker = hasCamoMine;
    const compatVisCount = !f.camo && minelayerDropsMarker && canMinelayerReachZone(f, zone) ? countCompatibleVisibleModels(o) : 0;
    if (
      (markerType === 'camo' || markerType === 'any') &&
      sMineOk &&
      mineMatchesMim &&
      compatVisCount > 0
    ) {
      const mineLabel = f.mines[0];
      putGen(`${avaKey}:visible_mine`, {
        unitId: o.unitId,
        avaKey,
        unitName: o.unitName,
        mode: 'visible_mine',
        modeLabel: `明面已出场布雷手扔雷(${mineLabel}·自带-3)`,
        markers: 1,
        bodies: 0,
        mines: 1,
        decoys: 0,
        irregularBodies: 0,
        pts: 0,
        swc: 0,
        maxCount: compatVisCount * mlCount,
        avaLimit: compatVisCount * mlCount,
        consumesAva: false,
        mineName: mineLabel,
      });
    }

    // 1b. Non-Camo Decoy/Holo Minelayer (e.g. Kinnara, Tyrok, Casanova, Ryūken FD+8", Kǎnrèn, Aïda)
    //     whose own body is open/Decoy while its Minelayer Mine is a -3 Camo Marker!
    if (
      (markerType === 'camo' || markerType === 'any') &&
      sMineOk &&
      mineMatchesMim &&
      !f.camo &&
      !f.seedEmbryo &&
      (f.decoy > 0 || f.holoprojector) &&
      f.minelayer &&
      hasCamoMine &&
      canMinelayerReachZone(f, zone) &&
      avaRem > 0
    ) {
      const mineLabel = f.mines[0];
      putGen(`${avaKey}:decoy_mine_only`, {
        unitId: o.unitId,
        avaKey,
        unitName: o.unitName,
        mode: 'decoy_mine_only',
        modeLabel: `明面Decoy/Holo布雷手放雷(${mlCount}颗${mineLabel}·自带-3)`,
        markers: mlCount,
        bodies: 0,
        mines: mlCount,
        decoys: 0,
        irregularBodies: 0,
        pts: o.pts,
        swc: o.swc,
        maxCount: Math.min(avaRem, Math.floor(markerCount / mlCount)),
        avaLimit: avaRem,
        consumesAva: true,
        mineName: mineLabel,
      });
    }

    // 1b. Already-visible open-info Holoprojector (without Holomask, e.g. Metsuke, Sforza, 2x Ayyar) -> 0 extra PTS!
    if (
      (markerType === 'holo' || markerType === 'any') &&
      sOk &&
      mimBodyOk &&
      f.holoprojector &&
      !f.holomask &&
      canBodyDeployInZone(f, zone)
    ) {
      const visHoloCount = countCompatibleVisibleModels(o);
      if (visHoloCount > 0) {
        putGen(`${avaKey}:visible_holo`, {
          unitId: o.unitId,
          avaKey,
          unitName: o.unitName,
          mode: 'visible_holo',
          modeLabel: '明面已出场 Holoprojector (1真+2幻影)',
          markers: 3,
          bodies: 0,
          mines: 0,
          decoys: 2,
          irregularBodies: 0,
          pts: 0,
          swc: 0,
          maxCount: Math.min(visHoloCount, Math.floor(markerCount / 3)),
          avaLimit: visHoloCount,
          consumesAva: false,
        });
      }
    }

    if (avaRem <= 0) continue;

    // 2a. Camo + Decoy(d) + Minelayer(mlCount) -> 1 + d + mlCount markers (e.g., Strelok / Dart / Sunduqbut = 3 markers!)
    //     When mimFilter is 0 or -6 on a multi-marker cluster (player Discovered 1 body/decoy marker in the cluster!),
    //     still include mixed-mimetism body+mine combos (Sunduqbut Mim0 + Viral Mine -3, Ryūken Mim-6 + Shock Mine -3)!
    const mixedClusterMineOk = mineMatchesMim || (markerCount >= 2 && mimBodyOk);
    if (
      (markerType === 'camo' || markerType === 'decoy' || markerType === 'any') &&
      sComboMineOk &&
      mimBodyOk &&
      mixedClusterMineOk &&
      (f.camo || f.seedEmbryo) &&
      f.decoy > 0 &&
      f.minelayer &&
      minelayerDropsMarker &&
      canBodyDeployInZone(f, zone)
    ) {
      const mineLabel = f.mines[0];
      const mimTag = !mineMatchesMim ? `·本体${mimFilter}/雷-3` : '';
      const totalM = 1 + f.decoy + mlCount;
      putGen(`${avaKey}:camo_decoy_minelayer`, {
        unitId: o.unitId,
        avaKey,
        unitName: o.unitName,
        mode: 'camo_decoy_minelayer',
        modeLabel: `迷彩+Decoy(${f.decoy})+Minelayer (1本体+${f.decoy}诱饵+${mlCount}${mineLabel}${mimTag})`,
        markers: totalM,
        bodies: bodyOrderCount,
        mines: mlCount,
        decoys: f.decoy,
        irregularBodies: isIrregular ? bodyOrderCount : 0,
        pts: o.pts,
        swc: o.swc,
        maxCount: Math.min(avaRem, Math.floor(markerCount / totalM)),
        avaLimit: avaRem,
        consumesAva: true,
        mineName: mineLabel,
      });
    }

    // 2b. Camo + Minelayer(mlCount) -> 1 + mlCount markers (AND optional 1-mine combo when mlCount >= 2, e.g. Dasyu/Zhencha/Scout!)
    if (
      (markerType === 'camo' || markerType === 'any') &&
      sComboMineOk &&
      mimBodyOk &&
      mixedClusterMineOk &&
      (f.camo || f.seedEmbryo) &&
      f.minelayer &&
      minelayerDropsMarker &&
      canBodyDeployInZone(f, zone)
    ) {
      const mineLabel = f.mines[0];
      const mimTag = !mineMatchesMim ? `·本体${mimFilter}/雷-3` : '';
      const mineCounts = mlCount >= 2 ? [mlCount, 1] : [mlCount];
      for (const mc of mineCounts) {
        const totalM = 1 + mc;
        putGen(`${avaKey}:camo_minelayer:${mc}`, {
          unitId: o.unitId,
          avaKey,
          unitName: o.unitName,
          mode: 'camo_minelayer',
          modeLabel: `Minelayer${mlCount > 1 ? `(${mlCount})` : ''} (1本体+${mc}${mineLabel}${mimTag})`,
          markers: totalM,
          bodies: bodyOrderCount,
          mines: mc,
          decoys: 0,
          irregularBodies: isIrregular ? bodyOrderCount : 0,
          pts: o.pts,
          swc: o.swc,
          maxCount: Math.min(avaRem, Math.floor(markerCount / totalM)),
          avaLimit: avaRem,
          consumesAva: true,
          mineName: mineLabel,
        });
      }
    }

    // 2c. When specifically filtering for Mimetism (-3), a stealth Minelayer whose OWN body is 0 or -6
    //     (e.g., S3 Long Ya [Mim 0] or Razor/Shujae [Mim -6]) still drops -3 Mine marker(s)!
    if (
      mimFilter === -3 &&
      !mimBodyOk &&
      (markerType === 'camo' || markerType === 'any') &&
      sMineOk &&
      (f.camo || f.seedEmbryo || Boolean(f.impersonation)) &&
      f.minelayer &&
      hasCamoMine &&
      canMinelayerReachZone(f, zone)
    ) {
      const mineLabel = f.mines[0];
      putGen(`${avaKey}:stealth_mine_only`, {
        unitId: o.unitId,
        avaKey,
        unitName: o.unitName,
        mode: 'stealth_mine_only',
        modeLabel: `布雷手扔出的-3地雷 (${mlCount}${mineLabel}·本体非-3)`,
        markers: mlCount,
        bodies: 1,
        mines: mlCount,
        decoys: 0,
        irregularBodies: isIrregular ? 1 : 0,
        pts: o.pts,
        swc: o.swc,
        maxCount: Math.min(avaRem, Math.floor(markerCount / mlCount)),
        avaLimit: avaRem,
        consumesAva: true,
        mineName: mineLabel,
      });
    }

    // 3. Camo + Decoy(d) -> 1 + d markers (Decoy inherits owner's Mimetism!)
    if (
      (markerType === 'camo' || markerType === 'decoy' || markerType === 'any') &&
      sOk &&
      mimBodyOk &&
      (f.camo || f.seedEmbryo) &&
      f.decoy > 0 &&
      canBodyDeployInZone(f, zone)
    ) {
      putGen(`${avaKey}:camo_decoy`, {
        unitId: o.unitId,
        avaKey,
        unitName: o.unitName,
        mode: 'camo_decoy',
        modeLabel: `迷彩+Decoy(${f.decoy}) (1真+${f.decoy}诱饵)`,
        markers: 1 + f.decoy,
        bodies: bodyOrderCount,
        mines: 0,
        decoys: f.decoy,
        irregularBodies: isIrregular ? bodyOrderCount : 0,
        pts: o.pts,
        swc: o.swc,
        maxCount: Math.min(avaRem, Math.floor(markerCount / (1 + f.decoy))),
        avaLimit: avaRem,
        consumesAva: true,
      });
    }

    // 3b. Non-Camo Decoy(d) -> for markerType === 'decoy' or 'any' (never for 'camo'!)
    if (
      (markerType === 'decoy' || markerType === 'any') &&
      sOk &&
      mimBodyOk &&
      !f.camo &&
      !f.seedEmbryo &&
      f.decoy > 0 &&
      canBodyDeployInZone(f, zone)
    ) {
      putGen(`${avaKey}:open_decoy`, {
        unitId: o.unitId,
        avaKey,
        unitName: o.unitName,
        mode: 'open_decoy',
        modeLabel: `非迷彩Decoy(${f.decoy}) (1模型+${f.decoy}个DECOY标·非CAMO)`,
        markers: 1 + f.decoy,
        bodies: bodyOrderCount,
        mines: 0,
        decoys: f.decoy,
        irregularBodies: isIrregular ? bodyOrderCount : 0,
        pts: o.pts,
        swc: o.swc,
        maxCount: Math.min(avaRem, Math.floor(markerCount / (1 + f.decoy))),
        avaLimit: avaRem,
        consumesAva: true,
      });
    }

    // 4. Holoprojector -> 3 markers (when markerType is holo or any)
    if (
      (markerType === 'holo' || markerType === 'any') &&
      sOk &&
      mimBodyOk &&
      f.holoprojector &&
      canBodyDeployInZone(f, zone)
    ) {
      putGen(`${avaKey}:holo`, {
        unitId: o.unitId,
        avaKey,
        unitName: o.unitName,
        mode: 'holo',
        modeLabel: 'Holoprojector (1真+2幻影)',
        markers: 3,
        bodies: 1,
        mines: 0,
        decoys: 2,
        irregularBodies: isIrregular ? 1 : 0,
        pts: o.pts,
        swc: o.swc,
        maxCount: Math.min(avaRem, Math.floor(markerCount / 3)),
        avaLimit: avaRem,
        consumesAva: true,
      });
    }

    // 4b. Impersonation -> 1 marker (or 1 + mlCount when markerType === 'any' and IMP + Minelayer like Speculo)
    if (
      (markerType === 'imp' || markerType === 'any') &&
      sOk &&
      mimBodyOk &&
      Boolean(f.impersonation) &&
      canBodyDeployInZone(f, zone)
    ) {
      putGen(`${avaKey}:imp_body`, {
        unitId: o.unitId,
        avaKey,
        unitName: o.unitName,
        mode: 'imp_body',
        modeLabel: `${f.impersonation} 冒充刺客 (1标)`,
        markers: 1,
        bodies: 1,
        mines: 0,
        decoys: 0,
        irregularBodies: isIrregular ? 1 : 0,
        pts: o.pts,
        swc: o.swc,
        maxCount: Math.min(avaRem, markerCount),
        avaLimit: avaRem,
        consumesAva: true,
      });
    }

    // 5. Plain Camo body -> 1 marker
    if (
      (markerType === 'camo' || markerType === 'any') &&
      sOk &&
      mimBodyOk &&
      (f.camo || f.seedEmbryo) &&
      canBodyDeployInZone(f, zone)
    ) {
      putGen(`${avaKey}:camo_body`, {
        unitId: o.unitId,
        avaKey,
        unitName: o.unitName,
        mode: 'camo_body',
        modeLabel: bodyOrderCount === 0 ? '迷彩本体 (1标·G:Jumper共享令)' : '迷彩本体 (1标)',
        markers: 1,
        bodies: bodyOrderCount,
        mines: 0,
        decoys: 0,
        irregularBodies: isIrregular ? bodyOrderCount : 0,
        pts: o.pts,
        swc: o.swc,
        maxCount: Math.min(avaRem, markerCount),
        avaLimit: avaRem,
        consumesAva: true,
      });
    }

    // 6. Hidden Deployment + Minelayer(mlCount) leaving ONLY mine marker(s) on table (supports optional 1-mine when mlCount >= 2!)
    if (
      (markerType === 'camo' || markerType === 'any') &&
      sMineOk &&
      mineMatchesMim &&
      f.hiddenDeploy &&
      f.minelayer &&
      minelayerDropsMarker &&
      canMinelayerReachZone(f, zone)
    ) {
      const mineLabel = f.mines[0];
      const hdCounts = mlCount >= 2 ? [mlCount, 1] : [mlCount];
      for (const hc of hdCounts) {
        putGen(`${avaKey}:hd_mine_only:${hc}`, {
          unitId: o.unitId,
          avaKey,
          unitName: o.unitName,
          mode: 'hd_mine_only',
          modeLabel: `HD本体藏桌下+明放${hc}颗${mineLabel}(自带-3)`,
          markers: hc,
          bodies: 0,
          mines: hc,
          decoys: 0,
          irregularBodies: 0,
          pts: o.pts,
          swc: o.swc,
          maxCount: Math.min(avaRem, Math.floor(markerCount / hc)),
          avaLimit: avaRem,
          consumesAva: true,
          mineName: mineLabel,
        });
      }
    }
  }

  // Filter generators by budget/AVA AND enforce proximityMode === 'dispersed' (>8" apart -> no single-unit multi-marker pairing!)
  const isDispersed = proximityMode === 'dispersed';
  const isClustered = proximityMode === 'clustered';
  const isWideZone = zone === 'any' || zone === 'outside_dz';

  const gens = [...genMap.values()]
    .filter((g) => {
      if (g.pts > maxPts || g.swc > maxSwc || g.maxCount < 1) return false;
      // Under dispersed (>8" apart) constraint, a single trooper's Minelayer mine / Decoy / Holoecho
      // MUST be within 8" ZoC of its body, so it cannot explain two markers that are >8" apart!
      if (isDispersed && g.markers >= 2 && g.mode !== 'visible_mine') return false;
      return true;
    })
    .sort((a, b) => {
      // Prioritize 0-pt visible free mines first, then marker efficiency (pts/marker)
      const aVis = a.mode === 'visible_mine' || a.mode === 'visible_holo' ? 0 : 1;
      const bVis = b.mode === 'visible_mine' || b.mode === 'visible_holo' ? 0 : 1;
      if (aVis !== bVis) return aVis - bVis;
      return (a.pts / a.markers) - (b.pts / b.markers) || b.markers - a.markers;
    })
    .slice(0, 42);

  // Hard N5 constraints from observed table orders & observed irregular orders!
  // Only clamp maxAllowedBodies when orderGapTotal > 0 (when 0 on a full list or Going-First blind mode, don't erase combos!)
  const maxAllowedBodies =
    hasListBudget && budget.orderGapSource && budget.orderGapSource !== 'none' && budget.orderGapTotal > 0
      ? budget.orderGapTotal
      : Math.min(markerCount, hasListBudget ? Math.max(1, budget.itsSlotsRemaining || markerCount) : markerCount);
  const maxAllowedIrregular =
    hasListBudget && budget.observedIrregular != null
      ? Math.max(0, budget.observedIrregular - (budget.visibleIrregularCount || 0))
      : markerCount;
  const missingIrregular =
    hasListBudget && budget.observedIrregular != null
      ? Math.max(0, budget.observedIrregular - (budget.visibleIrregularCount || 0))
      : 0;

  // Annotate each generator with DZ-native vs forward/infil flag from its unit options
  const dzMetaByUnit = new Map();
  for (const o of allOptions) {
    const key = budget?.multiGroupUnitIds?.has?.(o.unitId) ? `${o.unitId}:${o.groupId}` : String(o.unitId);
    const native = !o.flags.infiltration && (o.flags.fdInches || 0) === 0 && !o.flags.impersonation;
    const prev = dzMetaByUnit.get(key);
    if (!prev) dzMetaByUnit.set(key, { anyNative: native, allForward: !native && (o.flags.infiltration || (o.flags.fdInches || 0) >= 8) });
    else {
      if (native) prev.anyNative = true;
      if (native || (!o.flags.infiltration && (o.flags.fdInches || 0) < 8)) prev.allForward = false;
    }
  }
  for (const g of gens) {
    const dm = dzMetaByUnit.get(g.avaKey);
    g.isDzNative = g.mode === 'visible_mine' || g.mode === 'visible_holo' ? true : Boolean(dm?.anyNative);
    g.isForwardWastedInDz = g.mode === 'visible_mine' || g.mode === 'visible_holo' ? false : Boolean(dm?.allForward);
  }

  const results = [];
  const pushScoredCombo = (partsList) => {
    const totalPts = partsList.reduce((s, c) => s + c.gen.pts * c.count, 0);
    const totalSwc = Number(partsList.reduce((s, c) => s + c.gen.swc * c.count, 0).toFixed(1));
    const totalBodies = partsList.reduce((s, c) => s + c.gen.bodies * c.count, 0);
    const totalMines = partsList.reduce((s, c) => s + c.gen.mines * c.count, 0);
    const totalDecoys = partsList.reduce((s, c) => s + c.gen.decoys * c.count, 0);
    const totalIrregularBodies = partsList.reduce((s, c) => s + (c.gen.irregularBodies || 0) * c.count, 0);
    const hasMultiGen = partsList.some((c) => c.gen.markers >= 2);
    const hasVisFree = partsList.some((c) => c.gen.mode === 'visible_mine' || c.gen.mode === 'visible_holo');
    const visFreeMines = partsList.reduce((s, c) => s + (c.gen.mode === 'visible_mine' ? c.count : 0), 0);
    const distinctUnitIds = new Set(partsList.map((c) => c.gen.avaKey)).size;
    const isSingleArchetype = distinctUnitIds === 1;
    const isCleanSingleMode = partsList.length === 1;
    const hasExpensiveSpam = partsList.some((c) => c.count >= 3 && c.gen.pts >= 22 && c.gen.markers >= 2);

    // Score realism for table play (adapts cleanly to clustered vs unknown vs dispersed & wide vs narrow zone!)
    // Tabletop realism invariant: being physically close/clustered (<8") is only a NECESSARY condition for
    // Minelayer/Decoy pairing, NEVER a sufficient condition — multiple independent Camo troopers frequently
    // cluster behind the same good cover/flank ("迷彩扎堆")!
    let score = 50;
    if (isClustered) {
      if (hasMultiGen) score += 20;
      if (isSingleArchetype && hasMultiGen) score += 14;
      if (isCleanSingleMode && hasMultiGen) score += 6;
      if (distinctUnitIds === 2) score += 8;
      if (hasVisFree) score += 10;
      if (hasExpensiveSpam) score -= 12;
    } else if (isWideZone) {
      // Whole-board / 12-24" scattered markers: tournament lists mix visible free mines + cheap skirmishers + 1-2 multi-marker cores!
      if (hasVisFree) score += 20 + Math.min(visFreeMines, 3) * 5;
      if (hasMultiGen) score += 14;
      if (distinctUnitIds === 2 || distinctUnitIds === 3) score += 14;
      if (isSingleArchetype && hasMultiGen && markerCount <= 4) score += 14;
      if (hasExpensiveSpam) score -= 22;
      // On wide boards, spamming 3-4 copies of one multi-marker unit is rarer than a mixed skirmisher + mine roster
      if (isSingleArchetype && partsList[0].count >= 3 && partsList[0].gen.pts >= 18) score -= 12;
    } else {
      // Narrow zone (dz / fd4 / fd8 / mid_own) with unknown 8" proximity
      if (hasMultiGen) score += 18;
      if (isSingleArchetype && hasMultiGen) score += 16;
      if (isCleanSingleMode && hasMultiGen) score += 6;
      if (distinctUnitIds === 2) score += 12;
      if (hasVisFree) score += 14;
      if (hasExpensiveSpam) score -= 14;
    }
    if (distinctUnitIds >= 4 && !isWideZone) score -= 6;

    // Marker economy: lower pts per marker is classic Infinity list building
    const ptsPerMarker = totalPts / markerCount;
    score += Math.max(-20, Math.min(24, Math.round(24 - ptsPerMarker * 0.85)));
    // Bonus if combo explains observed missing Irregular orders on table!
    if (missingIrregular > 0 && totalIrregularBodies > 0) {
      score += Math.min(totalIrregularBodies, missingIrregular) * 14;
    }
    // Bonus if a single clean 3+ marker generator (Strelok ML+Decoy, Scout ML(2), Vassily Decoy(2)) explains a small cluster
    if (isCleanSingleMode && partsList[0].gen.markers >= 3 && !isWideZone) score += 8;
    // DZ-native realism when querying enemy's own DZ (0"-12")
    if (zone === 'dz') {
      if (partsList.every((c) => c.gen.isDzNative)) score += 18;
      else if (partsList.some((c) => c.gen.isForwardWastedInDz)) score -= 12;
    }
    // Only apply a mild penalty when 5+ pure independent bodies are packed into a single narrow strip
    // (2-4 independent Camo bodies clustering behind the same cover/flank is completely normal!)
    if (!isDispersed && !isWideZone && markerType === 'camo' && markerCount >= 5 && totalMines === 0 && totalDecoys === 0) {
      score -= 6;
    }

    const summaryParts = partsList.map((c) => `${c.count}× ${c.gen.unitName} [${c.gen.modeLabel}]`);
    const compParts = [];
    if (totalBodies > 0) compParts.push(`${totalBodies} 本体`);
    if (totalMines > 0) compParts.push(`${totalMines} 颗地雷`);
    if (totalDecoys > 0) compParts.push(`${totalDecoys} 诱饵/幻影`);

    const headline = `${summaryParts.join(' + ')}${holomaskSlackNote ? ' 🎭(需HoloMask省分)' : ''}`;
    const archetypeKey = partsList.map((c) => `${c.gen.avaKey}:${c.gen.mode}:${c.count}`).sort().join('|');
    const regime =
      totalMines === 0 && totalDecoys === 0
        ? 'pure_bodies'
        : hasVisFree
          ? 'with_visible_mine'
          : isSingleArchetype
            ? 'single_multi'
            : 'mixed_multi';

    results.push({
      score,
      regime,
      archetypeKey,
      likelihood: score >= 85 ? 'high' : score >= 60 ? 'medium' : 'low',
      headline,
      composition: `${compParts.join(' + ')} = ${markerCount} 标`,
      totalPts,
      totalSwc,
      totalBodies,
      totalMines,
      totalDecoys,
      holomaskAdjusted: holomaskSlackNote,
      items: partsList.map((c) => ({
        unitId: c.gen.unitId,
        unitName: c.gen.unitName,
        count: c.count,
        mode: c.gen.mode,
        modeLabel: c.gen.modeLabel,
        pts: c.gen.pts * c.count,
        swc: Number((c.gen.swc * c.count).toFixed(1)),
        markers: c.gen.markers * c.count,
      })),
    });
  };

  // Phase A: Exact DFS with per-root exploration budget (prevents first cheap unit starving the search!)
  const maxParts = isWideZone && markerCount >= 4 ? 4 : 3;
  if (markerCount <= 10) {
    const chosen = [];
    const usedAva = {};
    let nodeBudget = 0;
    const MAX_NODES = 14000;

    function dfs(idx, remMarkers, remPts, remSwc, remBodies, remIrreg, distinctParts) {
      if (nodeBudget >= MAX_NODES || results.length >= 900) return;
      nodeBudget++;
      if (remMarkers === 0) {
        pushScoredCombo([...chosen]);
        return;
      }
      if (idx >= gens.length || distinctParts >= maxParts) return;

      const g = gens[idx];
      const unitAvaLimit = g.consumesAva
        ? g.avaLimit - (usedAva[g.avaKey] || 0)
        : g.maxCount;

      const maxTake = Math.min(
        g.maxCount,
        unitAvaLimit,
        Math.floor(remMarkers / g.markers),
        g.bodies > 0 ? Math.floor(remBodies / g.bodies) : g.maxCount,
        g.irregularBodies > 0 ? Math.floor(remIrreg / g.irregularBodies) : g.maxCount,
        g.pts > 0 ? Math.floor(remPts / g.pts) : g.maxCount,
        g.swc > 0 ? Math.floor((remSwc + 0.001) / g.swc) : g.maxCount
      );

      for (let k = maxTake; k >= 1; k--) {
        if (g.consumesAva) usedAva[g.avaKey] = (usedAva[g.avaKey] || 0) + k;
        chosen.push({ gen: g, count: k });
        dfs(
          idx + 1,
          remMarkers - g.markers * k,
          remPts - g.pts * k,
          remSwc - g.swc * k,
          remBodies - g.bodies * k,
          remIrreg - g.irregularBodies * k,
          distinctParts + 1
        );
        chosen.pop();
        if (g.consumesAva) usedAva[g.avaKey] -= k;
        if (nodeBudget >= MAX_NODES || results.length >= 900) return;
      }

      dfs(idx + 1, remMarkers, remPts, remSwc, remBodies, remIrreg, distinctParts);
    }

    dfs(0, markerCount, maxPts, maxSwc, maxAllowedBodies, maxAllowedIrregular, 0);
  }

  // Phase B: Fast Diverse Greedy-Beam Skeleton Builder for large marker counts (9..24 Camo Spam lists like TAK/Ariadna/HB/Yu Jing)
  // OR when wide-zone exact DFS missed mixed/5-part real rosters!
  if (markerCount >= 8 || results.length < 3 || isWideZone) {
    const buildSkeleton = (orderedGens, preferMixed = false) => {
      let remM = markerCount;
      let remP = maxPts;
      let remS = maxSwc;
      let remB = maxAllowedBodies;
      let remI = maxAllowedIrregular;
      const usedA = {};
      const parts = [];
      for (const g of orderedGens) {
        if (remM <= 0) break;
        const avaLim = g.consumesAva ? g.avaLimit - (usedA[g.avaKey] || 0) : g.maxCount;
        let maxK = Math.min(
          g.maxCount,
          avaLim,
          Math.floor(remM / g.markers),
          g.bodies > 0 ? Math.floor(remB / g.bodies) : g.maxCount,
          g.irregularBodies > 0 ? Math.floor(remI / g.irregularBodies) : g.maxCount,
          g.pts > 0 ? Math.floor(remP / g.pts) : g.maxCount,
          g.swc > 0 ? Math.floor((remS + 0.001) / g.swc) : g.maxCount
        );
        if (maxK <= 0) continue;
        // In mixed mode, cap each archetype to 1-2 copies so diverse real tournament rosters surface!
        if (preferMixed && g.mode !== 'visible_mine') {
          maxK = Math.min(maxK, g.markers >= 2 ? 2 : 2);
        }
        if (g.consumesAva) usedA[g.avaKey] = (usedA[g.avaKey] || 0) + maxK;
        parts.push({ gen: g, count: maxK });
        remM -= g.markers * maxK;
        remP -= g.pts * maxK;
        remS -= g.swc * maxK;
        remB -= g.bodies * maxK;
        remI -= g.irregularBodies * maxK;
      }
      if (remM === 0 && parts.length > 0) {
        pushScoredCombo(parts);
      }
    };

    const visFirst = gens.filter((g) => g.mode === 'visible_mine' || g.mode === 'visible_holo');
    const multiGens = gens.filter((g) => g.markers >= 2 && g.mode !== 'visible_mine' && g.mode !== 'visible_holo');
    const singleGens = gens.filter((g) => g.markers === 1 && g.mode !== 'visible_mine');
    // Strategy 1: Visible free mines + cheapest multi-marker + cheap bodies
    buildSkeleton([...visFirst, ...multiGens, ...singleGens], false);
    // Strategy 2: Diverse mixed tournament skeleton (max 2 per unit, mixing visible mines + multi + single skirmishers!)
    buildSkeleton([...visFirst, ...multiGens, ...singleGens], true);
    // Strategy 3: Visible free mines + independent cheap 1-marker skirmishers first (e.g. Beasthunters/Helot/Gudan/Daylami!)
    buildSkeleton([...visFirst, ...singleGens, ...multiGens], true);
    buildSkeleton([...visFirst, ...singleGens, ...multiGens], false);
    // Strategy 4: Rotate starting multi-marker core so 2nd/3rd multi-marker unit (e.g. Tankhunters/Scouts/Farzan/Long Ya) also gets seeded!
    for (let s = 1; s < Math.min(multiGens.length, 5); s++) {
      const rotated = [...visFirst, multiGens[s], ...multiGens.filter((_, j) => j !== s), ...singleGens];
      buildSkeleton(rotated, true);
    }
    // Strategy 5: High-value anchor (e.g. Cutter/Sphinx/Tankhunter/Hac Tao/Intruder) + visible mines + cheap skirmishers!
    const anchors = singleGens.filter((g) => g.pts >= 24).slice(0, 4);
    for (const anc of anchors) {
      buildSkeleton([...visFirst, anc, ...singleGens.filter((x) => x !== anc), ...multiGens], true);
    }
  }

  // Phase C: Guarantee pure independent bodies ("多独立迷彩真身扎堆") are explored whenever legal!
  // Multi-marker generators sit earlier in `gens` (lower pts/marker), so DFS can hit its result cap
  // before ever evaluating pure 1-marker-per-body combinations.
  if (markerCount >= 2 && !results.some((r) => r.regime === 'pure_bodies')) {
    const pureSingleGens = gens.filter(
      (g) => g.markers === 1 && g.mines === 0 && g.decoys === 0 && g.mode !== 'visible_mine'
    );
    if (pureSingleGens.length > 0) {
      const pureChosen = [];
      const pureUsedAva = {};
      let pureNodes = 0;
      let pureFound = 0;
      const PURE_MAX_NODES = 2500;
      const pureMaxParts = Math.min(4, markerCount);

      function pureDfs(idx, remM, remP, remS, remB, remI, dParts) {
        if (pureNodes >= PURE_MAX_NODES || pureFound >= 30) return;
        pureNodes++;
        if (remM === 0) {
          pushScoredCombo([...pureChosen]);
          pureFound++;
          return;
        }
        if (idx >= pureSingleGens.length || dParts >= pureMaxParts) return;
        const g = pureSingleGens[idx];
        const avaLim = g.consumesAva ? g.avaLimit - (pureUsedAva[g.avaKey] || 0) : g.maxCount;
        const maxTake = Math.min(
          g.maxCount,
          avaLim,
          remM,
          g.bodies > 0 ? Math.floor(remB / g.bodies) : g.maxCount,
          g.irregularBodies > 0 ? Math.floor(remI / g.irregularBodies) : g.maxCount,
          g.pts > 0 ? Math.floor(remP / g.pts) : g.maxCount,
          g.swc > 0 ? Math.floor((remS + 0.001) / g.swc) : g.maxCount
        );
        for (let k = maxTake; k >= 1; k--) {
          if (g.consumesAva) pureUsedAva[g.avaKey] = (pureUsedAva[g.avaKey] || 0) + k;
          pureChosen.push({ gen: g, count: k });
          pureDfs(
            idx + 1,
            remM - k,
            remP - g.pts * k,
            remS - g.swc * k,
            remB - g.bodies * k,
            remI - g.irregularBodies * k,
            dParts + 1
          );
          pureChosen.pop();
          if (g.consumesAva) pureUsedAva[g.avaKey] -= k;
          if (pureNodes >= PURE_MAX_NODES || pureFound >= 30) return;
        }
        pureDfs(idx + 1, remM, remP, remS, remB, remI, dParts);
      }

      if (markerCount <= 8) {
        pureDfs(0, markerCount, maxPts, maxSwc, maxAllowedBodies, maxAllowedIrregular, 0);
      }
      // Greedy fallback for 9..24 markers if needed
      if (!results.some((r) => r.regime === 'pure_bodies')) {
        let remM = markerCount;
        let remP = maxPts;
        let remS = maxSwc;
        let remB = maxAllowedBodies;
        let remI = maxAllowedIrregular;
        const usedA = {};
        const parts = [];
        for (const g of pureSingleGens) {
          if (remM <= 0) break;
          const avaLim = g.consumesAva ? g.avaLimit - (usedA[g.avaKey] || 0) : g.maxCount;
          const maxK = Math.min(
            g.maxCount,
            avaLim,
            remM,
            g.bodies > 0 ? Math.floor(remB / g.bodies) : g.maxCount,
            g.irregularBodies > 0 ? Math.floor(remI / g.irregularBodies) : g.maxCount,
            g.pts > 0 ? Math.floor(remP / g.pts) : g.maxCount,
            g.swc > 0 ? Math.floor((remS + 0.001) / g.swc) : g.maxCount
          );
          if (maxK <= 0) continue;
          if (g.consumesAva) usedA[g.avaKey] = (usedA[g.avaKey] || 0) + maxK;
          parts.push({ gen: g, count: maxK });
          remM -= maxK;
          remP -= g.pts * maxK;
          remS -= g.swc * maxK;
          remB -= g.bodies * maxK;
          remI -= g.irregularBodies * maxK;
        }
        if (remM === 0 && parts.length > 0) pushScoredCombo(parts);
      }
    }
  }

  // Deduplicate semantically identical combos (including identical multi-part permutations!) and select diverse Top 6!
  const seen = new Set();
  const sorted = results
    .sort((a, b) => b.score - a.score || a.totalPts - b.totalPts)
    .filter((r) => {
      if (seen.has(r.archetypeKey)) return false;
      seen.add(r.archetypeKey);
      return true;
    });

  if (sorted.length <= 6) return sorted;

  // Diversity-aware selection: always keep Top 2 by pure score, then GUARANTEE surfacing
  // the best legal `pure_bodies` ("多个独立迷彩真身扎堆") within Top 4 (slot #3) alongside
  // visible-mine & mixed-multi regimes so clustered markers NEVER hide pure independent bodies!
  const picked = [];
  const pickedHeadlines = new Set();
  const unitPickCounts = new Map();
  const addPick = (c) => {
    picked.push(c);
    pickedHeadlines.add(c.headline);
    for (const it of c.items) {
      unitPickCounts.set(it.unitId, (unitPickCounts.get(it.unitId) || 0) + 1);
    }
  };

  for (const c of sorted.slice(0, 2)) addPick(c);
  // Ensure best combo from each unseen regime gets represented (prioritize pure_bodies inside Top 4!)
  for (const wantRegime of ['pure_bodies', 'with_visible_mine', 'mixed_multi']) {
    if (picked.length >= 5) break;
    if (picked.some((p) => p.regime === wantRegime)) continue;
    const scoreFloor = wantRegime === 'pure_bodies' ? -Infinity : sorted[0].score - 38;
    const cand = sorted.find((c) => !pickedHeadlines.has(c.headline) && c.regime === wantRegime && c.score >= scoreFloor);
    if (cand) addPick(cand);
  }
  // Fill remaining up to 6 preferring combos introducing new units
  for (const c of sorted) {
    if (picked.length >= 6) break;
    if (pickedHeadlines.has(c.headline)) continue;
    const introducesNew = c.items.some((it) => !unitPickCounts.has(it.unitId));
    if (introducesNew) addPick(c);
  }
  for (const c of sorted) {
    if (picked.length >= 6) break;
    if (!pickedHeadlines.has(c.headline)) addPick(c);
  }
  return picked.slice(0, 6);
}

/**
 * Produce a sharp, factual "What kind of marker is this likely to be?" diagnosis
 * (Camo real body vs Minelayer Mine vs Decoy vs Holoecho vs Impersonation).
 */
function buildNatureDiagnosis({
  factionName,
  zone,
  markerType,
  mimetism = null,
  markerCount,
  proximityMode = 'unknown',
  directCandidates,
  extraPossibilities,
  multiMarkerCombos,
}) {
  const mimFilter = normalizeMimetismFilter(mimetism);
  const hasMinelayer = extraPossibilities.some((e) => e.id === 'minelayer');
  const hasDecoy = extraPossibilities.some((e) => e.id === 'decoy');
  const hasHolo = extraPossibilities.some((e) => e.id === 'holo');
  const hasImp = extraPossibilities.some((e) => e.id === 'impersonation');
  const hasHd = extraPossibilities.some((e) => e.id === 'hidden_companion');

  const presentMechs = [];
  const absentMechs = [];
  (hasMinelayer ? presentMechs : absentMechs).push(
    mimFilter === 0 || mimFilter === -6 ? 'Minelayer 地雷(已按拟态排除·雷自带-3)' : 'Minelayer 地雷(自带-3)'
  );
  (hasDecoy ? presentMechs : absentMechs).push('Decoy 迷彩诱饵');
  (hasHolo ? presentMechs : absentMechs).push('全息 Holo');
  (hasImp ? presentMechs : absentMechs).push('IMP 冒充');

  let mimPrefix = '';
  if (mimFilter === 0) {
    mimPrefix =
      markerCount >= 2
        ? '【测出无拟态 (0) 的该标 100% 排除地雷（地雷自带 -3）；注意同堆其余未测标仍可能混有 -3 地雷！】'
        : '【无拟态迷彩 (0) → 100% 排除地雷（地雷自带 -3）！】';
  } else if (mimFilter === -6) {
    mimPrefix =
      markerCount >= 2
        ? '【测出 Mimetism (-6) 的该标 100% 排除地雷（地雷自带 -3），直锁重隐蔽本体；注意同堆其余未测标仍可能混有 -3 地雷！】'
        : '【Mimetism (-6) → 100% 排除地雷（地雷自带 -3），直锁重隐蔽本体！】';
  } else if (mimFilter === -3) {
    mimPrefix = '【Mimetism (-3) → 涵盖 -3 本体/诱饵，且注意地雷固定自带 -3！】';
  }

  const proxPrefix =
    markerCount >= 2 && proximityMode === 'dispersed'
      ? '【已按「分散 >8"」硬约束排除单兵多标（同一布雷手雷/Decoy 必在 8" ZoC 内）！】'
      : '';

  let verdict = '';
  if (markerCount >= 2 && multiMarkerCombos.length > 0) {
    const top = multiMarkerCombos[0];
    const hasPureBodyAlt = multiMarkerCombos.some((c) => c.regime === 'pure_bodies');
    verdict = `${mimPrefix}${proxPrefix}发现 ${markerCount} 个标记 → 优先参考组合：**${top.headline}**（${top.composition}，约 ${top.totalPts} PTS / ${top.totalSwc} SWC）。`;
    if (proximityMode === 'clustered' && (top.totalMines > 0 || top.totalDecoys > 0)) {
      verdict += hasPureBodyAlt
        ? ' ⚠️ 实战提醒：凑得近/扎堆只表示规则上不排除同源地雷或诱饵，单凭站位密凑看不出是专门配对的雷还是「多个独立迷彩真身扎堆抢掩体/卡侧翼」（下方已保留纯真身扎堆方案对照）！'
        : ' ⚠️ 实战提醒：凑得近/扎堆只表示规则上不排除同源地雷或诱饵，也可能是多个独立迷彩真身刚好摆在一起。';
    } else if (proximityMode === 'unknown') {
      verdict +=
        ' （提示：桌上未量尺子很难分辨这几个迷彩是不是专门放一起的雷/诱饵，还是刚好扎堆/散落的独立迷彩真身，请同步对照下方「纯独立真身」与「布雷/诱饵」多套骨架！）';
    }
    if (top.totalMines > 0 && !hasDecoy) {
      verdict += ` 机制核查：${factionName} 在此区**没有 Decoy 诱饵**，若其中混有非本体标，基本指向 **Minelayer 地雷**而非假诱饵。`;
    } else if (hasDecoy && hasMinelayer) {
      verdict += ` 机制核查：${factionName} 在此区同时拥有 **Decoy 诱饵** 与 **Minelayer 地雷**，这批标记既可能混有假诱饵/雷，也可能是多只独立迷彩扎堆。`;
    } else if (hasDecoy) {
      verdict += ` 机制核查：${factionName} 在此区有 **Decoy 诱饵**，除独立迷彩扎堆外需重点防「真身 + 假迷彩诱饵」。`;
    }
  } else if (markerCount >= 2) {
    verdict = `${mimPrefix}${proxPrefix}${markerCount} 个标记超出单个常规预算或分队直出上限，优先排查：${presentMechs.join(' / ') || '跨区边界延伸 / 预算估算偏差'}。`;
  } else {
    // Single marker diagnosis (marker-type-aware wording!)
    const typeWordMap = {
      camo: '迷彩本体',
      decoy: '诱饵 Decoy 单位',
      perimeter: '警戒/部署物（Madtrap/Koala/中继器等）携带者',
      imp: 'IMP 冒充单位',
      holo: '全息 Holo 单位',
      hd: '隐藏部署(HD)伏兵',
      airborne: '空降/伞兵单位',
      any: '隐蔽/特殊部署单位',
    };
    const typeWord = typeWordMap[markerType] || '迷彩本体';
    const parts = [];
    if (directCandidates.length > 0) {
      parts.push(`合法${typeWord}共 ${directCandidates.length} 类（${directCandidates.slice(0, 3).map((u) => u.unitName).join('、')}）`);
    } else {
      parts.push(`当前区域+拟态+预算下无直接${typeWord}`);
    }
    if (markerType === 'camo' && hasMinelayer) {
      parts.push(
        mimFilter === -3
          ? '地雷在迷彩标状态下固定自带 Mimetism (-3)，若位置卡路口/无掩体极可能是孤立地雷'
          : '若位置卡路口/无掩体，极可能是 Minelayer 扔出的孤立地雷（自带 -3）'
      );
    }
    if (hasDecoy) parts.push('本分队含同拟态 Decoy，单标也可能是诱饵之一');
    if (markerType !== 'imp' && hasImp && (zone === 'enemy_half' || zone === 'mid_own')) parts.push('留意 IMP 冒充标记');
    verdict = mimPrefix + parts.join('；') + '。';
  }

  return {
    verdict,
    presentMechs,
    absentMechs,
    hasHdNearby: hasHd,
    mimetismFilter: mimFilter,
  };
}

/**
 * Main deterministic query function for a table-side marker / threat question.
 */
export function solveMarkerQuery({
  enemyFactionData,
  enemyList = null,
  enemyRevealed = [],
  observedOrders = null,
  myList = null,
  zone = 'fd8',
  markerType = 'camo',
  silhouette = 2,
  mimetism = null,
  clusterCount = 1,
  proximityMode = 'unknown', // 'unknown' (real table default: can't tell 8") | 'clustered' (<8" touching) | 'dispersed' (>8" far apart)
  respectBudget = true,
}) {
  const markerCount = Math.max(1, Number(clusterCount) || 1);
  const mimFilter = normalizeMimetismFilter(mimetism);
  const mineMatchesMim = mimFilter == null || mimFilter === -3;
  const normProx = ['clustered', 'dispersed', 'unknown'].includes(proximityMode) ? proximityMode : 'unknown';

  if (!enemyFactionData) {
    return {
      status: 'no_faction',
      query: { zone, zoneLabel: ZONE_LABELS[zone] || zone, markerType, silhouette, mimetism: mimFilter, clusterCount: markerCount, proximityMode: normProx },
      budget: null,
      natureDiagnosis: null,
      multiMarkerCombos: [],
      directCandidates: [],
      overBudgetCandidates: [],
      adjacentZoneCandidates: [],
      extraPossibilities: [],
      myCounters: [],
    };
  }

  const budget = computeBudgetSnapshot(enemyList, enemyRevealed, enemyFactionData, observedOrders);
  const hasListBudget = Boolean(enemyList && respectBudget);
  const rawAllOptions = flattenFactionOptions(enemyFactionData, {
    includeMercs: false,
    includeSpecOps: false,
    includeTeamOps: true,
  });
  // Enforce official N5 G: Jumper minimum-2-Proxies rule when enemy Courtesy List is imported
  // (e.g. zero visible Posthumans on Courtesy List -> 100% impossible to have a lone hidden Proxy Mk.2!)
  const allOptions = enemyList
    ? rawAllOptions.filter((o) => !isIllegalLoneGJumper(o, rawAllOptions, enemyList, enemyRevealed))
    : rawAllOptions;

  const isAvaAvailable = (opt) => getOptionAvaRemaining(opt, budget, hasListBudget) > 0;
  const visEntriesForSolver = (enemyList?.entries || []).filter((e) => !e.isPeripheralCompanion);
  const isOpenVisibleHolo = (opt) =>
    Boolean(opt.flags.holoprojector && !opt.flags.holomask) &&
    visEntriesForSolver.some((e) => e.unitId === opt.unitId);

  const fitsBudget = (opt) => {
    if (!hasListBudget) return true;
    // Open-info Holoprojector (without Holomask, e.g. Metsuke, Sforza, 2x Ayyar) is ALREADY paid for on Courtesy List!
    if (isOpenVisibleHolo(opt)) return true;
    return opt.pts <= budget.remainingPtsMax && opt.swc <= budget.remainingSwcMax + 0.01 && isAvaAvailable(opt);
  };
  const fitsBudgetWithHoloSlack = (opt) => {
    if (fitsBudget(opt)) return true;
    if (!hasListBudget || !(budget.holomaskPtsSlackMax > 0 || budget.holomaskSwcSlackMax > 0)) return false;
    return (
      opt.pts <= (budget.holomaskAdjustedPtsMax ?? budget.remainingPtsMax) &&
      opt.swc <= (budget.holomaskAdjustedSwcMax ?? budget.remainingSwcMax) + 0.01 &&
      isAvaAvailable(opt)
    );
  };

  const matchesSilhouette = (opt) => matchesMarkerSilhouette(opt, silhouette, markerType);
  const matchesMimetism = (opt) => (markerType === 'perimeter' ? true : matchesMarkerMimetism(opt, mimFilter));

  // 1. Direct body candidates in the queried zone (filtered by Mimetism when Discover mod is known!)
  const rawDirect = allOptions.filter(
    (o) =>
      canBodyDeployInZone(o.flags, zone) &&
      matchesMarkerType(o.flags, markerType, o) &&
      matchesSilhouette(o) &&
      matchesMimetism(o)
  );
  let directInBudget = rawDirect.filter(fitsBudget);
  const holoSlackDirect =
    hasListBudget && (budget.holomaskPtsSlackMax > 0 || budget.holomaskSwcSlackMax > 0)
      ? rawDirect.filter((o) => !fitsBudget(o) && fitsBudgetWithHoloSlack(o))
      : [];
  const usedHoloSlackForDirect = directInBudget.length === 0 && holoSlackDirect.length > 0;
  if (usedHoloSlackForDirect) directInBudget = holoSlackDirect;
  const directOverBudget = hasListBudget ? rawDirect.filter((o) => !fitsBudgetWithHoloSlack(o)) : [];

  // 2. Adjacent zone eyeballing boundary tolerance (crucial for real tabletop play without pre-measuring!)
  //    On a real table, players eyeballing 16"-20" (fd8) frequently catch 14.5"-16" FD+4" markers or 20.5" Infiltration markers!
  let adjacentZoneNote = '';
  let adjacentRaw = [];
  if (zone === 'dz') {
    adjacentZoneNote =
      '向下兼容提示：敌方部署区（0"-12"）除本土迷彩外，FD +4"/+8" 与不冒险的己方半场渗透也可合法回撤部署在此（均已纳入上方直接候选）。';
  } else if (zone === 'mid_own') {
    adjacentZoneNote =
      '向下兼容与目测边界提醒：渗透实战绝大多数不冒险过线、稳妥摆在敌方己半场（0"-24"，甚至回撤到前4/前8掩体后）；同时 48" 桌中线 24"，FD +8" 可摆到 20"（距中线仅 4"），目测极易当成渗透：';
    adjacentRaw = allOptions.filter(
      (o) =>
        o.flags.fdInches >= 8 &&
        !o.flags.infiltration &&
        matchesMarkerType(o.flags, markerType, o) &&
        matchesSilhouette(o) &&
        matchesMimetism(o) &&
        fitsBudgetWithHoloSlack(o)
    );
  } else if (zone === 'fd8') {
    adjacentZoneNote =
      '向下兼容与目测边界提醒：16"-20" 既涵盖 FD +8"，也高频出现不冒险过线的己方半场渗透（已列入上方候选）；且桌面无尺子测量时，14.5"-16"（FD +4"）常被目测看成前 8，以下 FD +4" 边界单位务必一并纳入排查：';
    adjacentRaw = allOptions.filter(
      (o) =>
        o.flags.fdInches >= 4 &&
        o.flags.fdInches < 8 &&
        !o.flags.infiltration &&
        !o.flags.impersonation &&
        matchesMarkerType(o.flags, markerType, o) &&
        matchesSilhouette(o) &&
        matchesMimetism(o) &&
        fitsBudgetWithHoloSlack(o)
    );
  } else if (zone === 'fd4') {
    adjacentZoneNote =
      '向下兼容与边界提醒：前布 +4" 区（12"-16"）绝不只出 FD +4" 单位——FD +8" 只放到前布 +4" 踩掩体、以及不冒险过线的己方半场渗透回撤至此都是实战常态（均已列入上方直接候选，且 N5.3 Minelayer 地雷必在布雷手合法区内）；若标记紧贴 12" 边线，另需排查下方 DZ 本土迷彩：';
    adjacentRaw = allOptions.filter(
      (o) =>
        (o.flags.fdInches || 0) === 0 &&
        !o.flags.infiltration &&
        !o.flags.impersonation &&
        matchesMarkerType(o.flags, markerType, o) &&
        matchesSilhouette(o) &&
        matchesMimetism(o) &&
        fitsBudgetWithHoloSlack(o)
    );
  } else if (zone === 'outside_dz') {
    adjacentZoneNote =
      '跨区与向下兼容提示：12"-24" 涵盖全部 FD +4"、只放前4的 FD +8"、不冒险己半场渗透及其合法地雷；若个别标记紧贴 12" 敌方部署区边缘，也需排查 DZ 本土迷彩：';
    adjacentRaw = allOptions.filter(
      (o) =>
        (o.flags.fdInches || 0) === 0 &&
        !o.flags.infiltration &&
        !o.flags.impersonation &&
        matchesMarkerType(o.flags, markerType, o) &&
        matchesSilhouette(o) &&
        matchesMimetism(o) &&
        fitsBudgetWithHoloSlack(o)
    );
  } else if (zone === 'enemy_half') {
    adjacentZoneNote = '目测边界提醒：若标记紧贴 24" 中线、不能 100% 确认越线，需同时排查己方半场渗透单位（含 Inferior Infiltration）：';
    adjacentRaw = allOptions.filter(
      (o) =>
        o.flags.inferiorInfil &&
        matchesMarkerType(o.flags, markerType, o) &&
        matchesSilhouette(o) &&
        matchesMimetism(o) &&
        fitsBudgetWithHoloSlack(o)
    );
  }

  // 3. Multi-marker combination solver (supports 2..24 markers, proximityMode, and HoloMask budget slack fallback!)
  let multiMarkerCombos = solveMarkerCombinations({
    allOptions,
    enemyList,
    enemyRevealed,
    budget,
    hasListBudget,
    zone,
    markerType,
    silhouette,
    mimetism: mimFilter,
    markerCount,
    proximityMode: normProx,
  });
  if (
    multiMarkerCombos.length === 0 &&
    markerCount >= 2 &&
    hasListBudget &&
    (budget.holomaskPtsSlackMax > 0 || budget.holomaskSwcSlackMax > 0)
  ) {
    multiMarkerCombos = solveMarkerCombinations({
      allOptions,
      enemyList,
      enemyRevealed,
      budget,
      hasListBudget,
      zone,
      markerType,
      silhouette,
      mimetism: mimFilter,
      markerCount,
      proximityMode: normProx,
      ptsOverrideMax: budget.holomaskAdjustedPtsMax,
      swcOverrideMax: budget.holomaskAdjustedSwcMax,
      holomaskSlackNote: true,
    });
  }

  // 4. EXTRA POSSIBILITIES (100% faction-grounded!)
  const extraPossibilities = [];

  if ((markerType === 'camo' || markerType === 'any') && (silhouette == null || Number(silhouette) === 2) && zone !== 'airborne') {
    if (!mineMatchesMim) {
      extraPossibilities.push({
        id: 'mine_excluded_by_mimetism',
        category: '✅ 已排除地雷（拟态修正硬排）',
        priority: 'low',
        headline: `N5 迷彩地雷固定自带 Mimetism (-3)；当前目标为「${mimFilter === 0 ? '无拟态 (0)' : 'Mimetism (-6)'}」，100% 不可能是地雷！`,
        items: ['无需担心该标记是孤立 Minelayer 地雷，直接锁定上方符合该拟态档位的本体（或同拟态 Decoy）。'],
        units: [],
      });
    } else {
      // Strict Infinity N5 Minelayer visibility rule:
      //  - Stealth Minelayer (Camo / HD / Holomask / Impersonation / Seed-Embryo): can exist unseen in remaining budget!
      //  - Non-stealth Minelayer (like Silver Snake Boarding Shotgun): CANNOT be hidden off the Courtesy List!
      //    It is only legal if a weapon-compatible model is ACTUALLY visible on the Courtesy List (or no list imported yet).
      //  - Note: Even if the Minelayer's OWN body has Mimetism 0 (Long Ya) or -6 (Razor/Shujae), its MINE is ALWAYS Mimetism -3!
      const visEntries = (enemyList?.entries || []).filter((e) => !e.isPeripheralCompanion);
      const isCompatibleVisibleMinelayer = (o) =>
        visEntries.some((e) => {
          if (e.unitId !== o.unitId) return false;
          const canCheck =
            e.matchMethod === 'army_code' ||
            e.matchMethod === 'stat_fingerprint' ||
            e.matchMethod === 'stat_plus_ai' ||
            e.matchMethod === 'deepseek_semantic' ||
            e.hasOpenWeaponsInSource;
          return !canCheck || isOpenSignatureCompatible(e, o);
        });

      const mlOpts = allOptions.filter((o) => {
        if (!canMinelayerReachZone(o.flags, zone)) return false;
        // Strict N5 rule: ONLY Mines (with Concealed trait) deploy as Mimetism -3 Camo Markers!
        // Non-mine Perimeter/Deployables (Madtraps/CrazyKoala/Repeater) are handled in `perimeter_deployables` below!
        if (!(o.flags.mines?.length > 0)) return false;
        const isStealthBody =
          o.flags.camo ||
          o.flags.hiddenDeploy ||
          o.flags.holomask ||
          o.flags.holoprojector ||
          o.flags.decoy > 0 ||
          Boolean(o.flags.impersonation) ||
          o.flags.seedEmbryo;
        if (isStealthBody) return fitsBudget(o);
        if (!enemyList) return true;
        return isCompatibleVisibleMinelayer(o);
      });
      const mlUnits = groupOptionsByUnit(mlOpts, budget, hasListBudget);
      if (mlUnits.length > 0) {
        const hasHdMinelayer = mlOpts.some((o) => o.flags.hiddenDeploy);
        const priority = markerCount >= 2 || mimFilter === -3 ? 'high' : 'medium';
        const detailLines = mlUnits.map((u) => {
          const mines = [...new Set(u.options.flatMap((x) => x.mines || []))];
          const hdTag = u.tags.includes('HD') ? '【⚠️本体可隐藏部署不上桌！】' : '';
          const avaTag =
            u.avaRemaining >= 2 && (u.tags.includes('Camo') || u.tags.includes('Camo(1Use)') || u.tags.includes('HD'))
              ? `【可带${u.avaRemaining}个→最多出${u.avaRemaining * Math.max(2, u.maxMarkersPerCopy)}标!】`
              : u.maxMarkersPerCopy >= 3
                ? `【单体可出${u.maxMarkersPerCopy}标!】`
                : '';
          const onTableTag = mlOpts.some((o) => o.unitId === u.unitId && isCompatibleVisibleMinelayer(o)) ? '【明表武器吻合】' : '';
          const deployZoneTag =
            u.tags.filter((t) => /FD|Strategic|Infil|IMP|HD/.test(t)).join('/') || '仅限DZ(0-12")';
          return `${u.unitName} (${u.ptsRange}pt, ${deployZoneTag}·合法区内ZoC8") → ${mines.join('/')} [迷彩雷·固定-3] ${avaTag}${onTableTag}${hdTag}`;
        });
        extraPossibilities.push({
          id: 'minelayer',
          category: '地雷 / Minelayer 假目标（自带 Mimetism -3）',
          priority,
          headline:
            markerCount >= 4
              ? `${markerCount} 个标可能包含「Minelayer 本体 + 地雷」（含 1带1 或 Minelayer(2)/Decoy 1出3标；地雷固定自带 -3），但也可能是多个独立迷彩真身扎堆或混合布阵`
              : markerCount >= 2
                ? `可能是「本体 + Minelayer 地雷」（地雷固定自带 -3），但也完全可能是多个独立迷彩真身刚好扎堆在同一掩体/侧翼，单凭贴近无法直接断定是雷`
                : `该 Camo 标记本身可能只是地雷（自带 Mimetism -3），本体在 8" ZoC 内${hasHdMinelayer ? '（甚至本体在隐藏部署未上桌！）' : ''}`,
          items: detailLines,
          units: mlUnits,
        });
      }
    }
  }

  // 4b. Dedicated Perimeter / Non-Camo Deployables (Madtraps, CrazyKoalas, WildParrots, Repeaters, Dazer, Turret)
  if ((markerType === 'perimeter' || markerType === 'camo' || markerType === 'any') && zone !== 'airborne') {
    const perimOpts = allOptions.filter((o) => {
      const deps = extractPerimeterDeployables(o);
      if (!deps.length) return false;
      if (!canBodyDeployInZone(o.flags, zone)) return false;
      // On Camo queries, only surface units that can deploy a Perimeter/Repeater at start (Minelayer) so players link Madtrap/Koala <-> Camo body!
      if (markerType === 'camo' && !o.flags.minelayer) return false;
      return fitsBudget(o);
    });
    const perimUnits = groupOptionsByUnit(perimOpts, budget, hasListBudget);
    if (perimUnits.length > 0) {
      extraPossibilities.push({
        id: 'perimeter_deployables',
        category: '明面警戒/部署物（Madtrap / 考拉 / 鹦鹉 / 中继器 · 非迷彩标！）',
        priority: markerType === 'perimeter' ? 'high' : 'low',
        headline:
          markerType === 'perimeter'
            ? `本分队在当前区域有 ${perimUnits.length} 类明面警戒/部署物携带者（通常为 S1 明面标，不伪装成迷彩标；Minelayer 版可在开局放置于 8" ZoC 且合法部署区内）`
            : '注意：若同区看到明面 S1 Madtrap / CrazyKoala / 中继器，它们不是迷彩标，但可直接反向锁定 8" ZoC 内对应的 Minelayer 本体！',
        items: perimUnits.slice(0, 8).map((u) => {
          const deps = [...new Set(u.options.flatMap((x) => extractPerimeterDeployables(x)))];
          const mlTag = u.options.some((x) => x.isMinelayer) ? ' [开局Minelayer可放]' : '';
          return `${u.unitName} (${u.ptsRange}pt, S${u.s}, ${u.tags.join('/') || 'DZ'}) → ${deps.join('/')}${mlTag}`;
        }),
        units: perimUnits,
      });
    }
  }

  if (markerType === 'camo' || markerType === 'decoy' || markerType === 'any') {
    // Official N5.3 rule: Decoy WITHOUT Camo deploys as 1 Model + 1~2 DECOY Markers (NEVER CAMO Markers!).
    // Decoys inherit their owner's Mimetism MOD on Discover.
    const decoyOpts = allOptions.filter(
      (o) =>
        o.flags.decoy > 0 &&
        (markerType !== 'camo' || o.flags.camo || o.flags.seedEmbryo) &&
        canBodyDeployInZone(o.flags, zone) &&
        matchesSilhouette(o) &&
        matchesMimetism(o) &&
        fitsBudget(o)
    );
    const decoyUnits = groupOptionsByUnit(decoyOpts, budget, hasListBudget);
    if (decoyUnits.length > 0) {
      extraPossibilities.push({
        id: 'decoy',
        category: markerType === 'camo' ? 'Decoy 迷彩诱饵分身' : 'Decoy 诱饵分身（含非迷彩 DECOY 标与迷彩诱饵）',
        priority: markerCount >= 2 || markerType === 'decoy' ? 'high' : 'medium',
        headline: `本分队有${markerType === 'camo' ? '迷彩 ' : ''}Decoy 单位，会额外多摆 1~2 个假标记制造数量错觉（N5 规则：诱饵继承本体拟态，Coherency 为 8" ZoC）`,
        items: decoyUnits.map((u) => `${u.unitName} (${u.ptsRange}pt, AVA余${u.avaRemaining}, ${u.tags.join(' / ')})`),
        units: decoyUnits,
      });
    }
  }

  if (zone !== 'airborne') {
    const holoOpts = allOptions.filter(
      (o) =>
        (o.flags.holoprojector || o.flags.holomask) &&
        canBodyDeployInZone(o.flags, zone) &&
        matchesSilhouette(o) &&
        matchesMimetism(o) &&
        fitsBudget(o)
    );
    const holoUnits = groupOptionsByUnit(holoOpts, budget, hasListBudget);
    if (holoUnits.length > 0) {
      extraPossibilities.push({
        id: 'holo',
        category: '全息投影 / 全息伪装 (Holo)',
        priority: markerCount >= 3 ? 'high' : 'medium',
        headline:
          markerCount >= 3
            ? '3+ 个同剪影标记需排查 Holoprojector（1真2假）！'
            : '留意附近明面小兵可能是 HoloMask 伪装壳子，或出现 3 个 Holoecho 幻影',
        items: holoUnits.map((u) => `${u.unitName} (${u.ptsRange}pt, S${u.s}, ${u.tags.join(' / ')})`),
        units: holoUnits,
      });
    }
  }

  if (zone !== 'airborne' && markerType !== 'imp' && markerType !== 'perimeter') {
    const impOpts = allOptions.filter((o) => Boolean(o.flags.impersonation) && matchesSilhouette(o) && fitsBudget(o));
    const impUnits = groupOptionsByUnit(impOpts, budget, hasListBudget);
    if (impUnits.length > 0) {
      extraPossibilities.push({
        id: 'impersonation',
        category: 'Impersonation 冒充刺客',
        priority: zone === 'enemy_half' ? 'high' : 'low',
        headline: '本分队存在 IMP 冒充单位（可直接深入渗透，Discover 吃 WIP-3 罚值）',
        items: impUnits.map((u) => `${u.unitName} (${u.ptsRange}pt, ${u.tags.join(' / ')})`),
        units: impUnits,
      });
    }
  }

  if (markerType !== 'hd' && zone !== 'airborne') {
    const hdOpts = allOptions.filter(
      (o) => o.flags.hiddenDeploy && canBodyDeployInZone(o.flags, zone) && fitsBudget(o)
    );
    const hdUnits = groupOptionsByUnit(hdOpts, budget, hasListBudget);
    if (hdUnits.length > 0) {
      extraPossibilities.push({
        id: 'hidden_companion',
        category: '同区隐藏部署伏兵 (HD)',
        priority: 'medium',
        headline: `本分队在当前预算下仍有 ${hdUnits.length} 类 Hidden Deployment 单位可藏在此区（桌上看不到标记，需防 ARO 破隐爆头/导弹！）`,
        items: hdUnits.map((u) => `${u.unitName} (${u.ptsRange}pt / ${u.swcRange} SWC, ${u.keyWeapons.slice(0, 3).join(', ')})`),
        units: hdUnits,
      });
    }
  }

  if (markerType === 'any' && zone !== 'dz' && zone !== 'airborne') {
    const nonCamoDeployers = groupOptionsByUnit(
      allOptions.filter(
        (o) =>
          canBodyDeployInZone(o.flags, zone) &&
          !matchesMarkerType(o.flags, 'any') &&
          matchesSilhouette(o) &&
          fitsBudget(o)
      ),
      budget,
      hasListBudget
    );
    if (nonCamoDeployers.length > 0) {
      extraPossibilities.push({
        id: 'non_camo_deployers',
        category: '同区非迷彩前布/渗透单位',
        priority: 'low',
        headline: '该区域还可能出现明面（或配合 Holomask）的常规前布/渗透单位',
        items: nonCamoDeployers.slice(0, 8).map((u) => `${u.unitName} (${u.ptsRange}pt, ${u.tags.join(' / ')})`),
        units: nonCamoDeployers.slice(0, 8),
      });
    }
  }

  if (zone !== 'airborne' && (!hasListBudget || budget.remainingPtsMax >= 6)) {
    const adUnits = groupOptionsByUnit(
      allOptions.filter(
        (o) =>
          ((o.flags.combatJump && !isDeploymentPhaseCombatJump(o.flags, o.unitId)) || o.flags.parachutist) &&
          fitsBudget(o)
      ),
      budget,
      hasListBudget
    );
    if (adUnits.length > 0) {
      extraPossibilities.push({
        id: 'airborne_watch',
        category: '空降/伞兵绕后预警 (未上桌)',
        priority: 'low',
        headline: `若敌方暗表还有剩余分数/坑位，本分队可藏 ${adUnits.length} 类空降单位在天上（T1 不产桌面主令）`,
        items: adUnits.slice(0, 6).map((u) => `${u.unitName} (${u.ptsRange}pt, ${u.tags.filter((t) => /Combat Jump|Parachutist/.test(t)).join('/')})`),
        units: adUnits.slice(0, 6),
      });
    }

    if (hasListBudget && budget.orderGapTotal > 0 && budget.deploymentPhaseDropUnits?.length > 0) {
      const dpUnits = budget.deploymentPhaseDropUnits;
      extraPossibilities.push({
        id: 'deployment_phase_drop',
        category: '📡 部署阶段必落地空投产令桩（暗表隐藏，但 T1 产正规令！）',
        priority: budget.orderGapTotal > markerCount ? 'high' : 'medium',
        headline: `本分队有 ${dpUnits.map((d) => `${d.unitName}(${d.pts}pt, AVA余${d.avaRemaining})`).join('、')}，暗表不显示但开局必空投上桌并产正规令——若令数缺口大于迷彩标真身数，先确认地上有几根空投桩！`,
        items: dpUnits.map((d) => `${d.unitName} (${d.pts}pt / ${d.swc} SWC, AVA余${d.avaRemaining}, 部署阶段 Combat Jump PH=12 → T1直接提供正规令)`),
        units: [],
      });
    }
  }

  // 5. My Counter-Tools (accurate N5 Intuitive Attack vs Direct Template distinction!)
  const myCounters = [];
  if (myList && myList.entries) {
    const seen = new Set();
    for (const e of myList.entries) {
      if (e.isPeripheralCompanion || !e.flags) continue;
      const tools = [];
      if (e.flags.msv >= 3) tools.push('MSV L3 (主动回合可免Discover直打Camo，注意仍吃拟态)');
      else if (e.flags.msv === 2) tools.push('MSV L2 (无视拟态+穿烟)');
      else if (e.flags.msv === 1) tools.push('MSV L1 (减免拟态)');
      if (e.flags.sensor) tools.push('Sensor (短技能WIP+6全翻8"内Camo/HD + Discover+6)');
      if (e.flags.biometric) tools.push('Biometric Visor (克制全息/冒充)');
      const intuitiveWeapons = (e.weapons || []).filter((w) =>
        /chain rifle|flamethrower|nanopulser|pulzar|e\/marat|riotstopper|chain[- ]?colt|zapper|sepsitor/i.test(w)
      );
      const shotgunTemplates = (e.weapons || []).filter((w) =>
        /heavy shotgun|boarding shotgun|light shotgun|vulkan shotgun/i.test(w)
      );
      if (intuitiveWeapons.length) tools.push(`直觉攻击模板: ${intuitiveWeapons.slice(0, 2).join(', ')}`);
      if (shotgunTemplates.length) tools.push(`霰弹直射模板(需先Discover): ${shotgunTemplates.slice(0, 2).join(', ')}`);
      if ((e.stats?.wip || 0) >= 14) tools.push(`高 WIP ${e.stats.wip}`);

      if (tools.length > 0 && !seen.has(e.unitName)) {
        seen.add(e.unitName);
        myCounters.push({
          unitName: e.unitName,
          wip: e.stats?.wip ?? null,
          tools,
        });
      }
    }
  }

  const directCandidates = groupOptionsByUnit(directInBudget, budget, hasListBudget);
  const natureDiagnosis = buildNatureDiagnosis({
    factionName: enemyFactionData.name,
    zone,
    markerType,
    mimetism: mimFilter,
    markerCount,
    proximityMode: normProx,
    directCandidates,
    extraPossibilities,
    multiMarkerCombos,
  });

  return {
    status: 'ok',
    factionName: enemyFactionData.name,
    query: {
      zone,
      zoneLabel: ZONE_LABELS[zone] || zone,
      markerType,
      silhouette,
      mimetism: mimFilter,
      clusterCount: markerCount,
      proximityMode: normProx,
      respectBudget: hasListBudget,
    },
    budget: hasListBudget ? budget : null,
    natureDiagnosis,
    multiMarkerCombos,
    directCandidates,
    overBudgetCandidates: groupOptionsByUnit(directOverBudget, budget, hasListBudget),
    adjacentZoneNote,
    adjacentZoneCandidates: groupOptionsByUnit(adjacentRaw, budget, hasListBudget),
    extraPossibilities,
    myCounters,
  };
}
