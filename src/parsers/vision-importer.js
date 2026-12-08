/**
 * DeepSeek Native Vision & PDF Direct Roster Importer (`deepseek-flash`).
 *
 * Replaces fragile Google ML Kit OCR with direct multimodal recognition:
 *  1. Images / WeChat screenshots / camera photos (1 or multiple):
 *     Sent inline via `image_url` (`detail: "high"`) to `deepseek-flash`.
 *  2. PDFs (both scanned/image-only Chinese PDFs and digital Courtesy/Full PDFs):
 *     - Instant lossless shortcut if an official Corvus Belli Army Code is detected.
 *     - Primary: DeepSeek native Files API (`POST /files`, `purpose: "rich_layout_recognition"`)
 *       + `{"type": "file", "file_id": "..."}` in `chat/completions` (best-effort file cleanup in finally).
 *     - Resilient Fallback: Automatically renders PDF pages to high-res JPEG via vendored `pdf.js`
 *       and sends them via `image_url` (`detail: "high"`) if `/files` fails (e.g., third-party relay/CORS).
 *  3. Stage-2 Deterministic 46-Faction N5.3 DB Alignment:
 *     Converts structured extraction into canonical Infinity cards/lines, runs stat-fingerprint +
 *     weapon/skill/PTS alignment via `parseArmyListInput`, preserves Courtesy List `optionAmbiguous`
 *     bounds & empty hidden Combat Groups, and finishes with 1-shot `semanticAlignParsedList`.
 */

import { getMeta, resolveFaction } from '../data/db.js';
import { decodeArmyCode, extractArmyCodeFromText, looksLikeArmyCode } from './army-code.js';
import { parseArmyListInput, detectFactionFromText } from './list-parser.js';
import { semanticAlignParsedList } from './semantic-aligner.js';
import { extractTextFromPdfFile, renderPdfToImageDataUrls } from './pdf-extract.js';
import {
  callDeepSeekChat,
  uploadDeepSeekFile,
  deleteDeepSeekFile,
  DEFAULT_DEEPSEEK_MODEL,
} from '../harness/deepseek-client.js';

export const VISION_EXTRACTION_SYSTEM_PROMPT = `你是 Infinity N5.3 战棋军表（明表与对手暗表 Courtesy List）的高精度视觉与 PDF 版面解析器。
请仔细阅读图片或 PDF 中的每一页、每一栏（特别注意双栏排版），提取所有军表信息，并且**只输出一个合法的 JSON 对象**（不要 Markdown 解释文字）。

输出 JSON 严格遵循以下结构：
{
  "armyCode": null,
  "factionHint": "官方英文阵营或分队名（必须严格忠实于图/PDF标题与阵营徽章，如 Ariadna / PanOceania / Yu Jing / White Banner / Haqqislam / Nomads / Combined Army / ALEPH / O-12 / JSA；无法确认填 null）",
  "listType": "courtesy 或 full",
  "maxPoints": 300,
  "maxSwc": 6,
  "declaredPoints": null,
  "declaredSwc": null,
  "combatGroups": [
    {
      "groupNo": 1,
      "declaredRegular": 8,
      "declaredIrregular": 1,
      "declaredImpetuous": 1,
      "declaredLt": null
    }
  ],
  "units": [
    {
      "groupNo": 1,
      "count": 1,
      "zhName": "中文单位名（无中文则 null）",
      "enName": "官方英文单位名（如 Tankhunter / EPSILON Unit / LAMEDH Rebot，不确定可填 null，绝不要强行套错阵营名字）",
      "optionHint": "副标题或配置名（如 FTO / Forward Observer / Missile Launcher，无则 null）",
      "type": "LI / MI / HI / SK / WB / REM / TAG（看不出则 null）",
      "stats": {
        "mov": "4-4",
        "cc": "16",
        "bs": "13",
        "ph": "11",
        "wip": "13",
        "arm": "3",
        "bts": "3",
        "w": "1",
        "s": "2"
      },
      "weapons": ["MULTI Sniper Rifle", "Nanopulser"],
      "skills": ["Mimetism (-3)", "Forward Deployment (+8\\")"],
      "equip": ["Multispectral Visor L2"],
      "pts": null,
      "swc": null,
      "isLt": false,
      "isPeripheralCompanion": false
    }
  ]
}

铁律（严禁违反）：
1. 【双栏逐卡全扫】：军表常为双栏，在每个 Combat Group / 战斗群内必须完整读取左栏和右栏的**每一张单位卡**，不遗漏也不重复。
2. 【暗表红线】：如果是对手暗表（Courtesy List，卡片上没有印 PTS/SWC，也没有印 Lieutenant/尉官），必须输出 "listType": "courtesy"，且所有单位的 "pts": null, "swc": null, "isLt": false。**严禁自行猜测或补填隐藏的点数、SWC 或尉官！**
3. 【明表精读】：如果卡片或行尾明确印了分数与 SWC（如 27 PTS · 1.5 SWC、(1.5 | 27)，或网页打印版卡片最右端上下两行裸数字如上 36 / 下 1.5），原样填数字；明确印了 Lieutenant / 尉官 / LT 才设 "isLt": true。顶栏如 "297/6" 表示 declaredPoints=297, declaredSwc=6, maxPoints=300, maxSwc=6。
4. 【Army Code】：如果图/PDF 里印有完整的官方 Army Code 长串（以 g/e/z 开头的 base64 字符串），原样抄进 "armyCode"，否则填 null。
5. 【命令图标计数】：仔细看每个 GROUP / 战斗群标题旁的命令数（绿色正规令 Regular、黄色非正规令 Irregular、红色鲁莽令 Impetuous、金色尉官令 Lieutenant）；即使某个战斗群下方一个明面模型都没印（全是藏着的暗棋），也要在 combatGroups 里保留该组及其令数！看不见则填 null。
6. 【官方英文武器/技能/装备】：把中文武器、技能、装备尽量翻成官方 Infinity N5 英文（如 多用途狙击步枪→MULTI Sniper Rifle、登舰霰弹枪→Boarding Shotgun、闪光脉冲→Flash Pulse、红怒机枪→Red Fury、电磁卡宾枪→E/M Carbine、狂怒捕手→MadTraps、多光谱目镜2级→Multispectral Visor L2、拟态(-3)→Mimetism (-3)、深入部署(+8")→Forward Deployment (+8")、前线观测员→Forward Observer、杀手黑客装置→Killer Hacking Device、进化者黑客装置→EVO Hacking Device、辎重→Baggage、关闭器→Deactivator、链枪/碎链步枪→Chain Rifle、碎链手枪→Chain-colt、微型冲锋枪→Submachine Gun、单兵便携自动炮→Portable Autocannon、穿甲轻机枪→AP Heavy Machine Gun、轻型喷火器→Light Flamethrower、地雷抛射器→Mine Dispenser、医疗装置→MediKit、麻痹近战武器→PARA CC Weapon）。
7. 【属性表】：卡片印有 9 项属性（英文 MOV CC BS PH WIP ARM BTS VITA/STR/W S，或浏览器翻译中文「移动 近战 射击 体格 意志 护甲 护盾 生命/结构 轮廓」）时，逐格准确抄入 stats（不要把 0 看成 O，不要漏掉 MOV 中的连字符如 4-4 / 6-2 / 8-4）；如果是紧凑列表截图没有属性表，则 "stats": null。
8. 【同步附属区分】：只有无独立费用的免费同步附属副卡（标有 Peripheral (Synchronized) / 附属(同步)，如 Siriusbot / Auxbot / Antipode）才设 "isPeripheralCompanion": true；付费的 Peripheral (Servant)（2-3分）、Puppetbots、Traktor Mul 或普通遥控机 REM 一律为 false！
9. 【数量】：紧凑列表如 "2x LAMEDH" 或 "NETRODS ×3" 填对应 count；单卡逐张列出时每张 count=1。
10. 【严防阵营误判与过滤武器表】：
   - 中文阵营名务必严格对照：「阿里亚德娜 / 阿联 / 阿里」= Ariadna，「阿列夫」= ALEPH，「玉京」= Yu Jing，「白旗军」= White Banner，「泛洋」= PanOceania，「游民/游牧」= Nomads，「哈基/哈基斯兰」= Haqqislam，「联军/联合军」= Combined Army，「日分」= JSA。**绝不可把「阿里亚德娜 / 阿里」误判为 ALEPH！**
   - PDF 后半页的「武器表 / WEAPONS CHART」（表头含 名称 / 射程 / PS / B / 弹药 / S. Roll / 特征）仅是武器属性参考表，**绝对不要**将其中的武器行提取为 units！`;

export function parseJsonFromModelText(rawText) {
  const s = String(rawText || '').trim();
  if (!s) throw new Error('DeepSeek 未返回识别结果，请重试。');

  // Strip optional ```json ... ``` markdown fence
  const fenceMatch = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : s;

  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('DeepSeek 返回格式无法解析为 JSON，请重试。');
  }
}

function isValidStatBlock(stats) {
  if (!stats || typeof stats !== 'object') return false;
  const mov = String(stats.mov ?? '').trim();
  if (!/^(?:\d{1,2}\s*[-–—]\s*\d{1,2}|-)$/.test(mov)) return false;
  const nums = [stats.cc, stats.bs, stats.ph, stats.wip, stats.arm, stats.bts, stats.w, stats.s];
  let numericCount = mov === '-' ? 0 : 1;
  for (const v of nums) {
    if (v == null) return false;
    const s = String(v).trim();
    if (/^\d{1,2}$/.test(s)) numericCount++;
    else if (s !== '-') return false;
  }
  return numericCount >= 5;
}

function cleanNumOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function cleanStrList(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((x) => String(x || '').trim())
    .filter(Boolean);
}

function normalizeExtractedUnits(rawUnits) {
  const expanded = [];
  for (const u of Array.isArray(rawUnits) ? rawUnits : []) {
    if (!u || typeof u !== 'object') continue;
    const count = Math.min(10, Math.max(1, Math.round(Number(u.count) || 1)));
    const groupNo = Math.max(1, Math.min(4, Math.round(Number(u.groupNo) || 1)));
    const zhName = u.zhName ? String(u.zhName).trim() : '';
    const enName = u.enName ? String(u.enName).trim() : '';
    const optionHint = u.optionHint ? String(u.optionHint).trim() : '';
    const type = u.type ? String(u.type).trim().toUpperCase() : '';
    const weapons = cleanStrList(u.weapons);
    const skills = cleanStrList(u.skills);
    const equip = cleanStrList(u.equip);
    const pts = cleanNumOrNull(u.pts);
    const swc = cleanNumOrNull(u.swc);
    const isLt = Boolean(u.isLt);
    const isPeripheralCompanion = Boolean(u.isPeripheralCompanion);
    const hasStats = isValidStatBlock(u.stats);
    const stats = hasStats
      ? {
          mov: String(u.stats.mov).trim().replace(/[–—\s]+/g, '-'),
          cc: String(u.stats.cc).trim(),
          bs: String(u.stats.bs).trim(),
          ph: String(u.stats.ph).trim(),
          wip: String(u.stats.wip).trim(),
          arm: String(u.stats.arm).trim(),
          bts: String(u.stats.bts).trim(),
          w: String(u.stats.w).trim(),
          s: String(u.stats.s).trim(),
        }
      : null;

    if (!zhName && !enName && !stats) continue;

    for (let k = 0; k < count; k++) {
      expanded.push({
        groupNo,
        zhName,
        enName,
        optionHint,
        type,
        stats,
        weapons,
        skills,
        equip,
        pts,
        swc,
        isLt,
        isPeripheralCompanion,
      });
    }
  }
  return expanded;
}

function buildGroupHeaderLines(groupInfo) {
  const out = [`GROUP ${groupInfo.groupNo}`];
  const parts = [];
  if (groupInfo.declaredRegular != null) parts.push(`REGULAR ${groupInfo.declaredRegular}`);
  if (groupInfo.declaredIrregular != null && groupInfo.declaredIrregular > 0) {
    parts.push(`IRREGULAR ${groupInfo.declaredIrregular}`);
  }
  if (groupInfo.declaredImpetuous != null && groupInfo.declaredImpetuous > 0) {
    parts.push(`IMPETUOUS ${groupInfo.declaredImpetuous}`);
  }
  if (groupInfo.declaredLt != null && groupInfo.declaredLt > 0) {
    parts.push(`LIEUTENANT ${groupInfo.declaredLt}`);
  }
  if (parts.length) out.push(parts.join(' · '));
  return out;
}

function formatUnitCardLines(u) {
  let titleLine = u.enName || u.zhName || 'Unknown Unit';
  if (u.type) titleLine += ` / ${u.type}`;

  const lines = [titleLine];
  if (u.stats) {
    lines.push('MOV CC BS PH WIP ARM BTS VITA S');
    lines.push(
      `${u.stats.mov} ${u.stats.cc} ${u.stats.bs} ${u.stats.ph} ${u.stats.wip} ${u.stats.arm} ${u.stats.bts} ${u.stats.w} ${u.stats.s}`
    );
  }
  if (u.zhName && u.enName && u.zhName !== u.enName) {
    lines.push(u.zhName);
  }
  if (u.optionHint) {
    lines.push(u.isLt && !/lieutenant|尉官/i.test(u.optionHint) ? `${u.optionHint} (Lieutenant)` : u.optionHint);
  } else if (u.isLt) {
    lines.push('Lieutenant');
  }
  if (u.pts != null && u.swc != null) {
    lines.push(`${u.pts} PTS · ${u.swc} SWC`);
  }
  if (u.weapons.length) lines.push(`BS Weapons: ${u.weapons.join(', ')}`);
  const mergedSkills = [...u.skills];
  if (u.isPeripheralCompanion && !mergedSkills.some((s) => /synchronized|同步/i.test(s))) {
    mergedSkills.push('Peripheral (Synchronized)');
  }
  if (mergedSkills.length) lines.push(`Special Skills: ${mergedSkills.join(' · ')}`);
  if (u.equip.length) lines.push(`Equipment: ${u.equip.join(' · ')}`);
  return lines;
}

function formatUnitCompactLine(u) {
  const name = u.enName || u.zhName || 'Unknown Unit';
  const details = [];
  if (u.optionHint) details.push(u.optionHint);
  if (u.isLt && !/lieutenant|尉官/i.test(u.optionHint || '')) details.push('Lieutenant');
  if (u.weapons.length) details.push(u.weapons.join(', '));
  if (u.equip.length) details.push(u.equip.join(', '));
  if (u.skills.length) details.push(u.skills.join(', '));

  let line = details.length ? `${name} (${details.join(', ')})` : name;
  if (u.pts != null && u.swc != null) {
    line += ` (${u.swc} | ${u.pts})`;
  }
  return line;
}

/**
 * Format structured DeepSeek Vision JSON into clean canonical Infinity text
 * (also stored into the UI draft box so users can inspect or tweak).
 */
export function formatVisionExtractionToCanonicalText(extracted, { factionNameOverride = '' } = {}) {
  const units = normalizeExtractedUnits(extracted?.units);
  const maxPts = cleanNumOrNull(extracted?.maxPoints) || 300;
  const maxSwc = cleanNumOrNull(extracted?.maxSwc) || Number((maxPts / 50).toFixed(1));
  const headerFaction = factionNameOverride || String(extracted?.factionHint || '').trim() || 'Infinity N5';

  const groupMap = new Map();
  for (const g of Array.isArray(extracted?.combatGroups) ? extracted.combatGroups : []) {
    const gno = Math.max(1, Math.min(4, Math.round(Number(g?.groupNo) || 1)));
    groupMap.set(gno, {
      groupNo: gno,
      declaredRegular: cleanNumOrNull(g?.declaredRegular),
      declaredIrregular: cleanNumOrNull(g?.declaredIrregular),
      declaredImpetuous: cleanNumOrNull(g?.declaredImpetuous),
      declaredLt: cleanNumOrNull(g?.declaredLt),
    });
  }
  for (const u of units) {
    if (!groupMap.has(u.groupNo)) {
      groupMap.set(u.groupNo, {
        groupNo: u.groupNo,
        declaredRegular: null,
        declaredIrregular: null,
        declaredImpetuous: null,
        declaredLt: null,
      });
    }
  }
  if (groupMap.size === 0) {
    groupMap.set(1, {
      groupNo: 1,
      declaredRegular: null,
      declaredIrregular: null,
      declaredImpetuous: null,
      declaredLt: null,
    });
  }

  const sortedGroups = [...groupMap.values()].sort((a, b) => a.groupNo - b.groupNo);
  const lines = [headerFaction, `${maxPts} PTS | ${maxSwc} SWC`, ''];

  for (const g of sortedGroups) {
    lines.push(...buildGroupHeaderLines(g));
    const gUnits = units.filter((u) => u.groupNo === g.groupNo);
    for (const u of gUnits) {
      if (u.stats) {
        lines.push('', ...formatUnitCardLines(u));
      } else {
        lines.push(formatUnitCompactLine(u));
      }
    }
    lines.push('');
  }

  return lines.join('\n').trim();
}

/**
 * Deterministically convert DeepSeek Vision JSON into a full native N5.3 `parsedList`,
 * backed by the local 46-faction JSON database + 1-shot `semanticAlignParsedList`.
 */
export async function buildParsedListFromVisionJson(
  extracted,
  {
    overrideFactionId = null,
    maxPointsOverride = null,
    pdfTextHint = '',
    sourceType = 'deepseek_vision',
    settings = null,
    runSemanticAlign = true,
    onProgress = null,
  } = {}
) {
  if (!extracted || typeof extracted !== 'object') {
    throw new Error('识别结果为空');
  }

  // Shortcut: if the PDF/image contained a valid official Corvus Belli Army Code, decode losslessly!
  const rawCode = String(extracted.armyCode || '').trim();
  if (rawCode && looksLikeArmyCode(rawCode)) {
    try {
      const decoded = await decodeArmyCode(rawCode);
      if (decoded?.entries?.length) {
        return {
          parsed: decoded,
          canonicalText: rawCode,
          extracted,
          usedMode: 'army_code',
        };
      }
    } catch {
      // Fall through cleanly to structured unit alignment if Army Code was partially truncated
    }
  }

  const units = normalizeExtractedUnits(extracted.units);
  const effectiveMaxPts = Number(maxPointsOverride || cleanNumOrNull(extracted.maxPoints) || 300);

  // CRITICAL: Distinguish HARD user override (`overrideFactionId`) from SOFT hint (PDF text layer / LLM `factionHint`).
  // Never pass an LLM's guessed `factionHint` as a hard `factionId` override to `parseArmyListInput`,
  // otherwise the deterministic 46-faction stat-fingerprint auto-healer is bypassed!
  const hardOverrideFactionId = overrideFactionId ? Number(overrideFactionId) : null;
  let hintFactionName = '';
  if (hardOverrideFactionId) {
    const meta = await getMeta();
    const fm = (meta?.factions || []).find((f) => f.id === hardOverrideFactionId);
    hintFactionName = fm?.name || '';
  } else {
    // Prefer deterministic vector PDF header faction (e.g., "阿里亚德娜" -> Ariadna) over LLM guess if present
    const pdfFaction = pdfTextHint ? await detectFactionFromText(pdfTextHint) : null;
    const llmFaction = extracted.factionHint ? await resolveFaction(extracted.factionHint) : null;
    hintFactionName = pdfFaction?.name || llmFaction?.name || String(extracted.factionHint || '').trim();
  }

  const statUnits = units.filter((u) => Boolean(u.stats));
  const lineUnits = units.filter((u) => !u.stats);

  // Helper to build a pure stat-card or pure line-based text block so `parseArmyListInput`
  // never skips statless cards when mixed with stat cards.
  const buildSubText = (subset, asCards, factionHeader = hintFactionName) => {
    const hdr = [factionHeader || 'Infinity N5', `${effectiveMaxPts} PTS`, ''];
    const gnos = [...new Set(subset.map((u) => u.groupNo))].sort((a, b) => a - b);
    for (const gno of gnos) {
      const gMeta = (extracted.combatGroups || []).find((g) => Number(g?.groupNo) === gno) || { groupNo: gno };
      hdr.push(
        ...buildGroupHeaderLines({
          groupNo: gno,
          declaredRegular: cleanNumOrNull(gMeta.declaredRegular),
          declaredIrregular: cleanNumOrNull(gMeta.declaredIrregular),
          declaredImpetuous: cleanNumOrNull(gMeta.declaredImpetuous),
          declaredLt: cleanNumOrNull(gMeta.declaredLt),
        })
      );
      for (const u of subset.filter((x) => x.groupNo === gno)) {
        if (asCards) hdr.push('', ...formatUnitCardLines(u));
        else hdr.push(formatUnitCompactLine(u));
      }
      hdr.push('');
    }
    return hdr.join('\n').trim();
  };

  let parsed;
  const orderedSourceUnits = [];
  if (statUnits.length > 0 && lineUnits.length === 0) {
    orderedSourceUnits.push(...[...statUnits].sort((a, b) => a.groupNo - b.groupNo));
    parsed = await parseArmyListInput(buildSubText(statUnits, true), {
      factionId: hardOverrideFactionId,
      maxPointsOverride: effectiveMaxPts,
      sourceType,
    });
  } else if (statUnits.length === 0 && lineUnits.length > 0) {
    orderedSourceUnits.push(...[...lineUnits].sort((a, b) => a.groupNo - b.groupNo));
    parsed = await parseArmyListInput(buildSubText(lineUnits, false), {
      factionId: hardOverrideFactionId,
      maxPointsOverride: effectiveMaxPts,
      sourceType,
    });
  } else if (statUnits.length > 0 && lineUnits.length > 0) {
    // Mixed: parse stat-card units first (gets universal 46-faction stat-fingerprint auto-healing!),
    // then parse line-only units using the verified/healed factionId and merge without losing any card!
    const sortedStat = [...statUnits].sort((a, b) => a.groupNo - b.groupNo);
    const sortedLine = [...lineUnits].sort((a, b) => a.groupNo - b.groupNo);
    parsed = await parseArmyListInput(buildSubText(statUnits, true), {
      factionId: hardOverrideFactionId,
      maxPointsOverride: effectiveMaxPts,
      sourceType,
    });
    const extraParsed = await parseArmyListInput(
      buildSubText(lineUnits, false, parsed.factionName || hintFactionName),
      {
        factionId: parsed.factionId || hardOverrideFactionId,
        maxPointsOverride: effectiveMaxPts,
        sourceType,
      }
    );
    // Attach clean Chinese labels before group-sorting merged entries
    parsed.entries.forEach((e, i) => {
      if (sortedStat[i]?.zhName && /[\u4e00-\u9fff]/.test(sortedStat[i].zhName)) {
        e.zhLabel = sortedStat[i].zhName;
      }
    });
    extraParsed.entries.forEach((e, i) => {
      if (sortedLine[i]?.zhName && /[\u4e00-\u9fff]/.test(sortedLine[i].zhName)) {
        e.zhLabel = sortedLine[i].zhName;
      }
    });
    parsed.entries.push(...extraParsed.entries);
    parsed.entries.sort((a, b) => (a.groupNo || 1) - (b.groupNo || 1));
    parsed.warnings.push(...extraParsed.warnings);
  } else {
    // No units extracted (e.g., faction-only / empty header)
    const fallbackText = formatVisionExtractionToCanonicalText(extracted, {
      factionNameOverride: hintFactionName,
    });
    parsed = await parseArmyListInput(fallbackText, {
      factionId: hardOverrideFactionId,
      maxPointsOverride: effectiveMaxPts,
      sourceType,
    });
  }

  // Generate canonicalText AFTER stat-fingerprint faction verification/self-healing so it reflects the true faction!
  const canonicalText = formatVisionExtractionToCanonicalText(extracted, {
    factionNameOverride: parsed.factionId ? parsed.factionName : hintFactionName,
  });

  // Attach clean Chinese display labels when 1-to-1 aligned
  if (orderedSourceUnits.length === parsed.entries.length) {
    parsed.entries.forEach((e, i) => {
      const zh = orderedSourceUnits[i]?.zhName;
      if (zh && /[\u4e00-\u9fff]/.test(zh)) {
        e.zhLabel = zh;
      }
    });
  }

  // Merge declared group order metadata (including 100%-hidden Combat Groups with 0 visible units!)
  const mergedGroups = new Map();
  for (const g of parsed.combatGroups || []) {
    mergedGroups.set(g.groupNo, { ...g });
  }
  for (const eg of Array.isArray(extracted.combatGroups) ? extracted.combatGroups : []) {
    const gno = Math.max(1, Math.min(4, Math.round(Number(eg?.groupNo) || 1)));
    const reg = cleanNumOrNull(eg?.declaredRegular);
    const irr = cleanNumOrNull(eg?.declaredIrregular);
    const imp = cleanNumOrNull(eg?.declaredImpetuous);
    const lt = cleanNumOrNull(eg?.declaredLt);
    const existing = mergedGroups.get(gno) || {
      groupNo: gno,
      declaredRegular: null,
      declaredIrregular: null,
      declaredImpetuous: null,
      declaredLt: null,
      declaredOrderTotal: null,
      visibleCount: 0,
    };
    if (existing.declaredRegular == null && reg != null) existing.declaredRegular = reg;
    if (existing.declaredIrregular == null && irr != null) existing.declaredIrregular = irr;
    if (existing.declaredImpetuous == null && imp != null) existing.declaredImpetuous = imp;
    if (existing.declaredLt == null && lt != null) existing.declaredLt = lt;
    if (existing.declaredRegular != null || existing.declaredIrregular != null) {
      existing.declaredOrderTotal = (existing.declaredRegular || 0) + (existing.declaredIrregular || 0);
    }
    mergedGroups.set(gno, existing);
  }
  parsed.combatGroups = [...mergedGroups.values()]
    .sort((a, b) => a.groupNo - b.groupNo)
    .map((g) => ({
      ...g,
      visibleCount: parsed.entries.filter((e) => e.groupNo === g.groupNo && !e.isPeripheralCompanion).length,
    }));

  // Stage 2b: 1-shot DeepSeek semantic DB alignment for any unmatched or Courtesy-ambiguous unit
  const needsSemantic = parsed.entries.some(
    (e) => !e.isPeripheralCompanion && (!e.matched || (e.optionAmbiguous && !e.ptsVisibleInSource))
  );
  if (runSemanticAlign && settings?.apiKey?.trim() && parsed.factionId && needsSemantic) {
    if (typeof onProgress === 'function') {
      onProgress('DeepSeek 正在对照 N5.3 官库逐档精校武器...');
    }
    try {
      await semanticAlignParsedList(parsed, settings, { forceAll: false });
    } catch (err) {
      console.warn('Vision post-semantic align skipped:', err.message);
    }
  }

  // Tag matched entries clearly for the UI badge while preserving `stat_plus_ai` / `peripheral_fingerprint`
  for (const e of parsed.entries) {
    if (!e.matched || e.isPeripheralCompanion) continue;
    if (e.matchMethod === 'stat_fingerprint' || e.matchMethod === 'stat_near' || e.matchMethod === 'stat_plus_ai') {
      e.matchMethod = 'stat_plus_ai';
    } else if (e.matchMethod !== 'army_code') {
      e.matchMethod = 'deepseek_vision';
    }
  }

  // Recompute clean totals after merge & semantic align
  parsed.estimatedVisiblePoints = parsed.entries.reduce(
    (acc, e) => acc + (e.isPeripheralCompanion ? 0 : (e.pts || 0)),
    0
  );
  parsed.estimatedVisibleSwc = Number(
    parsed.entries
      .reduce((acc, e) => acc + (e.isPeripheralCompanion ? 0 : (e.swc || 0)), 0)
      .toFixed(1)
  );
  if (cleanNumOrNull(extracted.declaredPoints) != null) {
    parsed.declaredPoints = cleanNumOrNull(extracted.declaredPoints);
  }
  if (cleanNumOrNull(extracted.declaredSwc) != null) {
    parsed.declaredSwc = cleanNumOrNull(extracted.declaredSwc);
  }
  if (String(extracted.listType || '').toLowerCase() === 'courtesy' && !parsed.entries.some((e) => e.ptsVisibleInSource)) {
    parsed.listType = 'courtesy';
  }
  parsed.sourceType = sourceType;
  parsed.warnings = parsed.entries
    .filter((e) => !e.matched && !e.isPeripheralCompanion)
    .map((e) => `未精确匹配到库内条目: ${e.titleLine || e.rawName}`);

  return {
    parsed,
    canonicalText,
    extracted,
    usedMode: sourceType,
  };
}

async function buildUserPromptText({ overrideFactionId, maxPointsOverride, pdfTextHint, fileName }) {
  const parts = [];
  if (fileName) parts.push(`文件名：${fileName}`);
  if (overrideFactionId) {
    const meta = await getMeta();
    const fm = (meta?.factions || []).find((f) => f.id === Number(overrideFactionId));
    if (fm) {
      parts.push(`用户已指定阵营/分队：${fm.name}（请优先按该分队官方单位名对齐）`);
    }
  } else if (pdfTextHint && pdfTextHint.trim().length >= 20) {
    const detected = await detectFactionFromText(pdfTextHint);
    if (detected) {
      parts.push(`PDF 文本层检测到阵营标题：${detected.name}（请结合原图标题与阵营徽章核实，并按该阵营官方英文名输出单位）`);
    }
  }
  if (maxPointsOverride) {
    parts.push(`对局参考上限：${maxPointsOverride} PTS（若图/PDF 明确印了其他上限，以图/PDF 为准）`);
  }
  parts.push('请完整提取图/PDF 里的每一张单位卡与每个战斗群令数（忽略武器参考表），严格按约定输出单个 JSON 对象。');
  if (pdfTextHint && pdfTextHint.trim().length >= 30) {
    parts.push(`\n【PDF 辅助文字参考（仅供拼写核对，版面分栏与图标计数以原 PDF 视觉为准）】\n${pdfTextHint.slice(0, 6000)}`);
  }
  return parts.join('\n');
}

/**
 * Import 1 or more images (screenshots / WeChat photos / rendered PDF pages)
 * directly via DeepSeek native Vision (`deepseek-flash` + `image_url`).
 */
export async function importImagesWithDeepSeek({
  imageDataUrls,
  fileName = 'screenshot.jpg',
  pdfTextHint = '',
  settings,
  overrideFactionId = null,
  maxPointsOverride = null,
  sourceType = 'deepseek_vision',
  signal = null,
  onProgress = null,
}) {
  if (!settings?.apiKey?.trim()) {
    throw new Error('尚未配置 DeepSeek API Key，请先在「设置」页填入。');
  }
  const urls = (Array.isArray(imageDataUrls) ? imageDataUrls : []).filter(Boolean);
  if (!urls.length) {
    throw new Error('没有可供识别的图片。');
  }

  if (typeof onProgress === 'function') {
    onProgress(`DeepSeek 正在识图解析军表（共 ${urls.length} 张）...`);
  }

  const userText = await buildUserPromptText({
    overrideFactionId,
    maxPointsOverride,
    pdfTextHint,
    fileName,
  });

  const contentBlocks = [
    { type: 'text', text: userText },
    ...urls.map((url) => ({
      type: 'image_url',
      image_url: { url, detail: 'high' },
    })),
  ];

  const res = await callDeepSeekChat({
    apiKey: settings.apiKey,
    baseUrl: settings.baseUrl,
    model: DEFAULT_DEEPSEEK_MODEL,
    reasoningEffort: 'none',
    temperature: 0,
    maxTokens: 6144,
    timeoutMs: 95000,
    signal,
    messages: [
      { role: 'system', content: VISION_EXTRACTION_SYSTEM_PROMPT },
      { role: 'user', content: contentBlocks },
    ],
  });

  const extracted = parseJsonFromModelText(res.message.content);
  return buildParsedListFromVisionJson(extracted, {
    overrideFactionId,
    maxPointsOverride,
    pdfTextHint,
    sourceType,
    settings,
    runSemanticAlign: true,
    onProgress,
  });
}

/**
 * Import a PDF file (both scanned/image-only Chinese PDFs AND digital Courtesy/Full PDFs)
 * directly via DeepSeek native PDF API (`POST /files` with `purpose: "rich_layout_recognition"`
 * + `deepseek-flash` `{ type: "file", file_id }`), with automatic fallback to rendering pages
 * via vendored `pdf.js` -> DeepSeek Vision `image_url` if `/files` is unavailable on a custom proxy.
 */
export async function importPdfWithDeepSeek({
  pdfBlob,
  fileName = 'list.pdf',
  settings,
  overrideFactionId = null,
  maxPointsOverride = null,
  signal = null,
  onProgress = null,
  extractPdfText = extractTextFromPdfFile,
  renderPdfPages = renderPdfToImageDataUrls,
}) {
  if (!settings?.apiKey?.trim()) {
    throw new Error('尚未配置 DeepSeek API Key，请先在「设置」页填入。');
  }
  if (!pdfBlob) {
    throw new Error('缺少待解析的 PDF 文件。');
  }

  // Fast local check: extract vector text hint & check for embedded lossless Corvus Belli Army Code
  let pdfTextHint = '';
  try {
    if (typeof extractPdfText === 'function') {
      const localRes = await extractPdfText({
        name: fileName,
        arrayBuffer: () => pdfBlob.arrayBuffer(),
      });
      if (localRes?.text) {
        const embedded = extractArmyCodeFromText(localRes.text);
        if (embedded?.code) {
          try {
            const decoded = await decodeArmyCode(embedded.code);
            if (decoded?.entries?.length) {
              return {
                parsed: decoded,
                canonicalText: embedded.code,
                extracted: { armyCode: embedded.code },
                usedMode: 'army_code',
              };
            }
          } catch {
            // Continue with DeepSeek PDF recognition if Army Code decode failed
          }
        }
        if (!localRes.isScanned) {
          pdfTextHint = localRes.text;
        }
      }
    }
  } catch {
    // Non-fatal: scanned or custom-encoded PDFs go straight to DeepSeek native PDF parsing
  }

  // Primary path: DeepSeek official Files API (`purpose: "rich_layout_recognition"`)
  let uploadedFileId = null;
  try {
    if (typeof onProgress === 'function') {
      onProgress(`正在上传 PDF 至 DeepSeek 原生版面识别：${fileName}...`);
    }
    const uploaded = await uploadDeepSeekFile({
      apiKey: settings.apiKey,
      baseUrl: settings.baseUrl,
      fileBlob: pdfBlob,
      fileName,
      purpose: 'rich_layout_recognition',
      expiresSeconds: 3600,
      signal,
    });
    uploadedFileId = uploaded.id;

    if (typeof onProgress === 'function') {
      onProgress('DeepSeek 正在直读 PDF 并精校 N5.3 单位...');
    }
    const userText = await buildUserPromptText({
      overrideFactionId,
      maxPointsOverride,
      pdfTextHint,
      fileName,
    });

    const res = await callDeepSeekChat({
      apiKey: settings.apiKey,
      baseUrl: settings.baseUrl,
      model: DEFAULT_DEEPSEEK_MODEL,
      reasoningEffort: 'none',
      temperature: 0,
      maxTokens: 6144,
      timeoutMs: 110000,
      signal,
      messages: [
        { role: 'system', content: VISION_EXTRACTION_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: userText },
            { type: 'file', file_id: uploadedFileId },
          ],
        },
      ],
    });

    const extracted = parseJsonFromModelText(res.message.content);
    return await buildParsedListFromVisionJson(extracted, {
      overrideFactionId,
      maxPointsOverride,
      pdfTextHint,
      sourceType: 'deepseek_pdf',
      settings,
      runSemanticAlign: true,
      onProgress,
    });
  } catch (filesErr) {
    if (filesErr?.name === 'AbortError') throw filesErr;
    // Resilient fallback: render PDF pages via vendored pdf.js -> DeepSeek Vision `image_url`
    console.warn('DeepSeek Files API PDF path failed, falling back to page-image Vision:', filesErr.message);
    if (typeof renderPdfPages !== 'function') throw filesErr;
    if (typeof onProgress === 'function') {
      onProgress('正在将 PDF 转为高清页图交由 DeepSeek 识图...');
    }
    const rendered = await renderPdfPages(
      { name: fileName, arrayBuffer: () => pdfBlob.arrayBuffer() },
      { maxPages: 6, scale: 2.0, maxDim: 2048, quality: 0.88, onProgress }
    );
    return await importImagesWithDeepSeek({
      imageDataUrls: rendered.images,
      fileName,
      pdfTextHint,
      settings,
      overrideFactionId,
      maxPointsOverride,
      sourceType: 'deepseek_pdf_vision',
      signal,
      onProgress,
    });
  } finally {
    if (uploadedFileId) {
      deleteDeepSeekFile({
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        fileId: uploadedFileId,
      }).catch(() => {});
    }
  }
}
