import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeArmyCode, decodeArmyCodeRaw, extractArmyCodeFromText } from '../src/parsers/army-code.js';

const NEXT_WAVE_N5_CODE =
  'gl0JbmV4dC13YXZlCk5leHQgV2F2ZSCBLAEBAQAIAIdHAQUAAACHOgEEAAAAh0UBBgAAAIdDAQEAAACHRAECAAAAh1QBCAAAAIdcAQIAAACHXgECAAA%3D';

test('decodes official N5 Next Wave Army Code (URL-encoded Base64)', async () => {
  const raw = decodeArmyCodeRaw(NEXT_WAVE_N5_CODE);
  assert.equal(raw.sectorialId, 605); // Next Wave
  assert.equal(raw.sectorialSlug, 'next-wave');
  assert.equal(raw.maxPoints, 300);
  assert.equal(raw.combatGroups.length, 1);
  assert.equal(raw.combatGroups[0].members.length, 8);

  const parsed = await decodeArmyCode(NEXT_WAVE_N5_CODE);
  assert.equal(parsed.factionId, 605);
  assert.equal(parsed.entries.length, 8);
  assert.ok(parsed.entries.every((e) => e.matched), 'All Next Wave units should match N5.3 faction DB');
  assert.ok(parsed.declaredPoints > 0 && parsed.declaredPoints <= 300);
});

test('extracts embedded Army Code from copied text block', () => {
  const text = `
Next Wave
──────────────────────────────────────────────────
GROUP 1
${NEXT_WAVE_N5_CODE}
Open in Infinity Army
  `;
  const hit = extractArmyCodeFromText(text);
  assert.ok(hit);
  assert.equal(hit.decoded.sectorialId, 605);
});

const ALEPH_GHILLIED_CODE =
  'gr0FYWxlcGgXQUxFUEgtLUFsbCBHaGlsbGllZCBVUCGBLAIBAQAJAIJLAQMAAACCSwEDAAAAh5YBAgAAADsBBgAAAIJaAQMAAACHcgECAAAAg7YBAgAAAISWAQQAAACCUQEBAAACAQAGAIJjAYhhAAAAh0ABBAAAAIJRAQEAAACCUwEBAAAAglMBAQAAAIJTAQEAAA%3D%3D';

test('decodes ALEPH All Ghillied UP! Army Code with official Shadowcrow (1942:1:2), Nagas (59:1:6), and 3x Netrods (deploymentPhaseCombatJump)', async () => {
  const parsed = await decodeArmyCode(ALEPH_GHILLIED_CODE);
  assert.equal(parsed.factionId, 701);
  assert.equal(parsed.entries.length, 15);
  assert.equal(parsed.warnings.length, 0, 'Every unit including Shadowcrow 1942 and Nagas 59 must match');
  assert.ok(parsed.entries.every((e) => e.matched));
  assert.equal(parsed.declaredPoints, 300);
  assert.equal(parsed.declaredSwc, 6.0);

  const shadowcrow = parsed.entries.find((e) => e.unitId === 1942);
  assert.ok(shadowcrow, 'Shadowcrow Operator must match official CB unitId 1942');
  assert.equal(shadowcrow.optionId, 2);
  assert.equal(shadowcrow.pts, 31);
  assert.ok(shadowcrow.weapons.includes('Drop Bears'));

  const naga = parsed.entries.find((e) => e.unitId === 59);
  assert.ok(naga && /NAGAS/i.test(naga.unitName), 'unitId 59 must match NAGAS, never overwritten by Shukra idArmy=59');
  assert.equal(naga.optionId, 6);
  assert.equal(naga.pts, 29);

  const netrods = parsed.entries.filter((e) => e.unitId === 595);
  assert.equal(netrods.length, 3);
  assert.ok(netrods.every((n) => n.flags?.deploymentPhaseCombatJump === true));
});
