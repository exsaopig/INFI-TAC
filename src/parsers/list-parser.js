/**
 * Multi-format Infinity N5 Army List parser (Courtesy Lists, Full Lists,
 * Chinese/English PDFs, Official Army Codes, and free-form shorthand text).
 *
 * Key capability: Stat-Fingerprint + PTS/SWC + Bilingual Glossary alignment
 * so even heavily fan-translated Chinese PDFs lock onto exact official N5.3
 * unit profiles deterministically without LLM hallucination.
 */

import { getFactionData, getFpIndex, getGlossary, getMeta, resolveFaction, flattenFactionOptions } from '../data/db.js';
import { decodeArmyCode, extractArmyCodeFromText, looksLikeArmyCode } from './army-code.js';

function normToken(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\u00a0\s]+/g, ' ')
    .replace(/[·•・]/g, ' ')
    .trim();
}

function stripPunct(s) {
  return normToken(s).replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
}

/**
 * Translate known Chinese Infinity N5 terms in a text block into English tokens
 * to assist matching options/weapons/skills.
 */
function extractTranslatedTerms(text, glossary) {
  const foundSkills = [];
  const foundEquip = [];
  const foundWeapons = [];
  let foundType = '';

  const src = String(text || '');
  const srcLower = src.toLowerCase();

  for (const [zh, en] of Object.entries(glossary.skills || {})) {
    if (src.includes(zh) || srcLower.includes(en.toLowerCase())) {
      foundSkills.push(en);
    }
  }
  for (const [zh, en] of Object.entries(glossary.equipment || {})) {
    if (src.includes(zh) || srcLower.includes(en.toLowerCase())) {
      foundEquip.push(en);
    }
  }
  for (const [zh, en] of Object.entries(glossary.weapons || {})) {
    if (src.includes(zh) || srcLower.includes(en.toLowerCase())) {
      foundWeapons.push(en);
    }
  }
  // Remove English weapons strictly subsumed by a more specific matched weapon (e.g. "AP Sniper Rifle" subsumes "Sniper Rifle" & "Rifle")
  const uniqueWeapons = [...new Set(foundWeapons)];
  const prunedWeapons = uniqueWeapons.filter((w) => {
    const wl = w.toLowerCase();
    const longerMatches = uniqueWeapons.filter((other) => {
      const ol = other.toLowerCase();
      return ol.length > wl.length && ol.includes(wl);
    });
    if (!longerMatches.length) return true;
    // Keep shorter weapon ONLY if it also appears outside all longer matched weapon spans (or via Chinese alias)
    let masked = srcLower;
    for (const lm of longerMatches) {
      masked = masked.split(lm.toLowerCase()).join(' ');
    }
    const esc = wl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|[^a-z0-9])${esc}(?:$|[^a-z0-9])`).test(masked)) return true;
    // Check if matched via Chinese glossary key
    for (const [zh, en] of Object.entries(glossary.weapons || {})) {
      if (en === w && src.includes(zh)) return true;
    }
    return false;
  });
  foundWeapons.length = 0;
  foundWeapons.push(...prunedWeapons);
  for (const [zh, en] of Object.entries(glossary.types || {})) {
    if (src.includes(zh) || new RegExp(`\\b${en}\\b`, 'i').test(src)) {
      foundType = en;
      break;
    }
  }

  // Forward deployment inches in text: (+8") or (+4")
  let fdInches = 0;
  const fdMatch = src.match(/(?:深入部署|前布|Forward\s*Deployment)\s*[（(]\s*\+?\s*(\d+)\s*["”″]?\s*[）)]/i);
  if (fdMatch) fdInches = Number(fdMatch[1]) || 4;
  else if (/深入部署|前布|Forward\s*Deployment/i.test(src)) fdInches = 4;

  // Mimetism & Surprise Attack
  let mimetism = 0;
  const mimMatch = src.match(/(?:拟态|Mimetism)\s*[（(]\s*(-\d+)\s*[）)]/i);
  if (mimMatch) mimetism = Number(mimMatch[1]);
  else if (/拟态|Mimetism/i.test(src)) mimetism = -3;

  let surprise = 0;
  const surMatch = src.match(/(?:偷袭攻击|Surprise\s*Attack)\s*[（(]\s*(-\d+)\s*[）)]/i);
  if (surMatch) surprise = Number(surMatch[1]);

  return {
    skills: [...new Set(foundSkills)],
    equip: [...new Set(foundEquip)],
    weapons: [...new Set(foundWeapons)],
    type: foundType,
    fdInches,
    mimetism,
    surprise,
  };
}

function buildFallbackFlagsFromText(text, terms) {
  const t = String(text || '');
  const has = (en) => terms.skills.includes(en) || terms.equip.includes(en);
  const mines = terms.weapons.filter((w) => /mine/i.test(w));
  const deployables = terms.weapons.filter((w) => /madtrap|koala|wildparrot|drop bear/i.test(w));
  if (terms.equip.includes('Deployable Repeater')) deployables.push('Deployable Repeater');

  return {
    lt: has('Lieutenant') || /(?:^|[\s·•,(（])尉官(?=$|[\s·•,)）\[【:])|\(Lieutenant\)|\bLieutenant\b|\bLT\b/i.test(t),
    ltExtra: null,
    coc: has('Chain of Command'),
    strategos: /Strategos\s*L?(\d)/i.test(t) ? Number(t.match(/Strategos\s*L?(\d)/i)[1]) : (has('Strategos') ? 1 : 0),
    counterintel: has('Counterintelligence'),
    camo: has('Camouflage'),
    camoOneUse: /迷彩\s*[（(]\s*1\s*Use|Camouflage\s*\(1\s*Use/i.test(t),
    hiddenDeploy: has('Hidden Deployment'),
    fdInches: terms.fdInches,
    infiltration: has('Infiltration') || has('Inferior Infiltration') || has('Superior Infiltration'),
    inferiorInfil: has('Inferior Infiltration'),
    superiorInfil: has('Superior Infiltration'),
    minelayer: has('Minelayer'),
    mines,
    deployables,
    decoy: has('Decoy') ? 1 : 0,
    holomask: has('Holomask'),
    holoprojector: has('Holoprojector'),
    impersonation: has('Impersonation') ? 'IMP-1' : null,
    parachutist: has('Parachutist'),
    combatJump: has('Combat Jump'),
    seedEmbryo: /Seed-Embryo/i.test(t),
    specialist: ['Doctor', 'Engineer', 'Forward Observer', 'Hacker', 'Paramedic', 'Specialist Operative', 'Chain of Command'].some(has),
    hacker: has('Hacker') || terms.equip.some((e) => /Hacking Device/i.test(e)),
    msv: terms.equip.includes('Multispectral Visor L3') ? 3 : terms.equip.includes('Multispectral Visor L2') ? 2 : terms.equip.includes('Multispectral Visor L1') ? 1 : 0,
    sensor: has('Sensor'),
    biometric: terms.equip.includes('Biometric Visor'),
    mimetism: terms.mimetism,
    surprise: terms.surprise,
    tacticalAwareness: has('Tactical Awareness'),
    nco: /\bNCO\b/i.test(t),
    mnemonica: /Mnemonica/i.test(t),
    irregular: /IRREGULAR|非正规/i.test(t),
    impetuous: has('Impetuous'),
    peripheral: has('Peripheral') || has('Synchronized'),
  };
}

/**
 * Parse a stat row like "4-4 16 13 11 13 3 3 1 2" (or full-list row with trailing SWC
 * like "4-4 14 13 12 13 3 0 1 2 1.5") into a normalized fingerprint.
 * Tolerant of common OCR quirks ("4 - 4", "4–4", "44", "O"->"0", "I"/"l"->"1").
 */
function parseStatsLine(line) {
  let cleaned = String(line || '')
    .trim()
    .replace(/[–—_~]/g, '-')
    .replace(/(\d)\s*-\s*(\d)/g, '$1-$2')
    .replace(/[·•,，]/g, ' ')
    .replace(/\s+/g, ' ');

  const rawTokens = cleaned.split(' ').filter(Boolean);
  if (rawTokens.length < 8 || rawTokens.length > 11) return null;

  // Repair OCR letter-digit confusions strictly inside numeric stat cells
  const fixNumTok = (tok, isMov = false) => {
    let t = tok.replace(/[Oo〇]/g, '0').replace(/[Il|]/g, '1');
    if (isMov && !t.includes('-') && /^[2468][2468]$/.test(t)) {
      t = `${t[0]}-${t[1]}`;
    }
    return t;
  };

  // Support 9 exact stat tokens: MOV CC BS PH WIP ARM BTS W S (+ optional trailing SWC in Full PDFs)
  let tokens = rawTokens.map((t, idx) => fixNumTok(t, idx === 0));
  // If MOV split into two separate numeric tokens like "4" "4" -> merge first two
  if (tokens.length >= 10 && !tokens[0].includes('-') && /^\d+$/.test(tokens[0]) && /^\d+$/.test(tokens[1])) {
    tokens = [`${tokens[0]}-${tokens[1]}`, ...tokens.slice(2)];
  }
  let inlineSwc = null;
  if (tokens.length === 10 && /^(?:\+?\d+(?:\.\d+)?|-)$/.test(tokens[9])) {
    const swcStr = tokens[9];
    if (swcStr === '-' || swcStr.startsWith('+')) {
      inlineSwc = 0;
    } else {
      const n = Number(swcStr);
      if (Number.isFinite(n) && n >= 0 && n <= 6) {
        inlineSwc = n;
      }
    }
    if (inlineSwc !== null) {
      tokens = tokens.slice(0, 9);
    }
  }
  if (tokens.length !== 9) return null;

  const joined = tokens.join(' ');
  const m = joined.match(
    /^(\d+(?:\.\d+)?-\d+(?:\.\d+)?|-)\s+(\d+|-)\s+(\d+|-)\s+(\d+|-)\s+(\d+|-)\s+(\d+|-)\s+(\d+|-)\s+(\d+|-)\s+(\d+|-)$/
  );
  if (!m) return null;
  const toVal = (v) => (v === '-' ? -1 : Number(v));
  const stats = {
    mov: m[1],
    cc: toVal(m[2]),
    bs: toVal(m[3]),
    ph: toVal(m[4]),
    wip: toVal(m[5]),
    arm: toVal(m[6]),
    bts: toVal(m[7]),
    w: toVal(m[8]),
    s: toVal(m[9]),
  };
  return {
    stats,
    fingerprint: `${stats.mov}|${stats.cc}|${stats.bs}|${stats.ph}|${stats.wip}|${stats.arm}|${stats.bts}|${stats.w}|${stats.s}`,
    inlineSwc,
  };
}

function isStatHeaderLine(line) {
  const raw = String(line || '').trim();
  if (!raw || raw.length > 85) return false;
  // Never misclassify a Courtesy List unit line containing RemDriver(BS=13, PH=13, BTS=6),
  // TagCom, weapons, or commas as a PDF stat-table column header!
  if (/[=＝,，]|\b(?:RemDriver|TagCom|Weapon|Pistol|Rifle|Shotgun|Submachine|Carbine|Launcher|Hacking|Combi|Flash\s+Pulse|Mine|Grenade)\b/i.test(raw)) {
    return false;
  }
  const s = raw.toUpperCase().replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B');
  let enHits = 0;
  for (const kw of ['MOV', 'CC', 'BS', 'PH', 'WIP', 'ARM', 'BTS', 'VITA', 'STR']) {
    if (new RegExp(`(?:^|\\s|\\|)${kw}(?:$|\\s|\\|)`).test(s)) enHits++;
  }
  if (enHits >= 4) return true;
  let zhHits = 0;
  for (const kw of ['移动', '近战', '射击', '体格', '意志', '护甲', '护盾', '生命', '结构', '轮廓', '移動', '近戰', '射擊', '體格', '護甲', '護盾', '結構', '輪廓']) {
    if (raw.includes(kw)) zhHits++;
  }
  return zhHits >= 4;
}

function extractInlinePtsFromStatHeader(line) {
  const m = String(line || '').trim().match(/(?:^|\s)(?:S|轮廓|輪廓)\s+(\d{1,3})\s*$/i);
  if (!m) return null;
  const pts = Number(m[1]);
  return pts >= 1 && pts <= 200 ? pts : null;
}

const CHROME_PRINT_NOISE_RE = /^(?:\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}|about:blank|Infinity\s+Army\s+list\b)/i;

/**
 * Detect faction from the header lines of a text/PDF export.
 * Two-pass scan: exact line match first (so a list title never hijacks the real faction subtitle),
 * then boundary-safe token/phrase match.
 */
export async function detectFactionFromText(text, overrideFactionId = null) {
  const meta = await getMeta();
  if (overrideFactionId) {
    const f = meta.factions.find((x) => x.id === Number(overrideFactionId));
    if (f) return f;
  }
  const topLines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 14);

  const candidates = [];
  for (const line of topLines) {
    if (CHROME_PRINT_NOISE_RE.test(line)) continue;
    if (isStatHeaderLine(line)) break;
    if (/^\d+\s*(?:PTS|POINTS)\b|^\d{2,3}\s*\/\s*\d(?:\.\d)?$|战斗群|GROUP\s*\d|REGULAR\s*\d/i.test(line)) continue;
    const strippedLine = line
      .replace(/\s+\d{2,3}\s*(?:PTS|POINTS|分|SWC).*$/i, '')
      .replace(/\s+\d{2,3}\s*\/\s*\d(?:\.\d)?\s*$/, '')
      .replace(/\s+(?:150|200|250|300|350|400)\s*$/, '')
      .trim();
    candidates.push({ line, strippedLine });
  }

  // Pass 1: Exact full-line match (e.g. "阿里亚德娜", "Operations Subsection of the SSS", "O-12")
  for (const { line, strippedLine } of candidates) {
    if (strippedLine) {
      const exactHit = await resolveFaction(strippedLine, { exactOnly: true });
      if (exactHit) return exactHit;
    }
    const exactFull = await resolveFaction(line, { exactOnly: true });
    if (exactFull) return exactFull;
  }

  // Pass 2: Safe phrase & token match (e.g. "白旗军 300分，高强...", "OSS--表2")
  for (const { line, strippedLine } of candidates) {
    if (strippedLine) {
      const hit = await resolveFaction(strippedLine);
      if (hit) return hit;
    }
    const hitFull = await resolveFaction(line);
    if (hitFull) return hitFull;
    // Also check tokens separated by whitespace / · | / — : (do NOT split on '-' so "O-12" stays intact!)
    for (const part of strippedLine.split(/[\s·|\/—:：,，、]+/)) {
      const p = part.trim();
      if (p.length >= 2) {
        const subHit = await resolveFaction(p);
        if (subHit) return subHit;
      }
    }
  }
  return null;
}

/**
 * Parse header totals (maxPoints / declaredPoints / declaredSwc).
 */
function parseHeaderTotals(text) {
  let declaredPoints = null;
  let declaredSwc = null;
  let maxPoints = 300;
  let maxSwc = 6;

  const snapCap = (d) =>
    d <= 150 ? 150 : d <= 200 ? 200 : d <= 250 ? 250 : d <= 300 ? 300 : d <= 350 ? 350 : 400;

  // Match "300/300 PTS" or "298 / 300 POINTS" (require explicit PTS/POINTS so dates like 11/30 never match!)
  const mPair = text.match(/(\d{2,3})\s*\/\s*(\d{2,3})\s*(?:PTS|POINTS)\b/i);
  if (mPair) {
    const d = Number(mPair[1]);
    const mx = Number(mPair[2]);
    if (mx >= 100 && mx <= 1000) {
      declaredPoints = d;
      maxPoints = mx;
    }
  } else {
    const mPts = text.match(/(\d{2,3})\s*(?:PTS|POINTS)\b/i);
    if (mPts) {
      const d = Number(mPts[1]);
      if (d >= 100 && d <= 1000) {
        declaredPoints = d;
        maxPoints = snapCap(d);
      }
    } else {
      // Official Infinity Army PDF header puts bare cap like "OSS--表2 300" or Full-list "297/6" on top lines
      const topLines = String(text || '').split(/\r?\n/).slice(0, 6);
      for (const ln of topLines) {
        const trimmed = ln.trim();
        if (CHROME_PRINT_NOISE_RE.test(trimmed)) continue;
        const mRatio = trimmed.match(/(?:^|\s)(\d{2,3})\s*\/\s*(\d(?:\.\d)?)\s*$/);
        if (mRatio) {
          const d = Number(mRatio[1]);
          const sw = Number(mRatio[2]);
          if (d >= 100 && d <= 450 && sw >= 0 && sw <= 9) {
            declaredPoints = d;
            declaredSwc = sw;
            maxPoints = snapCap(d);
            break;
          }
        }
        const mBare = trimmed.match(/(?:^|\s)(150|200|250|300|350|400)\s*$/);
        if (mBare) {
          const d = Number(mBare[1]);
          declaredPoints = d;
          maxPoints = snapCap(d);
          break;
        }
      }
    }
  }

  let hasExplicitMaxSwc = false;
  const mSwcPair = text.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*SWC/i);
  if (mSwcPair) {
    declaredSwc = Number(mSwcPair[1]);
    maxSwc = Number(mSwcPair[2]);
    hasExplicitMaxSwc = true;
  } else {
    const mSwc = text.match(/(\d+(?:\.\d+)?)\s*SWC\b/i);
    if (mSwc) {
      declaredSwc = Number(mSwc[1]);
    }
  }
  if (!hasExplicitMaxSwc) {
    maxSwc = Number((maxPoints / 50).toFixed(1));
  }
  return { maxPoints, maxSwc, declaredPoints, declaredSwc };
}

const OFFICIAL_UNIT_TYPE_TAIL_RE =
  /\s+(?:LI|MI|HI|TAG|REM|SK|WB|轻步兵|中型步兵|重步兵|轻步|中步|重步|散兵|侦查兵|侦察兵|战士团|突击队|遥控机|机甲)\s*$/;
const OFFICIAL_TROOP_CLASS_RE =
  /^(?:(?:Line|Regular|Veteran|Elite|Garrison|Spec\.\s*Trained|Headquarters|Support|Mechanized|Mercenary|Character|Warband|Skirmisher)(?:\s+Troops)?|人物|特殊训练部队|老兵部队|精英部队|支援部队|前线部队|雇佣兵|常备部队|指挥部队|正规部队|机械化部队|散兵部队|突击部队)$/i;
const DISCLAIMER_FOOTER_RE =
  /^(?:These pieces of information are Private|Your Troopers['’] Cost|The presence of |The contents of your Markers|The identity of |IMPORTANT:\s*Although the content)/i;
const WEAPON_CHART_RE =
  /^(?:武器表|WEAPONS?\s*CHART|WEAPON\s*TABLE|名称\s+射程\s+PS\b|NAME\s+RANGE\s+PS\b)/i;

/**
 * Re-assemble vertically interleaved OCR/PDF stat tables (both English "6 - 2\nMOV\n20\nCC..."
 * and Chrome-translated Chinese "4 - 4\n移动\n22\n近战...") back into standard 2-line stat blocks.
 */
function normalizeVerticalStatBlocks(rawLines) {
  const MOV_SET = new Set(['MOV', '移动', '移動']);
  const CC_SET = new Set(['CC', '近战', '近戰']);
  const BS_SET = new Set(['BS', '射击', '射擊']);
  const LABELS = new Set([
    'MOV', 'CC', 'BS', 'PH', 'WIP', 'ARM', 'BTS', 'VITA', 'STR', 'W', 'S',
    '移动', '近战', '射击', '体格', '意志', '护甲', '护盾', '生命', '结构', '轮廓',
    '移動', '近戰', '射擊', '體格', '護甲', '護盾', '結構', '輪廓',
  ]);
  const normLbl = (s) => String(s || '').trim().toUpperCase();
  const out = [];
  let i = 0;
  while (i < rawLines.length) {
    // Detect 9-pair vertical block: either (val, MOV/移动, val, CC/近战, ...) or (MOV/移动, val, CC/近战, val, ...)
    const isValFirst =
      i + 17 < rawLines.length &&
      MOV_SET.has(normLbl(rawLines[i + 1])) &&
      CC_SET.has(normLbl(rawLines[i + 3])) &&
      BS_SET.has(normLbl(rawLines[i + 5]));
    const isLabelFirst =
      i + 17 < rawLines.length &&
      MOV_SET.has(normLbl(rawLines[i])) &&
      CC_SET.has(normLbl(rawLines[i + 2])) &&
      BS_SET.has(normLbl(rawLines[i + 4]));

    if (isValFirst || isLabelFirst) {
      const hdrs = [];
      const vals = [];
      let ok = true;
      for (let k = 0; k < 9; k++) {
        const lbl = normLbl(rawLines[i + k * 2 + (isValFirst ? 1 : 0)]);
        const val = rawLines[i + k * 2 + (isValFirst ? 0 : 1)];
        if (!LABELS.has(lbl)) {
          ok = false;
          break;
        }
        hdrs.push(lbl);
        vals.push(val);
      }
      if (ok) {
        out.push(hdrs.join(' '));
        out.push(vals.join(' '));
        i += 18;
        continue;
      }
    }
    out.push(rawLines[i]);
    i++;
  }
  return out;
}

/**
 * Parse structured card blocks (supporting BOTH Chinese printable PDF cards AND
 * Official Infinity Army English/multilingual two-column Courtesy/Full PDF cards).
 */
function parseStructuredCards(rawLines) {
  const lines = normalizeVerticalStatBlocks(rawLines);
  const cards = [];
  const groups = [];
  let currentGroupNo = 1;

  const ensureGroup = (no) => {
    let g = groups.find((x) => x.groupNo === no);
    if (!g) {
      g = {
        groupNo: no,
        declaredRegular: null,
        declaredIrregular: null,
        declaredImpetuous: null,
        declaredLt: null,
        declaredOrderTotal: null,
      };
      groups.push(g);
    }
    return g;
  };

  // Precompute whether line index `idx` starts a new official Infinity Army card
  // (e.g. "PROBOT REM\nHacker, EVO Hacking Device\nSupport Troops\nMOV CC BS...")
  const startsOfficialCard = (idx) => {
    const ln = lines[idx];
    if (!ln || !OFFICIAL_UNIT_TYPE_TAIL_RE.test(ln)) return false;
    for (let d = 1; d <= 5 && idx + d < lines.length; d++) {
      if (isStatHeaderLine(lines[idx + d])) return true;
      if (/^(?:战斗群|COMBAT\s*GROUP|GROUP)\s*#?\s*\d+/i.test(lines[idx + d])) return false;
    }
    return false;
  };

  let prevCardEnd = -1;
  let inWeaponChart = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Group heading: "战斗群 1" / "戰鬥群 1" / "GROUP 1" / "Combat Group 2"
    const gm = line.match(/^(?:战斗群|戰鬥群|COMBAT\s*GROUP|GROUP)\s*#?\s*(\d+)/i);
    if (gm) {
      inWeaponChart = false;
      currentGroupNo = Number(gm[1]);
      ensureGroup(currentGroupNo);
      prevCardEnd = i;
      continue;
    }

    // Stop ignoring unit cards once the full-width Weapons Chart starts (Pages 2-3 of Infinity Army PDFs)
    if (WEAPON_CHART_RE.test(line)) {
      inWeaponChart = true;
      prevCardEnd = i;
      continue;
    }
    if (inWeaponChart) continue;
    if (CHROME_PRINT_NOISE_RE.test(line)) {
      prevCardEnd = i;
      continue;
    }

    // Group order summary line: "REGULAR 8 · IRREGULAR 1 · LIEUTENANT 1 · IMPETUOUS 1"
    if (/\bREGULAR\s+\d+/i.test(line) || /\bIRREGULAR\s+\d+/i.test(line)) {
      const g = ensureGroup(currentGroupNo);
      const regM = line.match(/\bREGULAR\s+(\d+)/i);
      const irrM = line.match(/\bIRREGULAR\s+(\d+)/i);
      const impM = line.match(/\bIMPETUOUS\s+(\d+)/i);
      const ltM = line.match(/\bLIEUTENANT\s+(\d+)/i);
      if (regM) g.declaredRegular = Number(regM[1]);
      if (irrM) g.declaredIrregular = Number(irrM[1]);
      if (impM) g.declaredImpetuous = Number(impM[1]);
      if (ltM) g.declaredLt = Number(ltM[1]);
      g.declaredOrderTotal = (g.declaredRegular || 0) + (g.declaredIrregular || 0);
      prevCardEnd = i;
      continue;
    }

    // Card trigger: MOV CC BS PH WIP ARM BTS ...
    if (isStatHeaderLine(line)) {
      const g = ensureGroup(currentGroupNo);

      // Extract full header block sitting ABOVE `MOV`:
      //  - Official Infinity Army PDFs put:
      //      "PROBOT REM"  (unit + type)
      //      "Hacker, EVO Hacking Device"  (option skills/equip subtitle, may wrap 1-2 lines!)
      //      "Support Troops"  (classification line)
      //  - Chinese printable PDFs put 1 line: "埃普西隆部队 / 中型步兵"
      let titleLine = '';
      let inlineTypeToken = '';
      const preHeaderOptionLines = [];
      let officialAnchorIdx = -1;
      for (let back = 1; back <= 5 && i - back > prevCardEnd; back++) {
        const cand = lines[i - back];
        if (/^(?:战斗群|COMBAT\s*GROUP|GROUP|REGULAR|IRREGULAR|INFINITY|\d+\s*PTS)/i.test(cand)) break;
        if (DISCLAIMER_FOOTER_RE.test(cand) || WEAPON_CHART_RE.test(cand) || CHROME_PRINT_NOISE_RE.test(cand)) break;
        if (OFFICIAL_UNIT_TYPE_TAIL_RE.test(cand)) {
          officialAnchorIdx = i - back;
          break;
        }
      }

      if (officialAnchorIdx >= 0) {
        const typeMatch = lines[officialAnchorIdx].match(OFFICIAL_UNIT_TYPE_TAIL_RE);
        inlineTypeToken = typeMatch ? typeMatch[0].trim() : '';
        titleLine = lines[officialAnchorIdx].replace(OFFICIAL_UNIT_TYPE_TAIL_RE, '').trim();
        for (let k = officialAnchorIdx + 1; k < i; k++) {
          const sub = lines[k].trim();
          if (sub && !OFFICIAL_TROOP_CLASS_RE.test(sub)) {
            preHeaderOptionLines.push(sub);
          }
        }
      } else if (i > 0 && i - 1 > prevCardEnd) {
        const prev = lines[i - 1];
        if (
          !/^(?:战斗群|GROUP|REGULAR|IRREGULAR|INFINITY|\d+\s*PTS)/i.test(prev) &&
          !DISCLAIMER_FOOTER_RE.test(prev) &&
          !WEAPON_CHART_RE.test(prev) &&
          !CHROME_PRINT_NOISE_RE.test(prev)
        ) {
          titleLine = prev;
        }
      }

      const inlineHeaderPts = extractInlinePtsFromStatHeader(line);

      // Next 1-3 lines should be stats numbers (stitch across lines in case OCR split a wide stat row!)
      let parsedStats = null;
      let cursor = i + 1;
      if (cursor < lines.length) {
        parsedStats = parseStatsLine(lines[cursor]);
        if (parsedStats) {
          cursor++;
        } else {
          // Try stitching up to 3 consecutive stat-like lines (digits, hyphens, spaces, O/I/l)
          const statLike = (ln) => /^[\d\s\-–—_.,·OoIl|+]+$/.test(ln) && /\d/.test(ln);
          if (statLike(lines[cursor])) {
            let combined = lines[cursor];
            let endIdx = cursor + 1;
            while (endIdx < lines.length && endIdx < cursor + 3 && statLike(lines[endIdx])) {
              combined += ' ' + lines[endIdx];
              const tryStitch = parseStatsLine(combined);
              endIdx++;
              if (tryStitch) {
                parsedStats = tryStitch;
                cursor = endIdx;
                break;
              }
            }
          }
        }
      }

      // Gather body lines until next card header, next group header, weapon chart, or page disclaimer footer
      const bodyLines = [];
      while (cursor < lines.length) {
        const cur = lines[cursor];
        if (/^INFINITY\s*·\s*\d+\s*\/\s*\d+/i.test(cur) || CHROME_PRINT_NOISE_RE.test(cur)) {
          cursor++;
          continue;
        }
        if (DISCLAIMER_FOOTER_RE.test(cur) || WEAPON_CHART_RE.test(cur)) break;
        if (/^(?:战斗群|COMBAT\s*GROUP|GROUP)\s*#?\s*\d+/i.test(cur)) break;
        if (/\bREGULAR\s+\d+/i.test(cur) && /\bIRREGULAR\b|\bLIEUTENANT\b/i.test(cur)) break;
        // Stop before next official Infinity Army card header ("YADU MI", "PROBOT REM", "坦克猎手 中步", etc.)
        if (startsOfficialCard(cursor)) break;
        // Lookahead: if NEXT line is MOV CC BS header, current line is the NEXT card's title!
        if (cursor + 1 < lines.length && isStatHeaderLine(lines[cursor + 1])) break;
        bodyLines.push(cur);
        cursor++;
      }

      const fullBodyLines = [...preHeaderOptionLines, ...bodyLines];
      const bodyText = fullBodyLines.join('\n');
      let pts = null;
      let swc = null;
      const normCostText = bodyText.replace(/(\d)\s*PTS/gi, '$1 PTS').replace(/[Oo]\s*SWC/g, '0 SWC');
      const costMatch = normCostText.match(/(\d+)\s*PTS\s*[·•.,|\/\-–—]?\s*(\d+(?:\.\d+)?)\s*SWC/i);
      if (costMatch) {
        pts = Number(costMatch[1]);
        swc = Number(costMatch[2]);
      } else {
        const altCost = normCostText.match(/\((\d+(?:\.\d+)?)\s*\|\s*(\d+)\)/);
        if (altCost) {
          swc = Number(altCost[1]);
          pts = Number(altCost[2]);
        } else if (inlineHeaderPts != null) {
          pts = inlineHeaderPts;
          if (parsedStats?.inlineSwc != null) {
            swc = parsedStats.inlineSwc;
          }
        }
      }

      const subtitle = preHeaderOptionLines.length
        ? preHeaderOptionLines.join(' ')
        : bodyLines[0] && !/^\d+\s*PTS/i.test(bodyLines[0]) && !/^(?:Equipment|Special Skills|装备|特殊技能)[:：]/i.test(bodyLines[0])
          ? bodyLines[0]
          : '';
      const rawName = [titleLine, subtitle].filter(Boolean).join(' · ') || 'Unknown Unit';
      cards.push({
        groupNo: g.groupNo,
        titleLine,
        subtitle,
        rawName,
        stats: parsedStats?.stats || null,
        statFingerprint: parsedStats?.fingerprint || null,
        pts,
        swc,
        bodyText: [inlineTypeToken ? `${titleLine} / ${inlineTypeToken}` : titleLine, ...fullBodyLines].join('\n'),
      });
      prevCardEnd = cursor - 1;
      i = cursor - 1;
    }
  }

  return { groups, cards };
}

/**
 * Parse official Infinity Army text / Courtesy text / free-form shorthand lines.
 */
function parseLineBasedList(lines, factionMeta = null) {
  const groups = [];
  const items = [];
  let currentGroupNo = 1;
  const factionNamesNorm = new Set(
    factionMeta
      ? [factionMeta.name, factionMeta.slug, ...(factionMeta.zhAliases || [])].map((x) => stripPunct(x))
      : []
  );

  const ensureGroup = (no) => {
    let g = groups.find((x) => x.groupNo === no);
    if (!g) {
      g = {
        groupNo: no,
        declaredRegular: null,
        declaredIrregular: null,
        declaredImpetuous: null,
        declaredLt: null,
        declaredOrderTotal: null,
      };
      groups.push(g);
    }
    return g;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^[-=─━]{3,}$/.test(line)) continue;
    if (WEAPON_CHART_RE.test(line)) break;
    if (CHROME_PRINT_NOISE_RE.test(line)) continue;
    if (/^INFINITY\s*·/i.test(line)) continue;
    if (/^\d+\s*PTS\s*[·|]?/i.test(line)) continue;
    if (/^Open in Infinity Army/i.test(line)) continue;
    if (/^(?:对手版军表|私人资料|射击[:：]|近战[:：]|技能[:：]|装备[:：])/.test(line)) continue;
    // Skip pure faction header line like "O-12" or "O-12 300分"
    const headerCandidate = stripPunct(line.replace(/\s+\d{2,3}\s*(?:PTS|POINTS|分|SWC).*$/i, ''));
    if (headerCandidate && factionNamesNorm.has(headerCandidate)) continue;

    // Group line: "GROUP 1 8 1 1" or "G1:" or "战斗群 2"
    const gm = line.match(/^(?:战斗群|COMBAT\s*GROUP|GROUP|G)\s*#?\s*(\d+)(.*)$/i);
    if (gm) {
      currentGroupNo = Number(gm[1]);
      const g = ensureGroup(currentGroupNo);
      const rest = gm[2].trim();
      // Official text export format: "GROUP 1   8  1  1" or single column "GROUP 1   10"
      const nums = rest.match(/^(\d+)(?:\s+(\d+))?(?:\s+(\d+))?$/);
      if (nums) {
        g.declaredRegular = Number(nums[1]);
        g.declaredIrregular = nums[2] != null ? Number(nums[2]) : 0;
        if (nums[3] != null) g.declaredImpetuous = Number(nums[3]);
        g.declaredOrderTotal = g.declaredRegular + g.declaredIrregular;
      } else {
        const regM = rest.match(/(?:REGULAR|正规)\s*(\d+)/i);
        const irrM = rest.match(/(?:IRREGULAR|非正规)\s*(\d+)/i);
        if (regM) g.declaredRegular = Number(regM[1]);
        if (irrM) g.declaredIrregular = Number(irrM[1]);
        if (g.declaredRegular != null || g.declaredIrregular != null) {
          g.declaredOrderTotal = (g.declaredRegular || 0) + (g.declaredIrregular || 0);
        }
      }
      // If user wrote shorthand like "G1: Epsilon, Nimrod, Sirius" on the same line:
      const colonRest = rest.replace(/^[:：\s]+/, '');
      if (colonRest && !nums && !/REGULAR|IRREGULAR/i.test(colonRest) && /[a-zA-Z\u4e00-\u9fff]/.test(colonRest)) {
        for (const chunk of colonRest.split(/[,，、;；]+/).map((s) => s.trim()).filter(Boolean)) {
          items.push({ groupNo: currentGroupNo, rawLine: chunk });
        }
      }
      continue;
    }

    if (/^(?:REGULAR|IRREGULAR)\s+\d+/i.test(line)) {
      const g = ensureGroup(currentGroupNo);
      const regM = line.match(/REGULAR\s+(\d+)/i);
      const irrM = line.match(/IRREGULAR\s+(\d+)/i);
      const impM = line.match(/IMPETUOUS\s+(\d+)/i);
      const ltM = line.match(/LIEUTENANT\s+(\d+)/i);
      if (regM) g.declaredRegular = Number(regM[1]);
      if (irrM) g.declaredIrregular = Number(irrM[1]);
      if (impM) g.declaredImpetuous = Number(impM[1]);
      if (ltM) g.declaredLt = Number(ltM[1]);
      g.declaredOrderTotal = (g.declaredRegular || 0) + (g.declaredIrregular || 0);
      continue;
    }

    // Skip obvious summary lines like "300 POINTS | 5.5 SWC"
    if (/^\d+\s*(?:POINTS|PTS)\b/i.test(line) || (/\bSWC\s*[:：]?\s*\d/i.test(line) && !/\(\d/.test(line))) {
      continue;
    }

    // Check quantity prefix like "2x Kappa" or "x2 Moonraker"
    const cleaned = line.replace(/^[-*•·]\s*/, '').trim();
    if (!cleaned) continue;

    // Only split comma-separated shorthand if chunks look like bare unit names (not weapon/equipment lists!)
    const weaponHint = /rifle|pistol|shotgun|grenade|mine|pulser|pulse|bow|hacking|device|madtrap|koala|fury|carbine|sniper|cc weapon|smg|submachine|riotstopper|spitfire|panzerfaust|flammenspeer|machine gun|\bhmg\b|launcher|flamethrower|zapper|e\/?mitter|e\/?marat|\bmk12\b|autocannon|thunderbolt|d-charges|medikit|baggage|repeater|tinbot|visor|pulzar|feuerbach|contender|drop bear|pitcher|dazer|chainsaw|marksman|blitzer|plasma|\bt2\b|forward observer|paramedic|doctor|engineer|lieutenant|minelayer/i;
    if (!/\(\d/.test(cleaned) && !/[\/|]/.test(cleaned) && /[，,]/.test(cleaned) && !weaponHint.test(cleaned)) {
      const parts = cleaned.split(/[，,]+/).map((s) => s.trim()).filter(Boolean);
      if (parts.length >= 3 && parts.every((p) => p.length <= 20)) {
        for (const chunk of parts) {
          items.push({ groupNo: currentGroupNo, rawLine: chunk });
        }
        continue;
      }
    }

    items.push({ groupNo: currentGroupNo, rawLine: cleaned });
  }

  ensureGroup(currentGroupNo);

  const cards = [];
  for (const it of items) {
    let count = 1;
    let body = it.rawLine;
    const qtyM = body.match(/^(\d+)\s*[xX×]\s+(.+)$/) || body.match(/^(.+?)\s*[xX×]\s*(\d+)$/);
    if (qtyM) {
      if (/^\d+$/.test(qtyM[1])) {
        count = Math.min(Number(qtyM[1]), 10);
        body = qtyM[2].trim();
      } else {
        count = Math.min(Number(qtyM[2]), 10);
        body = qtyM[1].trim();
      }
    }

    let pts = null;
    let swc = null;
    const costM = body.match(/\((\d+(?:\.\d+)?)\s*\|\s*(\d+)\)/);
    if (costM) {
      swc = Number(costM[1]);
      pts = Number(costM[2]);
    } else {
      const ptsM = body.match(/(\d+)\s*pts?\b/i);
      const swcM = body.match(/(\d+(?:\.\d+)?)\s*swc\b/i);
      if (ptsM) pts = Number(ptsM[1]);
      if (swcM) swc = Number(swcM[1]);
    }

    for (let k = 0; k < count; k++) {
      cards.push({
        groupNo: it.groupNo,
        titleLine: body,
        subtitle: '',
        rawName: body,
        stats: null,
        statFingerprint: null,
        pts,
        swc,
        bodyText: body,
      });
    }
  }
  return { groups, cards };
}

/**
 * Score how well a candidate official N5.3 option matches a parsed card.
 */
function scoreOptionMatch(card, opt, terms) {
  let score = 0;
  let method = 'fuzzy';
  const bodyNorm = normToken(card.bodyText);
  const bodyStrip = stripPunct(card.bodyText);
  const titleStrip = stripPunct(card.titleLine);
  const unitStrip = stripPunct(opt.unitName);
  const optStrip = stripPunct(opt.optionName);
  const iscStrip = stripPunct(opt.isc);
  const unitNorm = normToken(opt.unitName);
  const optNorm = normToken(opt.optionName);

  // Guard against TEAM-OPS / SPEC-OPS hijacking ordinary units unless explicitly referenced!
  if (opt.isTeamOps || opt.isSpecOps) {
    const explicitSpecial = /teamops|specops|guifeng|chandra|kaizoku|stormo|vortex|intel|indigo/.test(bodyStrip);
    if (!explicitSpecial) {
      return { score: -200, method: 'excluded_teamops' };
    }
  }

  // 1. Stat Fingerprint match (HUGE signal for Chinese/English PDF cards!)
  if (card.statFingerprint) {
    if (opt.statFingerprint === card.statFingerprint) {
      score += 120;
      method = 'stat_fingerprint';
    } else if (opt.stats && card.stats) {
      // Partial stat match (e.g. minor typo or extra profile like Siriusbot / Antipode)
      let same = 0;
      for (const k of ['mov', 'cc', 'bs', 'ph', 'wip', 'arm', 'bts', 'w', 's']) {
        if (opt.stats[k] === card.stats[k]) same++;
      }
      if (same >= 8) {
        score += 90;
        method = 'stat_near';
      } else if (same >= 7) {
        score += 45;
      }
      // Check secondary/companion profiles (e.g., Synchronized Siriusbot, Antipode, Auxbot, Devabot)
      for (const ep of opt.extraProfiles || []) {
        const epFp = ep.statFingerprint || `${ep.mov}|${ep.cc}|${ep.bs}|${ep.ph}|${ep.wip}|${ep.arm}|${ep.bts}|${ep.w}|${ep.s}`;
        if (epFp === card.statFingerprint) {
          if (ep.isCompanion) {
            return { score: 150, method: 'peripheral_fingerprint' };
          }
          score += 110;
          method = 'stat_fingerprint';
        }
      }
    }
  } else {
    // Text-based companion detection (e.g. "3x ANTIPODE" without "HANDLER", or bare "SIRIUSBOT")
    for (const ep of opt.extraProfiles || []) {
      if (!ep.isCompanion) continue;
      const epStrip = stripPunct(ep.name);
      if (epStrip.length >= 4 && titleStrip === epStrip && !/handler|controller|sirius\b/i.test(bodyNorm)) {
        return { score: 150, method: 'peripheral_fingerprint' };
      }
    }
  }

  // 2. Unit / option name match (100% diacritic-, case-, space-, and hyphen-insensitive!)
  const stopWords = new Set([
    'unit', 'the', 'and', 'force', 'squad', 'team', 'troops', 'officers', 'guard',
    'special', 'crime', 'patrol', 'highway', 'forward', 'remote', 'devices',
    'wetworks', 'detachment', 'correspondents', 'heavy', 'light', 'multi',
    'hackers', 'hacker', 'para', 'fto', 'corps', 'regiment', 'division', 'section',
    'infantry', 'tactical', 'assault', 'strike', 'support', 'armed', 'security',
  ]);
  const extractNameTokens = (normStr) => {
    const rawWords = normStr.split(/[^a-z0-9]+/).filter(Boolean);
    const out = new Set();
    for (let i = 0; i < rawWords.length; i++) {
      const w = rawWords[i];
      // Preserve single-letter hyphenated prefixes (r-drone -> rdrone, m-drone -> mdrone, k-9 -> k9)
      if (w.length === 1 && i + 1 < rawWords.length && rawWords[i + 1].length >= 2) {
        out.add(w + rawWords[i + 1]);
      }
      // Preserve numeric unit designations like "112", "mk1", "mk2", "mk4", "mk5"
      if (w === 'mk' && i + 1 < rawWords.length && /^\d+$/.test(rawWords[i + 1])) {
        out.add('mk' + rawWords[i + 1]);
      }
      if (/^\d{3}$/.test(w)) out.add(w);
      if (w.length >= 3 && !stopWords.has(w)) {
        out.add(w);
      }
    }
    return [...out];
  };

  const unitTokens = extractNameTokens(unitNorm);
  const optTokens = extractNameTokens(optNorm);
  const bodyWords = new Set(extractNameTokens(bodyNorm));
  const stem = (w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w);
  const bodyStems = new Set([...bodyWords].map(stem));
  const titleHeadStrip = stripPunct(card.titleLine.split(/[|(\/,:]/)[0] || card.titleLine);

  // Exact / space-insensitive strip match against FULL unitName first (disambiguates comma-suffixed units like
  // "JAMIE ARANTES, Netroid Rover" vs "JAMIE ARANTES, Netroid Handler" and "YOJIMBO, Motorized" vs foot!),
  // then optionName or comma-head match.
  const optStripStem = stem(optStrip);
  const unitStripStem = stem(unitStrip);
  const titleHeadStem = stem(titleHeadStrip);

  if (
    unitStrip.length >= 6 &&
    (bodyStrip.startsWith(unitStrip) || titleStrip === unitStrip || bodyStrip.startsWith(unitStripStem))
  ) {
    score += 95;
    if (method === 'fuzzy') method = 'name_exact';
  } else if (
    optStrip.length >= 4 &&
    (titleHeadStrip === optStrip ||
      titleHeadStem === optStripStem ||
      bodyStrip.startsWith(optStrip) ||
      bodyStrip.startsWith(optStripStem))
  ) {
    score += 80;
    if (method === 'fuzzy') method = 'name_exact';
  } else if (
    titleHeadStrip &&
    unitStrip.length >= 4 &&
    (titleHeadStrip === unitStrip ||
      titleHeadStem === unitStripStem ||
      titleHeadStrip.includes(unitStrip) ||
      (titleHeadStrip.length >= 4 && unitStrip.includes(titleHeadStrip)))
  ) {
    score += 75;
    if (method === 'fuzzy') method = 'name_exact';
  } else if (
    titleHeadStrip &&
    iscStrip &&
    iscStrip.length >= 4 &&
    (titleHeadStrip.includes(iscStrip) || (titleHeadStrip.length >= 4 && iscStrip.includes(titleHeadStrip)))
  ) {
    score += 70;
    if (method === 'fuzzy') method = 'name_exact';
  } else {
    let tokHits = 0;
    const allNameToks = [...new Set([...unitTokens, ...optTokens])];
    for (const tok of allNameToks) {
      const ts = stem(tok);
      if (
        bodyWords.has(tok) ||
        bodyStems.has(ts) ||
        (tok.length >= 5 && bodyStrip.includes(ts))
      ) {
        tokHits++;
      }
    }
    // Bonus if compact option name (e.g. "shangji", "daoying", "ayyar", "guijia", "rdrone") appears inside bodyStrip!
    if (optStrip.length >= 5 && (bodyStrip.includes(optStrip) || bodyStrip.includes(optStripStem))) {
      tokHits = Math.max(tokHits, 2);
    }
    if (tokHits > 0) {
      score += Math.min(72, tokHits * 34);
      if (method === 'fuzzy') method = 'name_token';
    }
  }

  // Penalize prefix-mismatched single-letter drone names (e.g. "R-DRONE" must NOT tie with "M-DRONES"!)
  const cardPrefixDrone = bodyNorm.match(/\b([a-z])[\s-]?drones?\b/);
  const optPrefixDrone = `${unitNorm} ${optNorm}`.match(/\b([a-z])[\s-]?drones?\b/);
  if (cardPrefixDrone && optPrefixDrone) {
    if (cardPrefixDrone[1] === optPrefixDrone[1]) score += 30;
    else score -= 40;
  }
  // Exact Proxy Mk.X disambiguation
  const cardProxyMk = bodyStrip.match(/mk(\d)/);
  const optProxyMk = optStrip.match(/mk(\d)/);
  if (cardProxyMk && optProxyMk) {
    if (cardProxyMk[1] === optProxyMk[1]) score += 35;
    else score -= 45;
  }

  // 3. Points & SWC exact verification
  if (card.pts != null) {
    if (opt.pts === card.pts) score += 40;
    else if (Math.abs(opt.pts - card.pts) <= 1) score += 8;
    else score -= 35;
  }
  if (card.swc != null) {
    if (Math.abs(opt.swc - card.swc) < 0.01) score += 25;
    else score -= 20;
  }

  // 4. Troop Type (LI/MI/HI/SK/WB/REM/TAG)
  if (terms.type && opt.type) {
    if (terms.type === opt.type) score += 12;
    else score -= 10;
  }

  // 5. Lieutenant tag consistency (crucial to differentiate Lt vs non-Lt options of same cost!)
  const cardHasLt = /(?:^|[\s·•,(（])尉官(?=$|[\s·•,)）\[【:])|\(Lieutenant\)|\bLieutenant\b/i.test(card.bodyText);
  if (cardHasLt) {
    if (opt.flags.lt) score += 35;
    else score -= 25;
  } else if (card.pts != null) {
    if (!opt.flags.lt) score += 6;
  }

  // 6. Weapons, Skills, Equipment overlap (normalized, NO double-scoring, exact weapon boundaries!)
  const optWeaponsBase = opt.weapons.map((w) => normToken(w.replace(/\s*\([^)]*\)/g, '').trim()));
  const optSkillsLower = opt.skills.map((s) => normToken(s));
  const optEquipLower = opt.equip.map((e) => normToken(e));

  const weaponAppearsInBody = (baseW) => {
    if (!baseW || baseW.length < 3) return false;
    const esc = baseW.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Guard against "cc weapon" matching "para cc weapon", "grenades" matching "smoke grenades",
    // "rifle" matching "sniper rifle"/"multi rifle"/"combi rifle"/"chain rifle"/"marksman rifle",
    // or "submachine gun" matching "ap submachine gun"
    if (baseW === 'cc weapon') {
      return /(?:^|[^a-z])cc weapon\b/.test(bodyNorm) && !/\b(?:para|ap|da|t2|shock|viral|exp|e\/m|monofilament)\s+cc weapon\b/.test(bodyNorm);
    }
    if (baseW === 'grenades') {
      return /(?:^|[^a-z])grenades?\b/.test(bodyNorm) && !/\b(?:smoke|eclipse|e\/m|zero-v)\s+grenades?\b/.test(bodyNorm);
    }
    if (baseW === 'rifle') {
      const stripped = bodyNorm.replace(/\b(?:combi|multi|sniper|marksman|chain|plasma|t2|viral|k1|ap|shock|breaker|adhesive launcher|hyper-rapid magnetic)\s+(?:sniper\s+|marksman\s+)?rifle\b/g, ' ');
      return /(?:^|[^a-z0-9])rifle(?:$|[^a-z0-9])/.test(stripped);
    }
    if (baseW === 'sniper rifle') {
      const stripped = bodyNorm.replace(/\b(?:multi|ap|t2|viral|k1)\s+sniper rifle\b/g, ' ');
      return /(?:^|[^a-z0-9])sniper rifle(?:$|[^a-z0-9])/.test(stripped);
    }
    if (baseW === 'submachine gun') {
      const stripped = bodyNorm.replace(/\bap\s+submachine gun\b/g, ' ');
      return /(?:^|[^a-z0-9])submachine gun(?:$|[^a-z0-9])/.test(stripped);
    }
    return new RegExp(`(?:^|[^a-z0-9])${esc}(?:$|[^a-z0-9])`).test(bodyNorm) || bodyStrip.includes(baseW.replace(/[^a-z0-9]/g, ''));
  };

  const matchedBaseWeapons = new Set();
  for (const w of terms.weapons) {
    const wl = normToken(w.replace(/\s*\([^)]*\)/g, '').trim());
    // Exact base-weapon match only (never let "AP Sniper Rifle" match "Rifle"!)
    const hitOw = optWeaponsBase.find((ow) => ow === wl);
    if (hitOw && !matchedBaseWeapons.has(hitOw)) {
      matchedBaseWeapons.add(hitOw);
      score += 14;
    }
  }
  for (const baseOw of optWeaponsBase) {
    if (baseOw.length >= 4 && !matchedBaseWeapons.has(baseOw) && weaponAppearsInBody(baseOw)) {
      matchedBaseWeapons.add(baseOw);
      score += 14;
    }
  }
  // Penalize extra unobserved PRIMARY weapons on candidate option when the card lists open weapons!
  // (Fixes Reverend Moira MULTI Rifle+Zapper being hijacked by E/M Grenade Launcher option,
  //  Galwegian Chain Rifle 5pt hijacked by Rifle+Chain Rifle 10pt, Blade-Ops 23pt hijacked by E/Mitter 30pt!)
  const hasExplicitWeaponInfo = terms.weapons.length > 0 || matchedBaseWeapons.size > 0;
  if (hasExplicitWeaponInfo) {
    const SIDEARM_OR_AUX = new Set([
      'pistol', 'heavy pistol', 'assault pistol', 'breaker pistol', 'stun pistol', 'multi pistol', 'silenced pistol',
      'boarding pistol', 'viral pistol', 'ap heavy pistol', 'smoke grenades', 'smoke grenade', 'eclipse grenades',
      'eclipse grenade', 'grenades', 'flash pulse', 'd-charges', 'nanopulser', 'drop bears', 'crazykoala',
      'madtraps', 'fastpanda', 'wildparrot', 'chest mine',
    ]);
    const uniqueOptPrimary = [...new Set(optWeaponsBase)].filter(
      (ow) =>
        ow &&
        ow.length >= 4 &&
        !SIDEARM_OR_AUX.has(ow) &&
        !/cc weapon|pistol|\bknife\b/.test(ow) &&
        (!/\bmine\b|\bmines\b|cybermine/.test(ow) || /dispenser/.test(ow))
    );
    for (const pow of uniqueOptPrimary) {
      if (!matchedBaseWeapons.has(pow) && !weaponAppearsInBody(pow)) {
        score -= 12;
      }
    }
  }
  for (const s of terms.skills) {
    const sl = normToken(s);
    if (optSkillsLower.some((os) => os.includes(sl))) score += 8;
  }
  for (const e of terms.equip) {
    const el = normToken(e);
    if (optEquipLower.some((oe) => oe.includes(el))) score += 10;
  }
  // Direct English equipment keywords (Dazer, TinBot, Motorcycle, Deployable Repeater, MediKit, etc.)
  for (const eq of optEquipLower) {
    const baseEq = eq.replace(/\s*\([^)]*\)/g, '').trim();
    if (baseEq.length >= 5 && bodyStrip.includes(baseEq.replace(/[^a-z0-9]/g, ''))) {
      score += 10;
    }
  }

  // Minelayer / Hacking Device / FTO / Paramedic / Forward Observer disambiguation
  if (/\bFTO\b/i.test(card.bodyText) && /\bFTO\b/i.test(opt.optionName)) score += 12;
  if (terms.skills.includes('Minelayer') && opt.flags.minelayer) score += 18;
  if (terms.skills.includes('Forward Observer') && optSkillsLower.some((s) => s.includes('forward observer'))) score += 12;
  if (terms.skills.includes('Chain of Command') && opt.flags.coc) score += 20;
  if (terms.equip.includes('EVO Hacking Device') && optEquipLower.some((e) => e.includes('evo'))) score += 25;
  if (terms.equip.includes('Killer Hacking Device') && optEquipLower.some((e) => e.includes('killer'))) score += 20;
  if (terms.equip.includes('Hacking Device Plus') && optEquipLower.some((e) => e.includes('hacking device plus'))) score += 20;

  // Unobserved open specialist / Motorcycle penalty (prevents plain ZHANSHI being hijacked by Zhanshi YĪSHĒNG Doctor,
  // or foot YOJIMBO being hijacked by Motorized YOJIMBO!)
  const hasOpenDetails =
    card.statFingerprint != null ||
    terms.weapons.length > 0 ||
    terms.skills.length > 0 ||
    terms.equip.length > 0 ||
    /[\/|,]/.test(card.bodyText);
  if (hasOpenDetails) {
    const checkUnobservedRole = (optHas, cardRe) => {
      if (optHas && !cardRe.test(card.bodyText)) score -= 14;
    };
    checkUnobservedRole(optSkillsLower.some((s) => /\bdoctor\b/.test(s)), /doctor|医生|medikit|医疗包|yisheng/i);
    checkUnobservedRole(optSkillsLower.some((s) => /\bengineer\b/.test(s)), /engineer|工程|gizmokit|维修包/i);
    checkUnobservedRole(optSkillsLower.some((s) => /\bparamedic\b/.test(s)), /paramedic|军医|医疗兵|medikit|医疗包|医疗装置/i);
    checkUnobservedRole(optSkillsLower.some((s) => /forward observer/.test(s)), /forward observer|前线观测|观测员|\bfo\b|flash pulse/i);
    checkUnobservedRole(opt.flags.hacker, /hacker|hacking|\bkhd\b|\bhd\b|\bhdp\b|\bevo\b|黑客/i);
    checkUnobservedRole(optEquipLower.some((e) => e.includes('motorcycle')), /motorcycle|motorized|摩托/i);
  }

  return { score, method };
}

/**
 * Language-independent universal faction detector across ALL 46 playable factions
 * using IDF-weighted stat-fingerprint voting.
 */
async function inferFactionByFingerprints(cards, meta) {
  const fps = cards.map((c) => c.statFingerprint).filter(Boolean);
  if (fps.length < 2) return null;
  const fpIndex = await getFpIndex();
  const scores = new Map();
  const hitCounts = new Map();

  for (const fp of fps) {
    const fids = fpIndex[fp];
    if (!fids || !fids.length) continue;
    // Rare fingerprints (unique to 1-2 sectorials) carry much higher vote weight than common line infantry
    const weight = 1 + Math.log(47 / fids.length);
    for (const fid of fids) {
      scores.set(fid, (scores.get(fid) || 0) + weight);
      hitCounts.set(fid, (hitCounts.get(fid) || 0) + 1);
    }
  }
  if (!scores.size) return null;

  const metaById = new Map((meta?.factions || []).map((f) => [f.id, f]));
  const ranked = [...scores.entries()]
    .map(([fid, score]) => ({
      fid,
      score,
      hits: hitCounts.get(fid) || 0,
      meta: metaById.get(fid),
    }))
    .filter((x) => x.meta)
    .sort((a, b) => {
      // Primary: most cards matched; Secondary: IDF score; Tertiary: prefer sectorial (more specific) over vanilla
      if (b.hits !== a.hits) return b.hits - a.hits;
      if (Math.abs(b.score - a.score) > 0.05) return b.score - a.score;
      return (a.meta.isVanilla ? 1 : 0) - (b.meta.isVanilla ? 1 : 0);
    });

  const best = ranked[0];
  if (!best || best.hits < Math.max(2, Math.ceil(fps.length * 0.5))) return null;
  return { meta: best.meta, hits: best.hits, totalFps: fps.length };
}

function extractCleanZhLabel(titleLine) {
  const s = String(titleLine || '').split('/')[0].trim();
  // Only keep zhLabel when it actually contains Chinese characters
  return /[\u4e00-\u9fff]/.test(s) ? s : '';
}

/**
 * Main multi-format parser entry point.
 */
export async function parseArmyListInput(inputText, { factionId = null, maxPointsOverride = null, sourceType = 'text' } = {}) {
  const raw = String(inputText || '').trim();
  if (!raw) throw new Error('请输入军表内容、PDF 或 Army Code');

  // 1. Check if standalone or embedded Corvus Belli Army Code
  if (looksLikeArmyCode(raw)) {
    return decodeArmyCode(raw);
  }
  const embedded = extractArmyCodeFromText(raw);
  if (embedded) {
    return decodeArmyCode(embedded.code);
  }

  const [glossary, meta] = await Promise.all([getGlossary(), getMeta()]);
  let factionMeta = await detectFactionFromText(raw, factionId);

  const totals = parseHeaderTotals(raw);
  const maxPoints = maxPointsOverride ? Number(maxPointsOverride) : totals.maxPoints;
  const maxSwc = Number((maxPoints / 50).toFixed(1));

  const rawLines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/\u00a0/g, ' ').trim())
    .filter(Boolean);
  const lines = normalizeVerticalStatBlocks(rawLines);

  // Detect whether this is a structured PDF card export (contains MOV CC BS header rows)
  const hasStatHeaders = lines.some(isStatHeaderLine);
  let { groups, cards } = hasStatHeaders ? parseStructuredCards(lines) : parseLineBasedList(lines, factionMeta);

  const warnings = [];

  // Universal cross-faction stat-fingerprint auto-detection & self-healing across ALL 46 factions!
  if (hasStatHeaders && !factionId) {
    const fpFactions = await inferFactionByFingerprints(cards, meta);
    if (!factionMeta && fpFactions) {
      factionMeta = fpFactions.meta;
      warnings.push(`已通过全阵营属性指纹自动识别阵营：${factionMeta.name} (${fpFactions.hits}/${fpFactions.totalFps} 命中)`);
    } else if (factionMeta && fpFactions && fpFactions.meta.id !== factionMeta.id) {
      // Check how many stat fingerprints match the header-detected faction vs fp-inferred faction
      const fpIndex = await getFpIndex();
      const fps = cards.map((c) => c.statFingerprint).filter(Boolean);
      const headerHits = fps.filter((fp) => (fpIndex[fp] || []).includes(factionMeta.id)).length;
      if (headerHits < Math.ceil(fps.length * 0.7) && fpFactions.hits > headerHits) {
        const oldName = factionMeta.name;
        factionMeta = fpFactions.meta;
        warnings.push(`阵营自动纠正：${oldName} 仅命中 ${headerHits}/${fps.length}，已自动切换为 ${factionMeta.name} (${fpFactions.hits}/${fps.length})`);
      }
    }
  }

  const factionData = factionMeta ? await getFactionData(factionMeta.id) : null;
  const allOptions = factionData
    ? flattenFactionOptions(factionData, { includeMercs: false, includeSpecOps: true, includeTeamOps: true })
    : [];

  // Re-run line-based parser if faction was unknown during initial split
  if (!hasStatHeaders && factionMeta && cards.length) {
    ({ groups, cards } = parseLineBasedList(lines, factionMeta));
  }

  const entries = [];
  if (!factionData) {
    warnings.push('未能自动识别阵营/分队，请在上方手动选择阵营以启用精确单位对齐与暗表推演。');
  }

  for (const card of cards) {
    const terms = extractTranslatedTerms(card.bodyText, glossary);
    // Explicitly detect FREE Synchronized companion peripheral cards (e.g. Siriusbot / Auxbot / Antipode).
    // NEVER auto-zero PAID Peripheral (Servant) (2-3pt) or Peripheral (Control) (Puppetbots 9-16pt) or Cyberplug!
    const isPaidPeripheralCard = /Servant|仆从|侍从|Control|控制|Cyberplug|傀儡/i.test(card.bodyText);
    const explicitPeripheralCard =
      card.pts == null &&
      !isPaidPeripheralCard &&
      /(?:附属\s*[（(]\s*同步|同步\s*附属|Synchronized|Peripheral\s*[（(]\s*Synchronized)/i.test(card.bodyText);

    if (explicitPeripheralCard) {
      const fbFlags = buildFallbackFlagsFromText(card.bodyText, terms);
      fbFlags.peripheral = true;
      entries.push({
        groupNo: card.groupNo,
        rawName: card.rawName,
        titleLine: card.titleLine,
        matched: true,
        matchMethod: 'peripheral_fingerprint',
        confidence: 1.0,
        isPeripheralCompanion: true,
        unitId: null,
        unitName: card.titleLine || card.rawName,
        optionId: null,
        optionName: 'Peripheral (Companion)',
        type: terms.type || 'REM',
        ava: null,
        stats: card.stats,
        pts: 0,
        swc: 0,
        ptsVisibleInSource: false,
        weapons: terms.weapons,
        skills: terms.skills,
        equip: terms.equip,
        flags: fbFlags,
        isRevealedLt: false,
        optionAmbiguous: false,
      });
      continue;
    }
    let bestOpt = null;
    let bestScore = -999;
    let bestMethod = 'unmatched';
    let runnerUpScore = -999;
    let isPeripheralCompanion = false;

    if (allOptions.length > 0) {
      for (const opt of allOptions) {
        const res = scoreOptionMatch(card, opt, terms);
        if (res.score > bestScore) {
          runnerUpScore = bestScore;
          bestScore = res.score;
          bestOpt = opt;
          bestMethod = res.method;
        } else if (res.score > runnerUpScore) {
          runnerUpScore = res.score;
        }
      }
      if (bestMethod === 'peripheral_fingerprint') {
        isPeripheralCompanion = true;
      }
    }

    const matched = Boolean(bestOpt && bestScore >= (card.statFingerprint ? 90 : 42));

    if (matched) {
      const confidence = Math.min(1, Number((bestScore / 180).toFixed(2)));
      // Skip duplicating a peripheral companion card's PTS/SWC (e.g. Siriusbot listed separately under Team Sirius with no PTS!)
      const effectivePts = isPeripheralCompanion && card.pts == null ? 0 : (card.pts ?? bestOpt.pts);
      const effectiveSwc = isPeripheralCompanion && card.swc == null ? 0 : (card.swc ?? bestOpt.swc);
      const isCourtesyCard = card.pts == null;

      entries.push({
        groupNo: card.groupNo,
        rawName: card.rawName,
        titleLine: card.titleLine,
        zhLabel: extractCleanZhLabel(card.titleLine),
        rawCardBody: card.bodyText,
        matched: true,
        matchMethod: bestMethod,
        confidence,
        isPeripheralCompanion,
        unitId: bestOpt.unitId,
        groupId: bestOpt.groupId,
        unitName: bestOpt.unitName,
        optionId: bestOpt.optionId,
        optionName: bestOpt.optionName,
        type: bestOpt.type,
        ava: bestOpt.ava,
        stats: bestOpt.stats,
        pts: isCourtesyCard ? bestOpt.pts : effectivePts,
        swc: isCourtesyCard ? bestOpt.swc : effectiveSwc,
        ptsVisibleInSource: card.pts != null,
        hasOpenWeaponsInSource:
          terms.weapons.length > 0 ||
          /射击:|Shooting:|BS Weapons|Rifle|Shotgun|Machine Gun|\bHMG\b|Sniper|\bMSR\b|Launcher|Submachine|\bSMG\b|Riotstopper|Red Fury|Spitfire|Feuerbach|Flash Pulse|Hacking Device|Autocannon|Thunderbolt|\bMk12\b|Pulzar|Zapper|Pitcher|Molotok|Ohotnik|Contender|Blitzer|Flamethrower|Chain Rifle|Chain[- ]?colt|\bBow\b|Carbine|Marksman|Missile|Rocket|Panzerfaust|Flammenspeer|Nanopulser|Madtrap|Koala|WildParrot|TinBot|Repeater|Sensor|RemDriver|TAGCom|E\/Marat|E\/Mitter|Baggage|Deactivator|Minesweeper|MediKit|GizmoKit|Forward Observer|Paramedic|Doctor|Engineer/i.test(
            card.bodyText
          ),
        weapons: bestOpt.weapons,
        skills: bestOpt.skills,
        equip: bestOpt.equip,
        flags: bestOpt.flags,
        isRevealedLt: Boolean(bestOpt.flags.lt && /(?:^|[\s·•,(（])尉官(?=$|[\s·•,)）\[【:])|\(Lieutenant\)|\bLieutenant\b/i.test(card.bodyText)),
        optionAmbiguous: isCourtesyCard || Math.abs(bestScore - runnerUpScore) <= 6,
      });
    } else {
      // Preserve full parsed card even when unit is brand-new / not matched in DB
      const fbFlags = buildFallbackFlagsFromText(card.bodyText, terms);
      const isCompanion = fbFlags.peripheral && card.pts == null;
      entries.push({
        groupNo: card.groupNo,
        rawName: card.rawName,
        titleLine: card.titleLine,
        zhLabel: extractCleanZhLabel(card.titleLine),
        rawCardBody: card.bodyText,
        matched: false,
        matchMethod: card.statFingerprint ? 'pdf_unmatched_preserved' : 'unmatched',
        confidence: 0,
        isPeripheralCompanion: isCompanion,
        unitId: null,
        unitName: card.titleLine || card.rawName,
        optionId: null,
        optionName: card.subtitle || '',
        type: terms.type || '',
        ava: null,
        stats: card.stats,
        pts: card.pts ?? 0,
        swc: card.swc ?? 0,
        ptsVisibleInSource: card.pts != null,
        weapons: terms.weapons,
        skills: terms.skills,
        equip: terms.equip,
        flags: fbFlags,
        isRevealedLt: fbFlags.lt,
        optionAmbiguous: true,
      });
      if (!isCompanion) {
        warnings.push(`未精确匹配到库内条目（已保留原始属性）: ${card.titleLine || card.rawName}`);
      }
    }
  }

  // Determine whether this input looks like a Full List or Courtesy List (暗表)
  const hasVisibleCost = entries.some((e) => e.ptsVisibleInSource);
  const hasExplicitLt = entries.some((e) => e.isRevealedLt);
  const hasPrivateSkillsVisible = entries.some(
    (e) => e.flags && (e.flags.coc || e.flags.hiddenDeploy || e.flags.combatJump || e.flags.holomask)
  );
  const listType = hasExplicitLt || (hasVisibleCost && hasPrivateSkillsVisible) ? 'full' : 'courtesy';

  // Compute group counts
  const combatGroups = groups.map((g) => {
    const members = entries.filter((e) => e.groupNo === g.groupNo && !e.isPeripheralCompanion);
    return {
      ...g,
      visibleCount: members.length,
    };
  });

  const sumPts = entries.reduce((acc, e) => acc + (e.isPeripheralCompanion ? 0 : (e.pts || 0)), 0);
  const sumSwc = Number(entries.reduce((acc, e) => acc + (e.isPeripheralCompanion ? 0 : (e.swc || 0)), 0).toFixed(1));

  // Extract a friendly title from first line
  const firstLine = lines[0] || '';
  const title = !isStatHeaderLine(firstLine) && firstLine.length <= 60 ? firstLine : (factionData?.name || 'Imported List');

  return {
    sourceType,
    listType,
    title,
    factionId: factionData?.id ?? null,
    factionName: factionData?.name ?? '未识别阵营',
    maxPoints,
    maxSwc,
    declaredPoints: totals.declaredPoints ?? sumPts,
    declaredSwc: totals.declaredSwc ?? sumSwc,
    estimatedVisiblePoints: sumPts,
    estimatedVisibleSwc: sumSwc,
    combatGroups,
    entries,
    warnings,
  };
}
