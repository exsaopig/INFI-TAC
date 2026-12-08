import test from 'node:test';
import assert from 'node:assert/strict';

import { getFactionData, getRules, getIts18, resolveFaction } from '../src/data/db.js';
import { parseArmyListInput } from '../src/parsers/list-parser.js';
import { computeBudgetSnapshot, createInitialMatchState } from '../src/engine/match-state.js';
import { analyzeLieutenants } from '../src/engine/lt-analyzer.js';
import { solveMarkerQuery } from '../src/engine/marker-solver.js';
import { searchRulesAndMissions } from '../src/engine/rules-search.js';
import {
  searchFactionUnits,
  buildFactionTacticalIndex,
  executeHarnessTool,
} from '../src/harness/tools.js';
import {
  inferLocalIntent,
  isOpenEndedOverviewQuery,
  buildMatchContextPayload,
  runHarnessTurn,
} from '../src/harness/orchestrator.js';
import {
  parseChineseCount,
  consumeDeepSeekSseStream,
  callDeepSeekChat,
} from '../src/harness/deepseek-client.js';

const BLIND_BOX_CASES = [
  {
    name: 'White Banner (205)',
    fid: 205,
    trueLtUnitId: 1498, // Captain QIANG GĀO
    trueHidPts: 90,
    trueHidSwc: 2.5,
    trueHidOrders: 2,
    trueAirborneIds: [126], // Tiger Soldier
    trueHdIds: [1492], // Hundun
    expectedEntries: 9,
    courtesyText: `White Banner
300 PTS
GROUP 1
QIANG GAO Heavy Machine Gun, Nanopulser, Breaker Pistol
SHANG JI AP Heavy Machine Gun, TinBot: Firewall (-6)
BIXIE MULTI Rifle, Zapper, Flash Pulse
DOKKAEBI Mk12, Killer Hacking Device, Deployable Repeater
LIANG KAI Chain Rifle, Light Shotgun, Flash Pulse
2x SHAOLIN Chain Rifle, Smoke Grenades
GROUP 2
ZHANSHI Combi Rifle
CHAIYI YAOKONG Flash Pulse, Repeater`,
    observedOrders: { total: 11, g1: 9, g2: 2, irregular: 2, ltOrders: 1, tacAware: 1, impetuous: 3 },
    top1Combos: [
      { zone: 'mid_own', markerType: 'camo', silhouette: 2, clusterCount: 2, expectUnitIds: [134] }, // Guilang ML
      { zone: 'fd4', markerType: 'camo', silhouette: null, clusterCount: 2, expectUnitIds: [1537] }, // Long Ya S3 + Mine S2
    ],
  },
  {
    name: 'Hassassin Bahram (402)',
    fid: 402,
    trueLtUnitId: 337, // HASSASSIN BARID
    trueHidPts: 114,
    trueHidSwc: 1.0,
    trueHidOrders: 5,
    trueAirborneIds: [],
    trueHdIds: [1545], // Nadhir
    expectedEntries: 9,
    courtesyText: `Hassassin Bahram
300 PTS
GROUP 1
AYYAR Breaker Rifle, Zapper, Panzerfaust, Drop Bears, Holoprojector
MUYIB Spitfire, D-Charges
MUYIB Heavy Rocket Launcher, D-Charges
LEILA SHARIF Shock Marksman Rifle, Killer Hacking Device
GHULAM Rifle, Grenade Launcher, Smoke Grenade Launcher
GHULAM Rifle, Light Shotgun, Doctor, MediKit
GHULAM Rifle, Light Shotgun
BARID Rifle, Pitcher, Flash Pulse
GROUP 2
BARID Rifle, Pitcher, Hacking Device`,
    observedOrders: { total: 14, g1: 10, g2: 4, irregular: 2, ltOrders: 1, tacAware: 2, impetuous: 0 },
    top1Combos: [
      { zone: 'mid_own', markerType: 'camo', silhouette: 2, clusterCount: 5, expectUnitIds: [323, 332] }, // 2x Daylami + 2x Farzan + 1 Mine
      { zone: 'mid_own', markerType: 'camo', silhouette: 2, clusterCount: 2, expectUnitIds: [332] }, // Farzan ML + Mine
    ],
  },
  {
    name: 'Shasvastii (603)',
    fid: 603,
    trueLtUnitId: 1290, // Nox Troops
    trueHidPts: 171,
    trueHidSwc: 4.5,
    trueHidOrders: 3,
    trueAirborneIds: [],
    trueHdIds: [516, 524], // Noctifer + Sphinx
    expectedEntries: 9,
    courtesyText: `Shasvastii Expeditionary Force
300 PTS
GROUP 1
GWAILO Heavy Machine Gun, E/M Carbine
NOX Combi Rifle, Zapper
NOX Combi Rifle, Zapper
NOX Combi Rifle, Zapper, Flash Pulse, Forward Observer
2x IKADRON Light Flamethrower, Repeater
R-DRONE Flash Pulse, Repeater
GROUP 2
2x TAIGHA Viral CC Weapon`,
    observedOrders: { total: 12, g1: 10, g2: 2, irregular: 2, ltOrders: 1, tacAware: 1, impetuous: 2 },
    top1Combos: [
      { zone: 'mid_own', markerType: 'camo', silhouette: 2, clusterCount: 4, expectUnitIds: [501] }, // 2x Shrouded ML
    ],
  },
  {
    name: 'ALEPH OSS (703)',
    fid: 703,
    trueLtUnitId: 584, // ASURAS
    trueHidPts: 102,
    trueHidSwc: 2.5,
    trueHidOrders: 2,
    trueAirborneIds: [110], // Garuda
    trueHdIds: [587], // Dasyu
    expectedEntries: 10,
    courtesyText: `Operations Subsection of the SSS
300 PTS
GROUP 1
ASURA MULTI Marksman Rifle, Pulzar, Hacking Device Plus
DIKPALA Heavy Machine Gun
DIKPALA MULTI Sniper Rifle
DIKPALA Combi Rifle, Paramedic, MediKit
DANAVAS Combi Rifle, Pitcher, Hacking Device Plus
SHUKRA Boarding Shotgun, Biometric Visor
LAMEDH Rebot Flash Pulse, Repeater
GROUP 2
PROBOT EVO Hacking Device, Baggage
2x NETROD`,
    observedOrders: { total: 12, g1: 9, g2: 3, irregular: 0, ltOrders: 2, tacAware: 0, impetuous: 0 },
    top1Combos: [
      { zone: 'mid_own', markerType: 'camo', silhouette: 2, clusterCount: 4, expectUnitIds: [59] }, // 2x Naga ML
    ],
  },
  {
    name: 'Ariadna TAK (305)',
    fid: 305,
    trueLtUnitId: 234, // VETERAN KAZAKS (co-lead high tier #2 behind 2x Line Kazak shell game)
    allowTop2Lt: true,
    trueHidPts: 122,
    trueHidSwc: 2.5,
    trueHidOrders: 4,
    trueAirborneIds: [229], // Spetsnaz
    trueHdIds: [],
    expectedEntries: 10,
    courtesyText: `Tartary Army Corps
300 PTS
GROUP 1
VETERAN KAZAK AP Heavy Machine Gun
RATNIK AP Spitfire, Panzerfaust, Flammenspeer
2x LINE KAZAK Rifle
LINE KAZAK Rifle, Flash Pulse, Forward Observer
LINE KAZAK Rifle, Paramedic, MediKit
112 FTO Light Shotgun, Doctor, MediKit
GROUP 2
DOG-WARRIOR Chain Rifle, Smoke Grenades
IRMANDINHO Chain Rifle, Smoke Grenades
TRAKTOR MUL Baggage, Deactivator`,
    observedOrders: { total: 14, g1: 10, g2: 4, irregular: 2, ltOrders: 1, tacAware: 1, impetuous: 2 },
    top1Combos: [
      { zone: 'fd8', markerType: 'camo', silhouette: 2, clusterCount: 6, expectUnitIds: [1126] }, // 2x Strelok ML+Decoy
      { zone: 'fd8', markerType: 'camo', silhouette: 2, clusterCount: 3, expectUnitIds: [1126] }, // 1x Strelok ML+Decoy
    ],
  },
  {
    name: 'O-12 (1001)',
    fid: 1001,
    trueLtUnitId: 1588, // RAVENEYE
    trueHidPts: 61,
    trueHidSwc: 1.0,
    trueHidOrders: 2,
    trueAirborneIds: [1942], // Shadowcrow
    trueHdIds: [],
    expectedEntries: 12,
    courtesyText: `O-12
300 PTS
GROUP 1
EPSILON MULTI Sniper Rifle, Nanopulser
IOANN BANN Chain Rifle, Viral Tactical Bow, Smoke Grenades
NIMROD FTO AP Marksman Rifle, E/M Carbine
TEAM SIRIUS Boarding Shotgun, Flash Pulse
ROADBOT Red Fury
MENT AGENT FTO Heavy Riotstopper
RAVENEYE Submachine Gun, E/Marat, Flash Pulse
VARANGIAN Submachine Gun, Chain Rifle, Smoke Grenades
GROUP 2
GANGBUSTER Submachine Gun, Madtraps, Killer Hacking Device
CYBERGHOST Combi Rifle, Pitcher, Hacking Device Plus
FUZZBOT EVO Hacking Device, Baggage
WARCOR Flash Pulse`,
    observedOrders: { total: 14, g1: 8, g2: 6, irregular: 2, ltOrders: 1, tacAware: 0, impetuous: 2 },
    top1Combos: [
      { zone: 'fd8', markerType: 'camo', silhouette: 2, clusterCount: 4, expectUnitIds: [1784] }, // 2x Moonraker ML
    ],
  },
];

test('6-faction Blind-Box Meta Benchmark: 100% parse, tight PTS/SWC, exact order gap, Top-1 Lt & Top-1 combos', async () => {
  for (const c of BLIND_BOX_CASES) {
    const parsed = await parseArmyListInput(c.courtesyText);
    const fdata = await getFactionData(c.fid);
    assert.equal(parsed.factionId, c.fid, `${c.name}: factionId`);
    const nonComp = parsed.entries.filter((e) => !e.isPeripheralCompanion);
    assert.equal(nonComp.length, c.expectedEntries, `${c.name}: entry count`);
    assert.ok(nonComp.every((e) => e.matched), `${c.name}: 100% matched`);

    // Tight budget contains true hidden PTS and SWC ceiling covers true hidden SWC
    const budget = computeBudgetSnapshot(parsed, [], fdata, c.observedOrders);
    assert.ok(
      c.trueHidPts >= budget.remainingPtsMin && c.trueHidPts <= budget.remainingPtsMax,
      `${c.name}: remPTS ${budget.remainingPtsMin}..${budget.remainingPtsMax} must contain ${c.trueHidPts}`
    );
    assert.ok(
      budget.remainingPtsMax - budget.remainingPtsMin <= 10,
      `${c.name}: remPTS width (${budget.remainingPtsMax - budget.remainingPtsMin}) should be tight <=10`
    );
    assert.ok(
      c.trueHidSwc <= budget.remainingSwcMax + 0.01,
      `${c.name}: remSWC max ${budget.remainingSwcMax} must cover ${c.trueHidSwc}`
    );
    assert.equal(budget.orderGapTotal, c.trueHidOrders, `${c.name}: exact orderGapTotal`);

    // Top-1 Lieutenant check (and zero non-stealth leaks into hiddenCandidates)
    const lt = analyzeLieutenants(parsed, fdata, [], {
      simulateCourtesy: true,
      observedOrders: c.observedOrders,
    });
    const ltRank = lt.visibleCandidates.findIndex((x) => x.unitId === c.trueLtUnitId) + 1;
    assert.ok(
      c.allowTop2Lt ? ltRank >= 1 && ltRank <= 2 : ltRank === 1,
      `${c.name}: expected Lt rank ${c.allowTop2Lt ? '1-2' : '1'}, got ${ltRank}`
    );
    assert.ok(
      lt.hiddenCandidates.every((h) => h.isStealthLt),
      `${c.name}: hiddenCandidates must only include stealth-capable units`
    );

    // Airborne / HD recall
    const tac = buildFactionTacticalIndex(fdata, parsed, [], c.observedOrders);
    for (const id of c.trueAirborneIds) {
      assert.ok(tac.airborne.some((u) => u.unitId === id), `${c.name}: AD recall ${id}`);
    }
    for (const id of c.trueHdIds) {
      assert.ok(tac.hiddenDeployment.some((u) => u.unitId === id), `${c.name}: HD recall ${id}`);
    }

    // Top-1 Multi-Marker Combo accuracy
    for (const q of c.top1Combos) {
      const res = solveMarkerQuery({
        enemyFactionData: fdata,
        enemyList: parsed,
        observedOrders: c.observedOrders,
        ...q,
      });
      const top1 = res.multiMarkerCombos[0];
      assert.ok(top1, `${c.name}: top1 combo missing for ${q.zone} x${q.clusterCount}`);
      for (const uid of q.expectUnitIds) {
        assert.ok(
          top1.items.some((it) => it.unitId === uid),
          `${c.name}: Top-1 combo "${top1.headline}" must include unitId=${uid}`
        );
      }
    }
  }
});

test('Discover Mimetism (0 / -3 / -6) & Mine fixed Mimetism (-3) hard deduction', async () => {
  // 1. Hassassin Bahram mid_own: Mimetism 0 locks Daylami and 100% excludes Mines & Farzan (-3)!
  const hb = await getFactionData(402);
  const hbMim0 = solveMarkerQuery({
    enemyFactionData: hb,
    zone: 'mid_own',
    markerType: 'camo',
    silhouette: 2,
    mimetism: 0,
    clusterCount: 1,
    respectBudget: false,
  });
  assert.ok(hbMim0.directCandidates.some((u) => /DAYLAMI/i.test(u.unitName)));
  assert.ok(!hbMim0.directCandidates.some((u) => /FARZAN/i.test(u.unitName)), 'Mim 0 must exclude Farzan (-3)');
  assert.ok(!hbMim0.extraPossibilities.some((e) => e.id === 'minelayer'), 'Mim 0 must exclude Mines (Mines are -3!)');
  assert.ok(hbMim0.extraPossibilities.some((e) => e.id === 'mine_excluded_by_mimetism'));

  // 2. OSS mid_own: Mimetism -6 locks Dasyu & Proxy Mk.2 and 100% excludes Naga (-3) & Mines!
  const oss = await getFactionData(703);
  const ossMim6 = solveMarkerQuery({
    enemyFactionData: oss,
    zone: 'mid_own',
    markerType: 'camo',
    silhouette: 2,
    mimetism: -6,
    clusterCount: 1,
    respectBudget: false,
  });
  assert.ok(ossMim6.directCandidates.some((u) => /DASYU/i.test(u.unitName)));
  assert.ok(!ossMim6.directCandidates.some((u) => /NAGA/i.test(u.unitName)), 'Mim -6 must exclude Naga (-3)');
  assert.ok(!ossMim6.extraPossibilities.some((e) => e.id === 'minelayer'), 'Mim -6 must exclude Mines');

  // 3. White Banner fd4: Mimetism -3 keeps Guilang (-3) AND keeps Long Ya's AP Mine (because Mines are ALWAYS -3!)
  const wb = await getFactionData(205);
  const wbMim3 = solveMarkerQuery({
    enemyFactionData: wb,
    zone: 'fd4',
    markerType: 'camo',
    silhouette: 2,
    mimetism: -3,
    clusterCount: 1,
    respectBudget: false,
  });
  assert.ok(wbMim3.directCandidates.some((u) => /GŬILÁNG/i.test(u.unitName)));
  assert.ok(!wbMim3.directCandidates.some((u) => /GŪDǍN/i.test(u.unitName)), 'Mim -3 must exclude Mim-0 Gudan');
  assert.ok(!wbMim3.directCandidates.some((u) => /SULSA/i.test(u.unitName)), 'Mim -3 must exclude Mim-6 Sulsa');
  const mlExtra = wbMim3.extraPossibilities.find((e) => e.id === 'minelayer');
  assert.ok(mlExtra, 'Mim -3 must KEEP Minelayer extra possibility (Mines have Mimetism -3!)');
  assert.ok(mlExtra.units.some((u) => /LÓNG YÁ/i.test(u.unitName)), 'Mim-0 Long Ya still lays a Mim-3 AP Mine!');

  // 4. Colloquial intent + parseChineseCount never confuse -3/-6 with marker count
  const i0 = inferLocalIntent('中线有个无拟态迷彩标');
  assert.equal(i0.tool, 'solve_marker_or_zone');
  assert.equal(i0.args.mimetism, 0);
  assert.equal(i0.args.clusterCount, 1);

  const i6 = inferLocalIntent('前8有个-6迷彩标');
  assert.equal(i6.args.zone, 'fd8');
  assert.equal(i6.args.mimetism, -6);
  assert.equal(i6.args.clusterCount, 1);

  const i3 = inferLocalIntent('12-16 两个-3迷彩标');
  assert.equal(i3.args.zone, 'fd4');
  assert.equal(i3.args.mimetism, -3);
  assert.equal(i3.args.clusterCount, 2);
});

test('100% Space-, Case-, Diacritic-, and Punctuation-Insensitive Search everywhere', async () => {
  // Faction resolution
  for (const q of ['Ōban', 'Oban', 'O-ban', 'o ban', 'OBAN']) {
    const f = await resolveFaction(q);
    assert.equal(f?.id, 1103, `resolveFaction(${q}) -> 1103`);
  }
  for (const q of ['whitebanner', 'WHITE BANNER', 'White-Banner']) {
    const f = await resolveFaction(q);
    assert.equal(f?.id, 205, `resolveFaction(${q}) -> 205`);
  }

  // Unit search
  const wb = await getFactionData(205);
  for (const q of ['leigong', 'LEI GONG', 'LÉI GŌNG', 'lei-gong', '雷公']) {
    const hits = await searchFactionUnits(wb, q);
    assert.ok(hits.length > 0 && /LÉI GŌNG/i.test(hits[0].unitName), `searchFactionUnits(${q}) -> LÉI GŌNG`);
  }
  const oss = await getFactionData(703);
  for (const q of ['proxymk1', 'PROXY Mk.1', 'proxy mk 1']) {
    const hits = await searchFactionUnits(oss, q);
    assert.ok(hits.length > 0 && /POST-HUMANS/i.test(hits[0].unitName), `searchFactionUnits(${q}) -> POST-HUMANS`);
  }

  // Rules & ITS18 search
  for (const q of ['doublebind', 'DOUBLE BIND', 'Double-Bind']) {
    const res = await searchRulesAndMissions(q, 5);
    assert.ok(res.missions.some((m) => m.name === 'Double Bind'), `searchRules(${q}) -> Double Bind`);
  }
  const up = await searchRulesAndMissions('uplinkcenter', 5);
  assert.ok(up.missions.some((m) => m.name === 'Uplink Center'));

  // Official N5.3 rules & ITS18 count locks
  const rules = await getRules();
  const disc = rules.entries.find((e) => e.id === 'discover');
  assert.ok(disc.summary.includes('24"-32" (0)') && disc.summary.includes('自带 Mimetism (-3)'));
  const its = await getIts18();
  assert.equal(its.missions.length, 20);
  assert.ok(its.missions.some((m) => m.name === 'Uplink Center'));
});

test('P0/P1 regression locks: G:Jumper, Inspiring Leadership, Strategos, Seed-Soldiers S2, Speculo IMP, Non-Camo Decoy, HTTP 502 & SSE error', async () => {
  // 1. OSS Posthumans G:Jumper per-group AVA + single Regular Order + non-Camo Kinnara Decoy excluded from camo
  const oss = await getFactionData(703);
  const ossList = await parseArmyListInput(`Operations Subsection of the SSS
300 PTS
GROUP 1
PROXY Mk.1 Engineer, Combi Rifle, Nanopulser, D-Charges
PROXY Mk.4 Heavy Rocket Launcher, Submachine Gun, Nanopulser`);
  const ossBudget = computeBudgetSnapshot(ossList, [], oss);
  assert.equal(ossBudget.visibleOrderGeneratingCount, 1, 'G:Jumper Proxy Mk.1 + Mk.4 share 1 Regular Order');
  assert.equal(ossBudget.visibleRegularCount, 1);
  assert.equal(ossBudget.itsSlotsRemaining, 14, 'G:Jumper Proxy Mk.1 + Mk.4 consume only 1 ITS slot');
  const ossTac = buildFactionTacticalIndex(oss, ossList);
  assert.ok(
    ossTac.camoAndInfil.some((u) => /POST-HUMANS/i.test(u.unitName)),
    'Visible Proxy Mk.1 + Mk.4 must NOT erase hidden Camo+Infil Proxy Mk.2!'
  );
  const ossCamo = solveMarkerQuery({
    enemyFactionData: oss,
    zone: 'mid_own',
    markerType: 'camo',
    silhouette: 2,
    clusterCount: 2,
    respectBudget: false,
  });
  const decoyExtra = ossCamo.extraPossibilities.find((e) => e.id === 'decoy');
  assert.ok(
    !decoyExtra || !decoyExtra.units.some((u) => /KINNARA/i.test(u.unitName)),
    'Non-Camo Decoy Kinnara must never leak into Camo marker diagnosis'
  );

  // 2. Kosmoflot William Wallace Inspiring Leadership lock + zero false HoloMask alert
  const kosmo = await getFactionData(306);
  const kosmoList = await parseArmyListInput(`Kosmoflot
300 PTS
GROUP 1
WILLIAM WALLACE T2 Rifle, Smoke Grenades
VARANGIAN Submachine Gun, Chain Rifle, Smoke Grenades`);
  const kosmoObs = { total: 2, irregular: 0, ltOrders: 1 };
  const kosmoLt = analyzeLieutenants(kosmoList, kosmo, [], { simulateCourtesy: true, observedOrders: kosmoObs });
  assert.ok(/WALLACE/i.test(kosmoLt.visibleCandidates[0]?.unitName), 'Inspiring Leadership locks Wallace #1');
  assert.ok(
    !kosmoLt.budget.specialOrderInsights.some((i) => /HoloMask/i.test(i.title + i.detail)),
    'Zero-Holomask faction Kosmoflot must not emit HoloMask alert'
  );

  // 3. Shasvastii Seed-Soldiers (Transmutation Hatching) matches S2 Camo & Speculo Killer IMP zone tag
  const shas = await getFactionData(603);
  const shasFd8 = solveMarkerQuery({
    enemyFactionData: shas,
    zone: 'fd8',
    markerType: 'camo',
    silhouette: 2,
    clusterCount: 1,
    respectBudget: false,
  });
  assert.ok(
    shasFd8.directCandidates.some((u) => /SEED-SOLDIERS/i.test(u.unitName)),
    'Seed-Soldiers (S0 unhatched, Hatching S2 Camo Marker) must appear in S2 query'
  );
  const shasTac = buildFactionTacticalIndex(shas);
  const speculoMl = shasTac.minelayers.find((u) => /SPECULO/i.test(u.unitName));
  assert.ok(speculoMl && speculoMl.tags.some((t) => /IMP/.test(t)), 'Speculo Minelayer must NOT say DZ-only');

  // 4. parseChineseCount & inferLocalIntent edge cases
  assert.equal(parseChineseCount('前8 S7 迷彩标'), 1);
  assert.equal(parseChineseCount('12-16 迷彩标'), 1);
  assert.equal(parseChineseCount('中线俩假标'), 2);
  assert.equal(parseChineseCount('四个s2迷彩标'), 4);
  assert.equal(inferLocalIntent('部署区外4-8寸有俩迷彩').args.zone, 'fd8');
  assert.equal(inferLocalIntent('撤回刚才记的雷公').args.mode, 'remove');
  const upd = inferLocalIntent('刚才那个虎兵确认是吐火');
  assert.equal(upd.tool, 'record_enemy_reveal');
  assert.equal(upd.args.mode, 'update_existing');
  assert.equal(upd.args.unitQuery, '虎兵');
  assert.equal(upd.args.loadoutHint, '吐火');

  // 5. set_enemy_table_orders({ g1: 10 }) on 2-group list must NOT force total = 10
  const wbParsed = await parseArmyListInput(BLIND_BOX_CASES[0].courtesyText);
  const st = createInitialMatchState();
  st.enemyList = wbParsed;
  const ordRes = await executeHarnessTool('set_enemy_table_orders', { g1: 10 }, { matchState: st });
  assert.equal(ordRes.recordedOrders.g1, 10);
  assert.equal(ordRes.recordedOrders.total, null);

  // 6. SSE mid-stream error throws + empty reasoning_content preserved for reasoner tool_calls
  const enc = new TextEncoder();
  const errStream = new ReadableStream({
    start(ctrl) {
      ctrl.enqueue(enc.encode('data: {"error":{"message":"overloaded"}}\n\n'));
      ctrl.close();
    },
  });
  await assert.rejects(() => consumeDeepSeekSseStream(errStream), /overloaded/);

  const toolStream = new ReadableStream({
    start(ctrl) {
      ctrl.enqueue(
        enc.encode(
          'data: {"choices":[{"delta":{"reasoning_content":"","tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"get_match_overview","arguments":"{}"}}]}}]}\n\n'
        )
      );
      ctrl.enqueue(enc.encode('data: [DONE]\n\n'));
      ctrl.close();
    },
  });
  const parsedSse = await consumeDeepSeekSseStream(toolStream, { preserveEmptyReasoning: true });
  assert.equal(parsedSse.message.reasoning_content, '');
  assert.equal(parsedSse.message.tool_calls.length, 1);

  // 7. callDeepSeekChat HTTP 502 HTML non-JSON error reads body once without TypeError
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response('<html><body>502 Bad Gateway</body></html>', {
      status: 502,
      statusText: 'Bad Gateway',
      headers: { 'content-type': 'text/html' },
    });
  try {
    await assert.rejects(
      () => callDeepSeekChat({ apiKey: 'test-key', messages: [{ role: 'user', content: 'hi' }] }),
      /502.*Bad Gateway/
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Enemy/My XML isolation, Multi-Turn Minelayer-only whitelist, and Open-Ended Reasoner anti-runaway guard', async () => {
  // 1. Open-ended query classifier
  assert.equal(isOpenEndedOverviewQuery('为我分析下这个军表'), true);
  assert.equal(isOpenEndedOverviewQuery('帮我综合反推整套暗表'), true);
  assert.equal(isOpenEndedOverviewQuery('对手这表怎么看'), true);
  assert.equal(isOpenEndedOverviewQuery('前8有两个迷彩标是啥'), false);
  assert.equal(isOpenEndedOverviewQuery('翻出来个鬼狼带雷'), false);
  assert.equal(isOpenEndedOverviewQuery('分析一下我方军表弱点'), false);

  // 2. Strict Enemy vs My List isolation & Closed Minelayer Whitelist in <LIVE_STATE_ANCHOR>
  const enemyParsed = await parseArmyListInput(BLIND_BOX_CASES[4].courtesyText); // TAK
  const myParsed = await parseArmyListInput(BLIND_BOX_CASES[5].courtesyText); // O-12
  const st = createInitialMatchState();
  st.enemyList = enemyParsed;
  st.myList = myParsed;
  st.enemyObservedOrders = BLIND_BOX_CASES[4].observedOrders;

  const payload = await buildMatchContextPayload(st, { isOverview: true });
  assert.ok(payload.systemContent.includes('<ENEMY_COURTESY_LIST side="ENEMY_OPPONENT" faction="Tartary Army Corps"'));
  assert.ok(payload.systemContent.includes('<MY_ROSTER side="PLAYER_SELF_DO_NOT_MIX_INTO_ENEMY" faction="O-12"'));
  assert.ok(payload.systemContent.includes('开局埋雷唯一白名单 Minelayer'));
  assert.ok(payload.liveAnchorBlock.includes('敌方(默认分析对象)=【Tartary Army Corps】｜我方(仅反制参考，绝不可算进敌方)=【O-12】'));
  assert.ok(payload.liveAnchorBlock.includes('敌方开局埋雷唯一白名单（铁律）'));

  // 3. lookup_faction_unit explicitly distinguishes carry-mine vs Minelayer (Tankhunter Autocannon vs Tankhunter ML)
  const tak = await getFactionData(305);
  const thHits = await searchFactionUnits(tak, 'tankhunter');
  const th = thHits.find((u) => /TANKHUNTERS/i.test(u.unitName));
  assert.ok(th);
  const acOpt = th.options.find((o) => o.weapons.some((w) => /Autocannon/i.test(w)));
  const mlOpt = th.options.find((o) => o.isMinelayer);
  assert.equal(acOpt.canDeployMineAtStart, false, 'Tankhunter Autocannon carries AP Mine but CANNOT deploy mine at start!');
  assert.ok(acOpt.mineDeployNote && acOpt.mineDeployNote.includes('不可开局埋雷'));
  assert.equal(mlOpt.canDeployMineAtStart, true);

  // 4. Open-ended overview on deepseek-flash (high -> auto-scoped low on broad overview, full high on specific query):
  //    verifies official `deepseek-flash` + `thinking: { type: 'enabled' }` + `reasoning_effort`,
  //    legacy migration (`deepseek-reasoner` -> `deepseek-flash`), generous max_tokens, and <LIVE_STATE_ANCHOR>!
  const capturedBodies = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const parsedBody = JSON.parse(init.body);
    capturedBodies.push(parsedBody);
    const enc = new TextEncoder();
    const sse = new ReadableStream({
      start(ctrl) {
        ctrl.enqueue(enc.encode('data: {"choices":[{"delta":{"reasoning_content":"快速梳理核心骨架"}}]}\n\n'));
        ctrl.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"### 敌方暗表分析（Tartary Army Corps）\\n🎯 一选结论"},"finish_reason":"stop"}]}\n\n'));
        ctrl.enqueue(enc.encode('data: [DONE]\n\n'));
        ctrl.close();
      },
    });
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const outOverview = await runHarnessTurn({
      userText: '为我分析下这个军表',
      history: [{ role: 'user', content: '之前聊过一轮' }, { role: 'assistant', content: '好的' }],
      settings: { apiKey: 'test-key', model: 'deepseek-flash', reasoningEffort: 'high', redTeamAudit: false },
      matchState: st,
    });
    assert.equal(outOverview.model, 'deepseek-flash');
    assert.equal(outOverview.reasoningEffort, 'high', 'Must honor user-selected high effort without silent downgrade');
    assert.equal(capturedBodies.length, 1);
    assert.equal(capturedBodies[0].model, 'deepseek-flash');
    assert.deepEqual(capturedBodies[0].thinking, { type: 'enabled' });
    assert.equal(capturedBodies[0].reasoning_effort, 'high');
    assert.equal(capturedBodies[0].temperature, undefined, 'Thinking mode must not send temperature');
    assert.equal(capturedBodies[0].max_tokens, 32768);
    assert.ok(Array.isArray(capturedBodies[0].tools) && capturedBodies[0].tools.length > 0, 'Tools stay available on demand');
    const lastUserMsg = capturedBodies[0].messages[capturedBodies[0].messages.length - 1].content;
    assert.ok(lastUserMsg.includes('<LIVE_STATE_ANCHOR>'), 'Multi-turn / overview injects Turn-Local Live State Anchor');
    assert.ok(lastUserMsg.includes('避免对全分队做无意义穷举凑分'));

    // Legacy deepseek-reasoner auto-migrates to deepseek-flash + high; deepseek-chat auto-migrates to deepseek-flash + low
    const outLow = await runHarnessTurn({
      userText: '前8有6个迷彩标是啥组合？',
      history: [],
      settings: { apiKey: 'test-key', model: 'deepseek-chat', redTeamAudit: false },
      matchState: st,
    });
    assert.equal(outLow.model, 'deepseek-flash');
    assert.equal(outLow.reasoningEffort, 'low');
    assert.equal(capturedBodies[1].model, 'deepseek-flash');
    assert.equal(capturedBodies[1].reasoning_effort, 'low');
    assert.equal(capturedBodies[1].max_tokens, 16384);
    assert.ok(Array.isArray(capturedBodies[1].tools) && capturedBodies[1].tools.length > 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});
