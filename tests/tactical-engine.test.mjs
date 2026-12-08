import test from 'node:test';
import assert from 'node:assert/strict';
import { getFactionData } from '../src/data/db.js';
import { parseArmyListInput } from '../src/parsers/list-parser.js';
import { analyzeLieutenants } from '../src/engine/lt-analyzer.js';
import { solveMarkerQuery } from '../src/engine/marker-solver.js';
import { computeBudgetSnapshot } from '../src/engine/match-state.js';
import { buildFactionTacticalIndex, executeHarnessTool } from '../src/harness/tools.js';

// Simulated O-12 Courtesy List: Lt tag removed, Shadowcrow (Combat Jump, 31pt) and 2x Moonrakers (Camo, 30pt/1SWC) hidden!
const O12_COURTESY_TEXT = `O-12
300 PTS
GROUP 1
REGULAR 8 · IRREGULAR 1
EPSILON UNIT MULTI Sniper Rifle, Nanopulser / Pistol, CC Weapon.
IOANN BANN Chain Rifle, Viral Tactical Bow, Smoke Grenades
NIMROD FTO AP Marksman Rifle, E/M Carbine
TEAM SIRIUS Boarding Shotgun, Flash Pulse
ROADBOT Red Fury
MENT AGENT FTO Heavy Riotstopper
RAVENEYE Submachine Gun, E/Marat, Flash Pulse
VARANGIAN GUARD Submachine Gun, Chain Rifle, Smoke Grenades
GROUP 2
REGULAR 5 · IRREGULAR 1
GANGBUSTER Submachine Gun, Madtraps, Killer Hacking Device
CYBERGHOST Hacking Device Plus
KYTTÄ COPPERBOT EVO Hacking Device
WARCOR Flash Pulse`;

test('Lieutenant analyzer spots visible Lt candidate, CoC risk, HoloMask risk, and order gap', async () => {
  const parsed = await parseArmyListInput(O12_COURTESY_TEXT);
  const fdata = await getFactionData(1001);
  const lt = analyzeLieutenants(parsed, fdata, [], { simulateCourtesy: true });

  assert.equal(lt.status, 'ok');
  assert.ok(lt.visibleCandidates.some((c) => c.unitName === 'RAVENEYE Officers'), 'Should detect Raveneye as visible Lt candidate');
  assert.ok(lt.commandAlerts.some((a) => a.type === 'holomask'), 'O-12 must trigger HoloMask (Katherine Cho) alert');
  assert.ok(lt.commandAlerts.some((a) => a.type === 'coc'), 'Ment Agents on table must trigger CoC alert');
  assert.ok(lt.budget.orderGapTotal >= 2, 'Group 1 & Group 2 missing orders should show hidden gap');
  assert.ok(lt.budget.remainingPtsMax >= 50, 'Missing Shadowcrow + 2x Moonrakers should leave ~60+ pts budget');
});

test('Marker solver identifies FD+8 Camo + high-priority Minelayer extra possibility on 2 touching S2 markers', async () => {
  const parsed = await parseArmyListInput(O12_COURTESY_TEXT);
  const fdata = await getFactionData(1001);

  const res = solveMarkerQuery({
    enemyFactionData: fdata,
    enemyList: parsed,
    enemyRevealed: [],
    zone: 'fd8',
    markerType: 'camo',
    silhouette: 2,
    clusterCount: 2,
    respectBudget: true,
  });

  const directNames = res.directCandidates.map((u) => u.unitName);
  assert.ok(directNames.includes('MOONRAKERS, Forward Remote Devices'), 'Moonraker is FD+8 S2 Camo');
  assert.ok(directNames.includes('Clandestine Action Unit NIGHTSHADES'), 'Nightshade is FD+8 S2 Camo');
  assert.ok(directNames.includes('RAZOR UNIT'), 'Razor (Infiltration) can also deploy in FD+8 area');

  const mlExtra = res.extraPossibilities.find((e) => e.id === 'minelayer');
  assert.ok(mlExtra, 'Must output Minelayer extra possibility');
  assert.equal(mlExtra.priority, 'high', '2 clustered S2 Camo markers must elevate Minelayer to high priority');
  assert.ok(mlExtra.items.some((s) => s.includes('MOONRAKER') || s.includes('NIGHTSHADE') || s.includes('RAVENEYE')));
});

test('Marker solver on mid_own Infiltration finds Razor directly + warns about adjacent FD+8 boundary units', async () => {
  const parsed = await parseArmyListInput(O12_COURTESY_TEXT);
  const fdata = await getFactionData(1001);

  const res = solveMarkerQuery({
    enemyFactionData: fdata,
    enemyList: parsed,
    zone: 'mid_own',
    markerType: 'camo',
    silhouette: 2,
    clusterCount: 1,
  });

  assert.deepEqual(
    res.directCandidates.map((u) => u.unitName),
    ['RAZOR UNIT'],
    'Only Razor Unit has direct Infiltration + Camo in Vanilla O-12'
  );
  assert.ok(
    res.adjacentZoneCandidates.some((u) => u.unitName === 'MOONRAKERS, Forward Remote Devices'),
    'Should warn player about FD+8 Moonrakers near centerline'
  );
});

test('Mid-game reveals tighten remaining budget and exclude over-budget candidates', async () => {
  const parsed = await parseArmyListInput(O12_COURTESY_TEXT);
  const fdata = await getFactionData(1001);

  const before = solveMarkerQuery({
    enemyFactionData: fdata,
    enemyList: parsed,
    enemyRevealed: [],
    zone: 'fd8',
    markerType: 'camo',
    silhouette: 2,
  });
  const revealed = [
    { unitId: 1942, unitName: 'SHADOWCROW OPERATOR', pts: 31, swc: 0 },
    { unitId: 1784, unitName: 'MOONRAKERS, Forward Remote Devices', pts: 15, swc: 0.5 },
    { unitId: 1784, unitName: 'MOONRAKERS, Forward Remote Devices', pts: 15, swc: 0.5 },
  ];
  const after = solveMarkerQuery({
    enemyFactionData: fdata,
    enemyList: parsed,
    enemyRevealed: revealed,
    zone: 'fd8',
    markerType: 'camo',
    silhouette: 2,
  });

  assert.ok(after.budget.remainingPtsMax < before.budget.remainingPtsMax, 'Remaining PTS must drop after reveals');
  // Moonraker AVA is 2 -> after 2 revealed, Moonraker must no longer appear in directCandidates!
  assert.ok(
    !after.directCandidates.some((u) => u.unitId === 1784),
    'Moonraker (AVA 2) should be excluded once 2 are revealed!'
  );
});

test('Lieutenant analyzer eliminates models whose open Courtesy List weapons contradict Lt profile', async () => {
  const kappaList = `O-12
300 PTS
GROUP 1
KAPPA Heavy Machine Gun
KAPPA Combi Rifle, Paramedic
KAPPA Combi Rifle`;
  const parsed = await parseArmyListInput(kappaList);
  const fdata = await getFactionData(1001);
  const lt = analyzeLieutenants(parsed, fdata, [], { simulateCourtesy: true });

  // Only the plain Combi Rifle Kappa can be Lt; HMG and Paramedic Kappas must be eliminated!
  assert.equal(lt.visibleCandidates.length, 1);
  assert.equal(lt.visibleCandidates[0].unitName, 'KAPPA UNIT');
  assert.equal(lt.visibleCandidates[0].countOnTable, 1, 'Only 1 of the 3 Kappas matches the Combi Rifle non-Paramedic Lt profile');
  assert.equal(lt.eliminatedByWeapon.length, 2, 'HMG and Paramedic Kappas should be recorded in eliminatedByWeapon');
});

test('Multi-marker combo solver deduces 2x Moonraker (Minelayer) + 2 Shock Mines for 4 Camo markers in 12"-16"', async () => {
  const parsed = await parseArmyListInput(O12_COURTESY_TEXT);
  const fdata = await getFactionData(1001);

  const res = solveMarkerQuery({
    enemyFactionData: fdata,
    enemyList: parsed,
    enemyRevealed: [],
    zone: 'fd4',
    markerType: 'camo',
    silhouette: 2,
    clusterCount: 4,
    respectBudget: true,
  });

  assert.ok(res.multiMarkerCombos.length >= 1, 'Must produce multi-marker combinations for 4 markers');
  const top = res.multiMarkerCombos[0];
  assert.equal(top.likelihood, 'high');
  assert.ok(top.headline.includes('2× MOONRAKERS'), `Top combo should be 2x Moonrakers, got: ${top.headline}`);
  assert.equal(top.totalBodies, 2);
  assert.equal(top.totalMines, 2);
  assert.equal(top.totalPts, 30);
  assert.equal(top.totalSwc, 1);
  assert.ok(res.natureDiagnosis.verdict.includes('MOONRAKERS'), 'Nature diagnosis must call out top combo');
  assert.ok(res.natureDiagnosis.absentMechs.includes('Decoy 迷彩诱饵'), 'O-12 has no Decoy in 12-16 -> should explicitly state');
});

test('3-state open-weapon Lt & CoC deduction: locked CoC, Lt-or-CoC dichotomy, and weapon-eliminated CoC/Lt', async () => {
  // 1) O-12: Ment Agents (100% locked CoC) + Alpha Unit (Lt or CoC dichotomy!)
  const o12Text = `O-12\n300 PTS\nGROUP 1\nMENT AGENT FTO Heavy Riotstopper\nALPHA Light Shotgun, Nanopulser`;
  const o12Parsed = await parseArmyListInput(o12Text);
  const f1001 = await getFactionData(1001);
  const o12Lt = analyzeLieutenants(o12Parsed, f1001, [], { simulateCourtesy: true });

  const mentCoc = o12Lt.cocCandidates.find((c) => c.unitName === 'Ment Agents, PSID');
  assert.ok(mentCoc && mentCoc.certainty === 'locked', 'Ment Agents must be 100% locked CoC');
  const alphaCoc = o12Lt.cocCandidates.find((c) => c.unitName === 'ALPHA UNIT');
  assert.ok(alphaCoc && alphaCoc.certainty === 'lt_or_coc', 'Alpha Unit must be flagged as Lt-or-CoC dichotomy');

  // 2) PanOceania: Neoterra Bolts (Boarding Shotgun cannot be CoC, Combi+Light Shotgun CAN be CoC!)
  const panoText = `PanOceania\n300 PTS\nGROUP 1\nBOLT Boarding Shotgun, Drop Bears\nBOLT Combi Rifle, Light Shotgun`;
  const panoParsed = await parseArmyListInput(panoText);
  const f101 = await getFactionData(101);
  const panoLt = analyzeLieutenants(panoParsed, f101, [], { simulateCourtesy: true });

  assert.equal(panoLt.cocCandidates.length, 1, 'Only Combi+Light Shotgun Bolt can be CoC');
  assert.equal(panoLt.eliminatedCocByWeapon.length, 1, 'Boarding Shotgun Bolt must be eliminated from CoC by open weapon');
});

test('Open-weapon Minelayer exclusion: White Banner Silver Snake (K1 Sniper) is excluded, FD+8 includes Infiltration, non-Camo Madtraps excluded', async () => {
  const wbText = `白旗军
300 PTS
GROUP 1
QIANG GAO Heavy Machine Gun
BIXIE MULTI Rifle
DOKKAEBI Mk12
LIANG KAI
2x SHAOLIN
GROUP 2
SILVER SNAKE K1 Sniper Rifle
BEASTHUNTER Heavy Flamethrower
CHAIYI Flash Pulse`;
  const parsed = await parseArmyListInput(wbText);
  const f205 = await getFactionData(205);
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

  const res = solveMarkerQuery({
    enemyFactionData: f205,
    enemyList: parsed,
    observedOrders: { total: 13, g1: 10, g2: 3 },
    zone: 'fd8',
    markerType: 'camo',
    silhouette: 2,
    clusterCount: 3,
    respectBudget: true,
  });

  // 1) FD+8 must include BOTH FD+8" AND Infiltration!
  //    Here Beasthunter (AVA 1) is already visible on the Courtesy List, so AVA correctly excludes a 2nd Beasthunter,
  //    while Infiltration units (Guilang / Sulsa) remain valid FD+8 candidates!
  const directNorm = res.directCandidates.map((u) => norm(u.unitName));
  assert.ok(!directNorm.some((n) => n.includes('BEASTHUNTER')), 'Beasthunter (AVA 1) already visible -> must be excluded by AVA');
  assert.ok(directNorm.some((n) => n.includes('GUILANG')), 'FD+8 must ALSO include Infiltration Guilang');
  assert.ok(directNorm.some((n) => n.includes('SULSA')), 'FD+8 must ALSO include Infiltration Sulsa');

  // Verify FD+8 includes FD+8" Beasthunters + Infiltration Guilang when Beasthunter is NOT visible yet
  const resNoBh = solveMarkerQuery({
    enemyFactionData: f205,
    enemyList: null,
    zone: 'fd8',
    markerType: 'camo',
    silhouette: 2,
    clusterCount: 2,
  });
  const noBhNorm = resNoBh.directCandidates.map((u) => norm(u.unitName));
  assert.ok(noBhNorm.some((n) => n.includes('BEASTHUNTER')), 'FD+8 must include FD+8" Beasthunters when AVA available');
  assert.ok(noBhNorm.some((n) => n.includes('GUILANG')), 'FD+8 must simultaneously include Infiltration Guilang');

  // 2) Visible Silver Snake (K1 Sniper Rifle) must NOT appear as Minelayer in combos or extraPossibilities!
  const mlExtra = res.extraPossibilities.find((e) => e.id === 'minelayer');
  assert.ok(mlExtra, 'White Banner has legal stealth Minelayers (Guilang / Long Ya / Sulsa)');
  const mlUnitNames = (mlExtra.units || []).map((u) => norm(u.unitName));
  assert.ok(!mlUnitNames.some((n) => n.includes('SILVER SNAKE')), 'Silver Snake K1 Sniper must be excluded from Minelayers!');
  assert.ok(!mlUnitNames.some((n) => n.includes('TIAN GOU')), 'Tian Gou (Madtraps, non-Camo) must not appear as Camo Minelayer!');
  assert.ok(
    !res.multiMarkerCombos.some((c) => norm(c.headline).includes('SILVER SNAKE')),
    'Multi-marker combos must not use Silver Snake K1 Sniper as Minelayer'
  );

  // 3) Observed 13 orders vs 9 visible troopers -> orderGapTotal = 4, ITS 15 slots remaining = 6
  assert.equal(res.budget.observedTotalOrders, 13);
  assert.equal(res.budget.orderGapTotal, 4);
  assert.equal(res.budget.itsSlotsRemaining, 6);
});

test('N5.3 Minelayer strict deployment-zone boundary: DZ-only Raveneye can ONLY place mine in dz (0-12"), NEVER in fd4 (12-16") or fd8 (16-20")', async () => {
  const parsed = await parseArmyListInput(O12_COURTESY_TEXT);
  const f1001 = await getFactionData(1001);

  const dzRes = solveMarkerQuery({
    enemyFactionData: f1001,
    enemyList: parsed,
    zone: 'dz',
    markerType: 'camo',
    silhouette: 2,
    clusterCount: 1,
  });
  const fd4Res = solveMarkerQuery({
    enemyFactionData: f1001,
    enemyList: parsed,
    zone: 'fd4',
    markerType: 'camo',
    silhouette: 2,
    clusterCount: 2,
  });
  const fd8Res = solveMarkerQuery({
    enemyFactionData: f1001,
    enemyList: parsed,
    zone: 'fd8',
    markerType: 'camo',
    silhouette: 2,
    clusterCount: 2,
  });

  const dzMl = dzRes.extraPossibilities.find((e) => e.id === 'minelayer');
  assert.ok(dzMl && dzMl.units.some((u) => u.unitName === 'RAVENEYE Officers'), 'Raveneye MUST be valid Minelayer inside DZ (0-12")');

  const fd4Ml = fd4Res.extraPossibilities.find((e) => e.id === 'minelayer');
  assert.ok(!fd4Ml?.units?.some((u) => u.unitName === 'RAVENEYE Officers'), 'DZ-only Raveneye must NEVER be proposed as Minelayer in fd4 (12-16")!');
  assert.ok(!fd4Res.multiMarkerCombos.some((c) => c.headline.includes('RAVENEYE')), 'fd4 combos must not include DZ-only Raveneye mine!');

  const fd8Ml = fd8Res.extraPossibilities.find((e) => e.id === 'minelayer');
  assert.ok(!fd8Ml?.units?.some((u) => u.unitName === 'RAVENEYE Officers'), 'DZ-only Raveneye must NEVER be proposed as Minelayer in fd8 (16-20")!');
});

test('ALEPH Courtesy regression: blocks lone Proxy Mk.2 without visible companion, separates Netrods into deploymentPhaseDrops, and provides exact per-option loadouts', async () => {
  const alephCourtesy = `ALEPH
300 PTS
GROUP 1
DANAVAS Combi Rifle, Pitcher, Breaker Pistol, Hacking Device Plus
APSARA Submachine Gun, Zapper, Pistol, Killer Hacking Device, Deployable Repeater
LAMEDH Flash Pulse
GROUP 2
PENTHESILEA AP Submachine Gun, Zapper, Smoke Grenade Launcher, Monofilament CC Weapon
LAMEDH Flash Pulse`;

  const parsed = await parseArmyListInput(alephCourtesy);
  const f701 = await getFactionData(701);
  const obs = { total: 11, g1: 6, g2: 5, ltOrders: 1, impetuous: 1 };

  const budget = computeBudgetSnapshot(parsed, [], f701, obs);
  assert.equal(budget.orderGapTotal, 6);
  assert.ok(
    budget.deploymentPhaseDropUnits.some((d) => d.unitId === 595),
    'Budget must flag Netrods as deployment-phase drop units'
  );
  assert.ok(
    budget.specialOrderInsights.some((i) => i.type === 'deployment_phase_drop'),
    'Budget must emit deployment_phase_drop insight when orderGap > 0 in ALEPH'
  );

  // 1) Tactical index: lone Proxy Mk.2 MUST be excluded; Netrods MUST be in deploymentPhaseDrops, NOT off-table airborne!
  const tac = buildFactionTacticalIndex(f701, parsed, [], obs);
  assert.ok(
    !tac.camoAndInfil.some((u) => /POST-HUMANS|PROXY/i.test(u.unitName)),
    'Zero visible Proxies on Courtesy List -> lone Proxy Mk.2 MUST be excluded from camoAndInfil'
  );
  assert.ok(
    !tac.airborne.some((u) => u.unitId === 595),
    'Netrods MUST NOT be listed under off-table Turn-1-no-order airborne bucket'
  );
  assert.ok(
    tac.deploymentPhaseDrops.some((u) => u.unitId === 595),
    'Netrods MUST be listed under deploymentPhaseDrops'
  );

  // 2) Marker solver: Proxy Mk.2 excluded from fd8 direct candidates & combos; Netrods surfaced as deployment_phase_drop
  const fd8Res = solveMarkerQuery({
    enemyFactionData: f701,
    enemyList: parsed,
    observedOrders: obs,
    zone: 'fd8',
    markerType: 'camo',
    silhouette: 2,
    clusterCount: 2,
  });
  assert.ok(
    !fd8Res.directCandidates.some((u) => /POST-HUMANS|PROXY/i.test(u.unitName)),
    'fd8 directCandidates must NOT suggest illegal lone Proxy Mk.2'
  );
  assert.ok(
    fd8Res.extraPossibilities.some((e) => e.id === 'deployment_phase_drop'),
    'fd8 extraPossibilities must warn about Netrods deployment-phase drop beacons'
  );

  // 3) Tool output exposes exact per-option loadouts (preventing Thyreos Boarding Shotgun + 0.5 SWC hallucination)
  const matchState = { enemyList: parsed, enemyRevealed: [], enemyObservedOrders: obs, myList: null };
  const toolRes = await executeHarnessTool(
    'solve_marker_or_zone',
    { zone: 'fd8', markerType: 'camo', silhouette: 2, clusterCount: 2 },
    { matchState }
  );
  const thyreos = toolRes.directCandidates.find((u) => /THYREOS/i.test(u.unitName));
  assert.ok(thyreos && Array.isArray(thyreos.loadouts) && thyreos.loadouts.length >= 2);
  assert.ok(thyreos.loadouts.some((l) => /22pt\/0swc:.*Boarding Shotgun/i.test(l)));
  assert.ok(thyreos.loadouts.some((l) => /22pt\/0\.5swc:.*Submachine Gun.*Minelayer/i.test(l)));

  // 4) Recording 3x Netrods via record_enemy_reveal MUST treat them as on-table (offTableAtStart=false) & drop orderGapTotal 6 -> 3!
  for (let i = 0; i < 3; i++) {
    const rev = await executeHarnessTool('record_enemy_reveal', { unitQuery: 'NETRODS' }, { matchState });
    assert.equal(rev.recorded.offTableAtStart, false, 'Netrod must be on-table at Turn 1 start');
  }
  const budgetAfterNetrods = computeBudgetSnapshot(parsed, matchState.enemyRevealed, f701, obs);
  assert.equal(budgetAfterNetrods.orderGapTotal, 3, '3 revealed Netrods must close G2 3-order gap (6 -> 3)');
});
