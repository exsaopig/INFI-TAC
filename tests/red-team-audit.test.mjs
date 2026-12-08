import test from 'node:test';
import assert from 'node:assert/strict';
import { getFactionData } from '../src/data/db.js';
import { parseArmyListInput } from '../src/parsers/list-parser.js';
import { computeBudgetSnapshot } from '../src/engine/match-state.js';
import { analyzeLieutenants } from '../src/engine/lt-analyzer.js';
import { solveMarkerQuery } from '../src/engine/marker-solver.js';
import { searchFactionUnits, executeHarnessTool } from '../src/harness/tools.js';
import { inferLocalIntent, runHarnessTurn } from '../src/harness/orchestrator.js';
import { auditDraftDeterministically, buildMentionedUnitFactSheet } from '../src/harness/red-team-auditor.js';

const ALEPH_COURTESY = `ALEPH
300 PTS
GROUP 1
DANAVAS Combi Rifle, Pitcher, Breaker Pistol, Hacking Device Plus
APSARA Submachine Gun, Zapper, Pistol, Killer Hacking Device, Deployable Repeater, RemDriver
LAMEDH Flash Pulse
GROUP 2
PENTHESILEA AP Submachine Gun, Zapper, Smoke Grenade Launcher, Monofilament CC Weapon
LAMEDH Flash Pulse`;

test('P0-1: Single-hand quick filter finds Madtraps/CrazyKoalas/Perimeter at S1 & never labels them -3 Mines', async () => {
  const f701 = await getFactionData(701);
  const f1001 = await getFactionData(1001);

  // ALEPH fd8 perimeter S1 -> finds Yaksha Tacbots (Madtraps)
  const alephPerim = solveMarkerQuery({
    enemyFactionData: f701,
    zone: 'fd8',
    markerType: 'perimeter',
    silhouette: 1,
    respectBudget: false,
  });
  assert.ok(
    alephPerim.directCandidates.some((u) => /Yaksha/i.test(u.unitName)),
    'perimeter + S1 in fd8 must find Yaksha Tacbots (Madtraps)'
  );
  assert.ok(
    alephPerim.extraPossibilities.some((e) => e.id === 'perimeter_deployables'),
    'perimeter query must surface perimeter_deployables extra possibility'
  );

  // O-12 mid_own perimeter S1 -> finds open non-Camo Gangbusters (Madtraps)
  const o12Perim = solveMarkerQuery({
    enemyFactionData: f1001,
    zone: 'mid_own',
    markerType: 'perimeter',
    silhouette: 1,
    respectBudget: false,
  });
  assert.ok(
    o12Perim.directCandidates.some((u) => /GANGBUSTERS/i.test(u.unitName)),
    'perimeter + S1 in mid_own must find open Gangbusters (Madtraps)'
  );

  // Offline chat intent: "前8有madtrap" -> markerType='perimeter'
  const intent = inferLocalIntent('前8有madtrap');
  assert.equal(intent.tool, 'solve_marker_or_zone');
  assert.equal(intent.args.zone, 'fd8');
  assert.equal(intent.args.markerType, 'perimeter');

  // Camo query must NEVER label Yaksha Madtraps as "[迷彩雷·固定-3]"
  const alephAny = solveMarkerQuery({
    enemyFactionData: f701,
    zone: 'fd8',
    markerType: 'any',
    silhouette: 2,
    respectBudget: false,
  });
  const mlExtra = alephAny.extraPossibilities.find((e) => e.id === 'minelayer');
  assert.ok(
    !mlExtra?.items?.some((it) => /Yaksha/i.test(it)),
    'Yaksha (Madtraps) must NOT be listed as a -3 Camo Mine in minelayer bucket!'
  );
});

test('P0-2: camo0/无拟态 preserves Decoys, mixed-mimetism clusters (Sunduqbut/Dasyu), non-Camo Decoy Minelayers (Kinnara/Tyrok), and strict search', async () => {
  const f701 = await getFactionData(701);
  const f402 = await getFactionData(402);
  const f1001 = await getFactionData(1001);
  const f602 = await getFactionData(602);

  // 1) "camo0" / "迷彩0" chat intent parses mimetism = 0
  const intentCamo0 = inferLocalIntent('家里两个camo0');
  assert.equal(intentCamo0.args.zone, 'dz');
  assert.equal(intentCamo0.args.mimetism, 0);
  assert.equal(intentCamo0.args.clusterCount, 2);

  // 2) Strict "无拟态" search in ALEPH returns ONLY Agêma (not Dasyu Mim-6 or Dart Mim-3!), and 0 in O-12
  const alephMim0Search = await searchFactionUnits(f701, '无拟态');
  assert.ok(alephMim0Search.some((u) => /AGÊMA/i.test(u.unitName)));
  assert.ok(!alephMim0Search.some((u) => /DASYU|DART|NAGA|THYREOS/i.test(u.unitName)), '无拟态 must NEVER return Mim-3/Mim-6 units!');
  const o12Mim0Search = await searchFactionUnits(f1001, '无拟态');
  assert.equal(o12Mim0Search.length, 0, 'O-12 has zero Mim-0 stealth/camo/decoy units');

  // 3) Dedicated markerType='decoy' finds BOTH Camo Decoys (Agêma, Dart) and non-Camo Decoys (Kinnara, Samsa, Knauf)
  const alephDecoy = solveMarkerQuery({
    enemyFactionData: f701,
    zone: 'dz',
    markerType: 'decoy',
    silhouette: 2,
    respectBudget: false,
  });
  assert.ok(alephDecoy.directCandidates.some((u) => /AGÊMA/i.test(u.unitName)));
  assert.ok(alephDecoy.directCandidates.some((u) => /KINNARA/i.test(u.unitName)));

  // 4) Mixed-mimetism cluster: Haqq Sunduqbut (Mim 0 body+decoy + Viral Mine -3 = 3 markers) MUST survive mim=0 cluster=3!
  const hbCluster3 = solveMarkerQuery({
    enemyFactionData: f402,
    zone: 'fd8',
    markerType: 'camo',
    silhouette: 2,
    mimetism: 0,
    clusterCount: 3,
    respectBudget: false,
  });
  assert.ok(
    hbCluster3.multiMarkerCombos.some((c) => /SUNDUQBUT/i.test(c.headline) && c.totalBodies === 1 && c.totalDecoys === 1 && c.totalMines === 1),
    'Sunduqbut (1 body + 1 decoy + 1 mine) must appear on mim=0 cluster=3'
  );

  // 5) Non-Camo Decoy Minelayers (ALEPH Kinnara, Morat Tyrok) MUST survive when enemy Courtesy List is imported!
  const parsedAleph = await parseArmyListInput(ALEPH_COURTESY);
  const kinnaraCheck = solveMarkerQuery({
    enemyFactionData: f701,
    enemyList: parsedAleph,
    zone: 'mid_own',
    markerType: 'camo',
    silhouette: 2,
    mimetism: -3,
    clusterCount: 1,
  });
  const mlMid = kinnaraCheck.extraPossibilities.find((e) => e.id === 'minelayer');
  assert.ok(
    mlMid?.units?.some((u) => /KINNARA/i.test(u.unitName)),
    'Non-Camo Decoy Minelayer Kinnara must NOT be dropped when Courtesy List is imported!'
  );

  const tyrokCheck = solveMarkerQuery({
    enemyFactionData: f602,
    enemyList: await parseArmyListInput('Morat Aggression Force\n300 PTS\nGROUP 1\nMORAT VANGUARD Combi Rifle'),
    zone: 'fd8',
    markerType: 'camo',
    silhouette: 2,
    mimetism: -3,
    clusterCount: 1,
  });
  const mlMorat = tyrokCheck.extraPossibilities.find((e) => e.id === 'minelayer');
  assert.ok(mlMorat?.units?.some((u) => /Tyrok/i.test(u.unitName)), 'Morat Tyrok Decoy Minelayer must NOT be dropped!');

  // 6) Minelayer(2) optional 1-mine combo: Dasyu ML(2) can explain 2-marker cluster (1 body + 1 Viral Mine)
  const dasyu2 = solveMarkerQuery({
    enemyFactionData: f701,
    zone: 'mid_own',
    markerType: 'camo',
    silhouette: 2,
    mimetism: -6,
    clusterCount: 2,
    respectBudget: false,
  });
  assert.ok(
    dasyu2.multiMarkerCombos.some((c) => /DASYUS/i.test(c.headline) && c.totalBodies === 1 && c.totalMines === 1),
    'Dasyu Minelayer(2) must support optional 1-mine combo on cluster=2 even with mim=-6!'
  );
});

test('P0-3 / P0-4 / P0-6: Per-option tags on Agêma (Missile Decoy vs Sniper HD), Locked-Lt SWC tightening (Apsara 0 SWC), and Lt double-SWC fix', async () => {
  const parsedAleph = await parseArmyListInput(ALEPH_COURTESY);
  const f701 = await getFactionData(701);
  const obs = { total: 11, g1: 6, g2: 5, ltOrders: 1, impetuous: 1 };

  // 1) Locked-Lt budget tightening: Apsara is 100% sole legal Lt in Vanilla ALEPH -> locks to 20pt / 0 SWC!
  //    Visible SWC = Danavas(0.5) + Apsara Lt(0) = 0.5 -> remainingSwcMin === remainingSwcMax === 5.5!
  const budget = computeBudgetSnapshot(parsedAleph, [], f701, obs);
  assert.ok(budget.lockedLtUnit && /APSARA/i.test(budget.lockedLtUnit.unitName), 'Apsara must be auto-locked as sole Lt');
  assert.equal(budget.visibleSwcMin, 0.5, 'Locked Apsara Lt must not charge non-Lt 1.0 SWC');
  assert.equal(budget.visibleSwcMax, 0.5, 'Locked Apsara Lt must tighten max visible SWC to 0.5');
  assert.equal(budget.remainingSwcMin, 5.5, 'Recovering 1.0 SWC leaves 5.5 SWC (enough for Agêma 1.5 + Yaksha 0.5 + Naga 0.5 + 2x Dasyu Sniper 3.0!)');

  // 2) solve_marker_or_zone loadouts show per-option tags (HD on MULTI Sniper vs Camo+Decoy on Missile Launcher!)
  const matchState = { enemyList: parsedAleph, enemyRevealed: [], enemyObservedOrders: obs, myList: null };
  const dzAny = await executeHarnessTool(
    'solve_marker_or_zone',
    { zone: 'dz', markerType: 'any', silhouette: 2, mimetism: 0, clusterCount: 2 },
    { matchState }
  );
  const agema = dzAny.directCandidates.find((u) => /AGÊMA/i.test(u.unitName));
  assert.ok(agema && agema.loadouts.length === 2);
  const sniperLine = agema.loadouts.find((l) => /MULTI Sniper/i.test(l));
  const missileLine = agema.loadouts.find((l) => /Missile Launcher/i.test(l));
  assert.ok(sniperLine && /HD/.test(sniperLine) && !/Decoy/i.test(sniperLine), 'Sniper loadout must show [HD] and NO Decoy');
  assert.ok(missileLine && /Decoy\(1\)/.test(missileLine) && !/\bHD\b/.test(missileLine), 'Missile loadout must show [Camo(1Use), Decoy(1)] and NO HD');

  // 3) P0-4: TAK Veteran Kazak AP HMG Lt (1.0 SWC vs 1.5 SWC normal) on 0 remaining SWC must NOT be double-charged!
  const takTight = await parseArmyListInput(`Tartary Army Corps
300 PTS
GROUP 1
VETERAN KAZAK AP Heavy Machine Gun
VETERAN KAZAK AP Heavy Machine Gun
RATNIK AP Heavy Machine Gun
SPETSNAZ Heavy Machine Gun`);
  const f305 = await getFactionData(305);
  const ltTak = analyzeLieutenants(takTight, f305, [], { simulateCourtesy: true });
  const vetCand = ltTak.visibleCandidates.find((c) => /VETERAN KAZAK/i.test(c.unitName));
  assert.ok(vetCand, 'Veteran Kazak must be a Lt candidate');
  assert.ok(vetCand.ltOptions.some((o) => o.fitsRemainingSwc), 'Veteran Kazak Lt must NOT be double-charged its own SWC!');
  assert.notEqual(vetCand.tier, 'low');

  // 4) P1-5: Tankhunter Autocannon MUST have hasOpenWeaponsInSource=true & be eliminated as Lt!
  const takAuto = await parseArmyListInput(`Tartary Army Corps
300 PTS
GROUP 1
TANKHUNTER Autocannon
LINE KAZAK Rifle`);
  const thEntry = takAuto.entries.find((e) => /TANKHUNTER/i.test(e.unitName));
  assert.equal(thEntry.hasOpenWeaponsInSource, true, 'Autocannon must set hasOpenWeaponsInSource=true');
  const ltAuto = analyzeLieutenants(takAuto, f305, [], { simulateCourtesy: true });
  assert.ok(
    ltAuto.eliminatedByWeapon.some((e) => /TANKHUNTER/i.test(e.unitName)),
    'Autocannon Tankhunter must be eliminated as Lt'
  );
});

test('Built-in Harness Red-Team Auditor: Layer 1 catches AVA=1, Sniper-Decoy conflation, Dasyu BSG+Mine, 3" Decoy myth, dark normal troops; Layer 2 intercepts & revises live', async () => {
  const parsedAleph = await parseArmyListInput(ALEPH_COURTESY);
  const f701 = await getFactionData(701);
  const obs = { total: 11, g1: 6, g2: 5, ltOrders: 1, impetuous: 1 };
  const budget = computeBudgetSnapshot(parsedAleph, [], f701, obs);
  const matchState = { enemyList: parsedAleph, enemyRevealed: [], enemyObservedOrders: obs, myList: null };

  const buggyDraft = `敌方暗表分析（Aleph）
家里两个 0 拟态标可能是 AGÊMA 导弹或者 MULTI Sniper（都带 Decoy 诱饵）。
桌下还藏着第二只 Agêma HD（27/1.5）和 2 个普通部署的常规兵（不产生迷彩标记，但会产令）。
前文确定场上 0 颗开局地雷，但 DASYUS [Boarding Shotgun / Pulzar] 30/0.5 可能已经在渗透区扔了 2 颗 Viral Mine。
判断技巧：贴在一起 = Decoy，离 3 寸以上 = 是地雷；而且要问对面有没有亮过天上 Kyra Sharma 的 TA 令。
次选可能还有孤立的 Proxy Mk.2 蹲点。`;

  const det = auditDraftDeterministically({
    draftText: buggyDraft,
    userText: '家里两个camo0',
    enemyFactionData: f701,
    matchState,
    budget,
  });

  assert.ok(det.hardErrors.some((e) => /AVA 超限.*AGÊMA/i.test(e)), 'Must catch AVA=1 second Agêma');
  assert.ok(det.hardErrors.some((e) => /档位技能缝合.*AGÊMA.*Decoy/i.test(e)), 'Must catch Agêma Sniper+Decoy conflation');
  assert.ok(det.hardErrors.some((e) => /档位缝合.*DASYUS.*boarding shotgun/i.test(e)), 'Must catch Dasyu BSG+Minelayer conflation');
  assert.ok(det.hardErrors.some((e) => /普通部署常规兵/.test(e)), 'Must catch dark normal troopers hallucination');
  assert.ok(det.hardErrors.some((e) => /Proxy Mk\.2/.test(e)), 'Must catch illegal lone Proxy Mk.2');
  assert.ok(det.hardErrors.some((e) => /8" ZoC/.test(e)), 'Must catch 3-inch Decoy myth');
  assert.ok(det.hardErrors.some((e) => /Combat Jump.*Tactical Awareness/.test(e)), 'Must catch off-table Kyra TA myth');
  assert.ok(det.hardErrors.some((e) => /前后自相矛盾/.test(e)), 'Must catch 0-mines vs dropped-2-mines contradiction');

  // Fact sheet includes per-option split warning for AGÊMA
  const fsRes = buildMentionedUnitFactSheet(buggyDraft, f701, matchState, budget);
  assert.ok(/AGÊMA.*仅部分档位带Decoy/.test(fsRes.factSheetText));
  assert.ok(/MULTI Sniper Rifle.*HD/.test(fsRes.factSheetText));
  assert.ok(/Missile Launcher.*Decoy\(1\)/.test(fsRes.factSheetText));

  // End-to-end Layer-2 Red-Team interception inside runHarnessTurn (mocked fetch)
  let callNum = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    callNum++;
    const body = JSON.parse(init.body);
    if (callNum === 1) {
      // Primary agent returns buggy draft via SSE
      const enc = new TextEncoder();
      const sse = new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: buggyDraft }, finish_reason: 'stop' }] })}\n\n`));
          ctrl.enqueue(enc.encode('data: [DONE]\n\n'));
          ctrl.close();
        },
      });
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    // Call #2 MUST be the Red-Team Critic call containing our deterministic hard alerts + fact sheet!
    const rtUser = body.messages[1].content;
    assert.ok(rtUser.includes('AVA 超限'), 'Red-Team prompt must receive Layer-1 deterministic alerts');
    assert.ok(rtUser.includes('官库逐档真值表'), 'Red-Team prompt must receive per-option fact sheet');
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              role: 'assistant',
              content: JSON.stringify({
                passed: false,
                issues: ['修正 Agêma 仅导弹档带 Decoy 且 AVA=1', '修正 Dasyu 档位与 8" Decoy 规则'],
                revisedAnswer: '🎯 一选：家里 2 个 0 拟态标锁死唯一一只 AGÊMA Marksmen（Missile Launcher +1SD, 27pt/1.5swc, Camo 1Use + Decoy 1）；剩余预算排查桌下 HD Dasyu（AVA 2）与天上空降单位。',
              }),
            },
            finish_reason: 'stop',
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };
  try {
    const out = await runHarnessTurn({
      userText: '家里两个camo0是什么？',
      history: [],
      settings: { apiKey: 'test-key', model: 'deepseek-flash', reasoningEffort: 'low', redTeamAudit: true },
      matchState,
    });
    assert.equal(callNum, 2, 'Primary call + built-in Red-Team Critic call must both execute');
    assert.ok(out.redTeamAudit && out.redTeamAudit.applied && !out.redTeamAudit.passed);
    assert.ok(out.redTeamAudit.fixedCount >= 2);
    assert.ok(out.answer.includes('唯一一只 AGÊMA Marksmen（Missile Launcher'), 'Final answer must be replaced with Red-Team revised answer');
    assert.ok(!out.answer.includes('第二只 Agêma'), 'Buggy draft must not leak into final answer');
    assert.ok(out.toolTrace.some((t) => t.name === 'red_team_audit' && t.fixedCount >= 2));
  } finally {
    globalThis.fetch = origFetch;
  }
});
