/**
 * Built-in Harness Red-Team Adversarial Critic (Two-Layer Audit):
 *   Layer 1 (0ms deterministic):
 *     - Extracts every enemy unit mentioned in the primary agent's draft answer
 *     - Builds an exact per-option ground-truth table (AVA, PTS/SWC, exact weapons & per-option skills)
 *     - Flags hard N5.3 rules / AVA / lone G:Jumper / dark-normal-trooper / option-conflation / contradiction defects
 *   Layer 2 (independent adversarial LLM reviewer):
 *     - Reviews the draft against the ground-truth table, live match ledger, and Layer-1 flags
 *     - Passes clean drafts untouched (🛡️ 红队核验通过), or returns a surgically corrected answer (🛡️ 红队拦修 N 处)
 */

import { flattenFactionOptions } from '../data/db.js';
import { getOptionAvaRemaining, isDeploymentPhaseCombatJump } from '../engine/match-state.js';
import { extractPerimeterDeployables } from '../engine/marker-solver.js';
import { stripDiacritics, compactKey } from '../engine/vector-search.js';
import { callDeepSeekChat, normalizeDeepSeekSettings } from './deepseek-client.js';

const RED_TEAM_SYSTEM_PROMPT = `你是独立的 Infinity（无限）N5.3 + ITS Season 18【红队对抗审查官（Red-Team Adversarial Critic）】。
你的唯一职责是：以巡回赛总裁判的严苛视角，对照下方提供的【实时对局账本】与【本地 N5.3 官库逐档真值表】，审查主推演 Agent 写出的回复草稿，揪出并彻底修正所有事实/规则/算术漏洞。

必查 7 项红线（有任意一项硬伤即判 passed=false）：
1. **逐档武器与技能严格隔离（严禁缝合！）**：对照【逐档真值表】，核查每个单位的武器、PTS、SWC、Minelayer、Decoy、HD、Camo、Lt 是否出自**同一个合法档位**！（例：Agêma 只有 Missile Launcher 档带 Camo+Decoy，MULTI Sniper 档只有 HD 没有 Decoy；Thyreos Boarding Shotgun 是 22pt/0swc 无 Minelayer，Minelayer 档是 SMG 22pt/0.5swc；Dasyu Boarding Shotgun 是 28pt/0swc 无 Minelayer，Minelayer(2) 是 AP SMG 30pt/0.5swc；Ekdromoi 23pt 是 0.5swc 而 0swc 是 25pt。）
2. **AVA 上限核对**：明面已出场 + 已登记 + 暗棋猜测总数绝不可超过该单位 AVA（如 AVA=1 的 Agêma、Dart、Ekdromoi、Shadowcrow、Kyra Sharma 绝不可能出现“第二只”）。注意：「AVA=2 (当前余1)」表示场上还能**再出 1 只**，只有「当前余0」才表示不可再出现！
3. **场上迷彩标数守恒 & 零误伤 HD/AD**：留在桌上的迷彩标之和（上桌本体 + Decoy 假标 + 留在桌上的 Minelayer 地雷标）必须严格等于玩家报出的迷彩标数；但进桌下 HD 或天上未落地的单位占 0 标（若 HD+Minelayer 放了雷在桌上，则必须计入桌上标数，不可前文说“桌上 0 颗开局地雷”后文又说“在渗透区扔了 2 颗雷”自相矛盾！）。
4. **令数账本与合法暗表约束**：明面模型 + 已落地部署阶段空投桩(Netrods/Ímetron) + 桌上迷彩真身 = 实测主令；严禁编造“暗面普通部署常规兵”；无明面其他 Proxy 时绝不可推孤立 Proxy Mk.2；若锁死唯一尉官（如 Apsara 20pt/0swc），明面 SWC 须按锁死尉官档计算，不可多扣非 Lt 档 SWC。
5. **N5.3 硬规则零错误**：
   - Decoy 的 Coherency 也是 **8" ZoC**（与 Minelayer 相同），绝不可说“贴在一起=Decoy、离 3 寸以上=地雷”；**仅同时带 Camo 的 Decoy 才出 CAMO 迷彩标；不带 Camo 的纯 Decoy（如 Kinnara / Tyrok）部署为「1 个本体模型 + 1~2 个同剪影 DECOY-1/DECOY-2 诱饵标」（可直接作为目标被射击，绝不是 CAMO 迷彩标）**；
   - 迷彩地雷固定自带 Mimetism (-3) 且在迷彩标状态下**固定使用 S2 剪影迷彩标（绝不是 S1 矮标！）**，0 拟态或 -6 100% 排除地雷；只有显形后的地雷或明面警戒物（Madtraps / CrazyKoala / WildParrot）才是 S1；
   - Madtraps / CrazyKoalas / WildParrots / Repeater 是明面 S1 部署物，不是迷彩标、不带 -3；
   - **迷彩态上桌的尉官在第 1 回合依然正常产出 1 个尉官令**！实测 0 个尉官令仅代表 Strategos，绝不可说「没有尉官令=Lt 藏在迷彩标里」；实测 2 个尉官令仅代表 Lieutenant (+1 Order)，绝不可扯到空投桩/Netrods！
   - 天上未落地的 Combat Jump / Parachutist 和桌下未显形的 HD 第 1 回合不提供主令也不亮 TA 令；
   - **先手盲态禁令**：若玩家处于第 1 回合先手（尚未看到对手令牌池），对手还没进 Tactical Phase，**绝不可**要求玩家“现在去数对手亮了几个尉官令 / TA 令 / 桌上总令数”，也不可把未录入令池时的缺口=0 当成场上 0 个隐藏单位；
   - **8" 间距、扎堆不对称与向下兼容常识**：
     - 实际桌上玩家看不出哪两标在彼此 8" 内，也分不清凑在一起的几个迷彩是专门配对的「本体+雷/诱饵」还是刚好抢同一块掩体的「多个独立迷彩真身扎堆」；超过 8"（dispersed）可 100% 硬排除同源配对，但贴近/扎堆绝不等于「必是雷/诱饵、不可能是多只独立真身」，严禁武断排除独立迷彩扎堆！
     - 部署能力是上限而非强制位置：渗透实战绝大多数在敌方己半场（0"-24"）不冒险过线，FD+8" 常只放在前布+4"（12"-16"）掩体后，严禁断言「前布+8 不可能放在前布+4」或「渗透一定会过中线」！
   - 已确定桌上 0 颗开局地雷时，不要在普通真人位上白花 0.5 SWC 买 Minelayer 档（改用 0 SWC 普通/FO/BSG 档或更贴合的渗透单位）。
6. **PTS / SWC / 坑位算术自洽**：每行加法、剩余点数/SWC、ITS 15人坑位必须算对。
7. **无多余废话与无黑话泄漏**：修正后的文本必须保持自然中文实战桌边口吻，绝不泄露内部标签或“红队审查发现”等元话术。

输出格式铁律：
**只输出一个合法 JSON 对象**（不要输出任何额外解释），严格遵循：
{
  "passed": true 或 false,
  "issues": ["每条查出的具体硬伤，简明扼要（若 passed=true 则为 []）"],
  "revisedAnswer": "仅当 passed=false 时，输出完整修正后的最终中文回复（保留原草稿中正确且有价值的结构与内容，仅精准修正错误部分）；若 passed=true 则为空字符串"
}`;

function formatPerOptionLine(o) {
  const f = o.flags || {};
  const tags = [];
  if (f.lt) tags.push(f.ltExtra ? `Lt(${f.ltExtra})` : 'Lt');
  if (f.strategos > 0) tags.push(`Strategos L${f.strategos}`);
  if (f.inspiringLeadership) tags.push('Inspiring Leadership');
  if (f.counterintel) tags.push('Counterintelligence');
  if (f.swcBonus > 0) tags.push(`+SWC:${f.swcBonus}`);
  if (f.coc) tags.push('CoC');
  if (f.hacker) {
    const hDev = (o.equip || []).find((e) => /hacking device/i.test(e));
    tags.push(hDev ? `Hacker(${hDev})` : 'Hacker');
  }
  if (f.msv > 0) tags.push(`MSV${f.msv}`);
  if (f.sensor) tags.push('Sensor');
  if (f.hiddenDeploy) tags.push('HD');
  if (f.camo) tags.push(f.camoOneUse ? 'Camo(1Use)' : 'Camo');
  if (f.seedEmbryo) tags.push('Hatching');
  if (f.decoy > 0) tags.push(`Decoy(${f.decoy})`);
  if (f.holoprojector) tags.push('Holoprojector');
  if (f.holomask) tags.push('HoloMask');
  if (f.impersonation) tags.push(f.impersonation);
  if (f.minelayer) {
    const mlCnt = f.minelayerCount || 1;
    const mines = f.mines?.length ? f.mines.join('/') : '';
    const perims = extractPerimeterDeployables(o).join('/');
    const payload = mines ? `${mines}(迷彩雷-3)` : perims ? `${perims}(明面非迷彩)` : '部署物';
    tags.push(`${mlCnt > 1 ? `Minelayer(${mlCnt})` : 'Minelayer'}:${payload}`);
  }
  if (f.infiltration) tags.push(f.superiorInfil ? 'Superior Infil' : f.inferiorInfil ? 'Inferior Infil' : 'Infil');
  else if (f.fdInches > 0) tags.push(`FD+${f.fdInches}"`);
  if (isDeploymentPhaseCombatJump(f, o.unitId)) tags.push('部署阶段CJ(T1产令)');
  else if (f.combatJump) tags.push('Combat Jump');
  else if (f.parachutist) tags.push('Parachutist');
  if (f.tacticalAwareness) tags.push('TA+1');
  if (f.nco) tags.push('NCO');
  if (f.irregular) tags.push('Irregular');
  if (f.impetuous) tags.push('Impetuous');
  if (f.frenzy) tags.push('Frenzy');
  if (f.gJumper) tags.push('G:Jumper');
  if (f.camo || f.seedEmbryo || f.hiddenDeploy || f.decoy > 0) {
    tags.push((f.mimetism || 0) <= -6 ? 'Mim-6' : (f.mimetism || 0) <= -3 ? 'Mim-3' : '无拟态(0)');
  }
  const wStr = (o.weapons || []).slice(0, 4).join(', ');
  return `  - ${o.pts}pt/${o.swc}swc | 武器: ${wStr || '无'} | 技能: ${tags.join(', ') || '常规'}`;
}

const STOP_TOKENS = new Set([
  'unit', 'troops', 'trooper', 'regiment', 'team', 'squad', 'group', 'operator', 'operators',
  'officer', 'officers', 'agent', 'agents', 'guard', 'guards', 'hunter', 'hunters', 'scout',
  'scouts', 'sniper', 'hacker', 'hackers', 'marksman', 'marksmen', 'tacbots', 'rebots', 'bots',
  'proxy', 'freelance', 'optimate', 'mobile', 'heavy', 'light', 'special', 'remote', 'support',
  'hassassin', 'shasvastii', 'morat', 'ariadna', 'kazak', 'nomads', 'aleph', 'pano', 'panoceania',
  'haqqislam', 'combined', 'corregidor', 'bakunin', 'tunguska', 'imperial', 'invincible', 'white',
  'black', 'steel', 'military', 'sacred', 'order', 'dropsuit', 'armored', 'armed', 'imposition',
  'detachment', 'section', 'company', 'corps', 'brigade', 'division', 'ops', 'ensign', 'captain',
  'sergeant', 'lieutenant', 'general', 'major', 'colonel', 'knight', 'knights', 'brother', 'father',
  'sister', 'saint', 'master', 'solutions', 'free', 'guild', 'varuna', 'naval', 'chasseurs',
  'scouting', 'forward', 'korean', 'shock', 'infantry', 'netroid', 'cyberteam', 'tactical',
]);

/**
 * Extract units mentioned in `draftText` and build a compact exact per-option ground-truth table.
 */
export function buildMentionedUnitFactSheet(draftText, enemyFactionData, matchState = {}, budget = null) {
  if (!enemyFactionData || !draftText) return { mentionedUnits: [], factSheetText: '' };

  const draftNorm = stripDiacritics(draftText).toLowerCase();
  const draftCompact = compactKey(draftText);
  const allOpts = flattenFactionOptions(enemyFactionData, {
    includeMercs: false,
    includeSpecOps: false,
    includeTeamOps: true,
  });

  const byUnit = new Map();
  for (const o of allOpts) {
    const key = budget?.multiGroupUnitIds?.has?.(o.unitId) ? `${o.unitId}:${o.groupId}` : String(o.unitId);
    if (!byUnit.has(key)) {
      byUnit.set(key, {
        unitId: o.unitId,
        groupId: o.groupId,
        unitName:
          budget?.multiGroupUnitIds?.has?.(o.unitId) && o.groupName && o.groupName !== o.unitName
            ? `${o.unitName} · ${o.groupName}`
            : o.unitName,
        rawUnitName: o.unitName,
        groupName: o.groupName || '',
        ava: o.ava != null && Number(o.ava) >= 200 ? 'Total' : o.ava,
        avaRemaining: getOptionAvaRemaining(o, budget, Boolean(matchState?.enemyList)),
        s: o.stats?.s ?? null,
        options: [],
      });
    }
    byUnit.get(key).options.push(o);
  }

  // Collect first-word tokens that belong to multi-AVA / generic troop units in this faction
  // (e.g. "zhanshi" for ZHANSHI AVA Total) so character/doctor variants like "Zhanshi YĪSHĒNG" (AVA=1)
  // NEVER false-trigger on bare "2× ZHANSHI"!
  const sharedUnitFirstTokens = new Map();
  for (const u of byUnit.values()) {
    const toks = stripDiacritics(u.rawUnitName)
      .toLowerCase()
      .split(/[\s,.\-:/]+/)
      .filter((w) => w.length >= 4 && !STOP_TOKENS.has(w));
    const fw = toks[0] || '';
    if (!fw) continue;
    const sw = fw.endsWith('s') && fw.length >= 5 ? fw.slice(0, -1) : fw;
    for (const k of new Set([fw, sw])) {
      if (!sharedUnitFirstTokens.has(k)) sharedUnitFirstTokens.set(k, new Set());
      sharedUnitFirstTokens.get(k).add(u.unitId);
    }
  }

  const mentionedUnits = [];
  for (const u of byUnit.values()) {
    const nameClean = stripDiacritics(u.rawUnitName).toLowerCase();
    const groupClean = stripDiacritics(u.groupName).toLowerCase();
    const rawTokens = nameClean.split(/[\s,.\-:/]+/).filter((w) => w.length >= 4 && !STOP_TOKENS.has(w));
    const firstWord = rawTokens[0] || '';
    const singularFirst = firstWord.endsWith('s') && firstWord.length >= 5 ? firstWord.slice(0, -1) : '';
    const firstWordSharedWithOtherUnit =
      (sharedUnitFirstTokens.get(firstWord)?.size || 0) > 1 ||
      (singularFirst && (sharedUnitFirstTokens.get(singularFirst)?.size || 0) > 1);
    const secondWord = rawTokens[1] || '';
    const candidates = [
      nameClean,
      groupClean,
      // Only allow bare firstWord matching if it uniquely identifies this unit in the faction!
      ...(!firstWordSharedWithOtherUnit ? [firstWord, singularFirst] : secondWord ? [`${firstWord} ${secondWord}`, secondWord] : []),
    ].filter((t) => t && t.length >= 4);

    let hit = false;
    for (const cand of candidates) {
      if (draftNorm.includes(cand) || draftCompact.includes(compactKey(cand))) {
        hit = true;
        break;
      }
    }
    if (hit) {
      // Detect mixed per-option capabilities (HD vs Camo vs Decoy vs Minelayer)
      const hasCamo = u.options.some((o) => o.flags?.camo);
      const hasNoCamo = u.options.some((o) => !o.flags?.camo);
      const hasDecoy = u.options.some((o) => o.flags?.decoy > 0);
      const hasNoDecoy = u.options.some((o) => !(o.flags?.decoy > 0));
      const hasHd = u.options.some((o) => o.flags?.hiddenDeploy);
      const hasNoHd = u.options.some((o) => !o.flags?.hiddenDeploy);
      const hasMl = u.options.some((o) => o.flags?.minelayer);
      const hasNoMl = u.options.some((o) => !o.flags?.minelayer);
      const splitNotes = [];
      if (hasDecoy && hasNoDecoy) splitNotes.push('仅部分档位带Decoy');
      if (hasHd && hasNoHd) splitNotes.push('仅部分档位带HD');
      if (hasCamo && hasNoCamo) splitNotes.push('仅部分档位带Camo');
      if (hasMl && hasNoMl) splitNotes.push('仅部分档位带Minelayer');

      mentionedUnits.push({ ...u, splitNotes });
    }
  }

  const capped = mentionedUnits.slice(0, 14);
  const lines = capped.map((u) => {
    const splitWarn = u.splitNotes.length ? ` ⚠️[${u.splitNotes.join(' / ')}]` : '';
    const header = `【${u.unitName}】AVA=${u.ava} (当前余${u.avaRemaining}), S${u.s ?? '-'}${splitWarn}`;
    // Prioritize Lt/CoC/Minelayer/Stealth profiles so units with >8 options (Bokhtar/Farzans/Guilang/Zhanshi) NEVER lose key options!
    const sortedOpts = [...u.options].sort((a, b) => {
      const scoreOpt = (o) =>
        (o.flags?.lt ? 8 : 0) +
        (o.flags?.coc ? 6 : 0) +
        (o.flags?.minelayer ? 5 : 0) +
        (o.flags?.decoy > 0 ? 4 : 0) +
        (o.flags?.hiddenDeploy ? 3 : 0) +
        (o.flags?.holomask || o.flags?.holoprojector ? 3 : 0) +
        (o.flags?.camo ? 2 : 0);
      return scoreOpt(b) - scoreOpt(a) || a.pts - b.pts;
    });
    const optLines = sortedOpts.slice(0, 20).map(formatPerOptionLine);
    return `${header}\n${optLines.join('\n')}`;
  });

  return {
    mentionedUnits: capped,
    factSheetText: lines.join('\n'),
  };
}

/**
 * Layer 1: 0ms deterministic Red-Team fact checker.
 */
export function auditDraftDeterministically({
  draftText,
  userText = '',
  enemyFactionData = null,
  matchState = {},
  budget = null,
  ltBrief = null,
  tac = null,
}) {
  const text = String(draftText || '');
  const hardErrors = [];
  if (!text || !enemyFactionData) {
    return { hardErrors, mentionedUnits: [], factSheetText: '' };
  }

  const { mentionedUnits, factSheetText } = buildMentionedUnitFactSheet(text, enemyFactionData, matchState, budget);
  const sentences = text.split(/[。！？\n]+/).map((s) => s.trim()).filter(Boolean);

  // 1. Illegal "dark normal troopers" hallucination (ignore sentences that explicitly exclude/reject it!)
  for (const s of sentences) {
    if (/(?:排除|不可能|不存在|不会|严禁|绝不|没有)[^。！？\n]{0,30}(?:普通部署|常规兵|不产(?:生)?迷彩)/.test(s) || /(?:普通部署|常规兵)[^。！？\n]{0,16}(?:不存在|不可能|已排除|这类不存在)/.test(s)) {
      continue;
    }
    if (/(?:暗面|隐藏|暗处)[^。！？\n]{0,20}(?:普通部署|不产(?:生)?迷彩)[^。！？\n]{0,16}(?:常规兵|步兵|单位)|(?:普通部署的?常规兵|不产生迷彩标记[^。！？\n]{0,12}产令)/.test(s)) {
      hardErrors.push('违规臆测：不带 Camo/HD/Holo/IMP/空降 的普通部署常规兵必然显示在暗表明面上，不可能藏在暗面！');
      break;
    }
  }

  // 2. Illegal lone G:Jumper (Proxy Mk.2) when enemy Courtesy List has 0 visible/revealed Proxies
  if (matchState?.enemyList) {
    const allVisAndRev = [
      ...(matchState.enemyList.entries || []).filter((e) => !e.isPeripheralCompanion),
      ...(matchState.enemyRevealed || []),
    ];
    const hasAnyPosthuman = allVisAndRev.some((x) => x.unitId === 597 || /post-?human|proxy\s*mk/i.test(x.unitName || ''));
    if (!hasAnyPosthuman && /proxy\s*mk\.?\s*2|post-?humans?/i.test(text)) {
      // Allow only if the draft is explicitly saying it's excluded/impossible
      const explicitlyExcluded = /(?:排除|不可能|不存在)[^。！？\n]{0,25}proxy\s*mk\.?\s*2/i.test(text);
      if (!explicitlyExcluded) {
        hardErrors.push('规则违规：明面没有任何 Posthuman Proxy（Mk.1/4/5），按 N5 G:Jumper 至少编入 2 个 Proxy 的铁律，场上 100% 不可能孤立存在 Proxy Mk.2！');
      }
    }
  }

  // 3. AVA cap violations (e.g. "第二只 Agêma" / "2× Dart" / "两只 Ekdromoi" when AVA=1)
  // Strictly match immediate unit-copy multiplicity within the SAME clause using the unit's
  // DISTINCTIVE name token (never generic faction prefixes OR tokens shared with multi-AVA line troops like "Zhanshi" vs "Zhanshi Yīshēng"!).
  const multiAvaFirstTokens = new Set();
  for (const u of enemyFactionData.units || []) {
    const maxAva = Math.max(0, ...(u.groups || []).map((g) => Number(g.ava) || 0));
    if (maxAva <= 1) continue;
    const toks = stripDiacritics(u.name || '')
      .toLowerCase()
      .split(/[\s,.\-:/]+/)
      .filter((w) => w.length >= 4 && !STOP_TOKENS.has(w));
    if (toks[0]) {
      multiAvaFirstTokens.add(toks[0]);
      if (toks[0].endsWith('s') && toks[0].length >= 5) multiAvaFirstTokens.add(toks[0].slice(0, -1));
    }
  }
  const clauses = text.split(/[。！？\n，,、；;：:（）()|\/]+/).map((c) => c.trim()).filter(Boolean);
  for (const u of mentionedUnits) {
    const avaNum = Number(u.ava);
    if (!Number.isFinite(avaNum) || avaNum !== 1) continue;
    const rawTokens = stripDiacritics(u.rawUnitName)
      .toLowerCase()
      .split(/[\s,.\-:/]+/)
      .filter((w) => w.length >= 4 && !STOP_TOKENS.has(w));
    const baseTok = rawTokens[0] || '';
    if (!baseTok) continue;
    const singularTok = baseTok.endsWith('s') && baseTok.length >= 5 ? baseTok.slice(0, -1) : baseTok;
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let targetPattern = `(?:${esc(baseTok)}|${esc(singularTok)})\\b`;
    if (multiAvaFirstTokens.has(baseTok) || multiAvaFirstTokens.has(singularTok)) {
      // Shared prefix with multi-AVA troop (e.g. "zhanshi" -> "zhanshi yisheng"): require full distinctive 2-token phrase or distinctive 2nd token!
      if (!rawTokens[1]) continue;
      targetPattern = `(?:${esc(baseTok)}\\s+${esc(rawTokens[1])}|${esc(rawTokens[1])})\\b`;
    }
    const nameRe = new RegExp(
      `(?:第二[只个台架份]|第2[只个台架份]|两[只台架份]|双份|2\\s*[×xX只台架]|3\\s*[×xX只台架])\\s*(?:个|只|台|的)?\\s*[\`*_「【]?\\s*${targetPattern}`,
      'i'
    );
    const hitClause = clauses.find(
      (c) =>
        nameRe.test(stripDiacritics(c)) &&
        !/(?:排除|不可能|绝不可能|没有|不是|无法|不会出现|AVA\s*[=＝为]\s*1)/i.test(c)
    );
    if (hitClause) {
      hardErrors.push(`AVA 超限：${u.unitName} 的官方 AVA 仅为 1，不可能出现第二只或双份！`);
    }
  }

  // 4. Per-option weapon/skill conflation (e.g. Agêma Sniper claimed to have Decoy/Camo, or non-Minelayer gun paired with Minelayer)
  for (const u of mentionedUnits) {
    if (!u.splitNotes.length) continue;
    const baseTok = stripDiacritics(u.rawUnitName).toLowerCase().split(/[\s,.\-:/]+/)[0];
    if (!baseTok || baseTok.length < 4) continue;
    const singularTok = baseTok.endsWith('s') && baseTok.length >= 5 ? baseTok.slice(0, -1) : baseTok;

    // 4a. Sniper / non-Decoy option conflated with Decoy on mixed-Decoy unit (like AGÊMA!)
    const decoyOpts = u.options.filter((o) => o.flags?.decoy > 0);
    const nonDecoyOpts = u.options.filter((o) => !(o.flags?.decoy > 0));
    if (decoyOpts.length > 0 && nonDecoyOpts.length > 0) {
      const decoyWeapons = new Set(decoyOpts.flatMap((o) => o.weapons.map((w) => w.toLowerCase())));
      const uniqueNonDecoyWeapons = [
        ...new Set(
          nonDecoyOpts
            .flatMap((o) => o.weapons.map((w) => w.replace(/\s*\([^)]*\)/g, '').trim().toLowerCase()))
            .filter((w) => w.length >= 5 && !/pistol|cc weapon|knife/.test(w) && ![...decoyWeapons].some((dw) => dw.includes(w)))
        ),
      ];
      for (const s of sentences) {
        const sNorm = stripDiacritics(s).toLowerCase();
        if (!(sNorm.includes(baseTok) || sNorm.includes(singularTok))) continue;
        if (/(?:decoy|诱饵)/.test(sNorm) && !/(?:没有|无|不带|非)[^，,。]{0,10}(?:decoy|诱饵)/.test(sNorm)) {
          const hitWrongWep = uniqueNonDecoyWeapons.find((w) => {
            const stem = w.replace(/\s+(?:rifle|gun|launcher)$/i, '').trim();
            return (
              sNorm.includes(w) ||
              (stem.length >= 5 && sNorm.includes(stem)) ||
              (w.includes('sniper') && /狙击|狙/.test(s))
            );
          });
          if (hitWrongWep && !/(?:只有|仅)[^，,。]{0,16}(?:导弹|missile)[^，,。]{0,10}(?:有|带)(?:decoy|诱饵)/i.test(s)) {
            hardErrors.push(
              `档位技能缝合：${u.unitName} 的 ${hitWrongWep} 档位没有 Decoy（仅 ${decoyOpts.map((o) => o.weapons[0]).join('/')} 档位带 Decoy）！`
            );
            break;
          }
        }
      }
    }

    // 4b. Non-Minelayer primary weapon paired with Minelayer in the same sentence (e.g. Dasyu BSG + Viral Mine, Thyreos BSG + Minelayer 0.5swc)
    const mlOpts = u.options.filter((o) => o.flags?.minelayer);
    const nonMlOpts = u.options.filter((o) => !o.flags?.minelayer);
    if (mlOpts.length > 0 && nonMlOpts.length > 0) {
      const mlPrimaryWeps = new Set(
        mlOpts.flatMap((o) => o.weapons.map((w) => w.replace(/\s*\([^)]*\)/g, '').trim().toLowerCase()))
      );
      const nonMlOnlyWeps = [
        ...new Set(
          nonMlOpts
            .flatMap((o) => o.weapons.map((w) => w.replace(/\s*\([^)]*\)/g, '').trim().toLowerCase()))
            .filter((w) => w.length >= 6 && !/pistol|cc weapon|knife|d-charges|pulzar|nanopulser|flash pulse/.test(w) && !mlPrimaryWeps.has(w))
        ),
      ];
      for (const s of sentences) {
        const sNorm = stripDiacritics(s).toLowerCase();
        if (!(sNorm.includes(baseTok) || sNorm.includes(singularTok))) continue;
        // Skip sentences explicitly stating this profile does NOT have Minelayer (e.g. "Red Fury 版（无 Minelayer）")!
        if (/(?:无|没有|不带|不含|非)\s*(?:minelayer|布雷)/i.test(sNorm)) continue;
        const claimsMinelayer = /(?:minelayer|开局.*扔了|扔了\s*\d+\s*颗.*mine|布雷版)/i.test(sNorm);
        if (!claimsMinelayer) continue;
        const badWep = nonMlOnlyWeps.find((w) => sNorm.includes(w));
        if (badWep) {
          hardErrors.push(
            `档位缝合：${u.unitName} 拿 ${badWep} 的档位不带 Minelayer（带 Minelayer 的档位武器是 ${mlOpts.map((o) => `${o.weapons[0]}(${o.pts}pt/${o.swc}swc)`).join(' / ')}）！`
          );
          break;
        }
      }
    }
  }

  // 5. N5.3 Rules traps
  for (const s of sentences) {
    // 5a. Decoy Coherency distance myth ("紧贴 = Decoy, 3寸以上 = 地雷")
    if (/(?:decoy|诱饵)/i.test(s) && /(?:紧贴|贴在一起)[^。！？\n]{0,20}(?:decoy|诱饵)|(?:3\s*["”″寸]|三寸)[^。！？\n]{0,12}(?:以上|外)[^。！？\n]{0,12}(?:地雷|雷)/.test(s)) {
      hardErrors.push('N5 规则错误：Decoy 的 Coherency 上限是 8" ZoC（与 Minelayer 放雷范围一致），不能用“是否紧贴 / 超过 3 寸”区分 Decoy 和地雷！');
      break;
    }
  }
  for (const s of sentences) {
    // 5b. Perimeter weapon misclassified as Camo Marker / -3 Mine
    if (/(?:madtrap|crazykoala|wildparrot|考拉|鹦鹉)/i.test(s) && !/(?:不是|非|不产|不会产生|不算)[^，,。]{0,12}(?:迷彩标|camo标|-3)/i.test(s)) {
      if (/(?:是|属于|自带)[^，,。]{0,10}(?:迷彩标|camo标|拟态\s*-3|雷自带\s*-3)/i.test(s)) {
        hardErrors.push('N5 规则错误：Madtraps / CrazyKoala / WildParrot 是明面 S1 警戒模型，不是迷彩标，也不带 Mimetism (-3)！');
        break;
      }
    }
  }
  for (const s of sentences) {
    // 5c. Asking whether off-table Combat Jump unit lit up TA order on Turn 1
    if (/(?:kyra|combat jump|天上|空降)/i.test(s) && /(?:亮过?|有没有亮)[^。！？\n]{0,28}(?:TA|战术意识)/i.test(s) && !/(?:不亮|没落地所以不|不会亮)/.test(s)) {
      hardErrors.push('N5 规则错误：天上未落地的 Combat Jump 单位在第 1 回合不会提供 Tactical Awareness 令（落地前桌上看不到它的 TA 令）！');
      break;
    }
  }

  // 5d. Going-First blind Turn-1 trap: asking a Going-First player (before opponent's Turn 1) to count opponent's Lt/TA/Order Pool tokens!
  // Guard negations so politely correcting a novice ("先手不能去数对手几个尉官令") NEVER false-blocks!
  const userSaysGoingFirst = /我先手|先手[^，,。]{0,12}(?:看不到|没看到|还没看到)[^，,。]{0,10}(?:令|令牌)|对手是后手/.test(String(userText || ''));
  if (userSaysGoingFirst || budget?.turnObservationMode === 'going_first_blind') {
    for (const s of sentences) {
      const asksNowForPool =
        /(?:现在|立刻|马上|请先|先去|赶紧|确认一下|数一下|看一眼)[^。！？\n]{0,20}(?:几个尉官令|尉官令数量|几个\s*TA\s*令|亮了几个.*令|桌上.*令牌数|摆了几个.*令)/.test(s) &&
        !/(?:等(?:你|他)?进对手回合|等对手|轮到对手|对手回合开始|下回合|后续|目前先手看不到|先手看不到|不能|无法|没法|别去|不要|不用|无需|看不到|数不了|还没摆)/.test(s);
      if (asksNowForPool) {
        hardErrors.push(
          '实战先手盲态错误：第 1 回合先手时对手尚未进入 Tactical Phase，玩家根本看不到对手的令牌池（尉官令/TA令/不规则令），不可要求玩家此刻去数对手令牌！'
        );
        break;
      }
    }
  }

  // 5e. Dispersed (>8") trap: pairing far-apart markers as same-unit Minelayer+Mine or Decoy+Body
  const userSaysDispersed =
    /不在(?:彼此|互相|相互)?\s*8\s*["”″寸]|离得很远|肯定超过\s*8\s*["”″寸]/.test(String(userText || '')) &&
    !/(?:看不出|分不清|不确定|不知道)/.test(String(userText || ''));
  if (userSaysDispersed) {
    for (const s of sentences) {
      if (
        /(?:一选|最可能)[^。！？\n]{0,28}(?:1\s*本体\s*\+\s*1\s*雷|本体\s*\+\s*地雷|真身\s*\+\s*诱饵|1\s*真\s*\+\s*\d\s*诱饵)/.test(s) &&
        !/(?:排除|不可能|不能配对|超过\s*8)/.test(s)
      ) {
        hardErrors.push(
          'N5 距离规则错误：玩家已明确说明标记彼此超过 8" 很分散，而同一 Minelayer 地雷与 Decoy 诱饵必须位于本体 8" ZoC 内，绝不可把超过 8" 的标记配成同一单位的本体+雷/诱饵！'
        );
        break;
      }
    }
  }

  // 5f. N5.3 Camouflaged Mine Marker Silhouette rule: Camo Mines are ALWAYS S2 (NEVER S1!)
  for (const s of sentences) {
    const claimsS1MineMarker =
      /S1\s*(?:小?地?雷|迷彩雷|雷标|矮标)|(?:地雷标|雷标|Shock Mine|AP Mine|E\/M Mine|Viral Mine|Cybermine)[^。！？\n]{0,18}S1/i.test(s);
    const isCorrectExclusion =
      /(?:不是\s*S1|并不是\s*S1|绝不是\s*S1|并非\s*S1|绝非\s*S1|非\s*S1|不是什么\s*S1|显形后|显形为|显形是|变成\s*S1|别指望|别用|误导|不会是\s*S1|非迷彩|madtrap|koala|parrot|警戒)/i.test(s);
    if (claimsS1MineMarker && !isCorrectExclusion) {
      hardErrors.push(
        'N5 规则错误：迷彩状态下的地雷标（Shock/AP/E/M/Viral/Cybermine）固定使用 S2 迷彩标，绝不是 S1 矮标！只有显形地雷或明面警戒物（Madtrap/CrazyKoala）才是 S1。'
      );
      break;
    }
  }

  // 5g. N5.3 Lieutenant Order rule: Camouflaged on-table Lt STILL produces 1 Lt Order; 2 Lt Orders != Drop Beacons!
  const semiClauses = text.split(/[。！？；;\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const s of semiClauses) {
    const camoLtZeroErr =
      /(?:0\s*个?尉官令|没有尉官令|一个尉官令都没有)[^。！？；;\n]{0,20}(?:→|=>|=|说明|代表|就是|则|证明|藏在|来自)[^。！？；;\n]{0,20}(?:迷彩|暗面|藏在|Camo|隐蔽)/i.test(s) &&
      !/strategos|hd|桌下|空降|失尉|0\s*个?迷彩|不是|并非|并不|绝不|不可能|别误以为|误解|不是因为/i.test(s);
    if (camoLtZeroErr) {
      hardErrors.push(
        'N5 规则错误：迷彩态上桌的尉官在第 1 回合依然正常产出 1 个尉官令！0 个尉官令仅代表 Strategos（将尉官令转常规令），绝不代表「尉官藏在迷彩标里」。'
      );
      break;
    }
  }
  for (const s of semiClauses) {
    if (
      /(?:2\s*个?尉官令|两个尉官令)[^。！？；;\n]{0,28}(?:产令桩|空投桩|Netrod|Ímetron|Imetron)/i.test(s) &&
      !/(?:无关|不是|并非|绝不|别混)/i.test(s)
    ) {
      hardErrors.push(
        'N5 规则错误：2 个尉官令仅代表 Lieutenant (+1 Order) 单位，与 Netrods/Ímetron 部署阶段空投产令桩（产普通正规令）完全无关！'
      );
      break;
    }
  }

  // 5h. N5.3 Main Order vs Tactical Awareness separation: TA orders are NEVER counted inside main orders!
  for (const s of sentences) {
    const mixesTaIntoMain =
      /(?:TA\s*(?:单位|令)[^。！？\n]{0,12}(?:再贡献|贡献|加进主令|算进主令)|主令[^。！？\n]{0,24}(?:包含|加上|算上)\s*\d*\s*个?\s*TA\s*令)/i.test(s) &&
      !/(?:不计入主令|不算进主令|不含\s*TA|不是主令|独立于主令|别把\s*TA|绝不把\s*TA|剥离|扣除|减掉)/i.test(s);
    if (mixesTaIntoMain) {
      hardErrors.push(
        'N5 主令口径错误：Tactical Awareness (TA) 令是独立特殊令，绝不可加进主命令（常规+不规则）总数凑人头！若是 Strategos + Lieutenant (+1 Order) 如 Kornak/Sun Tze，是 Strategos 本身转换了 +2 个常规令，而不是 TA 令算进主令。'
      );
      break;
    }
  }

  // 5i. Tabletop realism guard:
  //     - Never assert FD+8" cannot deploy in FD+4" (12"-16") or Infiltration must cross midline
  //     - Never assert clustered/close markers CANNOT be independent Camo bodies (clustering is necessary, NOT sufficient for mines/decoys!)
  for (const s of sentences) {
    const deniesDownwardCompat =
      /(?:前布?\s*\+?8|FD\s*\+?8)[^。！？\n]{0,18}(?:不可能|不会|不能)[^。！？\n]{0,12}(?:放在|摆在|部署在|落在)[^。！？\n]{0,10}(?:前布?\s*\+?4|12\s*[-~到至]\s*16|部署区内|DZ)|(?:渗透|Infiltration)[^。！？\n]{0,14}(?:一定会|必然|必须)[^。！？\n]{0,12}(?:过中线|过线|掷\s*PH|进我方半场)/i.test(
        s
      );
    if (deniesDownwardCompat) {
      hardErrors.push(
        '实战部署常识错误：部署能力是上限而非必选位置！FD +8" 常回撤只放在前布 +4"（12"-16"）甚至 DZ 掩体后，渗透（Infiltration）实战绝大多数不冒险过中线、稳妥摆在敌方己半场（0"-24"）！'
      );
      break;
    }
  }
  for (const s of sentences) {
    const deniesIndependentCluster =
      /(?:贴在一起|贴得?很近|扎堆|凑在一起)[^。！？\n]{0,24}(?:不可能都是|绝不是|不可能是)[^。！？\n]{0,16}(?:独立|真身|本体)|(?:既然|因为)[^。！？\n]{0,12}(?:贴在一起|扎堆)[^。！？\n]{0,20}(?:肯定|必定|一定|100%)[^。！？\n]{0,14}(?:是地?雷|包含地?雷|是诱饵|专门放一起)/i.test(
        s
      );
    if (deniesIndependentCluster) {
      hardErrors.push(
        '实战扎堆推理错误：迷彩贴近/扎堆（<8"）仅代表规则上不排除同源地雷或诱饵，单凭站位密凑无法断定不是多个独立迷彩真身扎堆抢掩体/守侧翼，绝不可武断排除纯独立真身方案！'
      );
      break;
    }
  }

  // 6. Internal self-contradiction: claiming 0 mines on table AND claiming HD unit dropped mines on table
  const claimsZeroMinesOnTable = /0\s*颗?开局地雷|没有地雷|全都是?真人|全是真人[^。！？\n]{0,12}(?:无雷|没有雷)/.test(text);
  const claimsHdDroppedMines = /(?:已经|可能已经)在(?:渗透区|前场|中线|场上)[^。！？\n]{0,10}(?:扔了|放了|布了)\s*\d+\s*颗[^。！？\n]{0,16}mine/i.test(text);
  if (claimsZeroMinesOnTable && claimsHdDroppedMines) {
    hardErrors.push('前后自相矛盾：前文已判定场上 0 颗开局地雷（所有已报迷彩标已分配完毕），后文又假设桌下 HD 单位已在渗透区放了地雷——若放了雷，桌上迷彩标数应多出对应地雷标！');
  }

  // 7. Internal code/tool jargon leak guard (must speak natural tabletop Chinese, never raw tool parameters/XML tags!)
  const jargonRe = /<ENEMY_COURTESY_LIST>|<MY_ROSTER>|<LIVE_STATE_ANCHOR>|solve_marker_or_zone|set_enemy_table_orders|record_enemy_reveal|get_faction_tactical_index|orderGapTotal|clusterCount|proximityMode|turnObservationMode|\bfd4\b|\bfd8\b|\bmid_own\b|\boutside_dz\b|\benemy_half\b/;
  if (jargonRe.test(text)) {
    hardErrors.push('黑话泄漏：回复中出现了内部代码字段名、XML 标签或工具参数名，请全部改写为自然中文桌边术语！');
  }

  // 8. Faction membership & Silhouette hallucination guard:
  //    Never claim a unit that ACTUALLY exists in `enemyFactionData` is "out-of-faction / not in this army",
  //    and never claim an S2 unit in `enemyFactionData` is "大型 HI / 剪影远大于 S2"!
  for (const u of mentionedUnits) {
    const rawTokens = stripDiacritics(u.rawUnitName)
      .toLowerCase()
      .split(/[\s,.\-:/]+/)
      .filter((w) => w.length >= 4 && !STOP_TOKENS.has(w));
    const baseTok = rawTokens[0] || '';
    if (!baseTok) continue;
    const singularTok = baseTok.endsWith('s') && baseTok.length >= 5 ? baseTok.slice(0, -1) : baseTok;
    let caughtFaction = false;
    let caughtSil = false;
    for (const s of sentences) {
      const sNorm = stripDiacritics(s).toLowerCase();
      if (!(sNorm.includes(baseTok) || sNorm.includes(singularTok))) continue;
      if (
        !caughtFaction &&
        /(?:外阵营|不在[^。！？\n]{0,12}军表里|不在本分队|不属于本阵营|本分队没有这个单位)/.test(s) &&
        !/(?:不是|绝不是|并非|绝非)\s*外阵营/.test(s)
      ) {
        hardErrors.push(
          `阵营归属幻觉：${u.unitName} 是 ${enemyFactionData.name} 本分队的合法单位（S${u.s ?? '-'}），绝不是外阵营单位！若剩余预算/坑位为 0，只能写「因预算或 15 人坑位已满无法带入」。`
        );
        caughtFaction = true;
      }
      if (!caughtSil && Number(u.s) === 2 && /(?:剪影远大于\s*S2|剪影大于\s*S2|大型\s*HI|不是\s*S2[^。！？\n]{0,10}剪影)/.test(s)) {
        hardErrors.push(`剪影幻觉：${u.unitName} 的官方剪影是 S2，绝不是大型 HI 或大于 S2！`);
        caughtSil = true;
      }
    }
  }

  return {
    hardErrors: [...new Set(hardErrors)],
    mentionedUnits,
    factSheetText,
  };
}

/**
 * Layer 2: Independent Adversarial Red-Team Critic LLM Review inside the Harness.
 */
export async function runRedTeamReview({
  userText,
  draftAnswer,
  matchState,
  enemyFactionData = null,
  budget = null,
  ltBrief = null,
  tac = null,
  settings = {},
  signal = null,
  onToolEvent = null,
}) {
  const det = auditDraftDeterministically({
    draftText: draftAnswer,
    userText,
    enemyFactionData,
    matchState,
    budget,
    ltBrief,
    tac,
  });

  const normSet = normalizeDeepSeekSettings(settings);
  if (!normSet.redTeamAudit || !settings?.apiKey?.trim() || !draftAnswer || !enemyFactionData) {
    return {
      applied: false,
      passed: det.hardErrors.length === 0,
      issues: det.hardErrors,
      fixedCount: 0,
      answer: draftAnswer,
    };
  }

  // Smart Conditional Layer-2 Escalation:
  //  - In fast tabletop mode (`low`), if Layer-1 deterministic scan (covering N5.3 rules, AVA, weapon/skill conflation,
  //    S2 Camo Mine, Camo Lt order, Going-First blind, >8" dispersed, lone Proxy Mk.2, self-contradiction & jargon leaks)
  //    is 100% clean, pass instantly in 0ms! (Saves ~25-30s/turn & avoids paranoid non-thinking critic hallucinations.)
  //  - Whenever Layer-1 flags ANY hard error, OR user chose `high` (深度推演) / `forceRedTeamL2`, escalate immediately
  //    to Layer-2 DeepSeek Critic with thinking (`reasoningEffort: 'low'`) and un-truncated 8192-token rewrite!
  const needsLayer2Llm =
    det.hardErrors.length > 0 || normSet.reasoningEffort === 'high' || Boolean(settings.forceRedTeamL2);
  if (!needsLayer2Llm) {
    if (onToolEvent) {
      onToolEvent({ phase: 'start', name: 'red_team_audit', args: { deterministicHits: 0, mode: 'layer1_fast_pass' } });
      onToolEvent({ phase: 'end', name: 'red_team_audit', ok: true, passed: true, fixedCount: 0, issues: [] });
    }
    return {
      applied: true,
      passed: true,
      fastPassed: true,
      issues: [],
      fixedCount: 0,
      answer: draftAnswer,
    };
  }

  if (onToolEvent) {
    onToolEvent({ phase: 'start', name: 'red_team_audit', args: { deterministicHits: det.hardErrors.length } });
  }

  const lockedLtNote = budget?.lockedLtUnit
    ? `锁死唯一尉官: ${budget.lockedLtUnit.unitName} (${budget.lockedLtUnit.ptsMin === budget.lockedLtUnit.ptsMax ? budget.lockedLtUnit.ptsMin : `${budget.lockedLtUnit.ptsMin}-${budget.lockedLtUnit.ptsMax}`}pt / ${budget.lockedLtUnit.swcMin}swc${budget.lockedLtUnit.swcBonus ? ` / +${budget.lockedLtUnit.swcBonus} SWC上限` : ''})`
    : ltBrief?.visibleCandidates?.length
      ? `明面候选Lt: ${ltBrief.visibleCandidates.slice(0, 3).map((c) => `${c.unitName}(${c.minSwc}swc)`).join('、')}`
      : '明面无明显Lt';

  const groupGapStr = (budget?.groupGaps || [])
    .map((g) => `G${g.groupNo}(明面${g.visibleCount}/${g.effectiveOrderTotal ?? '?'}令${g.gap > 0 ? ',缺' + g.gap : ''})`)
    .join(' ');

  const revealedStr = (matchState?.enemyRevealed || [])
    .map((r) => `${r.unitName}(${r.ptsMin ?? r.pts}pt/${r.swcMin ?? r.swc}swc${r.offTableAtStart ? ',首回合桌下/天上' : ',开局在桌'})`)
    .join('、') || '无';

  const visibleUnitsStr = ((matchState?.enemyList?.entries || []).filter((e) => !e.isPeripheralCompanion))
    .map((e) => `G${e.groupNo}:${e.unitName}[${(e.weapons || []).slice(0, 3).join(',')}]`)
    .join(' | ') || '未导入';

  const obsModeNote =
    budget?.turnObservationMode === 'going_first_blind'
      ? '先手盲态（尚未观测到对手令牌池，令数缺口当前未知，绝不可把缺口0当成0隐藏兵，也绝不可要求玩家现在数令牌）'
      : `已观测令池（令数缺口: ${budget?.orderGapTotal ?? 0} ${groupGapStr}）`;
  const holoSlackNote =
    budget?.holomaskPtsSlackMax > 0
      ? `\n• HoloMask 伪装壳预算弹性: +${budget.holomaskPtsSlackMax}pt（弹性上限 ${budget.holomaskAdjustedPtsMax}pt；本分队 HoloMask 单位：${(budget.holomaskUnitSummaries || []).join('、') || '见真值表'}）`
      : '';
  const periphNote =
    budget?.visibleNonOrderPeripheralCount > 0
      ? `（明面产令占坑兵 ${budget.visibleOrderGeneratingCount} 人，另含 ${budget.visibleNonOrderPeripheralCount} 个不产令不占 ITS 坑的 Servant/Peripheral 附属体）`
      : '';

  const reviewUserPrompt =
    `【玩家原问题】\n${userText}\n\n` +
    `【敌方实时账本（${enemyFactionData.name}）】\n` +
    `• 上限: ${budget?.maxPoints || 300}pt / ${budget?.maxSwc || 6}swc | 明面估分: ${budget?.visiblePtsMin ?? '?'}-${budget?.visiblePtsMax ?? '?'}pt / ${budget?.visibleSwcMin ?? '?'}-${budget?.visibleSwcMax ?? '?'}swc${periphNote}\n` +
    `• 明面已上桌可见单位（100% 在场，绝非编造！）: ${visibleUnitsStr}\n` +
    `• 剩余预算: ${budget?.remainingPtsMin ?? '?'}-${budget?.remainingPtsMax ?? '?'}pt / ${budget?.remainingSwcMin ?? '?'}-${budget?.remainingSwcMax ?? '?'}swc | 令池状态: ${obsModeNote} | ITS 15人余 ${budget?.itsSlotsRemaining ?? '?'} 坑${holoSlackNote}\n` +
    `• 尉官状态: ${lockedLtNote}\n` +
    `• 已登记/翻出单位: ${revealedStr}\n\n` +
    `【第1层确定性红队扫描告警（若非空必须全部修正且输出 revisedAnswer！）】\n` +
    `${det.hardErrors.length ? det.hardErrors.map((e, i) => `${i + 1}. ${e}`).join('\n') : '（无确定性硬告警，请继续核查算术、档位、标数守恒与 N5.3 规则细节）'}\n\n` +
    `【草稿中涉及单位的官库逐档真值表（100% 权威，严禁偏离）】\n` +
    `${det.factSheetText || '（草稿未涉及具体敌方单位）'}\n\n` +
    `【待审查的主 Agent 草稿】\n${draftAnswer}`;

  try {
    // Always run Layer-2 DeepSeek Critic with thinking enabled (`reasoningEffort: 'low'`) so arithmetic/AVA checks
    // stay 100% rigorous and never hallucinate fake issues! Stream + 8192 maxTokens prevent truncation/timeouts.
    const res = await callDeepSeekChat({
      apiKey: settings.apiKey,
      baseUrl: normSet.baseUrl,
      model: normSet.model,
      reasoningEffort: 'low',
      messages: [
        { role: 'system', content: RED_TEAM_SYSTEM_PROMPT },
        { role: 'user', content: reviewUserPrompt },
      ],
      tools: null,
      stream: true,
      maxTokens: 16384,
      signal,
    });

    const raw = (res?.message?.content || '').trim();
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      if (onToolEvent) {
        onToolEvent({ phase: 'end', name: 'red_team_audit', ok: true, passed: det.hardErrors.length === 0, fixedCount: 0 });
      }
      return {
        applied: true,
        passed: det.hardErrors.length === 0,
        issues: det.hardErrors,
        fixedCount: 0,
        answer: draftAnswer,
      };
    }

    const verdict = JSON.parse(jsonMatch[0]);
    const llmIssues = Array.isArray(verdict.issues) ? verdict.issues.map((x) => String(x || '').trim()).filter(Boolean) : [];
    const allIssues = [...new Set([...det.hardErrors, ...llmIssues])];
    const revised = String(verdict.revisedAnswer || '').trim();
    const passed = Boolean(verdict.passed) && det.hardErrors.length === 0;
    const didRevise = !passed && revised.length >= 40;
    const fixedCount = didRevise ? Math.max(1, allIssues.length) : 0;

    if (onToolEvent) {
      onToolEvent({
        phase: 'end',
        name: 'red_team_audit',
        ok: true,
        passed: !didRevise && passed,
        fixedCount,
        issues: allIssues,
      });
    }

    return {
      applied: true,
      passed: !didRevise && passed,
      issues: allIssues,
      fixedCount,
      answer: didRevise ? revised : draftAnswer,
    };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    if (onToolEvent) {
      onToolEvent({ phase: 'end', name: 'red_team_audit', ok: false, passed: true, fixedCount: 0 });
    }
    return {
      applied: false,
      passed: det.hardErrors.length === 0,
      issues: det.hardErrors,
      fixedCount: 0,
      answer: draftAnswer,
    };
  }
}
