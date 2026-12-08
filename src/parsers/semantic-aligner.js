/**
 * Universal DeepSeek Semantic List & Option Aligner (works across ALL 46 factions!).
 *
 * When a user imports a Chinese/colloquial Courtesy List PDF or rough shorthand
 * with arbitrary fan translations (e.g. "马克" -> Mk12, "灭虫器" -> Zapper,
 * "高强上尉 重机枪" -> Captain QIANG GĀO HMG), instead of relying on brittle static
 * dictionaries, this module sends ONLY the ambiguous/unmatched raw cards + real
 * N5.3 faction candidates to DeepSeek in ONE structured JSON call and validates
 * every returned (unitId, groupId, optionId) strictly against the local database.
 */

import { getFactionData, flattenFactionOptions } from '../data/db.js';
import { callDeepSeekChat } from '../harness/deepseek-client.js';

export async function semanticAlignParsedList(parsedList, settings, { forceAll = false } = {}) {
  if (!parsedList?.factionId || !settings?.apiKey?.trim()) {
    return { updatedCount: 0, parsedList };
  }

  const factionData = await getFactionData(parsedList.factionId);
  const allOptions = flattenFactionOptions(factionData, {
    includeMercs: true,
    includeSpecOps: true,
    includeTeamOps: true,
  });

  // Index real options by key for strict anti-hallucination validation
  const optByKey = new Map();
  const optsByUnit = new Map();
  for (const o of allOptions) {
    optByKey.set(`${o.unitId}:${o.groupId}:${o.optionId}`, o);
    if (!optsByUnit.has(o.unitId)) optsByUnit.set(o.unitId, []);
    optsByUnit.get(o.unitId).push(o);
  }

  // Pick entries that need DeepSeek semantic resolution:
  // 1) Unmatched entries (e.g., pure Chinese nickname or garbled OCR)
  // 2) Option-ambiguous entries (e.g., Courtesy PDF with no PTS/SWC where Chinese weapon text needs semantic mapping!)
  const targets = [];
  parsedList.entries.forEach((e, idx) => {
    if (e.isPeripheralCompanion) return;
    if (forceAll || !e.matched || (e.optionAmbiguous && (optsByUnit.get(e.unitId)?.length || 0) > 1)) {
      targets.push({ idx, entry: e });
    }
  });

  if (!targets.length) {
    return { updatedCount: 0, parsedList };
  }

  // Build compact candidate payload for DeepSeek
  const needFullRoster = targets.some((t) => !t.entry.matched || t.entry.unitId == null);
  const compactRoster = needFullRoster
    ? (factionData.units || [])
        .filter((u) => !u.isMercs && !u.isSpecOps)
        .map((u) => {
          const g0 = u.groups?.[0];
          const optSample = (g0?.options || [])
            .slice(0, 6)
            .map((o) => `(${u.id}:${g0.id}:${o.id}) ${o.name} [${o.pts}pt/${o.swc}swc] ${o.weapons.slice(0, 4).join(', ')}${o.flags?.lt ? ' [Lt]' : ''}`)
            .join(' | ');
          return `Unit ${u.id} ${u.name} (${g0?.type || ''} ${g0?.statFingerprint || ''}): ${optSample}`;
        })
        .join('\n')
    : '';

  const itemDescriptions = targets.map(({ idx, entry }) => {
    const rawSnippet = (entry.rawCardBody || entry.rawName || entry.titleLine || '').slice(0, 320);
    if (entry.matched && entry.unitId != null && optsByUnit.has(entry.unitId)) {
      const unitOpts = optsByUnit.get(entry.unitId).map((o) => ({
        key: `${o.unitId}:${o.groupId}:${o.optionId}`,
        name: o.optionName,
        pts: o.pts,
        swc: o.swc,
        weapons: o.weapons,
        skills: o.optionSkills,
        equip: o.equip,
        isLt: o.flags.lt,
      }));
      return {
        index: idx,
        rawText: rawSnippet,
        lockedUnit: entry.unitName,
        candidateOptions: unitOpts,
      };
    }
    return {
      index: idx,
      rawText: rawSnippet,
      lockedUnit: null,
    };
  });

  const sysPrompt = `你是 Infinity N5 军表语义对齐器。用户会给你一组中文/口语/OCR 军表条目，以及官方 N5.3 候选配置（每个配置有唯一 key 格式 "unitId:groupId:optionId"）。
请根据中文武器、装备、技能、名称与属性，将每个条目映射到最匹配的官方配置 key。
规则：
1. 只能从提供的候选 key 中选择，严禁编造 key！如果对手暗表（Courtesy List）没有标明尉官且同武器同时存在非尉官版和尉官版，选对应武器匹配的非尉官版或常规版（后续引擎会自动排查其尉官选项）。
2. 必须只输出合法 JSON 对象，格式：{"alignments":[{"index":0,"key":"unitId:groupId:optionId"}]}`;

  const userPayload =
    `阵营：${factionData.name} (ID ${factionData.id})\n` +
    (compactRoster ? `\n【本分队完整单位池（供未锁单位匹配）】\n${compactRoster}\n` : '') +
    `\n【待语义对齐条目】\n${JSON.stringify(itemDescriptions)}`;

  const res = await callDeepSeekChat({
    apiKey: settings.apiKey,
    baseUrl: settings.baseUrl,
    model: 'deepseek-flash',
    reasoningEffort: 'none',
    temperature: 0,
    maxTokens: 2048,
    messages: [
      { role: 'system', content: sysPrompt },
      { role: 'user', content: userPayload },
    ],
  });

  const rawContent = (res.message.content || '').trim();
  const jsonMatch = rawContent.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return { updatedCount: 0, parsedList };

  let parsedJson;
  try {
    parsedJson = JSON.parse(jsonMatch[0]);
  } catch {
    return { updatedCount: 0, parsedList };
  }

  let updatedCount = 0;
  for (const al of parsedJson.alignments || []) {
    const idx = Number(al.index);
    const opt = optByKey.get(String(al.key || '').trim());
    const entry = parsedList.entries[idx];
    if (!entry || !opt) continue;

    entry.matched = true;
    entry.matchMethod = entry.matchMethod === 'stat_fingerprint' ? 'stat_plus_ai' : 'deepseek_semantic';
    entry.confidence = 0.98;
    entry.unitId = opt.unitId;
    entry.groupId = opt.groupId;
    entry.unitName = opt.unitName;
    entry.optionId = opt.optionId;
    entry.optionName = opt.optionName;
    entry.type = opt.type;
    entry.ava = opt.ava;
    entry.stats = opt.stats;
    if (!entry.ptsVisibleInSource) {
      entry.pts = opt.pts;
      entry.swc = opt.swc;
    }
    entry.weapons = opt.weapons;
    entry.skills = opt.skills;
    entry.equip = opt.equip;
    entry.flags = opt.flags;
    // Preserve Courtesy List ambiguity so open-weapon PTS/SWC bounds stay accurate (e.g. Lt vs non-Lt)!
    entry.optionAmbiguous = !entry.ptsVisibleInSource;
    entry.hasOpenWeaponsInSource = true;
    updatedCount++;
  }

  // Recompute visible PTS / SWC totals cleanly after semantic alignment
  parsedList.estimatedVisiblePoints = parsedList.entries.reduce(
    (acc, e) => acc + (e.isPeripheralCompanion ? 0 : (e.pts || 0)),
    0
  );
  parsedList.estimatedVisibleSwc = Number(
    parsedList.entries
      .reduce((acc, e) => acc + (e.isPeripheralCompanion ? 0 : (e.swc || 0)), 0)
      .toFixed(1)
  );
  parsedList.warnings = parsedList.entries
    .filter((e) => !e.matched && !e.isPeripheralCompanion)
    .map((e) => `未匹配到库内条目: ${e.titleLine || e.rawName}`);

  return { updatedCount, parsedList };
}
