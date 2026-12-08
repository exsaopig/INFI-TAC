/**
 * Infinity N5.3 + ITS Season 18 local data loader.
 * Works identically in browser PWA (fetch + SW offline cache) and Node.js tests.
 */

const cache = {
  meta: null,
  rules: null,
  its18: null,
  glossary: null,
  fpIndex: null,
  factions: new Map(),
};

async function loadJson(relPath) {
  if (typeof window === 'undefined' && typeof process !== 'undefined') {
    const { readFile } = await import('node:fs/promises');
    const url = new URL(`../../${relPath}`, import.meta.url);
    const txt = await readFile(url, 'utf-8');
    return JSON.parse(txt);
  }
  const resp = await fetch(`./${relPath}`);
  if (!resp.ok) {
    throw new Error(`Failed to load ${relPath}: HTTP ${resp.status}`);
  }
  return resp.json();
}

export async function getMeta() {
  if (!cache.meta) {
    cache.meta = await loadJson('data/meta.json');
  }
  return cache.meta;
}

export async function getRules() {
  if (!cache.rules) {
    cache.rules = await loadJson('data/rules_n5.json');
  }
  return cache.rules;
}

export async function getIts18() {
  if (!cache.its18) {
    cache.its18 = await loadJson('data/its18_missions.json');
  }
  return cache.its18;
}

export async function getGlossary() {
  if (!cache.glossary) {
    cache.glossary = await loadJson('data/glossary_zh.json');
  }
  return cache.glossary;
}

export async function getFpIndex() {
  if (!cache.fpIndex) {
    cache.fpIndex = await loadJson('data/fp_index.json');
  }
  return cache.fpIndex;
}

export async function getFactionData(factionId) {
  const id = Number(factionId);
  if (!Number.isFinite(id)) {
    throw new Error(`Invalid factionId: ${factionId}`);
  }
  if (!cache.factions.has(id)) {
    const data = await loadJson(`data/factions/${id}.json`);
    cache.factions.set(id, data);
  }
  return cache.factions.get(id);
}

const GENERIC_NON_FACTION_WORDS = new Set([
  'army', 'force', 'forces', 'unit', 'units', 'list', 'group', 'combat', 'infinity',
  'command', 'division', 'company', 'service', 'order', 'orders', 'troops', 'corps',
  'brigade', 'security', 'contact', 'reaction', 'expeditionary', 'subsection',
  'operations', 'banner', 'white', 'steel', 'black', 'star', 'free', 'mode',
  'weapon', 'weapons', 'chart', 'table', 'about', 'blank', 'regular', 'irregular',
  'impetuous', 'lieutenant', 'mov', 'cc', 'bs', 'ph', 'wip', 'arm', 'bts', 'vita',
  'str', 'pts', 'swc', 'imperial', 'military', 'shock', 'combined', 'next', 'wave',
  'line', 'elite', 'veteran', 'support', 'character', 'mercenary', 'mercenaries',
  'garrison', 'headquarters', 'mechanized', 'warband', 'skirmisher', 'remote',
  'mobile', 'rapid', 'naval', 'police', 'department', 'bureau', 'highlander',
  'ranger', 'colonial', 'winter', 'immediate', 'capitaline', 'aggression',
  'jurisdictional', 'taskforce', 'armored', 'tactical', 'assault', 'special',
]);

function stripDiacriticsLower(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Find faction metadata by free-form English/Chinese name, slug, or numeric ID.
 * When `exactOnly` is true, only exact normalized name/slug/alias matches are accepted.
 */
export async function resolveFaction(query, { exactOnly = false } = {}) {
  const meta = await getMeta();
  if (query == null || String(query).trim() === '') return null;
  const raw = String(query).trim();

  if (/^\d+$/.test(raw)) {
    const byId = meta.factions.find((f) => f.id === Number(raw));
    if (byId) return byId;
    // Pure numeric tokens (e.g. "12" from timestamp "12:36" or "2026") must NEVER fuzzy-match "O-12"!
    return null;
  }

  const cleanKey = (s) =>
    stripDiacriticsLower(s).replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');

  const norm = cleanKey(raw);
  if (!norm) return null;

  // 1. Exact name / slug / zhAlias match (100% diacritic-, case-, space-, punctuation-insensitive)
  for (const f of meta.factions) {
    const candidates = [f.name, f.slug, ...(f.zhAliases || [])];
    for (const c of candidates) {
      const cn = cleanKey(c);
      if (cn && cn === norm) return f;
    }
  }
  if (exactOnly) return null;

  // Reject generic English words & stat headers (e.g. "PH" must NEVER match "Aleph", "Army" must NEVER match "Shock Army"!)
  const rawLower = stripDiacriticsLower(raw);
  const hasCjk = /[\u4e00-\u9fff]/.test(norm);
  if (!hasCjk && (norm.length < 3 || GENERIC_NON_FACTION_WORDS.has(norm))) {
    return null;
  }

  // 2. Boundary-safe / prefix-safe match (never allow arbitrary middle substrings like "ph" in "aleph"!)
  let best = null;
  let bestScore = 0;
  for (const f of meta.factions) {
    const candidates = [f.name, f.slug, ...(f.zhAliases || [])];
    for (const c of candidates) {
      const cn = cleanKey(c);
      if (!cn || cn.length < 2) continue;
      const candHasCjk = /[\u4e00-\u9fff]/.test(cn);
      let score = 0;

      if (norm.includes(cn)) {
        if (candHasCjk) {
          // Chinese alias inside a longer phrase (e.g. "白旗军 300分" or "阿里亚德娜 10月表")
          score = cn.length / norm.length + (cn.length >= 3 ? 0.35 : 0.2);
        } else {
          // Latin alias inside a longer phrase: require strict non-alphanumeric word boundaries
          // so "MOV" never matches "MO", "Special" never matches "SP", "Card" never matches "CA"!
          const cLower = stripDiacriticsLower(c).trim();
          const boundaryRe = new RegExp(`(?:^|[^a-z0-9])${escapeRe(cLower)}(?:$|[^a-z0-9])`, 'i');
          if (boundaryRe.test(rawLower)) {
            score = cn.length / norm.length + (cn.length >= 4 ? 0.35 : 0.2);
          }
        }
      } else if (cn.startsWith(norm)) {
        // Query is a meaningful prefix of the faction name/alias:
        // e.g. "阿里" -> "阿里亚德娜" (Ariadna), "阿列" -> "阿列夫" (Aleph), "shas" -> "shasvastii"
        if (hasCjk && norm.length >= 2) {
          score = norm.length / cn.length + 0.15;
        } else if (!hasCjk && norm.length >= 4) {
          score = norm.length / cn.length + 0.15;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        best = f;
      }
    }
  }
  return bestScore >= 0.45 ? best : null;
}

/**
 * Flatten playable options for a faction (excluding Soldiers-of-Fortune Mercs unless enabled).
 */
export function flattenFactionOptions(factionData, { includeMercs = false, includeSpecOps = false, includeTeamOps = true } = {}) {
  const rows = [];
  for (const u of factionData.units || []) {
    if (u.isMercs && !includeMercs) continue;
    if (u.isSpecOps && !includeSpecOps) continue;
    if (u.isTeamOps && !includeTeamOps) continue;
    for (const g of u.groups || []) {
      for (const o of g.options || []) {
        rows.push({
          unitId: u.id,
          idArmy: u.idArmy,
          unitName: u.name,
          isc: u.isc,
          slug: u.slug,
          category: u.category,
          isTeamOps: Boolean(u.isTeamOps),
          groupId: g.id,
          groupName: g.name,
          type: g.type,
          ava: g.ava,
          stats: g.stats,
          statFingerprint: g.statFingerprint,
          baseSkills: g.baseSkills || [],
          baseEquip: g.baseEquip || [],
          baseChars: g.baseChars || [],
          extraProfiles: g.extraProfiles || [],
          optionId: o.id,
          optionName: o.name,
          pts: o.pts,
          swc: o.swc,
          swcRaw: o.swcRaw,
          orders: o.orders || [],
          weapons: o.weapons || [],
          skills: [...(g.baseSkills || []), ...(o.skills || [])],
          optionSkills: o.skills || [],
          equip: [...(g.baseEquip || []), ...(o.equip || [])],
          flags: o.flags,
        });
      }
    }
  }
  return rows;
}
