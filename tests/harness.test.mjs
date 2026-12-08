import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialMatchState } from '../src/engine/match-state.js';
import { parseArmyListInput } from '../src/parsers/list-parser.js';
import { executeHarnessTool } from '../src/harness/tools.js';
import { runHarnessTurn } from '../src/harness/orchestrator.js';
import { consumeDeepSeekSseStream } from '../src/harness/deepseek-client.js';

test('Harness tools execute end-to-end including live reveal mutation & ITS18 rules search', async () => {
  const matchState = createInitialMatchState();
  matchState.missionName = 'Double Bind';
  matchState.enemyList = await parseArmyListInput(`O-12\n300 PTS\nG1: Epsilon, Nimrod, Raveneye\nG2: Gangbuster, Warcor`);

  let mutated = 0;
  const ctx = { matchState, onStateMutated: () => { mutated++; } };

  const overview = await executeHarnessTool('get_match_overview', {}, ctx);
  assert.equal(overview.mission, 'Double Bind');
  assert.equal(overview.enemyList.faction, 'O-12');

  const rulesRes = await executeHarnessTool('search_n5_rules_and_its18', { query: 'Double Bind' }, ctx);
  assert.ok(rulesRes.missions.some((m) => m.name === 'Double Bind'));

  const revRes = await executeHarnessTool('record_enemy_reveal', { unitQuery: 'Moonraker Minelayer', note: '中场翻出' }, ctx);
  assert.ok(!revRes.error, `Reveal failed: ${revRes.error}`);
  assert.equal(mutated, 1);
  assert.equal(matchState.enemyRevealed.length, 1);
  assert.equal(matchState.enemyRevealed[0].pts, 15);
});

test('Offline deterministic Harness answers Chinese table questions with zero API key', async () => {
  const matchState = createInitialMatchState();
  matchState.enemyList = await parseArmyListInput(`O-12\n300 PTS\nG1: Epsilon, Nimrod, Raveneye`);

  const res = await runHarnessTurn({
    userText: '中线前布+8里有两个贴在一起的S2迷彩是什么？',
    matchState,
    offlineOnly: true,
  });

  assert.equal(res.mode, 'local_deterministic');
  assert.equal(res.toolTrace[0].name, 'solve_marker_or_zone');
  assert.ok(res.answer.includes('MOONRAKERS'), 'Answer must include Moonrakers');
  assert.ok(res.answer.includes('额外可能性'), 'Answer must include extra possibilities section');
});

test('Colloquial Chinese query "12-16有四个迷彩标" routes to fd4 + clusterCount=4 and outputs 2x Moonraker + 2 mines', async () => {
  const matchState = createInitialMatchState();
  matchState.enemyList = await parseArmyListInput(`O-12\n300 PTS\nG1: Epsilon, Nimrod, Raveneye, Sirius, Roadbot, Ment Agent, Varangian\nG2: Gangbuster, Cyberghost, Warcor`);

  const res = await runHarnessTurn({
    userText: '12-16有四个迷彩标，是啥东西',
    matchState,
    offlineOnly: true,
  });

  assert.equal(res.toolTrace[0].name, 'solve_marker_or_zone');
  assert.equal(res.toolTrace[0].args.zone, 'fd4');
  assert.equal(res.toolTrace[0].args.clusterCount, 4);
  assert.ok(res.answer.includes('2× MOONRAKERS'), `Expected 2x Moonrakers combo in answer:\n${res.answer}`);
  assert.ok(res.answer.includes('2 本体 + 2 颗地雷 = 4 标'));
});

test('Bilingual unit/trick search finds Minelayer and Decoy units cleanly across factions', async () => {
  const matchState = createInitialMatchState();
  matchState.enemyList = await parseArmyListInput(`O-12\n300 PTS\nG1: Epsilon`);
  const ctx = { matchState, onStateMutated: () => {} };

  const mlRes = await executeHarnessTool('lookup_faction_unit', { query: '布雷' }, ctx);
  assert.ok(mlRes.units.some((u) => u.unitName.includes('MOONRAKERS')), 'Chinese search "布雷" must find Moonrakers');

  const decoyShas = await executeHarnessTool('lookup_faction_unit', { query: '诱饵', factionQuery: 'Shasvastii' }, ctx);
  assert.ok(decoyShas.matchCount >= 1, 'Chinese search "诱饵" on Shasvastii must find Decoy units');
});

test('White Banner Tactical Index surfaces hidden threats (Hundun, Guilang, Tiger Soldier) within remaining budget', async () => {
  const matchState = createInitialMatchState();
  matchState.enemyList = await parseArmyListInput(`白旗军\n300 PTS\nGROUP 1\nREGULAR 6 · IRREGULAR 2\nQIANG GAO Heavy Machine Gun\nBIXIE MULTI Rifle\nDOKKAEBI Mk12\nLIANG KAI\n2x SHAOLIN\nGROUP 2\nREGULAR 3 · IRREGULAR 1\nSILVER SNAKE K1 Sniper Rifle\nBEASTHUNTER Heavy Flamethrower\nCHAIYI Flash Pulse`);
  assert.equal(matchState.enemyList.factionId, 205);

  const ctx = { matchState, onStateMutated: () => {} };
  const idx = await executeHarnessTool('get_faction_tactical_index', {}, ctx);
  assert.equal(idx.factionName, 'White Banner');
  assert.equal(idx.budget.orderGapTotal, 3, 'G1 gap 2 + G2 gap 1 = 3 hidden models');
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  assert.ok(idx.hiddenDeployment.some((u) => norm(u.unitName).includes('HUNDUN') || norm(u.unitName).includes('LONG YA')), 'Should surface White Banner HD threats');
  assert.ok(idx.camoAndInfil.some((u) => norm(u.unitName).includes('GUILANG')), 'Should surface Guilang');
  assert.ok(idx.airborne.some((u) => norm(u.unitName).includes('TIGER')), 'Should surface Tiger Soldiers');

  // Silver Snake (K1 Sniper Rifle) MUST be excluded from minelayers and explicitly recorded in excludedVisibleMinelayers!
  assert.ok(!idx.minelayers.some((u) => norm(u.unitName).includes('SILVER SNAKE')), 'Silver Snake K1 Sniper must be excluded from minelayers');
  assert.ok(idx.excludedVisibleMinelayers.some((s) => norm(s).includes('SILVER SNAKE')), 'Silver Snake must be logged in excludedVisibleMinelayers');

  // Player-observed table orders tool updates live matchState & order accounting cleanly!
  const ordRes = await executeHarnessTool('set_enemy_table_orders', { total: 13 }, ctx);
  assert.equal(matchState.enemyObservedOrders.total, 13);
  assert.equal(ordRes.updatedOrderAccounting.observedTotalOrders, 13);
  assert.equal(ordRes.updatedOrderAccounting.orderGapTotal, 4, '13 observed orders - 9 visible troopers = 4 gap');
  assert.equal(ordRes.updatedOrderAccounting.itsSlotsRemaining, 6, '15 ITS cap - 9 visible troopers = 6 remaining slots');

  // Contrast check: O-12 visible weapon-compatible Raveneye (AVA 1 already on table) MUST still remain in minelayers!
  const o12State = createInitialMatchState();
  o12State.enemyList = await parseArmyListInput(`O-12\n300 PTS\nGROUP 1\nRAVENEYE Submachine Gun, E/Marat, Flash Pulse`);
  const o12Idx = await executeHarnessTool('get_faction_tactical_index', {}, { matchState: o12State, onStateMutated: () => {} });
  assert.ok(
    o12Idx.minelayers.some((u) => norm(u.unitName).includes('RAVENEYE')),
    'Visible weapon-compatible Raveneye (AVA 1) must still stay in minelayers with 0pt free mine tag'
  );
});

test('Verbal & fuzzy reveal registration: Chinese Lei Gong search, fuzzy PTS/SWC range, off-table order math, in-place refinement & undo', async () => {
  const matchState = createInitialMatchState();
  matchState.enemyList = await parseArmyListInput(`白旗军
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
CHAIYI Flash Pulse`);
  const ctx = { matchState, onStateMutated: () => {} };
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

  // Set 13 observed table orders -> 9 visible -> 4 on-table order gap, 6 ITS slots remaining
  await executeHarnessTool('set_enemy_table_orders', { total: 13 }, ctx);

  // 1) Chinese "雷公" and spaceless "leigong" both find LÉI GŌNG
  const hitZh = await executeHarnessTool('lookup_faction_unit', { query: '雷公' }, ctx);
  assert.ok(hitZh.units.some((u) => norm(u.unitName).includes('LEI GONG')), 'Chinese "雷公" must find LÉI GŌNG');
  const hitNoSpace = await executeHarnessTool('lookup_faction_unit', { query: 'leigong' }, ctx);
  assert.ok(hitNoSpace.units.some((u) => norm(u.unitName).includes('LEI GONG')), 'Spaceless "leigong" must find LÉI GŌNG');

  // 2) Fuzzy verbal registration of Tiger Soldiers (no loadout known yet -> 20-29pt / 0-1.5swc, offTableAtStart=true)
  const tigerFuzzy = await executeHarnessTool('record_enemy_reveal', {
    unitQuery: '虎兵',
    status: 'suspected',
    note: '天上空降，武器未确认',
  }, ctx);
  assert.ok(!tigerFuzzy.error, tigerFuzzy.error);
  assert.equal(tigerFuzzy.recorded.isFuzzy, true);
  assert.equal(tigerFuzzy.recorded.ptsRange, '20-29');
  assert.equal(tigerFuzzy.recorded.swcRange, '0-1.5');
  assert.equal(tigerFuzzy.recorded.offTableAtStart, true);
  // Airborne did NOT generate a Turn-1 table order -> orderGapTotal stays 4, ITS slots drop 6 -> 5!
  assert.equal(tigerFuzzy.updatedBudget.orderGapTotal, 4, 'Off-table Airborne reveal must NOT shrink Turn-1 table order gap');
  assert.equal(tigerFuzzy.updatedBudget.itsSlotsRemaining, 5, 'Off-table Airborne reveal MUST consume 1 ITS slot');

  // 3) Refine fuzzy Tiger Soldier in-place to Spitfire (29pt / 1.5swc) without duplicating!
  const tigerExact = await executeHarnessTool('record_enemy_reveal', {
    unitQuery: '虎兵',
    loadoutHint: 'Spitfire',
    mode: 'update_existing',
  }, ctx);
  assert.equal(tigerExact.action, 'updated_existing');
  assert.equal(matchState.enemyRevealed.length, 1, 'In-place refine must not create duplicate');
  assert.equal(tigerExact.recorded.isFuzzy, false);
  assert.equal(tigerExact.recorded.ptsRange, '29');
  assert.equal(tigerExact.recorded.swcRange, '1.5');

  // 4) Lei Gong: auto narrows to Parachutist (32pt) AND reports full 29-34pt range; fuzzy_all registers wide 29-34pt range!
  const leiWide = await executeHarnessTool('record_enemy_reveal', {
    unitQuery: '雷公',
    mode: 'fuzzy_all',
    status: 'suspected',
  }, ctx);
  assert.equal(leiWide.recorded.isFuzzy, true);
  assert.equal(leiWide.recorded.ptsRange, '29-34');
  assert.equal(matchState.enemyRevealed.length, 2);

  // 5) Undo Lei Gong via chat
  const undoRes = await executeHarnessTool('record_enemy_reveal', {
    unitQuery: '雷公',
    mode: 'remove',
  }, ctx);
  assert.ok(undoRes.removed && norm(undoRes.removed.unitName).includes('LEI GONG'));
  assert.equal(matchState.enemyRevealed.length, 1);
});

test('DeepSeek SSE stream parser reassembles split reasoning, content, and parallel tool_calls cleanly', async () => {
  const sseLines = [
    'data: {"choices":[{"delta":{"reasoning_content":"先算11个令"},"finish_reason":null}]}\n\n',
    'data: {"choices":[{"delta":{"reasoning_content":"再看前4与前8"},"finish_reason":null}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"set_enemy_table_orders","arguments":"{\\"to"}}]},"finish_reason":null}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"tal\\":11}"}}]},"finish_reason":null}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":1,"id":"call_2","type":"function","function":{"name":"solve_marker_or_zone","arguments":"{\\"zone\\":\\"fd8\\",\\"clusterCount\\":2}"}}]},"finish_reason":null}]}\n\n',
    'data: {"choices":[{"delta":{"content":"检查完成"},"finish_reason":"tool_calls"}]}\n\n',
    'data: [DONE]\n\n',
  ].join('');

  // Slice into awkward 19-byte chunks to verify arbitrary TCP boundary reassembly
  const enc = new TextEncoder();
  const bytes = enc.encode(sseLines);
  const stream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 19) {
        controller.enqueue(bytes.slice(i, i + 19));
      }
      controller.close();
    },
  });

  const deltas = [];
  const res = await consumeDeepSeekSseStream(stream, {
    onDelta: (d) => deltas.push(d),
  });

  assert.equal(res.finishReason, 'tool_calls');
  assert.equal(res.message.reasoning_content, '先算11个令再看前4与前8');
  assert.equal(res.message.content, '检查完成');
  assert.equal(res.message.tool_calls.length, 2);
  assert.equal(res.message.tool_calls[0].function.name, 'set_enemy_table_orders');
  assert.deepEqual(JSON.parse(res.message.tool_calls[0].function.arguments), { total: 11 });
  assert.equal(res.message.tool_calls[1].function.name, 'solve_marker_or_zone');
  assert.deepEqual(JSON.parse(res.message.tool_calls[1].function.arguments), { zone: 'fd8', clusterCount: 2 });
  assert.ok(deltas.length >= 4, 'Must emit live progressive delta callbacks');
});

test('Special order clues (Lt orders, Tactical Awareness, Irregular, Impetuous) merge incrementally and drive hard N5.3 deductions', async () => {
  // 1) Yu Jing Vanilla: 2 Lt orders eliminates 1-order Lt (Zhanshi) and locks onto +1 Order Lt (Daoying / Sun Tze / Hsien)!
  const yjState = createInitialMatchState();
  yjState.enemyList = await parseArmyListInput(`Yu Jing
300 PTS
GROUP 1
ZHANSHI Combi Rifle
HSIEN Heavy Machine Gun
2x SHAOLIN`);
  const yjCtx = { matchState: yjState, onStateMutated: () => {} };

  // Step A: Set 11 main orders first
  await executeHarnessTool('set_enemy_table_orders', { total: 11 }, yjCtx);
  assert.equal(yjState.enemyObservedOrders.total, 11);

  // Step B: Player later says "他有2个尉官令，3个不规则，1个鲁莽" -> must PRESERVE total=11!
  const spRes = await executeHarnessTool(
    'set_enemy_table_orders',
    { ltOrders: 2, irregular: 3, impetuous: 1 },
    yjCtx
  );
  assert.equal(yjState.enemyObservedOrders.total, 11, 'Incremental update must preserve main order total');
  assert.equal(yjState.enemyObservedOrders.ltOrders, 2);
  assert.equal(yjState.enemyObservedOrders.irregular, 3);
  assert.equal(yjState.enemyObservedOrders.impetuous, 1);

  // Check Lt deduction: Zhanshi (1-order Lt) MUST be eliminated; Hsien (+1 Order) & hidden Daoying/Sun Tze survive!
  const ltRes = await executeHarnessTool('analyze_enemy_lieutenants', {}, yjCtx);
  const visLtNames = ltRes.visibleCandidates.map((c) => c.unitName);
  assert.ok(!visLtNames.some((n) => /ZHANSHI/i.test(n)), 'Normal 1-order Lt Zhanshi must be eliminated when 2 Lt orders observed');
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  assert.ok(
    ltRes.hiddenCandidates.some((h) => norm(h.unitName).includes('DAOYING') || norm(h.unitName).includes('SUN TZE')),
    'Hidden +1 Order Lt (Daoying / Sun Tze) must appear when 2 Lt orders observed'
  );
  // Check Special Order Insights:
  //   - 2 Lt orders alert
  //   - 3 irregular > 2 visible Shaolin -> flags hidden Irregular!
  //   - 1 impetuous < 2 visible Shaolin -> warns HoloMask / missing Impetuous!
  const insTypes = spRes.updatedOrderAccounting.specialOrderInsights.map((i) => i.type);
  assert.ok(insTypes.includes('lt_orders'));
  assert.ok(insTypes.includes('irregular'));
  assert.ok(insTypes.includes('impetuous'));

  // 2) Shasvastii: extra Tactical Awareness order (1 observed vs 0 visible) flags hidden SPHINX!
  const shasState = createInitialMatchState();
  shasState.enemyList = await parseArmyListInput(`Shasvastii Expeditionary Force
300 PTS
GROUP 1
NOX Combi Rifle`);
  const shasRes = await executeHarnessTool(
    'set_enemy_table_orders',
    { total: 10, tacAware: 1 },
    { matchState: shasState, onStateMutated: () => {} }
  );
  const taIns = shasRes.updatedOrderAccounting.specialOrderInsights.find((i) => i.type === 'tac_aware');
  assert.ok(taIns && taIns.detail.includes('SPHINX'), `Extra TA in Shasvastii must flag SPHINX, got: ${taIns?.detail}`);
});
