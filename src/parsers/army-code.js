/**
 * Corvus Belli Infinity N5 Army Code binary decoder.
 * Supports both raw Base64 and URL-encoded Base64 codes, N5 Spec-Ops modifier
 * flags, and legacy pre-modifier layouts.
 */

import { getFactionData, flattenFactionOptions } from '../data/db.js';

function decodeBase64ToBytes(code) {
  const trimmed = String(code || '').trim().replace(/\s+/g, '');
  if (!trimmed) throw new Error('Army Code 为空');

  const tryDecode = (b64) => {
    const clean = b64.replace(/-/g, '+').replace(/_/g, '/');
    const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
    const full = clean + pad;
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(full, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const bin = atob(full);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };

  // If URL-encoded (%2B, %2F, %3D), decode percent escapes while preserving literal '+'
  const candidates = [];
  if (/%[0-9A-Fa-f]{2}/.test(trimmed)) {
    try {
      candidates.push(decodeURIComponent(trimmed.replace(/\+/g, '%2B')));
    } catch {
      // ignore
    }
  }
  candidates.push(trimmed);

  for (const cand of candidates) {
    try {
      const bytes = tryDecode(cand);
      if (bytes.length >= 6) return bytes;
    } catch {
      // try next
    }
  }
  throw new Error('无法解码 Army Code Base64 内容');
}

class Reader {
  constructor(bytes, pos = 0) {
    this.bytes = bytes;
    this.pos = pos;
  }
  get remaining() {
    return this.bytes.length - this.pos;
  }
  readInt() {
    if (this.pos >= this.bytes.length) throw new Error('Unexpected EOF reading int');
    const b0 = this.bytes[this.pos++];
    if ((b0 & 0x80) === 0) return b0;
    if (this.pos >= this.bytes.length) throw new Error('Unexpected EOF reading 2-byte int');
    const b1 = this.bytes[this.pos++];
    return ((b0 & 0x7f) << 8) | b1;
  }
  readString() {
    const len = this.readInt();
    if (len === 0) return '';
    if (this.pos + len > this.bytes.length) throw new Error('Unexpected EOF reading string');
    const slice = this.bytes.subarray(this.pos, this.pos + len);
    this.pos += len;
    return new TextDecoder('utf-8').decode(slice);
  }
}

function parseCombatGroups(bytes, startPos, groupCount, withModifierFlag) {
  const r = new Reader(bytes, startPos);
  const groups = [];
  for (let g = 0; g < groupCount; g++) {
    const groupNumber = r.readInt();
    const version = r.readInt();
    let isReinforcement = false;
    if (version === 1) {
      isReinforcement = r.readInt() === 1;
    } else if (version !== 0) {
      throw new Error(`Unknown group version ${version}`);
    }
    const memberCount = r.readInt();
    const members = [];
    for (let m = 0; m < memberCount; m++) {
      const slotIndex = r.readInt();
      const unitId = r.readInt();
      const groupId = r.readInt();
      const optionId = r.readInt();
      if (unitId <= 0) throw new Error(`Invalid unitId ${unitId}`);
      const classicSpecOps = r.readInt();
      if (classicSpecOps === 1) {
        // 8 fixed ints + 4 length-prefixed int lists
        for (let k = 0; k < 8; k++) r.readInt();
        for (let l = 0; l < 4; l++) {
          const cnt = r.readInt();
          for (let j = 0; j < cnt; j++) r.readInt();
        }
      } else if (classicSpecOps !== 0) {
        throw new Error(`Invalid specOpsFlag ${classicSpecOps}`);
      }
      const modifiers = [];
      if (withModifierFlag) {
        const modFlag = r.readInt();
        if (modFlag === 1) {
          const modCount = r.readInt();
          for (let k = 0; k < modCount; k++) {
            modifiers.push(r.readString());
          }
        } else if (modFlag !== 0) {
          throw new Error(`Invalid modifierFlag ${modFlag}`);
        }
      }
      members.push({ slotIndex, unitId, groupId, optionId, modifiers });
    }
    groups.push({ groupNumber, isReinforcement, members });
  }
  if (r.remaining !== 0) {
    throw new Error(`Trailing bytes: ${r.remaining}`);
  }
  return groups;
}

export function looksLikeArmyCode(text) {
  const s = String(text || '').trim();
  if (!s || s.includes('\n') || s.length < 16 || s.length > 1200) return false;
  return /^[A-Za-z0-9+/=_%-]+$/.test(s);
}

/**
 * Extract an army code token even if embedded in an Infinity Army text export block.
 */
export function extractArmyCodeFromText(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (looksLikeArmyCode(line) && line.length >= 24) {
      try {
        const decoded = decodeArmyCodeRaw(line);
        if (decoded && decoded.sectorialId > 0 && decoded.combatGroups.length > 0) {
          return { code: line, decoded };
        }
      } catch {
        // not a valid code
      }
    }
  }
  return null;
}

export function decodeArmyCodeRaw(code) {
  const bytes = decodeBase64ToBytes(code);
  const header = new Reader(bytes, 0);
  const sectorialId = header.readInt();
  const sectorialSlug = header.readString();
  const armyName = header.readString().trim();
  const maxPoints = header.readInt();
  const groupCount = header.readInt();
  if (groupCount <= 0 || groupCount > 10 || maxPoints <= 0 || maxPoints > 2000) {
    throw new Error('Army Code 头部字段无效');
  }

  let combatGroups;
  try {
    combatGroups = parseCombatGroups(bytes, header.pos, groupCount, true);
  } catch {
    combatGroups = parseCombatGroups(bytes, header.pos, groupCount, false);
  }

  return {
    sectorialId,
    sectorialSlug,
    armyName,
    maxPoints,
    combatGroups,
  };
}

export async function decodeArmyCode(code) {
  const raw = decodeArmyCodeRaw(code);
  const factionData = await getFactionData(raw.sectorialId);
  const allOptions = flattenFactionOptions(factionData, {
    includeMercs: true,
    includeSpecOps: true,
    includeTeamOps: true,
  });

  // Index by primary (unitId, groupId, optionId), with non-overwriting fallback by (idArmy, groupId, optionId),
  // PLUS unit-level lookup for paired multi-group units encoded with groupId === 0 (e.g. Mirage-5, Polaris Team, Jazz & Billie)
  const index = new Map();
  const armyFallbackIndex = new Map();
  const groupsByUnitId = new Map();
  const groupsByArmyId = new Map();
  for (const opt of allOptions) {
    index.set(`${opt.unitId}:${opt.groupId}:${opt.optionId}`, opt);
    if (!groupsByUnitId.has(opt.unitId)) groupsByUnitId.set(opt.unitId, new Map());
    const gm = groupsByUnitId.get(opt.unitId);
    if (!gm.has(opt.groupId)) gm.set(opt.groupId, []);
    gm.get(opt.groupId).push(opt);

    if (opt.idArmy && opt.idArmy !== opt.unitId) {
      const fk = `${opt.idArmy}:${opt.groupId}:${opt.optionId}`;
      if (!armyFallbackIndex.has(fk)) armyFallbackIndex.set(fk, opt);
      if (!groupsByArmyId.has(opt.idArmy)) groupsByArmyId.set(opt.idArmy, new Map());
      const agm = groupsByArmyId.get(opt.idArmy);
      if (!agm.has(opt.groupId)) agm.set(opt.groupId, []);
      agm.get(opt.groupId).push(opt);
    }
  }

  const resolvePairedUnitHits = (m) => {
    const gm = groupsByUnitId.get(m.unitId) || groupsByArmyId.get(m.unitId);
    if (!gm || gm.size === 0) return [];
    const sortedGids = [...gm.keys()].sort((a, b) => a - b);
    const hits = [];
    for (const gid of sortedGids) {
      const gOpts = gm.get(gid) || [];
      if (!gOpts.length) continue;
      // Paired unit optionId selects the matching option in the variable group and defaults to group's first option in fixed companion group
      const exact = gOpts.find((o) => o.optionId === m.optionId);
      hits.push(exact || gOpts[0]);
    }
    return hits;
  };

  const combatGroups = [];
  const entries = [];
  let totalPts = 0;
  let totalSwc = 0;

  raw.combatGroups.forEach((cg, idx) => {
    const groupNo = idx + 1;
    let reg = 0;
    let irreg = 0;
    let imp = 0;
    let lt = 0;
    const members = [];

    for (const m of cg.members) {
      const k = `${m.unitId}:${m.groupId}:${m.optionId}`;
      let resolvedHits = [];
      if (m.groupId === 0) {
        resolvedHits = resolvePairedUnitHits(m);
      } else {
        const single = index.get(k) || armyFallbackIndex.get(k) || null;
        if (single) resolvedHits = [single];
      }
      if (!resolvedHits.length) resolvedHits = [null];

      for (const hit of resolvedHits) {
        const entry = {
          groupNo,
          rawName: hit ? `${hit.unitName} (${hit.optionName})` : `Unit#${m.unitId}:${m.groupId}:${m.optionId}`,
          matched: Boolean(hit),
          matchMethod: hit ? 'army_code' : 'unmatched',
          confidence: hit ? 1.0 : 0,
          unitId: hit?.unitId ?? m.unitId,
          groupId: hit?.groupId ?? m.groupId,
          unitName: hit?.unitName ?? `Unknown#${m.unitId}`,
          optionId: hit?.optionId ?? m.optionId,
          optionName: hit?.optionName ?? '',
          type: hit?.type ?? '',
          ava: hit?.ava ?? null,
          stats: hit?.stats ?? null,
          pts: hit?.pts ?? 0,
          swc: hit?.swc ?? 0,
          ptsVisibleInSource: true,
          hasOpenWeaponsInSource: true,
          optionAmbiguous: false,
          weapons: hit?.weapons ?? [],
          skills: hit?.skills ?? [],
          equip: hit?.equip ?? [],
          flags: hit?.flags ?? null,
          isRevealedLt: Boolean(hit?.flags?.lt),
        };
        if (hit) {
          totalPts += hit.pts;
          totalSwc += hit.swc;
          if (hit.flags.generatesOrder !== false) {
            if (hit.flags.irregular) irreg += 1;
            else if (!hit.flags.peripheral) reg += 1;
          }
          if (hit.flags.impetuous) imp += 1;
          if (hit.flags.lt) lt += 1;
        }
        members.push(entry);
        entries.push(entry);
      }
    }

    combatGroups.push({
      groupNo,
      isReinforcement: cg.isReinforcement,
      declaredRegular: reg,
      declaredIrregular: irreg,
      declaredImpetuous: imp,
      declaredLt: lt,
      declaredOrderTotal: reg + irreg,
      visibleCount: members.length,
    });
  });

  const hasPrivateInfo = entries.some(
    (e) => e.flags && (e.flags.lt || e.flags.hiddenDeploy || e.flags.combatJump || e.flags.holomask || e.flags.coc)
  );

  return {
    sourceType: 'army_code',
    listType: hasPrivateInfo ? 'full' : 'courtesy',
    title: raw.armyName || factionData.name,
    factionId: factionData.id,
    factionName: factionData.name,
    maxPoints: raw.maxPoints,
    maxSwc: Number((raw.maxPoints / 50).toFixed(1)),
    declaredPoints: totalPts,
    declaredSwc: Number(totalSwc.toFixed(1)),
    combatGroups,
    entries,
    warnings: entries.filter((e) => !e.matched).map((e) => `未能在数据库中匹配: ${e.rawName}`),
  };
}
