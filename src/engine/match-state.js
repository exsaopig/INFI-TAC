/**
 * Live Match State manager, Open-Signature compatibility checker,
 * & remaining budget / per-group AVA / order-gap / special-order calculator.
 * Tracks my list, opponent courtesy/full list, active ITS 18 mission, and
 * units revealed during gameplay so inferences tighten automatically.
 */

// Primary open weapons & roles that distinguish profiles on Courtesy Lists
export function extractPrimaryOpenSignature(optOrEntry) {
  const ignore = new Set([
    'pistol', 'heavy pistol', 'assault pistol', 'breaker pistol', 'stun pistol', 'multi pistol', 'silenced pistol',
    'boarding pistol', 'cc weapon', 'ap cc weapon', 'shock cc weapon', 'para cc weapon', 'da cc weapon',
    'e/m cc weapon', 'exp cc weapon', 'knife', 'monofilament cc weapon', 'viral cc weapon', 't2 cc weapon',
    'smoke grenade', 'smoke grenades', 'eclipse grenade', 'eclipse grenades', 'grenades',
    'flash pulse', 'd-charges', 'nanopulser', 'drop bears',
    'crazykoala', 'madtraps', 'fastpanda', 'wildparrot', 'chest mine',
  ]);
  const baseName = (w) => String(w || '').replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
  const primaryWeapons = (optOrEntry.weapons || [])
    .map(baseName)
    .filter((w) => w && !ignore.has(w) && !/cc weapon|pistol/i.test(w) && (!/\bmine\b|\bmines\b|cybermine/i.test(w) || /dispenser/i.test(w)));

  const sk = [...(optOrEntry.skills || []), ...(optOrEntry.baseSkills || []), ...(optOrEntry.optionSkills || [])].map((s) =>
    String(s || '').toLowerCase()
  );
  const eq = [...(optOrEntry.equip || []), ...(optOrEntry.baseEquip || [])].map((e) =>
    String(e || '').toLowerCase()
  );
  const allText = [...(optOrEntry.weapons || []), ...sk, ...eq].map((x) => String(x || '').toLowerCase());

  const openRoles = [];
  for (const r of ['doctor', 'engineer', 'paramedic', 'forward observer']) {
    if (sk.some((s) => s.includes(r))) openRoles.push(r);
  }

  // Open-info special equipment/skills visible on official Courtesy Lists (used one-directionally
  // when explicitly listed on the source entry so shorthand lists remain 100% compatible!)
  const openGear = [];
  if (allText.some((x) => x.includes('tinbot'))) openGear.push('tinbot');
  if (allText.some((x) => x.includes('deployable repeater'))) openGear.push('deployable_repeater');
  else if (allText.some((x) => /\brepeater\b/.test(x))) openGear.push('repeater');
  if (allText.some((x) => /\bsensor\b/.test(x))) openGear.push('sensor');
  if (allText.some((x) => x.includes('remdriver'))) openGear.push('remdriver');
  if (allText.some((x) => x.includes('tagcom'))) openGear.push('tagcom');
  if (allText.some((x) => x.includes('madtrap'))) openGear.push('madtraps');
  if (allText.some((x) => x.includes('crazykoala'))) openGear.push('crazykoala');
  if (allText.some((x) => x.includes('wildparrot'))) openGear.push('wildparrot');

  let hackingTier = null;
  if (eq.some((e) => e.includes('evo hacking device'))) hackingTier = 'evo';
  else if (eq.some((e) => e.includes('killer hacking device'))) hackingTier = 'khd';
  else if (eq.some((e) => e.includes('hacking device plus'))) hackingTier = 'hd_plus';
  else if (eq.some((e) => e.includes('hacking device'))) hackingTier = 'hd';
  else if (sk.some((s) => s.includes('hacker')) || optOrEntry.flags?.hacker) hackingTier = 'any_hacker';

  return {
    primaryWeapons: [...new Set(primaryWeapons)],
    openRoles: [...new Set(openRoles)],
    openGear: [...new Set(openGear)],
    hackingTier,
  };
}

export function isOpenSignatureCompatible(entry, candOpt) {
  if (entry.groupId != null && candOpt.groupId != null && entry.groupId !== candOpt.groupId) {
    return false;
  }
  const eSig = extractPrimaryOpenSignature(entry);
  const lSig = extractPrimaryOpenSignature(candOpt);

  // Symmetric primary weapon match: open visible guns on model must match candidate profile!
  if (eSig.primaryWeapons.length > 0 && lSig.primaryWeapons.length > 0) {
    const eInL = eSig.primaryWeapons.every((w) => lSig.primaryWeapons.includes(w));
    const lInE = lSig.primaryWeapons.every((w) => eSig.primaryWeapons.includes(w));
    if (!eInL || !lInE) return false;
  } else if (eSig.primaryWeapons.length !== lSig.primaryWeapons.length) {
    // One carries a primary gun (e.g. HMG / Rifle) and the other has none (e.g. pure Flash Pulse bot)
    return false;
  }

  for (const role of ['doctor', 'paramedic', 'engineer', 'forward observer']) {
    const eHas = eSig.openRoles.includes(role);
    const lHas = lSig.openRoles.includes(role);
    if (eHas !== lHas) return false;
  }

  // One-directional open-gear match when entry explicitly shows TinBot/RemDriver/Sensor/Madtraps/etc.
  if (entry.rawCardBody && eSig.openGear.length > 0) {
    const rawLower = String(entry.rawCardBody).toLowerCase();
    for (const g of eSig.openGear) {
      const explicitInSource =
        (g === 'tinbot' && rawLower.includes('tinbot')) ||
        (g === 'deployable_repeater' && rawLower.includes('deployable repeater')) ||
        (g === 'repeater' && /\brepeater\b/.test(rawLower)) ||
        (g === 'sensor' && /\bsensor\b/.test(rawLower)) ||
        (g === 'remdriver' && rawLower.includes('remdriver')) ||
        (g === 'tagcom' && rawLower.includes('tagcom')) ||
        (g === 'madtraps' && rawLower.includes('madtrap')) ||
        (g === 'crazykoala' && rawLower.includes('crazykoala')) ||
        (g === 'wildparrot' && rawLower.includes('wildparrot'));
      if (explicitInSource && !lSig.openGear.includes(g)) return false;
    }
  }

  // Exact hacking device subtype check (KHD != HD != HD+ != EVO!)
  if (eSig.hackingTier || lSig.hackingTier) {
    if (!eSig.hackingTier || !lSig.hackingTier) return false;
    if (eSig.hackingTier !== 'any_hacker' && lSig.hackingTier !== 'any_hacker' && eSig.hackingTier !== lSig.hackingTier) {
      return false;
    }
  }
  return true;
}

/**
 * Units that carry Combat Jump (Private Information on Courtesy Lists) but whose N5
 * profile note requires deployment DURING THE DEPLOYMENT PHASE (Netrods 595, Ímetron 527).
 * Unlike Active-Turn AD troopers, they land before Turn 1 and DO generate Turn-1 table orders!
 */
export function isDeploymentPhaseCombatJump(flags, unitId = null) {
  if (!flags) return false;
  if (flags.deploymentPhaseCombatJump) return true;
  return Boolean(flags.combatJump && !flags.seedEmbryo && (unitId === 595 || unitId === 527));
}

/**
 * True if a companion Proxy of this G: Jumper unit (e.g. Proxy Mk.1/4/5) is already
 * visible on the Courtesy List or revealed mid-game (meaning an additional hidden Proxy
 * like Proxy Mk.2 is legal and shares the existing order, contributing 0 extra orders).
 */
export function hasVisibleCompanionGJumper(opt, enemyList = null, enemyRevealed = []) {
  if (!opt?.flags?.gJumper || opt.unitId == null) return false;
  const vis = (enemyList?.entries || []).filter((e) => !e.isPeripheralCompanion);
  for (const e of vis) {
    if (e.unitId === opt.unitId && (e.groupId == null || opt.groupId == null || e.groupId !== opt.groupId)) {
      return true;
    }
  }
  for (const r of enemyRevealed || []) {
    if (r.unitId === opt.unitId && (r.groupId == null || opt.groupId == null || r.groupId !== opt.groupId)) {
      return true;
    }
  }
  return false;
}

/**
 * Official Infinity N5 G: Jumper rule: a player MUST enlist 2–3 distinct Proxies in the same
 * Combat Group. If an enemy Courtesy List is imported and has ZERO visible/revealed companion
 * Proxies, AND no other Proxy group of that unit can hide off the Courtesy List (e.g. ALEPH
 * POST-HUMANS where Mk.1/Mk.4/Mk.5 are all open non-stealth models), then a lone hidden
 * Proxy Mk.2 is 100% ILLEGAL and must be excluded from hidden/marker candidate pools.
 */
export function isIllegalLoneGJumper(opt, allOptions = [], enemyList = null, enemyRevealed = []) {
  if (!opt?.flags?.gJumper || !enemyList || opt.unitId == null) return false;
  if (hasVisibleCompanionGJumper(opt, enemyList, enemyRevealed)) return false;
  const hasOtherHiddenGroup = (allOptions || []).some((other) => {
    if (other.unitId !== opt.unitId || other.groupId === opt.groupId) return false;
    const f = other.flags || {};
    return Boolean(
      f.camo ||
      f.hiddenDeploy ||
      f.holomask ||
      f.holoprojector ||
      f.impersonation ||
      f.combatJump ||
      f.parachutist ||
      f.seedEmbryo
    );
  });
  return !hasOtherHiddenGroup;
}

/**
 * Compute remaining AVA for an option, respecting per-group AVA on multi-group units
 * (e.g., ALEPH POST-HUMANS Proxy Mk.1/2/4/5, Yu Jing Kuang Shi + Celestial Guard).
 */
export function getOptionAvaRemaining(opt, budget, hasListBudget = false) {
  const rawAva = opt.ava;
  const isTotalAva = rawAva == null || rawAva <= 0 || Number(rawAva) >= 200;
  const totalAva = isTotalAva ? 6 : Number(rawAva);
  if (!hasListBudget || !budget) return Math.min(totalAva, 6);

  const isMultiGroup = budget.multiGroupUnitIds?.has?.(opt.unitId);
  const used =
    isMultiGroup && opt.groupId != null
      ? budget.usedAvaByGroupKey?.[`${opt.unitId}:${opt.groupId}`] || 0
      : budget.usedAvaByUnitId?.[opt.unitId] || 0;
  return Math.max(0, totalAva - used);
}

export function createInitialMatchState() {
  return {
    missionName: '',
    maxPoints: 300,
    maxSwc: 6,
    myList: null,
    enemyList: null,
    // Actual on-table Order Pool counts observed by the player during deployment / Turn 1
    // Main orders strictly count Regular + Irregular ONLY (never Lt / TacAware / Impetuous).
    // Optional special-order clues (ltOrders / tacAware / impetuous / irregular) power identity deduction!
    enemyObservedOrders: {
      total: null,
      g1: null,
      g2: null,
      irregular: null,
      ltOrders: null,
      tacAware: null,
      impetuous: null,
      note: '',
    },
    // Units revealed mid-game that were NOT in the initial courtesy list
    // Item: { id, unitId, unitName, optionId, optionName, pts, swc, note, timestamp, flags }
    enemyRevealed: [],
    // Known marker observations user logged on table
    // Item: { id, label, zone, silhouette, clusterCount, status: 'unknown'|'revealed'|'mine', revealedAs }
    tableMarkers: [],
  };
}

/**
 * Compute remaining hidden PTS, SWC, AVA usage, and order gaps for a parsed list + live reveals
 * + optional player-observed actual on-table order counts.
 */
export function computeBudgetSnapshot(list, revealed = [], factionData = null, observedOrders = null) {
  const parseOptInt = (v) => {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  };
  const obsG1 = parseOptInt(observedOrders?.g1);
  const obsG2 = parseOptInt(observedOrders?.g2);
  const obsRawTotal = parseOptInt(observedOrders?.total);
  const obsTotal =
    obsRawTotal != null
      ? obsRawTotal
      : obsG1 != null || obsG2 != null
        ? (obsG1 || 0) + (obsG2 || 0)
        : null;
  const obsIrregular = parseOptInt(observedOrders?.irregular);
  const obsLtOrders = parseOptInt(observedOrders?.ltOrders);
  const obsTacAware = parseOptInt(observedOrders?.tacAware);
  const obsImpetuous = parseOptInt(observedOrders?.impetuous);

  if (!list) {
    const isOrderPoolObserved =
      obsTotal != null || obsLtOrders != null || obsTacAware != null || obsIrregular != null || obsImpetuous != null;
    return {
      maxPoints: 300,
      maxSwc: 6,
      visiblePtsMin: 0,
      visiblePtsMax: 0,
      visibleSwcMin: 0,
      visibleSwcMax: 0,
      revealedPts: 0,
      revealedPtsMin: 0,
      revealedPtsMax: 0,
      revealedSwc: 0,
      revealedSwcMin: 0,
      revealedSwcMax: 0,
      revealedOnTableCount: 0,
      revealedOffTableCount: 0,
      remainingPtsMin: 300,
      remainingPtsMax: 300,
      remainingSwcMin: 6,
      remainingSwcMax: 6,
      potentialSwcBonusMax: 0,
      holomaskPtsSlackMax: 0,
      holomaskSwcSlackMax: 0,
      holomaskAdjustedPtsMax: 300,
      holomaskAdjustedSwcMax: 6,
      holomaskUnitSummaries: [],
      isOrderPoolObserved,
      turnObservationMode: isOrderPoolObserved ? 'order_pool_observed' : 'going_first_blind',
      orderGapTotal: 0,
      orderGapSource: obsTotal != null ? 'observed' : 'none',
      observedTotalOrders: obsTotal,
      observedG1: obsG1,
      observedG2: obsG2,
      observedIrregular: obsIrregular,
      observedLtOrders: obsLtOrders,
      observedTacAware: obsTacAware,
      observedImpetuous: obsImpetuous,
      visibleRegularCount: 0,
      visibleIrregularCount: 0,
      visibleTacAwareCount: 0,
      visibleImpetuousCount: 0,
      visibleBaseOrderEstimate: 0,
      visibleNonOrderPeripheralCount: 0,
      itsSlotsRemaining: 15,
      specialOrderInsights: [],
      groupGaps: [],
      usedAvaByUnitId: {},
      usedAvaByGroupKey: {},
      multiGroupUnitIds: new Set(
        (factionData?.units || [])
          .filter((u) => (u.groups || []).filter((g) => (g.options || []).length > 0).length > 1)
          .map((u) => u.id)
      ),
      deploymentPhaseDropUnits: [],
      lockedLtUnit: null,
      visibleCount: 0,
      visibleOrderGeneratingCount: 0,
      revealedCount: 0,
    };
  }

  const maxPoints = list.maxPoints || 300;
  let maxSwc = list.maxSwc || Number((maxPoints / 50).toFixed(1));

  // Build full option index & multi-group registry per unitId for open-weapon-constrained Courtesy bounds
  const optionsByUnitId = new Map();
  const unitCostBounds = new Map();
  const multiGroupUnitIds = new Set();
  if (factionData) {
    for (const u of factionData.units || []) {
      const optBearingGroups = (u.groups || []).filter((g) => (g.options || []).length > 0);
      if (optBearingGroups.length > 1) multiGroupUnitIds.add(u.id);
      let minP = Infinity;
      let maxP = 0;
      let minS = Infinity;
      let maxS = 0;
      const flatOpts = [];
      for (const g of optBearingGroups) {
        for (const o of g.options || []) {
          if (o.pts < minP) minP = o.pts;
          if (o.pts > maxP) maxP = o.pts;
          if (o.swc < minS) minS = o.swc;
          if (o.swc > maxS) maxS = o.swc;
          flatOpts.push({
            unitId: u.id,
            groupId: g.id,
            optionId: o.id,
            pts: o.pts,
            swc: o.swc,
            weapons: o.weapons || [],
            skills: [...(g.baseSkills || []), ...(o.skills || [])],
            equip: [...(g.baseEquip || []), ...(o.equip || [])],
            flags: o.flags || {},
          });
        }
      }
      if (minP < Infinity) {
        unitCostBounds.set(u.id, { minP, maxP, minS, maxS });
        optionsByUnitId.set(u.id, flatOpts);
      }
    }
  }

  let visiblePtsMin = 0;
  let visiblePtsMax = 0;
  let visibleSwcMin = 0;
  let visibleSwcMax = 0;
  let visibleRegularCount = 0;
  let visibleIrregularCount = 0;
  let visibleTacAwareCount = 0;
  let visibleImpetuousCount = 0;
  let visibleOrderGeneratingCount = 0;
  let visibleItsTrooperCount = 0;
  let visibleNonOrderPeripheralCount = 0;
  let swcBonusCredit = 0;
  const usedAvaByUnitId = {};
  const usedAvaByGroupKey = {};
  const seenGJumperUnits = new Set();
  const seenGJumperByGroup = new Map();

  const visibleUnits = (list.entries || []).filter((e) => !e.isPeripheralCompanion);

  // Pre-compute open-signature-compatible options per visible entry, AND detect if a SINGLE
  // visible unit is 100% locked as the ONLY legal Lieutenant (zero stealth Lt options in faction,
  // or weapon-locked Lt, or Inspiring Leadership locked Lt) so its PTS/SWC & +SWC bonus tighten!
  const entryCompatMap = new Map();
  const canFilterEntry = (e) =>
    Boolean(
      e.hasOpenWeaponsInSource ||
      e.matchMethod === 'stat_fingerprint' ||
      e.matchMethod === 'stat_plus_ai' ||
      e.matchMethod === 'deepseek_semantic' ||
      e.matchMethod === 'army_code'
    );
  for (const e of visibleUnits) {
    if (e.unitId != null && optionsByUnitId.has(e.unitId)) {
      const uOpts = optionsByUnitId.get(e.unitId);
      const compat = canFilterEntry(e) ? uOpts.filter((o) => isOpenSignatureCompatible(e, o)) : [];
      entryCompatMap.set(e, compat.length > 0 ? compat : uOpts);
    }
  }

  const ltOrderCountOf = (o) => {
    if (o.flags?.strategos > 0) return 0;
    const ex = String(o.flags?.ltExtra || '');
    if (/\+2\s*order/i.test(ex)) return 3;
    if (/\+1\s*order/i.test(ex)) return 2;
    return 1;
  };
  const matchesObsLt = (o) => {
    if (obsLtOrders == null) return true;
    if (obsLtOrders === 0) return o.flags?.strategos > 0;
    if (obsLtOrders >= 2) return ltOrderCountOf(o) >= 2;
    return ltOrderCountOf(o) === 1;
  };

  let lockedLtUnit = null;
  let lockedLtEntryRef = null;
  let lockedLtMatchingOpts = null;
  if (factionData && visibleUnits.length > 0) {
    const hasExplicitLt = visibleUnits.some((e) => e.isRevealedLt);
    const hasFactionStealthLt = (factionData.units || []).some(
      (u) =>
        !u.isMercs &&
        !u.isSpecOps &&
        (u.groups || []).some((g) =>
          (g.options || []).some(
            (o) =>
              o.flags?.lt &&
              matchesObsLt(o) &&
              Boolean(
                o.flags.camo ||
                o.flags.holomask ||
                o.flags.holoprojector ||
                o.flags.impersonation ||
                o.flags.seedEmbryo
              )
          )
        )
    );
    const visIrregCountPre = visibleUnits.filter(
      (e) =>
        !(e.flags?.generatesOrder === false || (e.flags?.peripheral && e.flags?.peripheralType != null)) &&
        e.flags?.irregular
    ).length;
    const inspiringLockedPre =
      obsIrregular === 0 &&
      visIrregCountPre > 0 &&
      visibleUnits.some((e) => (entryCompatMap.get(e) || []).some((o) => o.flags?.lt && o.flags?.inspiringLeadership));

    if (!hasExplicitLt) {
      const visLtEntries = [];
      for (const e of visibleUnits) {
        const compat = entryCompatMap.get(e) || [];
        const ltMatches = compat.filter(
          (o) => o.flags?.lt && matchesObsLt(o) && (!inspiringLockedPre || o.flags?.inspiringLeadership)
        );
        if (ltMatches.length > 0) {
          const allCompatAreLt = canFilterEntry(e) && compat.length > 0 && compat.every((o) => o.flags?.lt);
          visLtEntries.push({ entry: e, ltMatches, allCompatAreLt });
        }
      }
      const weaponLockedOne = visLtEntries.find((x) => x.allCompatAreLt);
      const soleLegalOne =
        visLtEntries.length === 1 && (!hasFactionStealthLt || inspiringLockedPre) ? visLtEntries[0] : null;
      const chosenLocked = weaponLockedOne || soleLegalOne;
      if (chosenLocked) {
        lockedLtEntryRef = chosenLocked.entry;
        lockedLtMatchingOpts = chosenLocked.ltMatches;
        const ptsMin = Math.min(...chosenLocked.ltMatches.map((o) => o.pts));
        const ptsMax = Math.max(...chosenLocked.ltMatches.map((o) => o.pts));
        const swcMin = Math.min(...chosenLocked.ltMatches.map((o) => o.swc));
        const swcMax = Math.max(...chosenLocked.ltMatches.map((o) => o.swc));
        const minBonus = Math.min(...chosenLocked.ltMatches.map((o) => Number(o.flags?.swcBonus || 0)));
        lockedLtUnit = {
          unitId: chosenLocked.entry.unitId,
          unitName: chosenLocked.entry.unitName,
          ptsMin,
          ptsMax,
          swcMin,
          swcMax,
          swcBonus: minBonus > 0 ? minBonus : 0,
        };
        if (minBonus > 0) swcBonusCredit = Math.max(swcBonusCredit, minBonus);
      }
    }
  }

  for (const e of visibleUnits) {
    const isNonOrderPeripheral = Boolean(
      e.flags?.generatesOrder === false ||
      (e.flags?.peripheral && e.flags?.peripheralType != null)
    );
    const isGJumper = Boolean(e.flags?.gJumper);
    const firstGJumperInstance = isGJumper ? !seenGJumperUnits.has(e.unitId) : true;
    if (isGJumper && e.unitId != null) {
      seenGJumperUnits.add(e.unitId);
      if (!seenGJumperByGroup.has(e.groupNo)) seenGJumperByGroup.set(e.groupNo, new Set());
    }

    // Peripherals (Servant/Control/Cyberplug) & secondary Posthuman Proxy bodies generate 0 orders & 0 ITS slots!
    if (isNonOrderPeripheral) visibleNonOrderPeripheralCount += 1;
    const countsOrderAndSlot = !isNonOrderPeripheral && firstGJumperInstance;
    if (countsOrderAndSlot) {
      visibleOrderGeneratingCount += 1;
      visibleItsTrooperCount += 1;
      if (e.flags?.irregular) visibleIrregularCount += 1;
      else visibleRegularCount += 1;
    }
    if (e.flags?.tacticalAwareness) visibleTacAwareCount += 1;
    if (e.flags?.impetuous) visibleImpetuousCount += 1;
    if (e.flags?.swcBonus > 0 && (e.isRevealedLt || !e.optionAmbiguous)) {
      swcBonusCredit = Math.max(swcBonusCredit, Number(e.flags.swcBonus));
    }

    if (e.unitId != null) {
      usedAvaByUnitId[e.unitId] = (usedAvaByUnitId[e.unitId] || 0) + 1;
      if (e.groupId != null) {
        const gk = `${e.unitId}:${e.groupId}`;
        usedAvaByGroupKey[gk] = (usedAvaByGroupKey[gk] || 0) + 1;
      }
    }
    if (e === lockedLtEntryRef && lockedLtMatchingOpts?.length > 0 && !e.ptsVisibleInSource) {
      // 100% locked sole legal Lieutenant -> tighten PTS/SWC strictly to its Lt options!
      visiblePtsMin += Math.min(...lockedLtMatchingOpts.map((o) => o.pts));
      visiblePtsMax += Math.max(...lockedLtMatchingOpts.map((o) => o.pts));
      visibleSwcMin += Math.min(...lockedLtMatchingOpts.map((o) => o.swc));
      visibleSwcMax += Math.max(...lockedLtMatchingOpts.map((o) => o.swc));
    } else if (e.ptsVisibleInSource || !e.optionAmbiguous) {
      visiblePtsMin += e.pts || 0;
      visiblePtsMax += e.pts || 0;
      visibleSwcMin += e.swc || 0;
      visibleSwcMax += e.swc || 0;
    } else if (e.unitId != null && optionsByUnitId.has(e.unitId)) {
      // Tighten Courtesy-List bounds strictly to open-weapon-compatible options (5-11x more accurate!)
      const uOpts = optionsByUnitId.get(e.unitId);
      const compat = canFilterEntry(e) ? uOpts.filter((o) => isOpenSignatureCompatible(e, o)) : [];
      if (compat.length > 0) {
        visiblePtsMin += Math.min(...compat.map((o) => o.pts));
        visiblePtsMax += Math.max(...compat.map((o) => o.pts));
        visibleSwcMin += Math.min(...compat.map((o) => o.swc));
        visibleSwcMax += Math.max(...compat.map((o) => o.swc));
      } else {
        const b = unitCostBounds.get(e.unitId);
        visiblePtsMin += b.minP;
        visiblePtsMax += b.maxP;
        visibleSwcMin += b.minS;
        visibleSwcMax += b.maxS;
      }
    } else {
      visiblePtsMin += e.pts || 0;
      visiblePtsMax += e.pts || 0;
      visibleSwcMin += e.swc || 0;
      visibleSwcMax += e.swc || 0;
    }
  }
  maxSwc = Number((maxSwc + swcBonusCredit).toFixed(1));

  let revealedPtsMin = 0;
  let revealedPtsMax = 0;
  let revealedSwcMin = 0;
  let revealedSwcMax = 0;
  let revealedOnTableCount = 0;
  let revealedOffTableCount = 0;
  let revealedOnTableIrregular = 0;
  let revealedOnTableTacAware = 0;
  let revealedOnTableImpetuous = 0;
  let revealedItsSlots = 0;
  for (const r of revealed || []) {
    const pMin = r.ptsMin != null ? Number(r.ptsMin) : Number(r.pts || 0);
    const pMax = r.ptsMax != null ? Number(r.ptsMax) : Number(r.pts || 0);
    const sMin = r.swcMin != null ? Number(r.swcMin) : Number(r.swc || 0);
    const sMax = r.swcMax != null ? Number(r.swcMax) : Number(r.swc || 0);

    const isRevNonOrder = Boolean(r.flags?.generatesOrder === false);
    const isRevDupGJumper = Boolean(r.flags?.gJumper && r.unitId != null && seenGJumperUnits.has(r.unitId));
    if (r.flags?.gJumper && r.unitId != null) seenGJumperUnits.add(r.unitId);

    // Respect explicit offTableAtStart=false (e.g., on-table Camo Sphinx / Malignos / Dasyu revealed!)
    // Deployment-phase Combat Jump beacons (Netrods / Ímetron) MUST drop during Deployment Phase -> ON table!
    const isOffTable =
      r.offTableAtStart != null
        ? Boolean(r.offTableAtStart)
        : Boolean(
            (r.flags?.combatJump && !isDeploymentPhaseCombatJump(r.flags, r.unitId)) ||
            r.flags?.parachutist ||
            (r.flags?.hiddenDeploy && !r.flags?.camo)
          );

    // A HoloMask unit revealed on-table from a Courtesy List REPLACED an existing visible same-Silhouette shell!
    // Never double-count its ITS slot, on-table order, or full PTS on top of the fake shell it disguised as!
    const isHoloMaskShellReplacement = Boolean(list.listType === 'courtesy' && r.flags?.holomask && !isOffTable);
    if (isHoloMaskShellReplacement) {
      const targetS = r.s ?? r.stats?.s ?? 2;
      const sameSShells = visibleUnits.filter(
        (e) =>
          !(e.flags?.generatesOrder === false || (e.flags?.peripheral && e.flags?.peripheralType != null)) &&
          (e.stats?.s == null || e.stats.s === targetS)
      );
      if (sameSShells.length > 0) {
        const shellPtsBounds = sameSShells.map((e) => {
          const compat = entryCompatMap.get(e) || [];
          return {
            minP: compat.length ? Math.min(...compat.map((o) => o.pts)) : Number(e.pts || 0),
            maxP: compat.length ? Math.max(...compat.map((o) => o.pts)) : Number(e.pts || 0),
            minS: compat.length ? Math.min(...compat.map((o) => o.swc)) : Number(e.swc || 0),
            maxS: compat.length ? Math.max(...compat.map((o) => o.swc)) : Number(e.swc || 0),
          };
        });
        const minShellPts = Math.min(...shellPtsBounds.map((b) => b.minP));
        const maxShellPts = Math.max(...shellPtsBounds.map((b) => b.maxP));
        const minShellSwc = Math.min(...shellPtsBounds.map((b) => b.minS));
        const maxShellSwc = Math.max(...shellPtsBounds.map((b) => b.maxS));
        revealedPtsMin += pMin - maxShellPts;
        revealedPtsMax += pMax - minShellPts;
        revealedSwcMin += sMin - maxShellSwc;
        revealedSwcMax += sMax - minShellSwc;
      } else {
        revealedPtsMin += pMin;
        revealedPtsMax += pMax;
        revealedSwcMin += sMin;
        revealedSwcMax += sMax;
      }
    } else {
      revealedPtsMin += pMin;
      revealedPtsMax += pMax;
      revealedSwcMin += sMin;
      revealedSwcMax += sMax;
      if (!isRevNonOrder && !isRevDupGJumper) revealedItsSlots += 1;

      if (isOffTable) {
        revealedOffTableCount += 1;
      } else if (!isRevNonOrder && !isRevDupGJumper) {
        revealedOnTableCount += 1;
        if (r.flags?.irregular) revealedOnTableIrregular += 1;
        if (r.flags?.tacticalAwareness) revealedOnTableTacAware += 1;
        if (r.flags?.impetuous) revealedOnTableImpetuous += 1;
      }
    }

    if (r.unitId != null) {
      usedAvaByUnitId[r.unitId] = (usedAvaByUnitId[r.unitId] || 0) + 1;
      if (r.groupId != null) {
        const gk = `${r.unitId}:${r.groupId}`;
        usedAvaByGroupKey[gk] = (usedAvaByGroupKey[gk] || 0) + 1;
      }
    }
  }

  const round1 = (n) => Number(Math.max(0, n).toFixed(1));

  // Potential extra SWC bonus from visible unlocked Lt(+1/+1.5 SWC) or non-Lt +SWC units (e.g. Joan, Achilles, Maximus, Priya Harper)
  let potentialSwcBonusMax = 0;
  for (const e of visibleUnits) {
    const compat = entryCompatMap.get(e) || [];
    if (compat.length > 0 && compat.every((o) => Number(o.flags?.swcBonus || 0) > 0)) {
      const guaranteed = Math.min(...compat.map((o) => Number(o.flags?.swcBonus || 0)));
      swcBonusCredit = Math.max(swcBonusCredit, guaranteed);
    }
    for (const o of compat) {
      const b = Number(o.flags?.swcBonus || 0);
      if (b > swcBonusCredit) potentialSwcBonusMax = Math.max(potentialSwcBonusMax, b - swcBonusCredit);
    }
  }
  maxSwc = Number((Number((maxPoints / 50).toFixed(1)) + swcBonusCredit).toFixed(1));

  const remainingPtsMax = Math.max(0, maxPoints - visiblePtsMin - revealedPtsMin);
  const remainingPtsMin = Math.max(0, maxPoints - visiblePtsMax - revealedPtsMax);
  const remainingSwcMax = round1(maxSwc + potentialSwcBonusMax - visibleSwcMin - revealedSwcMin);
  const remainingSwcMin = round1(maxSwc - visibleSwcMax - revealedSwcMax);

  // HoloMask shell-cost slack: on a Courtesy List in a faction with HoloMask units (e.g. Táowù 16pt,
  // Hafza 16pt, Katherine Cho 19pt), a cheap HoloMask unit may disguise itself as a MORE expensive
  // same-Silhouette model on the Courtesy List — inflating visiblePtsMin and artificially hiding real dark units!
  let holomaskPtsSlackMax = 0;
  let holomaskSwcSlackMax = 0;
  const holomaskUnitSummaries = [];
  if (factionData && list.listType === 'courtesy' && visibleUnits.length > 0) {
    const minHoloPtsByS = new Map();
    const minHoloSwcByS = new Map();
    const holoUnitMap = new Map();
    for (const u of factionData.units || []) {
      if (u.isMercs || u.isSpecOps) continue;
      for (const g of u.groups || []) {
        const s = g.stats?.s;
        if (s == null) continue;
        for (const o of g.options || []) {
          if (!o.flags?.holomask) continue;
          if (!minHoloPtsByS.has(s) || o.pts < minHoloPtsByS.get(s)) minHoloPtsByS.set(s, o.pts);
          if (!minHoloSwcByS.has(s) || o.swc < minHoloSwcByS.get(s)) minHoloSwcByS.set(s, o.swc);
          if (!holoUnitMap.has(u.id)) {
            holoUnitMap.set(u.id, { name: u.name, minP: o.pts, maxP: o.pts, s });
          } else {
            const rec = holoUnitMap.get(u.id);
            rec.minP = Math.min(rec.minP, o.pts);
            rec.maxP = Math.max(rec.maxP, o.pts);
          }
        }
      }
    }
    for (const hu of holoUnitMap.values()) {
      const pStr = hu.minP === hu.maxP ? `${hu.minP}pt` : `${hu.minP}-${hu.maxP}pt`;
      holomaskUnitSummaries.push(`${hu.name}(${pStr},S${hu.s})`);
    }
    if (minHoloPtsByS.size > 0) {
      for (const e of visibleUnits) {
        const s = e.stats?.s;
        if (s == null || !minHoloPtsByS.has(s)) continue;
        const compat = entryCompatMap.get(e) || [];
        const eMinPts = compat.length ? Math.min(...compat.map((o) => o.pts)) : Number(e.pts || 0);
        const eMinSwc = compat.length ? Math.min(...compat.map((o) => o.swc)) : Number(e.swc || 0);
        const ptsDelta = Math.max(0, eMinPts - minHoloPtsByS.get(s));
        const swcDelta = Math.max(0, eMinSwc - (minHoloSwcByS.get(s) || 0));
        if (ptsDelta > holomaskPtsSlackMax) holomaskPtsSlackMax = ptsDelta;
        if (swcDelta > holomaskSwcSlackMax) holomaskSwcSlackMax = swcDelta;
      }
    }
  }
  const holomaskAdjustedPtsMax = remainingPtsMax + holomaskPtsSlackMax;
  const holomaskAdjustedSwcMax = round1(remainingSwcMax + holomaskSwcSlackMax);

  // Order gap per combat group (exclude non-order peripherals & duplicate G:Jumper bodies!)
  const obsByGroup = { 1: obsG1, 2: obsG2 };
  const baseGroups =
    list.combatGroups && list.combatGroups.length
      ? list.combatGroups
      : [
          { groupNo: 1, declaredOrderTotal: null },
          ...(obsG2 != null || visibleUnits.some((e) => e.groupNo === 2) ? [{ groupNo: 2, declaredOrderTotal: null }] : []),
        ];
  const groupNos = new Set(baseGroups.map((g) => g.groupNo));
  if (obsG2 != null && !groupNos.has(2)) baseGroups.push({ groupNo: 2, declaredOrderTotal: null });

  const globalSeenGJumperForGroups = new Set();
  const groupGaps = baseGroups.map((g) => {
    let visibleOrderModelsInGroup = 0;
    for (const e of visibleUnits) {
      if (e.groupNo !== g.groupNo) continue;
      if (e.flags?.generatesOrder === false || (e.flags?.peripheral && e.flags?.peripheralType != null)) continue;
      if (e.flags?.gJumper && e.unitId != null) {
        if (globalSeenGJumperForGroups.has(e.unitId)) continue;
        globalSeenGJumperForGroups.add(e.unitId);
      }
      visibleOrderModelsInGroup += 1;
    }
    const observedForGroup = obsByGroup[g.groupNo] ?? null;
    const effectiveOrderTotal = observedForGroup != null ? observedForGroup : g.declaredOrderTotal;
    const gap = effectiveOrderTotal != null ? Math.max(0, effectiveOrderTotal - visibleOrderModelsInGroup) : null;
    return {
      groupNo: g.groupNo,
      declaredOrderTotal: g.declaredOrderTotal,
      observedOrderTotal: observedForGroup,
      effectiveOrderTotal,
      visibleCount: visibleOrderModelsInGroup,
      gap,
    };
  });

  const itsSlotsRemaining = Math.max(0, 15 - visibleItsTrooperCount - revealedItsSlots);

  // Account for Strategos (obsLtOrders === 0 converts ALL Special Lt orders into Regular main orders!)
  // Strictly checks open-weapon-compatible visible Strategos options, AND enforces 10-man group cap /
  // 15-trooper ITS cap / cheapest hidden on-table unit cost to disambiguate +1 vs +2 Regular Orders (e.g. Kornak / Sun Tze)!
  const factionStrategosLts = [];
  let cheapestOnTableHiddenPts = Infinity;
  if (factionData) {
    for (const u of factionData.units || []) {
      if (u.isMercs || u.isSpecOps) continue;
      for (const g of u.groups || []) {
        for (const o of g.options || []) {
          const f = o.flags || {};
          if (f.lt && f.strategos > 0) {
            factionStrategosLts.push({ unitId: u.id, opt: o });
          }
          if (
            f.generatesOrder !== false &&
            (f.camo || f.seedEmbryo || f.impersonation || isDeploymentPhaseCombatJump(f, u.id))
          ) {
            if (o.pts < cheapestOnTableHiddenPts) cheapestOnTableHiddenPts = o.pts;
          }
        }
      }
    }
  }
  const hasFactionStrategos = factionStrategosLts.length > 0;
  let strategosExtraRegular = 0;
  let strategosExtraRegularRange = null;
  if (obsLtOrders === 0 && hasFactionStrategos) {
    const visStratEntries = [];
    for (const e of visibleUnits) {
      const compat = entryCompatMap.get(e) || [];
      const stratOpts = compat.filter((o) => o.flags?.lt && o.flags?.strategos > 0);
      if (stratOpts.length > 0) visStratEntries.push({ entry: e, opts: stratOpts });
    }
    const poolOpts =
      visStratEntries.length > 0
        ? visStratEntries.flatMap((x) => x.opts)
        : factionStrategosLts.map((x) => x.opt);
    const minStrat = Math.min(...poolOpts.map((o) => (/\+1\s*order/i.test(String(o.flags?.ltExtra || '')) ? 2 : 1)));
    const maxStrat = Math.max(...poolOpts.map((o) => (/\+1\s*order/i.test(String(o.flags?.ltExtra || '')) ? 2 : 1)));

    if (minStrat === maxStrat) {
      strategosExtraRegular = minStrat;
    } else {
      // Both +1 and +2 Strategos options match open weapons (e.g. Morat Kornak Mk12, Yu Jing Sun Tze Vulkan Shotgun)!
      // Deduce +2 deterministically whenever +1 is mathematically impossible or exceeds budget/trooper caps:
      const stratGroupNos = new Set(visStratEntries.map((x) => x.entry.groupNo));
      const groupCapForcesTwo = groupGaps.some(
        (g) => stratGroupNos.has(g.groupNo) && g.observedOrderTotal != null && g.observedOrderTotal >= 12
      );
      const itsCapForcesTwo = obsTotal != null && obsTotal >= 17; // 15 troopers + 1 Strategos max = 16!
      const rawDeltaIfOne =
        obsTotal != null
          ? Math.max(0, obsTotal - 1 - (visibleRegularCount + visibleIrregularCount) - revealedOnTableCount)
          : 0;
      const budgetForcesTwo =
        obsTotal != null &&
        rawDeltaIfOne >= 1 &&
        (rawDeltaIfOne > itsSlotsRemaining ||
          (cheapestOnTableHiddenPts < Infinity && rawDeltaIfOne * cheapestOnTableHiddenPts > remainingPtsMax));
      // Also check per-group 10-man cap: if Strategos group has observedOrderTotal === 11 and adding hidden trooper(s)
      // to reach 10 real bodies in that group would exceed remaining ITS slots or remaining budget -> forces +2!
      const perGroupBudgetForcesTwo = groupGaps.some((g) => {
        if (!stratGroupNos.has(g.groupNo) || g.observedOrderTotal == null) return false;
        const neededHiddenInGIfOne = Math.max(0, g.observedOrderTotal - 1 - g.visibleCount);
        return (
          neededHiddenInGIfOne > 0 &&
          (g.visibleCount + neededHiddenInGIfOne > 10 ||
            (cheapestOnTableHiddenPts < Infinity && neededHiddenInGIfOne * cheapestOnTableHiddenPts > remainingPtsMax))
        );
      });

      if (groupCapForcesTwo || itsCapForcesTwo || budgetForcesTwo || perGroupBudgetForcesTwo) {
        strategosExtraRegular = 2;
      } else {
        // Keep conservative 1 and expose exact range [1, 2] unless mathematically forced above!
        strategosExtraRegular = minStrat;
        strategosExtraRegularRange = [minStrat, maxStrat];
      }
    }
    // Sync Strategos-converted regular orders into the Strategos Lt's combat group gap so G1/G2
    // never shows a fake +1/+2 hidden-trooper gap when Strategos lives in that group!
    if (strategosExtraRegular > 0) {
      const stratGroups = [...new Set(visStratEntries.map((x) => x.entry.groupNo))];
      if (stratGroups.length === 1) {
        const sg = groupGaps.find((g) => g.groupNo === stratGroups[0]);
        if (sg && sg.gap != null) {
          sg.strategosConverted = strategosExtraRegular;
          sg.gap = Math.max(0, sg.gap - strategosExtraRegular);
        }
      }
    }
  }

  const isOrderPoolObserved =
    obsTotal != null || obsLtOrders != null || obsTacAware != null || obsIrregular != null || obsImpetuous != null;
  const turnObservationMode = isOrderPoolObserved ? 'order_pool_observed' : 'going_first_blind';

  const visibleBaseOrderEstimate = visibleRegularCount + visibleIrregularCount;
  let orderGapTotal = 0;
  let orderGapSource = 'none';
  if (obsTotal != null) {
    orderGapTotal = Math.max(0, obsTotal - strategosExtraRegular - visibleBaseOrderEstimate - revealedOnTableCount);
    orderGapSource = 'observed';
  } else {
    const hasDeclared = groupGaps.some((g) => g.effectiveOrderTotal != null);
    if (hasDeclared) {
      const knownGapSum = groupGaps.reduce((acc, g) => acc + (g.gap || 0), 0);
      orderGapTotal = Math.max(0, knownGapSum - strategosExtraRegular - revealedOnTableCount);
      orderGapSource = 'list_header';
    }
  }

  // Detect deployment-phase Combat Jump order batteries (Netrods / Ímetron) hidden on Courtesy Lists
  // yet MANDATED to drop onto the table during Deployment Phase (generating Turn-1 Regular orders!)
  const deploymentPhaseDropUnits = [];
  if (factionData) {
    const tempBudgetDp = { usedAvaByUnitId, usedAvaByGroupKey, multiGroupUnitIds };
    const seenDp = new Set();
    for (const u of factionData.units || []) {
      if (u.isMercs || u.isSpecOps) continue;
      for (const g of u.groups || []) {
        for (const o of g.options || []) {
          if (!isDeploymentPhaseCombatJump(o.flags, u.id)) continue;
          const optLike = { unitId: u.id, groupId: g.id, ava: g.ava };
          const avaRem = getOptionAvaRemaining(optLike, tempBudgetDp, true);
          if (avaRem <= 0 || o.pts > remainingPtsMax || o.swc > remainingSwcMax + 0.01) continue;
          const dk = `${u.id}:${g.id}`;
          if (seenDp.has(dk)) continue;
          seenDp.add(dk);
          deploymentPhaseDropUnits.push({
            unitId: u.id,
            groupId: g.id,
            unitName: u.name,
            pts: o.pts,
            swc: o.swc,
            avaRemaining: avaRem,
          });
        }
      }
    }
  }

  // Build deterministic Special Order Insights (Lt orders / Strategos / Inspiring Leadership / TA / Impetuous / Irregular / Deployment-phase beacons)
  const specialOrderInsights = [];
  if (
    factionData &&
    (obsLtOrders != null ||
      obsTacAware != null ||
      obsImpetuous != null ||
      obsIrregular != null ||
      (orderGapTotal > 0 && deploymentPhaseDropUnits.length > 0))
  ) {
    const allUnits = factionData.units || [];
    const visUnitIds = new Set(visibleUnits.map((e) => e.unitId).filter((x) => x != null));
    const unitOptionsList = [];
    let factionHasHolomask = false;
    for (const u of allUnits) {
      if (u.isMercs || u.isSpecOps) continue;
      for (const g of u.groups || []) {
        for (const o of g.options || []) {
          if (o.flags?.holomask) factionHasHolomask = true;
          unitOptionsList.push({
            unitId: u.id,
            groupId: g.id,
            unitName: u.name,
            ava: g.ava,
            pts: o.pts,
            swc: o.swc,
            flags: o.flags || {},
          });
        }
      }
    }
    const tempBudget = { usedAvaByUnitId, usedAvaByGroupKey, multiGroupUnitIds };
    const isAffordable = (o) => {
      const avaRem = getOptionAvaRemaining(o, tempBudget, true);
      return avaRem > 0 && o.pts <= remainingPtsMax && o.swc <= remainingSwcMax + 0.01;
    };
    const isOnTableStealth = (f) =>
      Boolean(f.camo || f.holomask || f.holoprojector || f.impersonation || f.seedEmbryo);

    const dedupUnitPts = (optsArr) => {
      const m = new Map();
      for (const o of optsArr) {
        if (!m.has(o.unitId)) m.set(o.unitId, { name: o.unitName, min: o.pts, max: o.pts });
        else {
          const r = m.get(o.unitId);
          r.min = Math.min(r.min, o.pts);
          r.max = Math.max(r.max, o.pts);
        }
      }
      return [...m.values()].map((r) => `${r.name}(${r.min === r.max ? r.min : `${r.min}-${r.max}`}pt)`);
    };

    if (obsLtOrders != null) {
      if (obsLtOrders === 0) {
        const stratNames = [
          ...new Set(
            unitOptionsList
              .filter((o) => o.flags.lt && o.flags.strategos > 0 && (visUnitIds.has(o.unitId) || isAffordable(o)))
              .map((o) => `${o.unitName}${visUnitIds.has(o.unitId) ? '(明面)' : '(暗面)'}`)
          ),
        ];
        specialOrderInsights.push({
          type: 'lt_orders',
          level: 'high',
          title: `👑 实测 0 个尉官令 → 锁死 Strategos（战略家把尉官令转成了 +${strategosExtraRegular || 1} 正规令！）`,
          detail: stratNames.length
            ? `本分队 Strategos 尉官候选：${stratNames.slice(0, 6).join('、')}（已自动从桌面主令中扣除该转换正规令）`
            : '本分队常规池无 Strategos 单位，请核实是否对手忘了放尉官令或首回合失尉。',
        });
      } else if (obsLtOrders >= 2) {
        const extraLtNames = [
          ...new Set(
            unitOptionsList
              .filter((o) => o.flags.lt && /\+1\s*order|\+2\s*order/i.test(o.flags.ltExtra || ''))
              .map((o) => `${o.unitName}${visUnitIds.has(o.unitId) ? '(明面)' : '(暗面)'}`)
          ),
        ];
        specialOrderInsights.push({
          type: 'lt_orders',
          level: 'high',
          title: `👑 实测 ${obsLtOrders} 个尉官令 → 锁死 Lieutenant (+1 Order) 单位`,
          detail: extraLtNames.length
            ? `本分队仅这些单位有额外尉官令：${extraLtNames.slice(0, 8).join('、')}（所有普通 1 令尉官均已排除！）`
            : '本分队常规池中未找到 +1 令尉官配置，请核实是否含特殊人物或记错令数。',
        });
      } else if (obsLtOrders === 1) {
        specialOrderInsights.push({
          type: 'lt_orders',
          level: 'info',
          title: '👑 实测 1 个尉官令 → 排除所有仅带 (+1 Order) 或 Strategos 的尉官配置',
          detail: '对手尉官为常规 1 令配置（或仅启用了常规尉官档位）。',
        });
      }
    }

    if (obsTacAware != null) {
      const taGap = obsTacAware - (visibleTacAwareCount + revealedOnTableTacAware);
      if (taGap > 0) {
        const hiddenTa = dedupUnitPts(
          unitOptionsList.filter((o) => o.flags.tacticalAwareness && isOnTableStealth(o.flags) && isAffordable(o))
        );
        const visOptionalTa = [
          ...new Set(
            visibleUnits
              .filter((e) => (entryCompatMap.get(e) || []).some((o) => o.flags?.tacticalAwareness))
              .map((e) => e.unitName)
          ),
        ];
        const parts = [];
        if (hiddenTa.length) parts.push(`隐藏/迷彩带 TA 候选：${hiddenTa.slice(0, 6).join('、')}`);
        if (visOptionalTa.length) parts.push(`明面可选 TA 配置单位：${visOptionalTa.slice(0, 6).join('、')}（说明其选了 TA 档位）`);
        if (!parts.length) parts.push('本分队剩余预算内无迷彩/全息 TA 单位，请核查是否有明面重甲/遥控机漏导或带了 TA 选项');
        specialOrderInsights.push({
          type: 'tac_aware',
          level: 'high',
          title: `⚡ 实测 ${obsTacAware} 个战术意识(TA)令（明面仅 ${visibleTacAwareCount}，多出 +${taGap}）`,
          detail: parts.join('；'),
        });
      } else if (taGap < 0) {
        specialOrderInsights.push({
          type: 'tac_aware',
          level: 'warn',
          title: `⚡ 实测 TA 令 (${obsTacAware}) 少于明面估算 (${visibleTacAwareCount})`,
          detail: factionHasHolomask
            ? '说明明面有单位选了非 TA 配置，或存在 HoloMask 全息伪装壳子！'
            : '说明明面有单位选了非 TA 配置（本分队无 HoloMask，不会是全息壳子）。',
        });
      }
    }

    const visibleInspiringUnits = visibleUnits.filter((e) =>
      (optionsByUnitId.get(e.unitId) || []).some((o) => o.flags?.inspiringLeadership && o.flags?.lt)
    );
    if (obsIrregular != null) {
      if (obsIrregular === 0 && visibleIrregularCount > 0 && visibleInspiringUnits.length > 0) {
        const names = [...new Set(visibleInspiringUnits.map((e) => e.unitName))].join('、');
        specialOrderInsights.push({
          type: 'inspiring_leadership',
          level: 'high',
          title: `👑 实测 0 个不规则令 + 明面存在 Inspiring Leadership → 100% 锁死 ${names} 为尉官！`,
          detail: `明面有 ${visibleIrregularCount} 个不规则单位但场上 0 不规则令，说明 ${names} 的 Inspiring Leadership 生效（全部不规则转为正规令），而非 CoC/普通版！`,
        });
      } else {
        const irrGap = obsIrregular - (visibleIrregularCount + revealedOnTableIrregular);
        if (irrGap > 0) {
          const hiddenIrr = dedupUnitPts(
            unitOptionsList.filter((o) => o.flags.irregular && isOnTableStealth(o.flags) && isAffordable(o))
          );
          specialOrderInsights.push({
            type: 'irregular',
            level: 'high',
            title: `🔸 实测 ${obsIrregular} 个不规则主令（明面 ${visibleIrregularCount}，暗藏 +${irrGap} 个不规则真身）`,
            detail: hiddenIrr.length
              ? `预算内合法隐蔽/迷彩不规则候选：${hiddenIrr.slice(0, 8).join('、')}`
              : '当前剩余预算内无隐蔽不规则单位，核查是否有未导入明面不规则单位（如 Warcor / 小兵）。',
          });
        } else if (irrGap < 0) {
          specialOrderInsights.push({
            type: 'irregular',
            level: 'warn',
            title: `🔸 实测不规则令 (${obsIrregular}) 少于明面不规则模型 (${visibleIrregularCount})`,
            detail: factionHasHolomask
              ? '高度疑似明面某个“不规则小兵”实际是 HoloMask 伪装壳子，或有不规则单位未上桌！'
              : '本分队无 HoloMask，请核查是否有不规则单位选了 Regular FTO 版本或未部署上桌。',
          });
        }
      }
    }

    if (obsImpetuous != null) {
      const impGap = obsImpetuous - (visibleImpetuousCount + revealedOnTableImpetuous);
      if (impGap > 0) {
        const hiddenImp = dedupUnitPts(
          unitOptionsList.filter((o) => o.flags.impetuous && isOnTableStealth(o.flags) && isAffordable(o))
        );
        specialOrderInsights.push({
          type: 'impetuous',
          level: 'high',
          title: `🔥 实测 ${obsImpetuous} 个鲁莽令（明面 ${visibleImpetuousCount}，多出 +${impGap}）`,
          detail: hiddenImp.length
            ? `预算内隐蔽/迷彩鲁莽候选：${hiddenImp.slice(0, 6).join('、')}`
            : `优先排查：①明面有 Frenzy 单位已触发狂暴；${factionHasHolomask ? '②HoloMask 内部本体带鲁莽；' : ''}③有明面鲁莽单位漏导。`,
        });
      } else if (impGap < 0) {
        specialOrderInsights.push({
          type: 'impetuous',
          level: 'warn',
          title: `🔥 实测鲁莽令 (${obsImpetuous}) 少于明面鲁莽模型 (${visibleImpetuousCount})`,
          detail: factionHasHolomask
            ? '极高概率明面某个“鲁莽模型”是 HoloMask 伪装壳子（冒充壳子不会产鲁莽令），或对方有鲁莽单位未上桌！'
            : '本分队无 HoloMask，请核查是否有鲁莽模型已阵亡、未部署或漏看。',
        });
      }
    }

    if (orderGapTotal > 0 && deploymentPhaseDropUnits.length > 0) {
      const dpSummary = deploymentPhaseDropUnits
        .map((d) => `${d.unitName}(${d.pts}pt, AVA余${d.avaRemaining})`)
        .join('、');
      specialOrderInsights.push({
        type: 'deployment_phase_drop',
        level: 'high',
        title: `📡 暗表隐藏但部署阶段必落地空投产令桩：${dpSummary}`,
        detail: `因带 Combat Jump 而在暗表隐藏，但 N5 强制在部署阶段落地并第 1 回合即产正规令！若桌上令数缺口(${orderGapTotal})大于迷彩标真身上限（尤其二组等非迷彩组有缺口），优先排查并向玩家确认地上已落地的 ${deploymentPhaseDropUnits.map((d) => d.unitName).join('/')} 数量，绝不可编造暗面普通部署兵！`,
      });
    }
  }

  return {
    maxPoints,
    maxSwc,
    swcBonusCredit,
    visiblePtsMin,
    visiblePtsMax,
    visibleSwcMin: round1(visibleSwcMin),
    visibleSwcMax: round1(visibleSwcMax),
    revealedPts: revealedPtsMin,
    revealedPtsMin,
    revealedPtsMax,
    revealedSwc: round1(revealedSwcMin),
    revealedSwcMin: round1(revealedSwcMin),
    revealedSwcMax: round1(revealedSwcMax),
    revealedOnTableCount,
    revealedOffTableCount,
    remainingPtsMin,
    remainingPtsMax,
    remainingSwcMin,
    remainingSwcMax,
    potentialSwcBonusMax,
    holomaskPtsSlackMax,
    holomaskSwcSlackMax,
    holomaskAdjustedPtsMax,
    holomaskAdjustedSwcMax,
    holomaskUnitSummaries,
    isOrderPoolObserved,
    turnObservationMode,
    strategosExtraRegular,
    strategosExtraRegularRange,
    orderGapTotal,
    orderGapSource,
    observedTotalOrders: obsTotal,
    observedG1: obsG1,
    observedG2: obsG2,
    observedIrregular: obsIrregular,
    observedLtOrders: obsLtOrders,
    observedTacAware: obsTacAware,
    observedImpetuous: obsImpetuous,
    visibleRegularCount,
    visibleIrregularCount,
    visibleTacAwareCount,
    visibleImpetuousCount,
    visibleBaseOrderEstimate,
    visibleOrderGeneratingCount,
    visibleNonOrderPeripheralCount,
    itsSlotsRemaining,
    deploymentPhaseDropUnits,
    lockedLtUnit,
    specialOrderInsights,
    groupGaps,
    usedAvaByUnitId,
    usedAvaByGroupKey,
    multiGroupUnitIds,
    visibleCount: visibleUnits.length,
    revealedCount: (revealed || []).length,
  };
}
