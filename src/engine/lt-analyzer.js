/**
 * Deterministic Lieutenant (尉官), Shell-Game, and Command-Support analyzer.
 * Computes factual candidates strictly from the faction's N5.3 unit database
 * and the current list's open information + remaining budget.
 */

import { flattenFactionOptions } from '../data/db.js';
import {
  computeBudgetSnapshot,
  isOpenSignatureCompatible,
  getOptionAvaRemaining,
} from './match-state.js';

export { isOpenSignatureCompatible };

/**
 * Analyze probable Lieutenants & hidden command structure for a list.
 * When `simulateCourtesy = true` (used for auditing YOUR own list),
 * strips explicit Lt tags and private info to show what your opponent can deduce!
 */
export function analyzeLieutenants(
  list,
  factionData,
  revealed = [],
  { simulateCourtesy = false, observedOrders = null } = {}
) {
  if (!list || !factionData) {
    return {
      status: 'no_data',
      budget: computeBudgetSnapshot(list, revealed, factionData, observedOrders),
      explicitLt: null,
      visibleCandidates: [],
      eliminatedByWeapon: [],
      hiddenCandidates: [],
      commandAlerts: [],
      summaryPoints: [],
    };
  }

  const budget = computeBudgetSnapshot(list, revealed, factionData, observedOrders);
  const allOptions = flattenFactionOptions(factionData, {
    includeMercs: false,
    includeSpecOps: false,
    includeTeamOps: true,
  });

  // Group all faction options by unitId
  const optsByUnit = new Map();
  for (const o of allOptions) {
    if (!optsByUnit.has(o.unitId)) optsByUnit.set(o.unitId, []);
    optsByUnit.get(o.unitId).push(o);
  }

  const visibleEntries = (list.entries || []).filter((e) => !e.isPeripheralCompanion);

  // If this is a full list and not simulating courtesy, note explicit Lt
  const explicitLtEntry = !simulateCourtesy
    ? visibleEntries.find((e) => e.isRevealedLt)
    : null;

  // 1. Visible Lt & CoC candidates — exact 3-state open-weapon deduction:
  //    (a) 100% locked by unique weapon loadout (ALL compatible options are Lt, or ALL are CoC)
  //    (b) Locked Lt-or-CoC dichotomy (ALL compatible options are either Lt or CoC, e.g. Alpha/Cho/Saladin!)
  //    (c) Weapon-compatible candidate (both Lt/CoC and normal options share this weapon)
  //    (d) Eliminated by open weapon/role mismatch (0 compatible Lt/CoC options)
  const visibleMap = new Map();
  const eliminatedByWeapon = [];
  const cocCandidates = [];
  const eliminatedCocByWeapon = [];
  const ltOrCocLocked = [];

  const obsLtOrders = budget.observedLtOrders;
  const obsIrregular = budget.observedIrregular;
  const hasVisibleIrregulars = budget.visibleIrregularCount > 0;
  const hasVisibleInspiringLt = visibleEntries.some((e) =>
    (optsByUnit.get(e.unitId) || []).some((o) => o.flags.lt && o.flags.inspiringLeadership)
  );
  const inspiringLockedLt = obsIrregular === 0 && hasVisibleIrregulars && hasVisibleInspiringLt;
  const inspiringRuledOut = obsIrregular != null && obsIrregular > 0 && hasVisibleIrregulars;

  const ltOrderCountOfOption = (o) => {
    if (o.flags?.strategos > 0) return 0; // Strategos converts Lt order into Regular order during Order Count
    const ex = String(o.flags?.ltExtra || '');
    if (/\+2\s*order/i.test(ex)) return 3;
    if (/\+1\s*order/i.test(ex)) return 2;
    return 1;
  };
  const matchesObservedLtOrders = (o) => {
    if (inspiringLockedLt && !o.flags?.inspiringLeadership) return false;
    if (inspiringRuledOut && o.flags?.inspiringLeadership) return false;
    if (obsLtOrders == null) return true;
    if (obsLtOrders === 0) return o.flags?.strategos > 0;
    if (obsLtOrders >= 2) return ltOrderCountOfOption(o) >= 2;
    return ltOrderCountOfOption(o) === 1;
  };

  for (const entry of visibleEntries) {
    if (entry.unitId == null) continue;
    const unitOpts = optsByUnit.get(entry.unitId) || [];
    const ltOpts = unitOpts.filter((o) => o.flags.lt);
    const cocOpts = unitOpts.filter((o) => o.flags.coc);
    const canCheckWeapons =
      entry.matchMethod === 'army_code' ||
      entry.matchMethod === 'stat_fingerprint' ||
      entry.matchMethod === 'stat_plus_ai' ||
      entry.matchMethod === 'deepseek_semantic' ||
      entry.hasOpenWeaponsInSource;

    const compatibleOpts = canCheckWeapons
      ? unitOpts.filter((o) => isOpenSignatureCompatible(entry, o))
      : unitOpts;
    const effCompatible = compatibleOpts.length ? compatibleOpts : [];

    // --- CoC weapon deduction (skip if this exact model is already the revealed explicit Lt on a full list!) ---
    if (cocOpts.length > 0 && !(explicitLtEntry && entry === explicitLtEntry)) {
      const compCoc = effCompatible.filter((o) => o.flags.coc);
      const compNonCoc = effCompatible.filter((o) => !o.flags.coc);
      if (compCoc.length > 0) {
        const isLockedCoc = compNonCoc.length === 0;
        const isLtOrCocOnly = !isLockedCoc && compNonCoc.every((o) => o.flags.lt);
        cocCandidates.push({
          unitId: entry.unitId,
          unitName: entry.unitName,
          zhLabel: entry.zhLabel || '',
          groupNo: entry.groupNo,
          certainty: isLockedCoc ? 'locked' : isLtOrCocOnly ? 'lt_or_coc' : 'possible',
          ptsRange: `${Math.min(...compCoc.map((o) => o.pts))}${Math.min(...compCoc.map((o) => o.pts)) !== Math.max(...compCoc.map((o) => o.pts)) ? '-' + Math.max(...compCoc.map((o) => o.pts)) : ''}`,
          weapons: (entry.weapons || compCoc[0].weapons || []).slice(0, 3),
          reason: isLockedCoc
            ? '🔴 100% 必带 CoC（该武器/单位所有合法配置均带指挥链）'
            : isLtOrCocOnly
              ? '🔥 100% 不是尉官就是 CoC（二选一！）'
              : '🟡 公开武器与 CoC 配置吻合（可能暗藏指挥链）',
        });
        if (isLtOrCocOnly) {
          ltOrCocLocked.push(entry.unitName);
        }
      } else if (canCheckWeapons) {
        eliminatedCocByWeapon.push({
          unitName: entry.unitName,
          visibleWeapons: (entry.weapons || []).slice(0, 3),
          cocWeapons: cocOpts[0].weapons.slice(0, 3),
        });
      }
    }

    // --- Lieutenant weapon deduction ---
    if (!ltOpts.length) continue;

    const matchingLtOpts = ltOpts.filter((lo) => {
      if (!matchesObservedLtOrders(lo)) return false;
      if (canCheckWeapons && !isOpenSignatureCompatible(entry, lo)) {
        return false;
      }
      if (!simulateCourtesy && entry.matched && !entry.optionAmbiguous && entry.optionId != null) {
        if (entry.optionId !== lo.optionId && entry.ptsVisibleInSource) {
          if (entry.pts !== lo.pts || Math.abs(entry.swc - lo.swc) > 0.01) return false;
        }
      }
      return true;
    });

    if (!matchingLtOpts.length) {
      const eliminatedOnlyByLtCount =
        obsLtOrders != null &&
        ltOpts.some((lo) => !canCheckWeapons || isOpenSignatureCompatible(entry, lo));
      eliminatedByWeapon.push({
        unitName: entry.unitName,
        visibleWeapons: eliminatedOnlyByLtCount
          ? [`实测 ${obsLtOrders} 个尉官令，该单位不吻合`]
          : (entry.weapons || []).slice(0, 3),
        ltWeapons: ltOpts[0].weapons.slice(0, 3),
      });
      continue;
    }

    const compNonLt = effCompatible.filter((o) => !o.flags.lt);
    const baseNonLtSwc = compNonLt.length ? Math.min(...compNonLt.map((o) => o.swc)) : null;
    const isWeaponLockedLt = canCheckWeapons && compNonLt.length === 0;
    const isWeaponLockedLtOrCoc = !isWeaponLockedLt && canCheckWeapons && compNonLt.length > 0 && compNonLt.every((o) => o.flags.coc);

    const effectiveLtOpts = matchingLtOpts;
    // Account for this entry's own SWC already subtracted in computeBudgetSnapshot (avoid double-charging!)
    const entryAlreadyCountedSwc =
      entry.ptsVisibleInSource || !entry.optionAmbiguous
        ? Number(entry.swc || 0)
        : effCompatible.length > 0
          ? Math.min(...effCompatible.map((o) => o.swc))
          : 0;
    const mappedLtOpts = effectiveLtOpts.map((o) => ({
      optionId: o.optionId,
      optionName: o.optionName,
      pts: o.pts,
      swc: o.swc,
      swcRaw: o.swcRaw,
      swcBonus: o.flags.swcBonus || 0,
      ltExtra: o.flags.ltExtra,
      strategos: o.flags.strategos,
      inspiringLeadership: o.flags.inspiringLeadership,
      camo: o.flags.camo,
      holomask: o.flags.holomask,
      holoprojector: o.flags.holoprojector,
      weapons: o.weapons.slice(0, 4),
      fitsRemainingSwc: o.swc <= budget.remainingSwcMax + entryAlreadyCountedSwc + (o.flags.swcBonus || 0) + 0.01,
    }));

    if (!visibleMap.has(entry.unitId)) {
      visibleMap.set(entry.unitId, {
        unitId: entry.unitId,
        unitName: entry.unitName,
        type: entry.type,
        countOnTable: 0,
        weaponLockedLt: false,
        weaponLockedLtOrCoc: false,
        baseNonLtSwc,
        groupNos: new Set(),
        ltOptions: mappedLtOpts,
      });
    } else {
      // Merge distinct Lt options when multiple loadouts of the same unit appear (e.g. Hsien HMG + Hsien MULTI Rifle!)
      const existingRec = visibleMap.get(entry.unitId);
      const seenOptIds = new Set(existingRec.ltOptions.map((x) => x.optionId));
      for (const mo of mappedLtOpts) {
        if (!seenOptIds.has(mo.optionId)) {
          existingRec.ltOptions.push(mo);
          seenOptIds.add(mo.optionId);
        }
      }
      if (baseNonLtSwc != null && (existingRec.baseNonLtSwc == null || baseNonLtSwc < existingRec.baseNonLtSwc)) {
        existingRec.baseNonLtSwc = baseNonLtSwc;
      }
    }
    const rec = visibleMap.get(entry.unitId);
    rec.countOnTable += 1;
    if (isWeaponLockedLt) rec.weaponLockedLt = true;
    if (isWeaponLockedLtOrCoc) rec.weaponLockedLtOrCoc = true;
    rec.groupNos.add(entry.groupNo);
  }

  const visibleCandidates = [];
  for (const rec of visibleMap.values()) {
    const hasZeroSwcLt = rec.ltOptions.some((o) => o.swc === 0);
    const hasSwcDiscountLt =
      rec.baseNonLtSwc != null && rec.ltOptions.some((o) => o.swc < rec.baseNonLtSwc - 0.01);
    const hasSwcBonusLt = rec.ltOptions.some((o) => o.swcBonus > 0);
    const hasSameSwcLt =
      rec.baseNonLtSwc != null && rec.ltOptions.some((o) => Math.abs(o.swc - rec.baseNonLtSwc) < 0.01);
    const hasFittingSwc = rec.ltOptions.some((o) => o.fitsRemainingSwc);
    const hasBonusOrder = rec.ltOptions.some((o) => o.ltExtra);
    const hasStrategos = rec.ltOptions.some((o) => o.strategos > 0);
    const hasInspiring = rec.ltOptions.some((o) => o.inspiringLeadership);
    const minSwc = Math.min(...rec.ltOptions.map((o) => o.swc));
    const minPts = Math.min(...rec.ltOptions.map((o) => o.pts));
    const maxPts = Math.max(...rec.ltOptions.map((o) => o.pts));

    let score = 50;
    const reasons = [];
    if (inspiringLockedLt && hasInspiring) {
      score += 75;
      reasons.push('👑 100% 锁死尉官（实测 0 不规则令证明 Inspiring Leadership 已生效！）');
    } else if (obsLtOrders === 0 && hasStrategos) {
      score += 65;
      reasons.push('👑 实测 0 尉官令高度锁死 Strategos 战略家尉官！');
    }
    if (rec.weaponLockedLt) {
      score += 60;
      reasons.push('🔴 100% 武器锁死必为尉官（该公开武器配置在官方表里仅存在尉官版！）');
    } else if (rec.weaponLockedLtOrCoc) {
      score += 35;
      reasons.push('🔥 武器锁死：不是尉官就是 CoC（二选一！）');
    }
    if (visibleMap.size === 1 && budget.remainingPtsMax < 20 && budget.orderGapTotal === 0) {
      score += 40;
      reasons.push('明面唯一合法尉官且预算/令数无明显缺口（极高概率锁定）');
    } else if (visibleMap.size === 1) {
      score += 22;
      reasons.push('明面唯一具备尉官配置的单位');
    }
    if (hasSwcBonusLt) {
      score += 22;
      reasons.push('👑 尉官配置自带 +1 SWC 上限奖励');
    } else if (hasSwcDiscountLt) {
      const saved = Number((rec.baseNonLtSwc - minSwc).toFixed(1));
      score += 26;
      reasons.push(`👑 尉官版比同武器普通版省 ${saved} SWC（主攻手兼任尉官性价比极高）`);
    } else if (hasZeroSwcLt || hasSameSwcLt) {
      score += 18;
      reasons.push(hasZeroSwcLt ? '含 0 SWC 尉官选项，最省武装点' : '尉官不额外增加 SWC 成本');
    } else {
      const extraCost = rec.baseNonLtSwc != null ? Number((minSwc - rec.baseNonLtSwc).toFixed(1)) : minSwc;
      score -= 8;
      reasons.push(`尉官需额外花费 ${extraCost} SWC`);
    }
    if (!hasFittingSwc) {
      score -= 30;
      reasons.push('可能超出当前估算剩余 SWC');
    }
    if (rec.countOnTable >= 2) {
      score += 12;
      reasons.push(`场上出现 ${rec.countOnTable} 个同款单位（典型壳子游戏 Shell Game）`);
    }
    if (hasBonusOrder) {
      score += obsLtOrders != null && obsLtOrders >= 2 ? 45 : 8;
      reasons.push(
        obsLtOrders != null && obsLtOrders >= 2
          ? `👑 与实测 ${obsLtOrders} 个尉官令高度吻合 (${rec.ltOptions.find((o) => o.ltExtra).ltExtra})`
          : `带额外尉官收益 (${rec.ltOptions.find((o) => o.ltExtra).ltExtra})`
      );
    }

    const tier = rec.weaponLockedLt || score >= 75 ? 'high' : score >= 50 ? 'medium' : 'low';
    visibleCandidates.push({
      unitId: rec.unitId,
      unitName: rec.unitName,
      type: rec.type,
      countOnTable: rec.countOnTable,
      weaponLockedLt: rec.weaponLockedLt,
      weaponLockedLtOrCoc: rec.weaponLockedLtOrCoc,
      groupNos: [...rec.groupNos].sort(),
      ptsRange: minPts === maxPts ? `${minPts}` : `${minPts}-${maxPts}`,
      minSwc,
      tier,
      score,
      reasons,
      ltOptions: rec.ltOptions,
    });
  }
  visibleCandidates.sort((a, b) => b.score - a.score);

  // 2. Hidden / Unlisted Lt candidates (ONLY genuine stealth/private-deployment Lts on a Courtesy List!)
  //    Under N5.3 Courtesy List rules, non-stealth units (e.g. Guijia TAG, Jujak) CANNOT hide off the list!
  //    Note: HoloMask units replace a visible same-Silhouette shell (incremental PTS, 0 order gap!).
  const hiddenMap = new Map();
  const hasVisibleListEntries = visibleEntries.length > 0;
  // For HoloMask disguise replacement cost, a HoloMask unit can replace the MOST expensive visible
  // same-Silhouette shell (e.g. 19pt Katherine Cho disguised as a 25pt S2 model -> 0pt extra cost!),
  // NOT the cheapest 3pt Warcor!
  const maxVisiblePtsBySilhouette = new Map();
  const maxVisibleSwcBySilhouette = new Map();
  for (const e of visibleEntries) {
    const s = e.stats?.s;
    if (s == null) continue;
    const p = Number(e.pts || 0);
    const sw = Number(e.swc || 0);
    if (!maxVisiblePtsBySilhouette.has(s) || p > maxVisiblePtsBySilhouette.get(s)) {
      maxVisiblePtsBySilhouette.set(s, p);
    }
    if (!maxVisibleSwcBySilhouette.has(s) || sw > maxVisibleSwcBySilhouette.get(s)) {
      maxVisibleSwcBySilhouette.set(s, sw);
    }
  }
  const hasFactionHolomaskLt = allOptions.some((o) => o.flags.lt && o.flags.holomask);
  const hasHiddenSpace =
    budget.remainingPtsMax >= 10 || budget.orderGapTotal > 0 || visibleCandidates.length === 0 || hasFactionHolomaskLt;

  if (hasHiddenSpace) {
    for (const o of allOptions) {
      if (!o.flags.lt) continue;
      if (!matchesObservedLtOrders(o)) continue;
      const isStealthLt =
        o.flags.camo ||
        o.flags.holomask ||
        o.flags.holoprojector ||
        Boolean(o.flags.impersonation) ||
        o.flags.seedEmbryo;
      // On a Courtesy List with visible models, non-stealth units MUST appear on the Courtesy List -> cannot hide!
      if (hasVisibleListEntries && !isStealthLt) continue;
      const alreadyOnTable = visibleMap.has(o.unitId);
      if (alreadyOnTable && !isStealthLt) continue;
      // Check per-group AVA
      if (getOptionAvaRemaining(o, budget, true) <= 0) continue;
      // Check budget (HoloMask disguises as an existing same-Silhouette shell -> incremental PTS/SWC!)
      const shellPts = o.flags.holomask ? (maxVisiblePtsBySilhouette.get(o.stats?.s) ?? 0) : 0;
      const shellSwc = o.flags.holomask ? (maxVisibleSwcBySilhouette.get(o.stats?.s) ?? 0) : 0;
      const effectivePtsCost = o.flags.holomask && shellPts > 0 ? Math.max(0, o.pts - shellPts) : o.pts;
      const effectiveSwcCost = o.flags.holomask && shellPts > 0 ? Math.max(0, o.swc - shellSwc) : o.swc;
      const ptsCeiling = o.flags.holomask ? budget.remainingPtsMax : (budget.holomaskAdjustedPtsMax ?? budget.remainingPtsMax);
      const swcCeiling = o.flags.holomask ? budget.remainingSwcMax : (budget.holomaskAdjustedSwcMax ?? budget.remainingSwcMax);
      const fitsBudget =
        effectivePtsCost <= ptsCeiling &&
        effectiveSwcCost <= swcCeiling + (o.flags.swcBonus || 0) + 0.01;
      if (!fitsBudget && visibleCandidates.length > 0) continue;

      if (!hiddenMap.has(o.unitId)) {
        hiddenMap.set(o.unitId, {
          unitId: o.unitId,
          unitName: o.unitName,
          type: o.type,
          isStealthLt,
          stealthTags: [],
          fitsBudget,
          options: [],
        });
      }
      const h = hiddenMap.get(o.unitId);
      if (o.flags.camo && !h.stealthTags.includes('Camo')) h.stealthTags.push('Camo');
      if (o.flags.holomask && !h.stealthTags.includes('Holomask')) h.stealthTags.push('Holomask');
      if (o.flags.holoprojector && !h.stealthTags.includes('Holoprojector')) h.stealthTags.push('Holoprojector');
      if (o.flags.impersonation && !h.stealthTags.includes(o.flags.impersonation)) h.stealthTags.push(o.flags.impersonation);
      if (o.flags.hiddenDeploy && !h.stealthTags.includes('HD(不可桌下作Lt)')) h.stealthTags.push('HD(不可桌下作Lt)');
      if (o.flags.fdInches > 0 && !h.stealthTags.includes(`FD+${o.flags.fdInches}"`)) h.stealthTags.push(`FD+${o.flags.fdInches}"`);
      if (o.flags.infiltration && !h.stealthTags.includes('Infiltration')) h.stealthTags.push('Infiltration');
      h.options.push({
        optionName: o.optionName,
        pts: o.pts,
        swc: o.swc,
        ltExtra: o.flags.ltExtra,
        s: o.stats?.s,
      });
    }
  }

  const hiddenCandidates = [...hiddenMap.values()]
    .map((h) => {
      const minPts = Math.min(...h.options.map((x) => x.pts));
      const minSwc = Math.min(...h.options.map((x) => x.swc));
      let priority = h.isStealthLt ? 80 : 40;
      if (visibleCandidates.length === 0) priority += 25;
      if (minSwc === 0) priority += 10;
      return { ...h, minPts, minSwc, priority };
    })
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 12);

  // 3. Command support & deception alerts specific to this faction
  const commandAlerts = [];

  // Surface deterministic Special Order deductions (Lt orders / Tactical Awareness / Irregular / Impetuous)
  for (const ins of budget.specialOrderInsights || []) {
    commandAlerts.push({
      type: ins.type,
      level: ins.level,
      title: ins.title,
      detail: ins.detail,
    });
  }

  // Chain of Command weapon-verified alerts (distinguishes 100% locked CoC vs weapon-possible CoC vs eliminated!)
  const cocUnits = [...new Set(allOptions.filter((o) => o.flags.coc).map((o) => `${o.unitName} (${o.pts}pt)`))];
  const lockedCocs = cocCandidates.filter((c) => c.certainty === 'locked');
  const ltOrCocCocs = cocCandidates.filter((c) => c.certainty === 'lt_or_coc');
  const possibleCocs = cocCandidates.filter((c) => c.certainty === 'possible');

  if (lockedCocs.length > 0) {
    commandAlerts.push({
      type: 'coc',
      level: 'high',
      title: '🔴 100% 武器/单位锁死必带 Chain of Command（指挥链）',
      detail: `${[...new Set(lockedCocs.map((c) => c.unitName))].join('、')} 所有匹配该公开武器的配置必带 CoC！斩首尉官会直接触发指挥链继任（除非先打掉 CoC）。`,
    });
  }
  if (ltOrCocCocs.length > 0) {
    commandAlerts.push({
      type: 'coc',
      level: 'high',
      title: '🔥 武器锁死：不是尉官就是 CoC（二选一）',
      detail: `${[...new Set(ltOrCocCocs.map((c) => c.unitName))].join('、')} 该配置非 Lt 即 CoC，几乎必为敌方核心指挥链节点！`,
    });
  }
  if (possibleCocs.length > 0) {
    commandAlerts.push({
      type: 'coc',
      level: 'warn',
      title: '🟡 公开武器与 CoC 配置吻合（可能暗藏指挥链）',
      detail: `${[...new Set(possibleCocs.map((c) => `${c.unitName} [${c.weapons.join(', ')}]`))].join('、')} 的公开武器可对应 CoC 配置。`,
    });
  }
  // Always check genuine stealth/hidden/airborne CoC units (e.g. Farzan, Tankhunters, Zenit-7, Vassily)
  // regardless of whether another CoC unit is visible, and NEVER list non-stealth models (like Lei Gong FTO / Tanuki)!
  const isStealthCoC = (o) =>
    Boolean(
      o.flags.camo ||
      o.flags.hiddenDeploy ||
      o.flags.holomask ||
      o.flags.holoprojector ||
      o.flags.impersonation ||
      o.flags.parachutist ||
      o.flags.combatJump ||
      o.flags.seedEmbryo
    );
  const hiddenStealthCoc = allOptions.filter((o) => {
    if (!o.flags.coc || !isStealthCoC(o)) return false;
    if (getOptionAvaRemaining(o, budget, true) <= 0) return false;
    const shellPts = o.flags.holomask ? (maxVisiblePtsBySilhouette.get(o.stats?.s) ?? 0) : 0;
    const shellSwc = o.flags.holomask ? (maxVisibleSwcBySilhouette.get(o.stats?.s) ?? 0) : 0;
    const effPts = o.flags.holomask && shellPts > 0 ? Math.max(0, o.pts - shellPts) : o.pts;
    const effSwc = o.flags.holomask && shellPts > 0 ? Math.max(0, o.swc - shellSwc) : o.swc;
    const ptsCeil = o.flags.holomask ? budget.remainingPtsMax : (budget.holomaskAdjustedPtsMax ?? budget.remainingPtsMax);
    const swcCeil = o.flags.holomask ? budget.remainingSwcMax : (budget.holomaskAdjustedSwcMax ?? budget.remainingSwcMax);
    return effPts <= ptsCeil && effSwc <= swcCeil + 0.01;
  });
  if (hiddenStealthCoc.length > 0 && (budget.remainingPtsMax >= 12 || hiddenStealthCoc.some((o) => o.flags.holomask))) {
    const dedupHiddenCoc = [...new Set(hiddenStealthCoc.map((o) => `${o.unitName} (${o.pts}pt)`))];
    commandAlerts.push({
      type: 'coc',
      level: cocCandidates.length === 0 ? 'warn' : 'info',
      title:
        cocCandidates.length === 0
          ? '暗处可能藏有隐蔽 Chain of Command（指挥链）'
          : '除明面外，暗处还可能藏有隐蔽 CoC',
      detail: `剩余预算与 AVA 内合法隐蔽 CoC：${dedupHiddenCoc.slice(0, 5).join('、')}`,
    });
  }

  // Holomask warning (CRITICAL in Infinity Lt hunting — e.g. O-12 Katherine Cho, Haqq Hafza!)
  const holomaskOpts = allOptions.filter((o) => o.flags.holomask);
  if (holomaskOpts.length > 0) {
    const names = [...new Set(holomaskOpts.map((o) => `${o.unitName} (${o.pts}pt${o.flags.lt ? ', 可作Lt' : ''}${o.flags.coc ? ', CoC' : ''})`))];
    commandAlerts.push({
      type: 'holomask',
      level: 'high',
      title: '本分队存在 HoloMask（全息伪装）',
      detail: `${names.slice(0, 4).join('、')} 可伪装成同剪影的其他友军单位，暗表上看似普通的模型可能是假壳子！`,
    });
  }

  // Counterintelligence warning (respect groupId & open signature so Puppetbots never inherit Puppetmaster CI!)
  const ciOnTable = visibleEntries.filter((e) => {
    const uOpts = optsByUnit.get(e.unitId) || [];
    if (!uOpts.length) return Boolean(e.flags?.counterintel);
    const comp = uOpts.filter((o) => isOpenSignatureCompatible(e, o));
    return (comp.length ? comp : uOpts).some((o) => o.flags.counterintel);
  });
  if (ciOnTable.length > 0) {
    commandAlerts.push({
      type: 'counterintel',
      level: 'info',
      title: '可能存在 Counterintelligence（反情报）',
      detail: `${[...new Set(ciOnTable.map((x) => x.unitName))].join('、')} 带反情报选项，开局用指挥点扣令可能只扣 1 令。`,
    });
  }

  // NCO warning (only when all open-signature-compatible options of that model actually have NCO, avoiding tiebreaker FP!)
  const ncoOnTable = visibleEntries.filter((e) => {
    const uOpts = optsByUnit.get(e.unitId) || [];
    if (!uOpts.length) return Boolean(e.flags?.nco);
    const comp = uOpts.filter((o) => isOpenSignatureCompatible(e, o));
    return comp.length > 0 ? comp.every((o) => o.flags.nco) : Boolean(e.flags?.nco);
  });
  if (ncoOnTable.length > 0) {
    commandAlerts.push({
      type: 'nco',
      level: 'info',
      title: '场上存在 NCO 单位',
      detail: `${[...new Set(ncoOnTable.map((x) => x.unitName))].join('、')} 可替尉官花掉尉官令，对手大概率藏了一个便宜安全的后排尉官。`,
    });
  }

  // High-level summary points for quick table glance
  const summaryPoints = [];
  if (explicitLtEntry) {
    summaryPoints.push(`明表已标明尉官：${explicitLtEntry.unitName} (${explicitLtEntry.pts} PTS / ${explicitLtEntry.swc} SWC)`);
  } else if (visibleCandidates.length === 0) {
    summaryPoints.push('明面无任何可选尉官单位 → 尉官 100% 藏在暗处（迷彩 / 全息伪装 / 未亮出单位）！');
  } else if (visibleCandidates.length === 1 && visibleCandidates[0].countOnTable === 1) {
    summaryPoints.push(`明面唯一尉官候选：${visibleCandidates[0].unitName}（注意核查是否有暗面迷彩/全息尉官）`);
  } else {
    summaryPoints.push(`明面共 ${visibleCandidates.length} 类单位可作尉官，最高疑似：${visibleCandidates[0].unitName}`);
  }

  if (budget.orderGapTotal > 0 || budget.remainingPtsMax >= 15) {
    summaryPoints.push(
      `暗处估算缺口：约 ${budget.remainingPtsMin}~${budget.remainingPtsMax} PTS，剩余 ${budget.remainingSwcMin}~${budget.remainingSwcMax} SWC` +
      (budget.orderGapTotal > 0 ? `，令数缺口约 ${budget.orderGapTotal} 个模型/标记` : '')
    );
  }

  return {
    status: 'ok',
    simulateCourtesy,
    budget,
    explicitLt: explicitLtEntry
      ? { unitName: explicitLtEntry.unitName, pts: explicitLtEntry.pts, swc: explicitLtEntry.swc }
      : null,
    visibleCandidates,
    eliminatedByWeapon,
    cocCandidates,
    eliminatedCocByWeapon,
    ltOrCocLocked,
    hiddenCandidates,
    commandAlerts,
    summaryPoints,
  };
}
