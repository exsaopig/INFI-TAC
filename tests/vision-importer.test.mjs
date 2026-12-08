import test from 'node:test';
import assert from 'node:assert/strict';
import {
  importImagesWithDeepSeek,
  importPdfWithDeepSeek,
  buildParsedListFromVisionJson,
} from '../src/parsers/vision-importer.js';

const FAKE_SETTINGS = {
  apiKey: 'sk-test-vision-key',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  reasoningEffort: 'low',
};

function makeJsonResponse(obj, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    headers: { get: () => 'application/json' },
    async json() {
      return obj;
    },
    async text() {
      return JSON.stringify(obj);
    },
  };
}

test('importImagesWithDeepSeek sends official image_url payload and preserves Courtesy List ambiguity & empty hidden group', async () => {
  const origFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    const body = JSON.parse(init.body);
    // Call 1: Vision extraction
    if (calls.length === 1) {
      assert.equal(body.model, 'deepseek-flash');
      assert.equal(body.thinking.type, 'disabled');
      const userMsg = body.messages.find((m) => m.role === 'user');
      assert.ok(Array.isArray(userMsg.content));
      const imgBlocks = userMsg.content.filter((b) => b.type === 'image_url');
      assert.equal(imgBlocks.length, 2, 'should pass both multi-selected screenshots');
      assert.equal(imgBlocks[0].image_url.detail, 'high');
      assert.ok(imgBlocks[0].image_url.url.startsWith('data:image/jpeg;base64,'));

      return makeJsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content: JSON.stringify({
                armyCode: null,
                factionHint: 'O-12',
                listType: 'courtesy',
                maxPoints: 300,
                maxSwc: 6,
                combatGroups: [
                  { groupNo: 1, declaredRegular: 6, declaredIrregular: 0, declaredImpetuous: 0, declaredLt: null },
                  { groupNo: 2, declaredRegular: 4, declaredIrregular: 1, declaredImpetuous: 0, declaredLt: null },
                ],
                units: [
                  {
                    groupNo: 1,
                    count: 1,
                    zhName: '埃普西隆部队',
                    enName: 'EPSILON Unit',
                    optionHint: 'MULTI Sniper',
                    type: 'MI',
                    stats: { mov: '4-4', cc: '16', bs: '13', ph: '11', wip: '13', arm: '3', bts: '3', w: '1', s: '2' },
                    weapons: ['MULTI Sniper Rifle', 'Nanopulser'],
                    skills: ['Mimetism (-3)', 'Immunity (Shock)', 'Climbing Plus'],
                    equip: ['Multispectral Visor L2'],
                    pts: null,
                    swc: null,
                    isLt: false,
                    isPeripheralCompanion: false,
                  },
                  {
                    groupNo: 1,
                    count: 1,
                    zhName: '天狼星战斗组',
                    enName: 'TEAM SIRIUS',
                    type: 'LI',
                    stats: { mov: '4-4', cc: '14', bs: '12', ph: '10', wip: '13', arm: '2', bts: '0', w: '1', s: '2' },
                    weapons: ['Boarding Shotgun', 'Flash Pulse', 'D-Charges'],
                    skills: ['Forward Deployment (+8")', 'Mimetism (-3)', 'Forward Observer'],
                    equip: [],
                    pts: null,
                    swc: null,
                    isLt: false,
                    isPeripheralCompanion: false,
                  },
                  {
                    groupNo: 1,
                    count: 1,
                    zhName: '天狼星机器人',
                    enName: 'Siriusbot',
                    type: 'REM',
                    stats: { mov: '6-4', cc: '8', bs: '8', ph: '10', wip: '13', arm: '0', bts: '3', w: '1', s: '3' },
                    weapons: [],
                    skills: ['Peripheral (Synchronized)', 'Courage', 'Forward Deployment (+8")'],
                    equip: [],
                    pts: null,
                    swc: null,
                    isLt: false,
                    isPeripheralCompanion: true,
                  },
                ],
              }),
            },
          },
        ],
      });
    }
    // Call 2: post-semantic aligner (may run on Courtesy ambiguous entries)
    return makeJsonResponse({
      choices: [{ message: { role: 'assistant', content: '{"alignments":[]}' } }],
    });
  };

  try {
    const res = await importImagesWithDeepSeek({
      imageDataUrls: [
        'data:image/jpeg;base64,AAAA',
        'data:image/jpeg;base64,BBBB',
      ],
      fileName: 'g1.jpg, g2.jpg',
      settings: FAKE_SETTINGS,
    });

    assert.equal(res.parsed.factionName, 'O-12');
    assert.equal(res.parsed.listType, 'courtesy');

    const eps = res.parsed.entries.find((e) => /EPSILON/i.test(e.unitName));
    assert.ok(eps && eps.matched, 'EPSILON Unit must align to N5.3 DB');
    assert.equal(eps.zhLabel, '埃普西隆部队');
    assert.equal(eps.ptsVisibleInSource, false);
    assert.equal(eps.optionAmbiguous, true, 'Courtesy List card must preserve optionAmbiguous = true');

    const bot = res.parsed.entries.find((e) => e.isPeripheralCompanion);
    assert.ok(bot, 'Siriusbot must be preserved as free peripheral companion');
    assert.equal(bot.pts, 0);

    const g2 = res.parsed.combatGroups.find((g) => g.groupNo === 2);
    assert.ok(g2, 'Empty hidden Combat Group 2 must be preserved!');
    assert.equal(g2.declaredRegular, 4);
    assert.equal(g2.declaredOrderTotal, 5);
    assert.equal(g2.visibleCount, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('importPdfWithDeepSeek uses official POST /files (purpose before file) + flat file_id + DELETE cleanup', async () => {
  const origFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init.method || 'GET', init });

    // 1) POST /files
    if (url.endsWith('/files') && init.method === 'POST') {
      assert.ok(init.body instanceof FormData, 'body must be FormData');
      const keys = [...init.body.keys()];
      assert.equal(keys[0], 'purpose', 'DeepSeek API requires `purpose` BEFORE `file`!');
      assert.equal(init.body.get('purpose'), 'rich_layout_recognition');
      assert.ok(keys.indexOf('file') > keys.indexOf('purpose'));
      return makeJsonResponse({ id: 'file-api-test123456', filename: 'aleph.pdf', purpose: 'rich_layout_recognition' });
    }

    // 2) POST /chat/completions
    if (url.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body);
      const userMsg = body.messages.find((m) => m.role === 'user');
      const fileBlock = userMsg.content.find((b) => b.type === 'file');
      assert.deepEqual(fileBlock, { type: 'file', file_id: 'file-api-test123456' });

      return makeJsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content: '```json\n' + JSON.stringify({
                armyCode: null,
                factionHint: 'ALEPH',
                listType: 'full',
                maxPoints: 300,
                maxSwc: 6,
                combatGroups: [{ groupNo: 1, declaredRegular: 3, declaredIrregular: 0, declaredImpetuous: 0, declaredLt: 1 }],
                units: [
                  {
                    groupNo: 1,
                    count: 1,
                    zhName: '阿格玛射手',
                    enName: 'AGÊMA Marksmen',
                    optionHint: 'Missile Launcher',
                    type: 'MI',
                    stats: { mov: '4-4', cc: '15', bs: '13', ph: '11', wip: '13', arm: '1', bts: '3', w: '1', s: '2' },
                    weapons: ['Missile Launcher (+1 SD)', 'Pulzar'],
                    skills: ['Camouflage (1 Use)', 'Decoy (1)', 'Courage'],
                    equip: ['Multispectral Visor L2'],
                    pts: 27,
                    swc: 1.5,
                    isLt: false,
                    isPeripheralCompanion: false,
                  },
                  {
                    groupNo: 1,
                    count: 2,
                    zhName: null,
                    enName: 'LAMEDH Rebot',
                    type: 'REM',
                    stats: null,
                    weapons: ['Flash Pulse'],
                    skills: ['Mimetism (-3)', 'Forward Observer'],
                    equip: ['Repeater'],
                    pts: 7,
                    swc: 0,
                    isLt: false,
                    isPeripheralCompanion: false,
                  },
                ],
              }) + '\n```',
            },
          },
        ],
      });
    }

    // 3) DELETE /files/file-api-test123456
    if (url.includes('/files/file-api-test123456') && init.method === 'DELETE') {
      return makeJsonResponse({ deleted: true });
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const fakePdf = new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], { type: 'application/pdf' });
    const res = await importPdfWithDeepSeek({
      pdfBlob: fakePdf,
      fileName: 'aleph_list.pdf',
      settings: FAKE_SETTINGS,
      extractPdfText: async () => ({ text: '', isScanned: true, pageCount: 1 }),
    });

    assert.equal(res.usedMode, 'deepseek_pdf');
    assert.equal(res.parsed.factionName, 'Aleph');
    // 1 Agema + 2 Lamedh = 3 entries (mixed stat-card + statless-line MUST drop 0 entries!)
    assert.equal(res.parsed.entries.length, 3);
    const agema = res.parsed.entries.find((e) => /AG[ÊE]MA/i.test(e.unitName));
    assert.ok(agema && agema.matched);
    assert.equal(agema.pts, 27);
    assert.equal(agema.swc, 1.5);
    assert.equal(agema.ptsVisibleInSource, true);
    assert.equal(agema.matchMethod, 'stat_plus_ai');

    const lamedhs = res.parsed.entries.filter((e) => /LAMEDH/i.test(e.unitName));
    assert.equal(lamedhs.length, 2, 'count=2 must expand to 2 LAMEDH Rebot entries');

    // Confirm DELETE cleanup fired
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(
      calls.some((c) => c.method === 'DELETE' && c.url.includes('/files/file-api-test123456')),
      'must clean up temporary uploaded file on DeepSeek'
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('importPdfWithDeepSeek seamlessly falls back to rendered page-image Vision when /files is unavailable', async () => {
  const origFetch = globalThis.fetch;
  let sawImageVision = false;

  globalThis.fetch = async (url, init) => {
    if (url.endsWith('/files')) {
      return makeJsonResponse({ error: { message: 'Files endpoint not supported on relay' } }, 404);
    }
    if (url.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body);
      const userMsg = body.messages.find((m) => m.role === 'user');
      if (Array.isArray(userMsg.content) && userMsg.content.some((b) => b.type === 'image_url')) {
        sawImageVision = true;
        return makeJsonResponse({
          choices: [
            {
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  factionHint: 'ALEPH',
                  listType: 'courtesy',
                  maxPoints: 300,
                  combatGroups: [{ groupNo: 1, declaredRegular: 2 }],
                  units: [
                    {
                      groupNo: 1,
                      count: 2,
                      enName: 'LAMEDH Rebot',
                      weapons: ['Flash Pulse'],
                      equip: ['Repeater'],
                      pts: null,
                      swc: null,
                    },
                  ],
                }),
              },
            },
          ],
        });
      }
      return makeJsonResponse({ choices: [{ message: { role: 'assistant', content: '{"alignments":[]}' } }] });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  try {
    const fakePdf = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' });
    const res = await importPdfWithDeepSeek({
      pdfBlob: fakePdf,
      fileName: 'scanned.pdf',
      settings: FAKE_SETTINGS,
      extractPdfText: async () => ({ text: '', isScanned: true, pageCount: 1 }),
      renderPdfPages: async () => ({
        images: ['data:image/jpeg;base64,PAGE1DATA'],
        pageCount: 1,
        renderedPages: 1,
      }),
    });
    assert.equal(sawImageVision, true, 'must fall back to rendered page-image Vision');
    assert.equal(res.usedMode, 'deepseek_pdf_vision');
    assert.equal(res.parsed.factionName, 'Aleph');
    assert.equal(res.parsed.entries.length, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('importPdfWithDeepSeek decodes embedded Corvus Belli Army Code losslessly with zero API calls', async () => {
  const origFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount++;
    throw new Error('Should not call DeepSeek API when official Army Code is embedded!');
  };

  const ALEPH_CODE =
    'gr0FYWxlcGgXQUxFUEgtLUFsbCBHaGlsbGllZCBVUCGBLAIBAQAJAIJLAQMAAACCSwEDAAAAh5YBAgAAADsBBgAAAIJaAQMAAACHcgECAAAAg7YBAgAAAISWAQQAAACCUQEBAAACAQAGAIJjAYhhAAAAh0ABBAAAAIJRAQEAAACCUwEBAAAAglMBAQAAAIJTAQEAAA%3D%3D';

  try {
    const fakePdf = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' });
    const res = await importPdfWithDeepSeek({
      pdfBlob: fakePdf,
      fileName: 'aleph_official.pdf',
      settings: FAKE_SETTINGS,
      extractPdfText: async () => ({
        text: `ALEPH\nOpen in Infinity Army\n${ALEPH_CODE}`,
        isScanned: false,
        pageCount: 1,
      }),
    });
    assert.equal(fetchCount, 0);
    assert.equal(res.usedMode, 'army_code');
    assert.equal(res.parsed.factionName, 'Aleph');
    assert.equal(res.parsed.entries.length, 15);
    assert.equal(res.parsed.declaredPoints, 300);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('buildParsedListFromVisionJson honors armyCode returned inside Vision JSON', async () => {
  const ALEPH_CODE =
    'gr0FYWxlcGgXQUxFUEgtLUFsbCBHaGlsbGllZCBVUCGBLAIBAQAJAIJLAQMAAACCSwEDAAAAh5YBAgAAADsBBgAAAIJaAQMAAACHcgECAAAAg7YBAgAAAISWAQQAAACCUQEBAAACAQAGAIJjAYhhAAAAh0ABBAAAAIJRAQEAAACCUwEBAAAAglMBAQAAAIJTAQEAAA%3D%3D';
  const res = await buildParsedListFromVisionJson({ armyCode: ALEPH_CODE, units: [] }, { runSemanticAlign: false });
  assert.equal(res.usedMode, 'army_code');
  assert.equal(res.parsed.entries.length, 15);
});

test('buildParsedListFromVisionJson self-heals when DeepSeek hallucinates factionHint=ALEPH on an Ariadna PDF', async () => {
  // Simulates DeepSeek confusing "阿里10月1表 / 阿里亚德娜" with "ALEPH" even WITHOUT pdfTextHint!
  const hallucinatedExtraction = {
    armyCode: null,
    factionHint: 'ALEPH',
    listType: 'full',
    maxPoints: 300,
    maxSwc: 6,
    declaredPoints: 297,
    declaredSwc: 6,
    combatGroups: [
      { groupNo: 1, declaredRegular: 10, declaredIrregular: 1, declaredImpetuous: 3, declaredLt: 1 },
      { groupNo: 2, declaredRegular: 2, declaredIrregular: 2, declaredImpetuous: 1, declaredLt: null },
    ],
    units: [
      {
        groupNo: 1,
        count: 1,
        zhName: '沃罗宁上校',
        enName: null,
        optionHint: 'Lieutenant (+1 Command Token), Strategos L1',
        type: 'LI',
        stats: { mov: '4-4', cc: '22', bs: '11', ph: '12', wip: '14', arm: '0', bts: '0', w: '1', s: '4' },
        weapons: ['Light Shotgun (+1B)', 'Flash Pulse', 'Pistol', 'AP CC Weapon (PS=5)'],
        skills: ['Combat Instinct', 'Counterintelligence', 'Guard', 'Martial Arts L2', 'Sensor', 'Sixth Sense'],
        equip: [],
        pts: 22,
        swc: 0,
        isLt: true,
        isPeripheralCompanion: false,
      },
      {
        groupNo: 1,
        count: 1,
        zhName: '乌夏·麦克尼尔',
        enName: null,
        type: 'SK',
        stats: { mov: '4-4', cc: '22', bs: '11', ph: '13', wip: '13', arm: '0', bts: '0', w: '1', s: '2' },
        weapons: ['Boarding Shotgun', 'Grenades', 'Smoke Grenades', 'Boarding Pistol', 'AP + Shock CC Weapon (PS=5)'],
        skills: ['Camouflage', 'Infiltration (PH=19)', 'Mimetism (-3)', 'Specialist Operative'],
        equip: ['Multispectral Visor L1'],
        pts: 25,
        swc: 0,
        isLt: false,
        isPeripheralCompanion: false,
      },
      {
        groupNo: 1,
        count: 1,
        zhName: '坦克猎手',
        enName: null,
        type: 'MI',
        stats: { mov: '4-4', cc: '14', bs: '13', ph: '12', wip: '13', arm: '3', bts: '0', w: '1', s: '2' },
        weapons: ['Portable Autocannon (+1SD)', 'D-Charges', 'AP Mine'],
        skills: ['Camouflage', 'Mimetism (-3)', 'Stealth', 'Surprise Attack (-3)'],
        equip: [],
        pts: 36,
        swc: 1.5,
        isLt: false,
        isPeripheralCompanion: false,
      },
      {
        groupNo: 1,
        count: 1,
        zhName: '玛格',
        enName: null,
        type: 'HI',
        stats: { mov: '4-4', cc: '16', bs: '14', ph: '12', wip: '13', arm: '3', bts: '3', w: '1', s: '2' },
        weapons: ['AP Rifle', 'Grenade Launcher', 'Light Shotgun', 'D-Charges'],
        skills: ['Parachutist (Dep. Zone)', 'Mimetism (-3)', 'Tactical Awareness'],
        equip: [],
        pts: 36,
        swc: 0,
        isLt: false,
        isPeripheralCompanion: false,
      },
      {
        groupNo: 1,
        count: 1,
        zhName: '杜洛克',
        enName: null,
        type: 'WB',
        stats: { mov: '6-4', cc: '23', bs: '10', ph: '16', wip: '13', arm: '3', bts: '3', w: '2', s: '6' },
        weapons: ['Chain Rifle (+1B)', 'Grenades (PS=6)', 'Smoke Grenades', 'AP CC Weapon (PS=4)'],
        skills: ['Parachutist (Dep. Zone)', 'Super-Jump', 'Impetuous'],
        equip: [],
        pts: 24,
        swc: 0,
        isLt: false,
        isPeripheralCompanion: false,
      },
      {
        groupNo: 2,
        count: 1,
        zhName: '重炮',
        enName: null,
        optionHint: 'Neurocinetics',
        type: 'REM',
        stats: { mov: '4-4', cc: '13', bs: '12', ph: '9', wip: '12', arm: '2', bts: '0', w: '2', s: '4' },
        weapons: ['Portable Autocannon', 'Light Rocket Launcher', 'PARA CC Weapon (-3)'],
        skills: ['BS Attack (SR-1)', 'BS Attack (Shock)', 'Sapper'],
        equip: ['ECM: Guided (-6)'],
        pts: 32,
        swc: 1.5,
        isLt: false,
        isPeripheralCompanion: false,
      },
      {
        groupNo: 2,
        count: 1,
        zhName: '战地记者',
        enName: 'WARCOR',
        optionHint: '360º Visor',
        type: 'LI',
        stats: { mov: '4-4', cc: '11', bs: '9', ph: '11', wip: '13', arm: '0', bts: '0', w: '1', s: '2' },
        weapons: ['Flash Pulse', 'Stun Pistol', 'PARA CC Weapon (-3)'],
        skills: ['Journalist'],
        equip: ['360º Visor'],
        pts: 3,
        swc: 0,
        isLt: false,
        isPeripheralCompanion: false,
      },
    ],
  };

  const res = await buildParsedListFromVisionJson(hallucinatedExtraction, { runSemanticAlign: false });
  assert.equal(res.parsed.factionId, 301, '46-faction stat-fingerprint voting MUST heal ALEPH -> Ariadna (301)');
  assert.equal(res.parsed.factionName, 'Ariadna');
  assert.ok(res.canonicalText.startsWith('Ariadna\n'), 'canonicalText must reflect the healed Ariadna faction, not ALEPH');
  assert.equal(res.parsed.entries.length, 7);
  assert.ok(res.parsed.entries.every((e) => e.matched), 'All 7 Ariadna entries must match after faction self-heal');
  assert.ok(res.parsed.entries.some((e) => /VORONIN/i.test(e.unitName) && e.isRevealedLt));
  assert.ok(res.parsed.entries.some((e) => /MIRAGE-5/i.test(e.unitName) && e.optionName === 'MARGOT'));
  assert.ok(res.parsed.entries.some((e) => /MIRAGE-5/i.test(e.unitName) && e.optionName === 'DUROC'));
  assert.ok(res.parsed.entries.some((e) => /VYSTREL/i.test(e.unitName) && e.pts === 32));
});

test('buildParsedListFromVisionJson prefers deterministic pdfTextHint faction (阿里亚德娜) over LLM ALEPH guess on statless lists', async () => {
  const statlessHallucination = {
    armyCode: null,
    factionHint: 'ALEPH',
    listType: 'full',
    maxPoints: 300,
    combatGroups: [{ groupNo: 1, declaredRegular: 2 }],
    units: [
      { groupNo: 1, count: 1, zhName: '坦克猎手', enName: 'Tankhunter', weapons: ['Portable Autocannon'], pts: 36, swc: 1.5 },
      { groupNo: 1, count: 1, zhName: '伊尔曼迪诺', enName: 'Irmandinho', weapons: ['Chain Rifle'], pts: 8, swc: 0 },
    ],
  };
  const res = await buildParsedListFromVisionJson(statlessHallucination, {
    pdfTextHint: '2026/10/21 12:36 Infinity Army list - 阿里10月1表\n阿里10月1表\n阿里亚德娜\n297/6\nGROUP 1',
    runSemanticAlign: false,
  });
  assert.equal(res.parsed.factionId, 301);
  assert.equal(res.parsed.factionName, 'Ariadna');
  assert.ok(res.parsed.entries.every((e) => e.matched));
});
