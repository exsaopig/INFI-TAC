import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutItemsToText } from '../src/parsers/pdf-extract.js';
import { parseArmyListInput } from '../src/parsers/list-parser.js';
import { resolveFaction } from '../src/data/db.js';

// Exact text representation of the user's 2-page Chinese O-12 PDF (Shenzhen 1130 · 導入)
const USER_O12_CHINESE_PDF_TEXT = `Shenzhen 1130 · 導入
O-12
300 PTS · 5 SWC

战斗群 1
REGULAR 8 · IRREGULAR 1 · LIEUTENANT 1 · IMPETUOUS 1

埃普西隆部队 / 中型步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 16 13 11 13 3 3 1 2
32 PTS · 1.5 SWC
射击: 多用途狙击步枪, 纳米脉冲器
近战: 手枪 (PS=7), 近战武器
技能: 拟态 (-3) · 免疫 (冲击) · 强化攀爬
装备: 多光谱目镜2级

IOANN BANN, 瓦兰吉巨犬战士 / 战士团
MOV CC BS PH WIP ARM BTS VITA S
6-4 22 11 14 13 2 3 3 2
32 PTS · 0 SWC
射击: 碎链步枪 (PS=6), 病毒战术弓 (+1SD), 烟雾手雷
近战: 穿甲重型手枪 (+1B), 穿甲+T2近战武器 (PS=4)
技能: 武术 3级 · 射击攻击 (-3) · 狂战士 · 闪避 (+2") · 免疫 (ARM) · 无掩体 · 超级跳跃 · 变身 (1) · 虔信部队 · 鲁莽

宁录脏活分遣队 / 中型步兵
MOV CC BS PH WIP ARM BTS VITA S
6-2 16 13 11 13 2 6 1 2
宁录脏活分遣队 FTO
29 PTS · 0.5 SWC
射击: 穿甲神射手步枪, 电磁卡宾枪
近战: 手枪, 近战武器
技能: 免疫 (冲击) · 拟态 (-3) · 潜行 · 超级跳跃 · 地形适应 (全地形) · 射击攻击 (冲击)
装备: 多光谱目镜2级

SHADOWCROW 操作员 / 重步兵
MOV CC BS PH WIP ARM BTS VITA S
6-2 17 13 12 13 3 6 1 2
SHADOWCROW 操作员 (伞兵, 战斗突降 (PH=13))
31 PTS · 0 SWC
射击: 电磁发射器, 树袋熊炸弹, 爆破装置
近战: 突击手枪 (PS=6), 近战武器
技能: 射击攻击 (+1SD) · 免疫 (冲击) · 拟态 (-3) · 专家行动员 · 潜行 · 无视伤痛 · 超级跳跃 (Jet Propulsion) · 伞兵 · 战斗突降 (PH=13)

天狼星战斗组 / 轻步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 14 12 10 13 2 0 1 2
天狼星战斗组 (前线观测员)
21 PTS · 0 SWC
射击: 登舰霰弹枪, 闪光脉冲, 爆破装置
近战: 手枪, 近战武器
技能: 深入部署 (+8") · 拟态 (-3) · 前线观测员

天狼星机器人 / 遥控机
MOV CC BS PH WIP ARM BTS STR S
6-4 8 8 10 13 0 3 1 3
射击: 重型镇爆枪
近战: 瘫痪近战武器(-3)
技能: 附属 (Synchronized) · 勇气 · 深入部署 (+8") · 拟态 (-3)
装备: 中继器

巡路机器人, 高速公路巡逻队 / 遥控机
MOV CC BS PH WIP ARM BTS STR S
8-4 10 11 11 12 2 3 1 3
27 PTS · 1 SWC
射击: 红怒机枪
近战: 手枪, 瘫痪近战武器(-3)
技能: 远程进驻 · 勇气 · 闪避 (+3) · 闪避 (+2") · 拟态 (-3) · 无视伤痛 · 地形适应 (全地形) · 强化攀爬 · 变身 (Auto)

黑衣特工, 执法行为调查部 (PSID) / 轻步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 17 12 10 13 1 3 1 2
黑衣特工, 执法行为调查部 (PSID) FTO
14 PTS · 0 SWC
射击: 重型镇爆枪 (+1B)
近战: 突击手枪, 瘫痪近战武器(-3)
技能: 指挥链 · 潜行 · 第二指挥
装备: 生体识别目镜

鸦眼官员 / 轻步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 15 11 10 13 1 3 1 2
鸦眼官员 (尉官)
12 PTS · 0 SWC · 尉官
射击: 冲锋枪, 电磁喷射枪, 闪光脉冲, 电磁地雷
近战: 手枪, 近战武器
技能: 免疫 (冲击) · 布雷者 · 前线观测员 · 尉官
装备: 关闭器

瓦兰吉卫队 / 战士团
MOV CC BS PH WIP ARM BTS VITA S
4-4 23 10 14 13 2 0 1 2
12 PTS · 0 SWC
射击: 冲锋枪, 碎链步枪, 烟雾手雷
近战: 重型手枪, 穿甲近战武器 (PS=6)
技能: 狂战士 (+3) · 鲁莽 · 无掩体 · 顽强 · 虔信部队

战斗群 2
REGULAR 5 · IRREGULAR 1

匪帮克星, 重案调查组 / 散兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 15 12 10 13 1 3 1 2
匪帮克星, 重案调查组 (布雷者, 黑客, 杀手黑客装置)
22 PTS · 0 SWC
射击: 冲锋枪, 狂怒捕手
近战: 手枪, 近战武器
技能: 拟态 (-3) · 渗透 · 布雷者 · 黑客 · 杀手黑客装置
装备: 多光谱目镜1级

赛博幽灵, 量子介入部队 / 轻步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 14 11 10 14 1 6 1 2
赛博幽灵, 量子介入部队 (黑客, Hacking Device Plus)
21 PTS · 0.5 SWC
射击: 复合步枪, 投射器
近战: 破盾手枪, 瘫痪近战武器(-3)
技能: 潜行 · 黑客 · 升级黑客装置
装备: 升级黑客装置

耕月者, 先遣遥控机械 / 遥控机
MOV CC BS PH WIP ARM BTS STR S
4-4 14 11 10 12 0 6 1 2
耕月者, 先遣遥控机械 (布雷者)
15 PTS · 0.5 SWC
射击: 重型霰弹枪, 黏胶步枪, 冲击地雷
近战: 瘫痪近战武器(-3)
技能: 偷袭攻击 (-3) · 迷彩 (1Use) · 勇气 · 深入部署 (+8") · 拟态 (-3) · 远程进驻 · 布雷者

耕月者, 先遣遥控机械 / 遥控机
MOV CC BS PH WIP ARM BTS STR S
4-4 14 11 10 12 0 6 1 2
耕月者, 先遣遥控机械 (布雷者)
15 PTS · 0.5 SWC
射击: 重型霰弹枪, 黏胶步枪, 冲击地雷
近战: 瘫痪近战武器(-3)
技能: 偷袭攻击 (-3) · 迷彩 (1Use) · 勇气 · 深入部署 (+8") · 拟态 (-3) · 远程进驻 · 布雷者

警员遥控机 / 遥控机
MOV CC BS PH WIP ARM BTS STR S
4-4 13 11 10 13 2 3 1 4
警员遥控机 (黑客, 进化者黑客装置)
14 PTS · 0.5 SWC
近战: 瘫痪近战武器(-3)
技能: 远程进驻 · 勇气 · 黑客 · 进化者黑客装置
装备: 辎重

战地记者 / 轻步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 11 9 11 13 0 0 1 2
战地记者 (全视野目镜)
3 PTS · 0 SWC
射击: 闪光脉冲
近战: 震撼手枪, 瘫痪近战武器(-3)
技能: 记者 · 全视野目镜
装备: 全视野目镜`;

test('reorders two-column PDF layout left-column-first without scrambling', () => {
  // Simulate a 600x842 A4 page with header + 2 columns
  const items = [
    { str: 'Shenzhen 1130', transform: [1, 0, 0, 14, 30, 800], width: 120 },
    { str: 'O-12', transform: [1, 0, 0, 10, 30, 780], width: 40 },
    // Left column (x=30)
    ...Array.from({ length: 10 }, (_, idx) => ({
      str: `LEFT_${idx}`,
      transform: [1, 0, 0, 10, 30, 720 - idx * 20],
      width: 100,
    })),
    // Right column (x=320)
    ...Array.from({ length: 10 }, (_, idx) => ({
      str: `RIGHT_${idx}`,
      transform: [1, 0, 0, 10, 320, 720 - idx * 20],
      width: 100,
    })),
  ];
  const out = layoutItemsToText(items, 600, 842);
  const leftLastIdx = out.indexOf('LEFT_9');
  const rightFirstIdx = out.indexOf('RIGHT_0');
  assert.ok(leftLastIdx > 0 && rightFirstIdx > leftLastIdx, 'Left column must complete before right column begins');
});

test('matches every single unit in user Chinese O-12 PDF via stat fingerprint & N5.3 patch', async () => {
  const parsed = await parseArmyListInput(USER_O12_CHINESE_PDF_TEXT, { sourceType: 'pdf' });
  assert.equal(parsed.factionId, 1001);
  assert.equal(parsed.factionName, 'O-12');
  assert.equal(parsed.listType, 'full');
  assert.equal(parsed.maxPoints, 300);

  const nonPeripherals = parsed.entries.filter((e) => !e.isPeripheralCompanion);
  assert.equal(nonPeripherals.length, 15, 'Should extract all 15 non-peripheral troopers');
  assert.equal(parsed.estimatedVisiblePoints, 300, 'Total points should sum to exact 300 PTS');
  assert.equal(parsed.estimatedVisibleSwc, 5, 'Total SWC should sum to exact 5.0 SWC');

  // Verify tricky Chinese fan translations matched exact official English units!
  const names = nonPeripherals.map((e) => e.unitName);
  assert.ok(names.includes('EPSILON UNIT'), '埃普西隆部队 -> EPSILON UNIT');
  assert.ok(names.includes('NIMRODS Wetworks Detachment'), '宁录脏活分遣队 -> NIMRODS');
  assert.ok(names.some((n) => /^SHADOWCROW OPERATOR$/i.test(n)), 'SHADOWCROW 操作员 -> official Shadowcrow Operator');
  assert.ok(names.includes('Ment Agents, PSID'), '黑衣特工 (PSID) -> Ment Agents, PSID');
  assert.ok(names.includes('RAVENEYE Officers'), '鸦眼官员 -> RAVENEYE Officers');
  assert.equal(
    names.filter((n) => n === 'MOONRAKERS, Forward Remote Devices').length,
    2,
    '耕月者 ×2 -> 2x MOONRAKERS'
  );
  assert.ok(nonPeripherals.some((e) => e.unitName === 'RAVENEYE Officers' && e.isRevealedLt));
  assert.ok(nonPeripherals.some((e) => e.unitName === 'Ment Agents, PSID' && e.flags.coc));
});

test('parses arbitrary rough shorthand text list cleanly', async () => {
  const rough = `O-12 300分
G1: Epsilon, Nimrod, Raveneye, Varangian
G2: Gangbuster, Cyberghost, Warcor`;
  const parsed = await parseArmyListInput(rough);
  assert.equal(parsed.factionId, 1001);
  assert.equal(parsed.listType, 'courtesy');
  assert.ok(parsed.entries.filter((e) => e.matched).length >= 6);
});

test('tolerates noisy OCR stat tables (broken hyphens, O/0, I/1, M0V, compact PTS)', async () => {
  const noisyOcr = `Shenzhen 1130 . 導入
O-12
300 PTS . 5 SWC

戰鬥群 1
REGULAR 8 . IRREGULAR 1

埃普西隆部队 / 中型步兵
M0V CC BS PH W1P ARM 8TS VITA S
4 - 4 16 13 Il 13 3 3 I 2
32PTS . 1.5SWC
射击: 多用途狙击步枪

宁录脏活分遣队 / 中型步兵
MOV CC BS PH WIP ARM BTS VITA S
62 16 13 11 13 2 6 1 2
29 PTS - 0.5 SWC

鸦眼官员 / 轻步兵
MOV CC BS PH WIP ARM BTS VITA S
44 15 11 1O 13 1 3 1 2
12 PTS . O SWC`;

  const parsed = await parseArmyListInput(noisyOcr, { sourceType: 'mlkit_pdf_ocr' });
  assert.equal(parsed.factionId, 1001);
  const names = parsed.entries.map((e) => e.unitName);
  assert.ok(names.includes('EPSILON UNIT'), 'Should recover Epsilon despite M0V/4 - 4/Il OCR noise');
  assert.ok(names.includes('NIMRODS Wetworks Detachment'), 'Should recover Nimrod despite 62 missing hyphen');
  assert.ok(names.includes('RAVENEYE Officers'), 'Should recover Raveneye despite 44 & 1O & O SWC');
});

test('auto-detects White Banner Courtesy PDF across all 46 factions even with missing/wrong header & matches 9/9 cards', async () => {
  // Exact text of user's real White Banner Courtesy PDF ("对手版军表 · 白旗军") WITH faction header deliberately mangled!
  const whiteBannerCourtesy = `对手版军表
神秘未知译名阵营
私人资料已移除 · 请确认实际部署及标记身份

战斗群 1
REGULAR 6 · IRREGULAR 2 · LIEUTENANT 1 · IMPETUOUS 3

高强上尉, 无敌军军官 / 重步兵
MOV CC BS PH WIP ARM BTS VITA S
6-2 17 13 12 14 5 6 2 2
射击: 重机枪, 纳米脉冲器
近战: 破盾手枪(+1B), 近战武器
技能: 射击攻击(-3) · 闪避(+1") · 久经沙场 · 免疫(IMM-B)
装备: 电子对抗装置: 黑客(-3)

辟邪, 玉之冠军 / 重步兵
MOV CC BS PH WIP ARM BTS VITA S
6-2 22 13 12 13 3 6 2 2
射击: 多用途步枪, 灭虫器, 闪光脉冲
技能: 武术 3级 · 勇气 · 前线观测员 · 潜行 · 士官 · 超级跳跃 · 强化攀爬
装备: 多光谱目镜1级

多克比赛博小队 / 重步兵
MOV CC BS PH WIP ARM BTS STR S
6-2 14 12 10 13 3 6 1 2
多克比赛博小队(黑客, 神射手, 杀手黑客装置(升级: Spotlight), 可部署中继器)
射击: 马克
装备: 杀手黑客装置, 可部署中继器

梁凯, 流浪少林武僧 / 战士团
MOV CC BS PH WIP ARM BTS VITA S
4-4 23 11 13 14 1 0 1 2
射击: 碎链步枪, 轻型霰弹枪, 闪光脉冲

少林武僧 / 战士团
MOV CC BS PH WIP ARM BTS VITA S
4-4 23 10 13 14 1 0 1 2
射击: 碎链步枪, 烟雾手雷

少林武僧 / 战士团
MOV CC BS PH WIP ARM BTS VITA S
4-4 23 10 13 14 1 0 1 2
射击: 碎链步枪, 烟雾手雷

战斗群 2
REGULAR 3 · IRREGULAR 1

银蛇部队 / 中型步兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 17 13 11 13 3 3 1 2
射击: K1狙击步枪(PS=6), 电磁发射器
装备: 反照(-6)

野兽猎人自由行会 / 散兵
MOV CC BS PH WIP ARM BTS VITA S
4-4 21 11 13 12 0 0 1 2
射击: 重型火焰喷射器, 铁拳, 穿甲地雷

遥控 差役 / 遥控机
MOV CC BS PH WIP ARM BTS STR S
6-6 13 8 11 13 0 3 1 3
射击: 闪光脉冲
装备: 中继器`;

  const parsed = await parseArmyListInput(whiteBannerCourtesy, { sourceType: 'mlkit_pdf_ocr' });
  assert.equal(parsed.factionId, 205, 'Cross-faction fingerprint voting must lock onto 205 White Banner!');
  assert.equal(parsed.factionName, 'White Banner');
  assert.equal(parsed.entries.length, 9);
  assert.ok(parsed.entries.every((e) => e.matched), 'All 9 cards must match official N5.3 White Banner units!');
  assert.ok(parsed.entries.some((e) => e.unitName.includes('QIANG GĀO') && e.zhLabel.includes('高强上尉')));
  assert.ok(parsed.entries.some((e) => e.unitName.includes('BÌXIÉ') && e.flags.nco));
  assert.ok(parsed.entries.some((e) => e.unitName.includes('DOKKAEBI')));
  assert.ok(parsed.entries.some((e) => e.unitName.includes('SILVER SNAKES')));
});

test('splits official Infinity Army Page 2 (GROUP 2 near top + sparse 2-col cards + full-width bottom disclaimer) cleanly', () => {
  // Exact geometry of official Infinity Army Courtesy PDF Page 2 (595x842):
  // GROUP 2 at y=805, PROBOT REM & LAMEDH Rebot REM right below at y=788 (> 0.92 * height!),
  // plus full-width disclaimer paragraph at y=530..440 crossing the center gutter.
  const page2Items = [
    { str: 'GROUP 2', transform: [1, 0, 0, 10, 36, 805], width: 47 },
    // Left column: PROBOT + LAMEDH
    { str: 'PROBOT', transform: [1, 0, 0, 10, 71, 788], width: 38 },
    { str: 'REM', transform: [1, 0, 0, 9, 264, 788], width: 20 },
    { str: 'Deactivator, Repeater', transform: [1, 0, 0, 8, 71, 776], width: 90 },
    { str: 'Support Troops', transform: [1, 0, 0, 8, 71, 765], width: 66 },
    { str: 'MOV CC BS PH WIP ARM BTS STR S', transform: [1, 0, 0, 7, 71, 756], width: 180 },
    { str: '4 - 4 13 11 10 13 2 3 1 4', transform: [1, 0, 0, 7, 71, 748], width: 180 },
    { str: 'LAMEDH Rebot', transform: [1, 0, 0, 10, 71, 675], width: 65 },
    { str: 'REM', transform: [1, 0, 0, 9, 264, 675], width: 20 },
    { str: 'Support Troops', transform: [1, 0, 0, 8, 71, 660], width: 66 },
    // Right column: LAMEDH
    { str: 'LAMEDH Rebot', transform: [1, 0, 0, 10, 328, 788], width: 65 },
    { str: 'REM', transform: [1, 0, 0, 9, 521, 788], width: 20 },
    { str: 'Support Troops', transform: [1, 0, 0, 8, 328, 773], width: 66 },
    { str: 'MOV CC BS PH WIP ARM BTS STR S', transform: [1, 0, 0, 7, 328, 765], width: 180 },
    { str: '6 - 6 13 8 11 13 0 3 1 3', transform: [1, 0, 0, 7, 328, 756], width: 180 },
    { str: 'Equipment: Repeater', transform: [1, 0, 0, 8, 328, 744], width: 90 },
    { str: 'Flash Pulse / PARA CC Weapon(-3)', transform: [1, 0, 0, 8, 328, 707], width: 140 },
    // Full-width bottom disclaimer crossing midX (297)
    { str: 'These pieces of information are Private in Infinity N4:', transform: [1, 0, 0, 8, 28, 530], width: 320 },
    { str: 'The presence of Troopers possessing the Combat Jump or Parachutist Special Skill.', transform: [1, 0, 0, 8, 28, 519], width: 431 },
    { str: 'IMPORTANT: Although the content of a Marker is Private Information, which Combat Group they belong', transform: [1, 0, 0, 8, 28, 449], width: 529 },
  ];

  const out = layoutItemsToText(page2Items, 594.96, 841.92);
  assert.ok(!out.includes('PROBOT REM LAMEDH Rebot REM'), 'Left and right top cards must NOT merge on one line');
  assert.ok(out.startsWith('GROUP 2\nPROBOT REM\nDeactivator, Repeater'), 'GROUP 2 and left PROBOT must come first');
  const lamedhCount = (out.match(/LAMEDH Rebot REM/g) || []).length;
  assert.equal(lamedhCount, 2, 'Both left and right LAMEDH Rebot REM titles must be preserved cleanly');
});

test('parses official Infinity Army English OSS Courtesy PDF (12/12 exact options, bare 300 cap, EVO vs standard Probot)', async () => {
  const ossOfficialCourtesy = `OSS--表2 300
Operations Subsection of the SSS
GROUP 1
ASURA HI
Hacker], Hacking Device Plus [UPGRADE: Trinity
(+1SD)]
Elite Troops
MOV CC BS PH WIPARMBTSVITA S
6 - 2 20 14 14 15 5 6 2 2
Equipment: ECM: Hacker (-3)•Multispectral Visor L3
Special Skills: Courage•No Wound Incapacitation
MULTI Marksman Rifle, Pulzar / MULTI Pistol, AP CC
Weapon(PS=6)
SOPHOTECT MI
Support Troops
MOV CC BS PH WIPARMBTSVITA S
6 - 4 13 11 11 15 2 3 1 2
Equipment: Deployable Cover•GizmoKit (+1B) •
MediKit
Special Skills: Courage•Doctor•Dodge (+1") •
Engineer (ReRoll -3) •Immunity (Shock) •Jump (3") •
No Wound Incapacitation
Submachine Gun, Pulzar, Flash Pulse, D-Charges /
Pistol, CC Weapon
SHUKRA LI
Spec. Trained Troops
MOV CC BS PH WIPARMBTSVITA S
4 - 4 16 12 11 14 1 3 1 2
Equipment: Biometric Visor
Special Skills: Courage•Discover (+3)
Boarding Shotgun / Pistol, CC Weapon
Pilot-X Team LI
Hacker
Character
MOV CC BS PH WIPARMBTSVITA S
4 - 4 17 12 10 14 1 6 1 2
Equipment: Hacking Device (UPGRADE: Zero Pain)
Special Skills: Immunity (Shock) •RemDriver
(BS=13) (PH=13) (BTS=6)
E/Mitter, Flash Pulse / MULTI Pistol, PARA CC
Weapon(-3)
WARCOR LI
360º Visor
Mercenary Troops
MOV CC BS PH WIPARMBTSVITA S
4 - 4 11 9 11 13 0 0 1 2
Special Skills: Journalist
Flash Pulse / Stun Pistol, PARA CC Weapon(-3)
YADU MI
NCO
Veteran Troops
MOV CC BS PH WIPARMBTSVITA S
6 - 2 15 13 11 14 3 6 1 2
Equipment:Albedo (-6)
Special Skills: Courage•Immunity (Shock) •No
Wound Incapacitation•Number 2•Warhorse
Heavy Machine Gun, E/Marat / Heavy Pistol, CC
Weapon
YUDBOT REM
Support Troops
MOV CC BS PH WIPARMBTS STR S
6 - 4 11 8 10 13 0 3 1 1
Special Skills: Courage•Mimetism (-3)•Peripheral
(Servant)
/ PARA CC Weapon(-3)
PROBOT REM
Hacker, EVO Hacking Device
Support Troops
MOV CC BS PH WIPARMBTS STR S
4 - 4 13 11 10 13 2 3 1 4
Equipment: Baggage
Special Skills: Courage•Remote Presence
/ PARA CC Weapon(-3)
RACERBOT Mk-III REM
MOV CC BS PH WIPARMBTS STR S
8 - 4 13 11 12 11 0 3 1 2
Equipment: 360º Visor•ECM: Hacker (-3)
Special Skills: Bangbomb (+4) •Courage•Dodge
(+2") •No Cover•Remote Presence
Light Riotstopper, Mine Dispenser(PARA) | Deployable
Repeater / Stun Pistol, PARA CC Weapon(-6)

GROUP 2
PROBOT REM
Deactivator, Repeater
Support Troops
MOV CC BS PH WIPARMBTS STR S
4 - 4 13 11 10 13 2 3 1 4
Equipment: Baggage
Special Skills: Courage•Remote Presence
/ PARA CC Weapon(-3)
LAMEDH Rebot REM
Support Troops
MOV CC BS PH WIPARMBTS STR S
6 - 6 13 8 11 13 0 3 1 3
Equipment: Repeater
Special Skills: Courage•Mimetism (-3)•Remote
Presence
Flash Pulse / PARA CC Weapon(-3)
LAMEDH Rebot REM
Support Troops
MOV CC BS PH WIPARMBTS STR S
6 - 6 13 8 11 13 0 3 1 3
Equipment: Repeater
Special Skills: Courage•Mimetism (-3)•Remote
Presence
Flash Pulse / PARA CC Weapon(-3)
These pieces of information are Private in Infinity N4:
Your Troopers’ Cost and SWC.
IMPORTANT: Although the content of a Marker is Private Information, which Combat Group they belong
to is Open Information.`;

  const parsed = await parseArmyListInput(ossOfficialCourtesy, { sourceType: 'pdf' });
  assert.equal(parsed.factionId, 703);
  assert.equal(parsed.factionName, 'Operations Subsection of the SSS');
  assert.equal(parsed.listType, 'courtesy');
  assert.equal(parsed.maxPoints, 300);
  assert.equal(parsed.entries.length, 12, 'Must extract all 12 cards (9 in G1 + 3 in G2)');
  assert.ok(parsed.entries.every((e) => e.matched), 'All 12 OSS cards must match official N5.3 profiles');
  assert.equal(parsed.warnings.length, 0, 'Should produce zero warnings');

  const g1Probot = parsed.entries.find((e) => e.groupNo === 1 && e.unitName === 'PROBOTS');
  const g2Probot = parsed.entries.find((e) => e.groupNo === 2 && e.unitName === 'PROBOTS');
  assert.equal(g1Probot?.pts, 14, 'G1 PROBOT with Hacker, EVO Hacking Device must align to 14 PTS');
  assert.equal(g1Probot?.swc, 0.5, 'G1 EVO PROBOT must align to 0.5 SWC');
  assert.equal(g2Probot?.pts, 8, 'G2 PROBOT with Deactivator, Repeater must align to 8 PTS');
  assert.equal(g2Probot?.swc, 0, 'G2 standard PROBOT must align to 0 SWC');

  const yadu = parsed.entries.find((e) => e.unitName.includes('YADU'));
  assert.equal(yadu?.pts, 34);
  assert.equal(yadu?.swc, 1.5);
  assert.ok(yadu?.flags?.nco, 'YADU subtitle NCO must be preserved');

  const lamedhs = parsed.entries.filter((e) => e.groupNo === 2 && e.unitName === 'LAMEDH Rebots');
  assert.equal(lamedhs.length, 2, 'G2 must retain both LAMEDH Rebots');
});

test('recovers vertically interleaved OCR stat tables before structured card detection', async () => {
  const verticalOcr = `OSS--表2 300
Operations Subsection of the SSS
GROUP 1
ASURA HI
Hacker, Hacking Device Plus [UPGRADE: Trinity (+1SD)]
Elite Troops
6 - 2
MOV
20
CC
14
BS
14
PH
15
WIP
5
ARM
6
BTS
2
VITA
2
S
Equipment: ECM: Hacker (-3)•Multispectral Visor L3
MULTI Marksman Rifle, Pulzar / MULTI Pistol, AP CC Weapon(PS=6)
YADU MI
NCO
Veteran Troops
MOV
6 - 2
CC
15
BS
13
PH
11
WIP
14
ARM
3
BTS
6
VITA
1
S
2
Heavy Machine Gun, E/Marat / Heavy Pistol, CC Weapon`;

  const parsed = await parseArmyListInput(verticalOcr, { sourceType: 'mlkit_ocr' });
  assert.equal(parsed.factionId, 703);
  assert.equal(parsed.entries.length, 2);
  assert.ok(parsed.entries.some((e) => e.unitName === 'ASURAS' && e.pts === 63));
  assert.ok(parsed.entries.some((e) => e.unitName.includes('YADU') && e.pts === 34 && e.swc === 1.5));
});

test('resolveFaction never false-matches stat headers or Chrome print tokens (PH!=Aleph, 12!=O-12, Army!=Shock Army)', async () => {
  for (const noise of ['PH', 'MOV', 'BS', 'ARM', 'STR', 'S.', '12', '2026', 'Army', 'Mode', '阿']) {
    assert.equal(await resolveFaction(noise), null, `"${noise}" must NOT false-match any faction`);
  }
  assert.equal((await resolveFaction('阿里亚德娜'))?.id, 301);
  assert.equal((await resolveFaction('阿里'))?.id, 301);
  assert.equal((await resolveFaction('阿列夫'))?.id, 701);
  assert.equal((await resolveFaction('ALEPH'))?.id, 701);
  assert.equal((await resolveFaction('O-12'))?.id, 1001);
});

test('parses Chrome-translated Chinese Ariadna Full PDF (阿里10月1表 / 阿里亚德娜 297/6) with 15/15 exact matches & ignores 武器表', async () => {
  const ariadnaChromePdf = `2026/10/21 12:36 Infinity Army list - 阿里10月1表
阿里10月1表
阿里亚德娜 297/6
GROUP 1 10 1 1 3
沃罗宁上校 轻步
尉官 [+1 指挥点], 战略家 L1
人物
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 22
4 - 4 22 11 12 14 0 0 1 4 0
特殊技能： 战斗本能• 反情报• 守卫• 武术L2• 传感器• 第六感
轻型霰弹枪(+1B), 闪光脉冲 / 手枪, 穿甲近战武器 (PS=5)
迪纳摩 轻步
特殊训练部队
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 14
8 - 4 15 12 12 13 1 0 1 4 0
装备： 地雷抛射器 (冲击) • 摩托
特殊技能： 勇气• 闪避 (+1") • 顽强• 鲁莽• 有限掩护• 拟态 (-3)
微型冲锋枪, 铁拳, 烟雾榴弹发射器 / 登舰手枪, 近战武器
布鲁安下士 FTO 轻步
人物
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 28
4 - 4 15 13 11 13 2 0 1 2 1
装备： X目镜
特殊技能： 拟态 (-3) • 专家行动员• 潜行• 地形适应 (全部)
穿甲轻机枪, 碎链手枪, 爆破装置 / 重型手枪, 近战武器
老兵 中步
医疗兵
老兵部队
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 23
4 - 4 16 12 12 13 2 0 1 2 0
装备： 多光谱目镜1级
特殊技能： 强化攀爬• 勇气• 医疗装置 (体格=14) • 地形适应 (Mountain) • 久经沙场
穿甲神射手步枪 | 医疗装置 / 突击手枪, 近战武器
玛格 重步
人物
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 36
4 - 4 16 14 12 13 3 3 1 2 0
装备：
特殊技能： 射击攻击 (冲击) • 战斗本能• 闪避 (+1SD) • 免疫 (冲击) • 免疫 (不可移动B级) • 医疗装置 (体格=14) • 拟态 (-3) • 伞兵 (部署区) • 专家行动员• 战术意识• 地形适应 (全部)
穿甲步枪, 榴弹发射器, 轻型霰弹枪, 爆破装置 / 手枪, 近战武器
杜洛克 突击队
人物
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 24
6 - 4 23 10 16 13 3 3 2 6 0
装备：
特殊技能： 勇气• 闪避 (+1") • 免疫 (护甲) • 鲁莽• 武术L2• 无掩体• 伞兵 (部署区) • 超级跳跃
碎链步枪(+1B), 手雷(PS=6), 烟雾手雷 / 穿甲近战武器 (PS=4)
乌夏·麦克尼尔 侦查兵
人物
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 25
4 - 4 22 11 13 13 0 0 1 2 0
装备： 多光谱目镜1级
特殊技能： 射击攻击 (+1B) • 迷彩• 勇气• 闪避 (+2") • 狂热• 渗透 (体格=19) • 武术L2• 拟态 (-3) • 专家行动员• 潜行• 偷袭攻击 (-3) • 地形适应 (全部)
登舰霰弹枪, 手雷, 烟雾手雷 / 登舰手枪, 穿甲+冲击 近战武器 (PS=5)
迪纳摩 轻步
特殊训练部队
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 14
8 - 4 15 12 12 13 1 0 1 4 0
装备： 地雷抛射器 (冲击) • 摩托
特殊技能： 勇气• 闪避 (+1") • 顽强• 鲁莽• 有限掩护• 拟态 (-3)
微型冲锋枪, 铁拳, 烟雾榴弹发射器 / 登舰手枪, 近战武器
老兵 中步
前线观测员
老兵部队
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 22
4 - 4 16 12 12 13 2 0 1 2 0
装备： 多光谱目镜1级
特殊技能： 强化攀爬• 勇气• 医疗装置 (体格=14) • 地形适应 (Mountain) • 久经沙场
穿甲神射手步枪, 闪光脉冲 / 突击手枪, 近战武器
坦克猎手 中步
精英部队
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 36
4 - 4 14 13 12 13 3 0 1 2 1.5
特殊技能： 迷彩• 勇气• 拟态 (-3) • 潜行• 偷袭攻击 (-3)
单兵便携自动炮(+1SD), 爆破装置, 穿甲地雷 / 手枪, 近战武器
骡子 遥控机
关闭器
支援部队
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 5
4 - 4 13 10 9 12 2 0 1 4 0
装备： 辎重• 电子对抗装置: 制导 (-6)
特殊技能： 勇气• 远程进驻
/ 麻痹近战武器 (-3)
about:blank 1/3
2026/10/21 12:36 Infinity Army list - 阿里10月1表
GROUP 2 2 2 1
重炮 遥控机
神经运动插件
支援部队
移动 近战 射击 体格 意志 护甲 护盾 结构 轮廓 32
4 - 4 13 12 9 12 2 0 2 4 1.5
装备： 电子对抗装置: 制导 (-6)
特殊技能： 射击攻击 (SR-1) • 射击攻击 (冲击) • 勇气• 远程进驻• 坑道工兵
单兵便携自动炮, 轻型火箭发射器 / 麻痹近战武器 (-3)
骡子 遥控机
关闭器
支援部队
移动 近战 射击 体格 意志 护甲 护盾 结构 轮廓 5
4 - 4 13 10 9 12 2 0 1 4 0
装备： 辎重• 电子对抗装置: 制导 (-6)
特殊技能： 勇气• 远程进驻
/ 麻痹近战武器 (-3)
伊尔曼迪诺 突击队
前线部队
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 8
4 - 4 21 10 14 13 1 0 1 2 0
装备： 关闭器
特殊技能： 战利品• 工程师• 鲁莽• 无掩体
碎链步枪, 爆破装置, 烟雾手雷 / 手枪, 穿甲近战武器 (PS=6)
战地记者 轻步
全视野目镜
雇佣兵
移动 近战 射击 体格 意志 护甲 护盾 生命 轮廓 3
4 - 4 11 9 11 13 0 0 1 2 0
特殊技能： 记者
闪光脉冲 / 震撼手枪, 麻痹近战武器 (-3)
武器表
名称 射程 PS B 弹药 S. Roll 特征
穿甲+冲击 近战武器 8 1 穿甲+冲击 护甲/2 1 近战
单兵便携自动炮 5 2 穿甲+爆炸 护甲/2 3 反器材`;

  const parsed = await parseArmyListInput(ariadnaChromePdf, { sourceType: 'pdf' });
  assert.equal(parsed.factionId, 301, 'Must resolve to Ariadna (301), never Aleph/O-12/Shock Army');
  assert.equal(parsed.factionName, 'Ariadna');
  assert.equal(parsed.listType, 'full');
  assert.equal(parsed.maxPoints, 300);
  assert.equal(parsed.declaredPoints, 297);
  assert.equal(parsed.declaredSwc, 6);
  assert.equal(parsed.entries.length, 15, 'Must extract all 15 unit cards and ignore 武器表');
  assert.ok(parsed.entries.every((e) => e.matched), 'All 15 Ariadna cards (including Margot & Duroc!) must match DB');
  assert.equal(parsed.estimatedVisiblePoints, 297, 'Sum of 15 unit cards must equal exact 297 PTS');

  assert.ok(parsed.entries.some((e) => /VORONIN/i.test(e.unitName) && e.isRevealedLt && e.pts === 22));
  assert.ok(parsed.entries.some((e) => /McNEILL/i.test(e.unitName) && e.pts === 25));
  assert.equal(parsed.entries.filter((e) => /DYNAMO/i.test(e.unitName)).length, 2);
  assert.ok(parsed.entries.some((e) => /BRUANT/i.test(e.unitName) && e.pts === 28 && e.swc === 1));
  assert.equal(parsed.entries.filter((e) => /BRISCARDS/i.test(e.unitName)).length, 2);
  assert.ok(parsed.entries.some((e) => /TANKHUNTER/i.test(e.unitName) && e.pts === 36 && e.swc === 1.5));
  assert.ok(parsed.entries.some((e) => /MIRAGE-5/i.test(e.unitName) && e.optionName === 'MARGOT' && e.pts === 36));
  assert.ok(parsed.entries.some((e) => /MIRAGE-5/i.test(e.unitName) && e.optionName === 'DUROC' && e.pts === 24));
  assert.ok(parsed.entries.some((e) => /VYSTREL/i.test(e.unitName) && e.pts === 32 && e.swc === 1.5));
  assert.equal(parsed.entries.filter((e) => /TRAKTOR MUL/i.test(e.unitName)).length, 2);
  assert.ok(parsed.entries.some((e) => /IRMANDINHO/i.test(e.unitName) && e.pts === 8));
  assert.ok(parsed.entries.some((e) => /WARCOR/i.test(e.unitName) && e.pts === 3));
});
