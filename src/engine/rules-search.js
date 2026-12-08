/**
 * Vector-powered instant offline search over Infinity N5.3 rules and ITS Season 18 missions.
 */

import { getRules, getIts18 } from '../data/db.js';
import { vectorSearch } from './vector-search.js';

export async function searchRulesAndMissions(query, limit = 5) {
  const [rulesDoc, itsDoc] = await Promise.all([getRules(), getIts18()]);
  const q = String(query || '').trim();
  if (!q) {
    return {
      rules: rulesDoc.entries.slice(0, limit),
      missions: itsDoc.missions.slice(0, limit),
    };
  }

  const ruleDocs = rulesDoc.entries.map((r) => ({
    id: r.id,
    text: `${r.zhTitle || ''} ${r.title || ''} ${(r.tags || []).join(' ')} ${r.summary || ''}`,
    payload: r,
  }));
  const missionDocs = itsDoc.missions.map((m) => ({
    id: m.name,
    text: `${m.zhName || ''} ${m.name || ''} ${(m.keyRoles || []).join(' ')} ${m.summary || ''}`,
    payload: m,
  }));

  return {
    rules: vectorSearch(ruleDocs, q, limit).map((x) => x.payload),
    missions: vectorSearch(missionDocs, q, limit).map((x) => x.payload),
  };
}
