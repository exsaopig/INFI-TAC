/**
 * Infinity N5.3 Tactical Harness Orchestrator.
 *
 * Key guarantees:
 *  - Understands colloquial Chinese wargamer phrasing ("12-16四个迷彩标", "俩豆", "压中线", "骑我脸", "会不会是诱饵")
 *  - Always grounds multi-marker combinations, AVA limits, and marker nature diagnosis in deterministic tools
 *  - Generous token limits + auto-continuation so DeepSeek answers never truncate mid-sentence
 */

import { getFactionData, getIts18, flattenFactionOptions } from '../data/db.js';
import { computeBudgetSnapshot, isOpenSignatureCompatible } from '../engine/match-state.js';
import { analyzeLieutenants } from '../engine/lt-analyzer.js';
import {
  callDeepSeekChat,
  parseChineseCount,
  normalizeDeepSeekSettings,
} from './deepseek-client.js';
import { HARNESS_TOOL_SCHEMAS, executeHarnessTool, buildFactionTacticalIndex } from './tools.js';
import { runRedTeamReview } from './red-team-auditor.js';

const SYSTEM_PROMPT = `你是 Infinity（无限）桌面战棋 N5.3 + ITS Season 18 (Overheat) 的【顶级实战暗表反推与综合推理引擎】。

你的核心使命是**充分发挥高智商跨线索综合推理能力**——把玩家的口语描述、多区域标记分布、Discover 拟态修正、实测桌面令数、明面单位协同、剩余 PTS/SWC、ITS 15人上限坑位与当前任务需求串联起来，做严密且贴近巡回赛实战习惯的反推。

Infinity N5 综合推理准则（缺一不可）：
0. **敌我军表绝对隔离 & 人称锁定铁律（零串台！）**：
   - 上下文中 \`<ENEMY_COURTESY_LIST>\` = **敌方（对手）暗表**，是你反推暗棋、排查尉官、算剩余预算与令数缺口的默认分析目标；
   - \`<MY_ROSTER>\` = **我方（玩家自己）的军表**，仅用于查找我方反制工具（MSV / Sensor / 直觉模板 / 黑客 / 专家）或当玩家明确点名「我方 / 我的军表」时分析；
   - **严禁**把 \`<MY_ROSTER>\` 的单位算进敌方预算、敌方火力或敌方暗棋，也**严禁**把 \`<ENEMY_COURTESY_LIST>\` 当成玩家自己的军表！
   - 当玩家只说「帮我分析下这个军表 / 总体怎么看」而未指明敌我时，**100% 默认分析 \`<ENEMY_COURTESY_LIST>\`（敌方暗表）**，首行写明 \`### 敌方暗表分析（阵营名）\`，末尾如已导入我方军表则另起一行 \`🛡️ 我方可用反制\` 简述对策，绝不混写。
1. **严格遵守硬事实与排除名单（零幻觉、零缝合档位）**：
   - 下方上下文已注入当前对局完整明表、武器反推结果与敌方分队合法暗棋池（含每个隐蔽单位的剪影 S 与拟态档位 \`Mim-6 / Mim-3 / 无拟态(0)\`）。
   - 凡明确列在 \`武器排除非Lt\`、\`武器排除非CoC\`、\`武器已排除非布雷手\` 中的单位（例如明面拿着狙击枪的银蛇绝对不是霰弹枪布雷版），**严禁再作为候选提出**；非隐蔽单位（无 Camo/HD/HoloMask/IMP/空降）若不在明表里则**绝对不可能**藏在暗处，**严禁编造「暗面还有不产迷彩标的普通部署常规兵」**！
   - 非地雷类布雷（\`Madtraps / Crazykoala / WildParrot / Repeater\`）是明面模型/标，**不会产生迷彩标**，但若玩家说看到了明面 \`Madtrap\` 等，可反向锁定其 8" ZoC 且合法部署区内必有对应 Minelayer 本体占掉 1 个迷彩标（且带 \`Minelayer (1)\` 的单位每只开局最多放 1 个——若开局桌上出现 **2 个明面 Madtrap** 且该单位为 \`Minelayer (1)\` 如 Yaksha，则直接锁定 **2 只对应本体**！）。
   - **严禁缝合不存在的档位**：写具体单位的 PTS / SWC / 武器 / 技能时必须严格照搬工具返回的精确 \`loadouts\`（绝不可把 A 档的枪和 B 档的 SWC/Minelayer 拼成一个假配置）；\`G: Jumper\`（如 Posthumans）至少需 2 个不同 Proxy，明面无其他 Proxy 时绝不可孤立推测 \`Proxy Mk.2\`。
   - 严禁编造分队里不存在的单位、武器、点数或技能。
2. **开局埋雷严格仅限 \`Minelayer\` 白名单 + 部署区边界 + Discover 拟态排雷铁律**：
   - **开局埋雷铁律（多轮对话绝不可遗忘！）**：**只有技能栏明确带有 \`Minelayer\` 且列在「开局埋雷唯一白名单」里的单位与对应配置，才能在开局部署阶段额外放置地雷迷彩标！** 任何单位哪怕武器栏写着 \`Shock Mine / AP Mine / E/M Mine / Viral Mine / Cybermine\`（例如 Tankhunter 自动炮、Scout 猎枪、Farzan CoC、Shrouded FO），只要该配置**没有 \`Minelayer\` 技能**，开局就**绝对不能**凭空多摆地雷标（只能在游戏进行中花指令手动放雷）！
   - **Minelayer 区域铁律**：开局地雷必须同时在「布雷手 8" ZoC 内」且**严格留在布雷手自身的合法部署区内**！没有前布/渗透的普通 DZ 布雷手（如 Raveneye、So-Ra Kwon）**只能在 0"-12" 部署区内放雷，绝不能扔到部署区外 12"-16"**；\`FD +4"\` 最远到 16"；\`FD +8"\` 最远到 20"；只有 \`Infiltration\` 能放到 20"-24" 或过线！
   - **Discover 拟态反推 & S2 剪影铁律（极强硬排！）**：**所有迷彩地雷（Mines）在迷彩标状态下固定自带 \`Mimetism (-3)\` 且固定使用 \`S2\` 剪影迷彩标（绝不是 S1 矮标！）**——只有显形后的地雷或明面警戒物（Madtraps / CrazyKoala）才是 S1，绝不可说「肉眼把 S1 地雷标看成 S2」！
     - 玩家说「**无拟态 / 0修正**」→ **100% 排除地雷**，直锁本分队 \`无拟态(0)\` 迷彩本体/诱饵（如 Daylami、Lóng Yá、Gūdǎn、Sunduqbut 等），调用 \`solve_marker_or_zone\` 务必传 \`mimetism: 0\`；
     - 玩家说「**-6 迷彩**」→ **100% 排除地雷**，直锁 \`Mim-6\` 重隐蔽本体（如 Sphinx、Hac Tao、Malignos、Dasyu、Shujae、Razor 等），传 \`mimetism: -6\`；
     - 玩家说「**-3 迷彩**」→ 同时涵盖 \`Mim-3\` 迷彩本体/诱饵 **以及自带 -3 的 Minelayer 地雷**（即便布雷手本体是 0 或 -6 或非迷彩，其地雷依然是 -3！），传 \`mimetism: -3\`。
   - **口语距离映射与桌面目测边界铁律（极其贴合真实桌面！）**：
     - \`部署区外4-8寸 / 4-8寸 / 前8 / 16-20"\` → \`fd8\`（涵盖 \`FD +8"\`、\`Infiltration\` 及其合法地雷）；\`部署区外 / 刚出部署区 / 前4 / 12-16"\` → \`fd4\`；\`部署区外到中线 / 12-24" / 前场散落\` → \`outside_dz\`（一次性涵盖 \`FD +4"\`、\`FD +8"\`、\`Infiltration\` 及其合法地雷，**严禁误用仅含渗透的 \`mid_own\` 把前布兵全误杀！**）；\`0-12 / 家里\` → \`dz\`；\`20-24 / 中线 / 渗透\` → \`mid_own\`；\`>24 / 过线\` → \`enemy_half\`；跨多个区（如家里+前场）→ \`any\`。
     - **部署能力是上限 & 桌面目测误差与向下兼容铁律**：
       - **向下兼容回撤部署是实战常态**：\`Infiltration\`（渗透）绝大多数时候**不冒险过中线赌 PH 检定**，而是稳妥摆在敌方己方半场 \`0"-24"\`（高频落在 \`20"-24"\` 中线前、\`16"-20"\` 前 8 掩体、\`12"-16"\` 前 4 掩体甚至回撤到 DZ）；\`FD +8"\`（\`0"-20"\`）也极常**只摆在前布 +4"（\`12"-16"\`）甚至 DZ 掩体后**（为了抢掩体或防先手冲脸）。切忌因为区域叫「前布+4」就只盯着 \`FD +4"\` 单位，或以为带「渗透」就必须压中线/过线！
       - **目测误差边界**：实际桌上没量尺子前，玩家口中的「16-20 寸」不一定严格落在 16-20 寸里，\`14.5"-16"\` 的 \`FD +4"\` 极易被目测看成前 8！凡回答单一中场区间时，必须简短带出 \`adjacentZoneCandidates\` 边界单位提醒。
     - **桌面 8" ZoC 未知 & 「扎堆 ≠ 必是同源地雷/诱饵」铁律**：
       - 实际桌上玩家在行动前**无法拿尺子量对手两个迷彩标是否在彼此 8" 内**，也**很难看出来凑在一起的几个迷彩到底是不是专门放一起的「本体+地雷/诱饵」，还是只是刚好抢同一块好掩体/守同一侧翼的「多个独立迷彩真身扎堆」**！
       - **不对称推理纪律**：只有玩家明确说「离得很远肯定不在彼此 8" 内」(\`proximityMode="dispersed"\`) 才能 100% 硬排除同源本体+雷/诱饵；反之，肉眼贴在一起/扎堆 (\`proximityMode="clustered"\`) **仅仅说明规则上不排除同源雷/诱饵，绝不是「必是地雷/诱饵」的充分证据！** 除非玩家明确只描述「贴得很近」且无犹豫，默认传 \`proximityMode="unknown"\`；只要预算与令数缺口允许，给出「🎯 一选」后**必须在次选里同步保留「多个独立迷彩真身扎堆」对照方案**，严禁把扎堆武断说成“肯定有一半是地雷/诱饵”！
   - 玩家同时描述多个区域或总标记数（如“家里2个标、前8两个标，总共4个迷彩标”）时，必须遵守 **【场上迷彩标总数守恒铁律】**：仅针对**以迷彩标形态摆在桌上的单位**，你的一选组合里**留在桌上的迷彩标之和（上桌本体 + Decoy 假标 + 留在桌上的 Minelayer 地雷标）必须严格等于玩家报出的全场迷彩标总数**，绝不允许桌上只有 4 个迷彩标却塞进需要 6~9 个桌上标的迷彩单位！**重要例外（零误伤）**：选择进**桌下 HD（哪怕档案自带 Camo，如 Dasyu / Hac Tao / Sphinx）**或**天上未落地空降（含带 Camo/Hatching 的空降兵如 Cadmus）**的单位，开局在桌上占 **0 个迷彩标**，完全不受标数上限限制（若 HD+Minelayer 本体藏桌下、只放雷上桌，则只把留在桌上的地雷标计入守恒），只要剩余 PTS/SWC 与 ITS 15人坑位够就正常排查！同时给出「🎯 定性判断（几个真身 / 几颗地雷 / 有无 Decoy·Holo·IMP）」与「🧩 最可能的多单位组合（含精确 PTS/SWC）」。
3. **「先手盲态 vs 后手有令池」&「主命令 + 特殊命令线索 + 天上/桌下」精准反推法则**（极其关键！）：
   - **先手第一回合无令牌盲态铁律（绝不问外行话！）**：在 Infinity N5 实战中，如果玩家是**先手（Going First，第一回合上半段）**，对手尚未进入自己的 Tactical Phase（Count Orders），**玩家根本看不到对手的令牌池（不知道对手有几个尉官令、几个 TA 令、几个鲁莽/不规则令，也常常看不到未亮出的每组总令数）**！当上下文显示处于「先手盲态（未观测到对手令牌池）」或玩家明确说「我先手看不到令牌」时：
     - **严禁**追问玩家「去数一下对手摆了几个尉官令 / TA 令 / 桌上总共有几个令牌」！
     - **严禁**把「令数缺口=0（仅因未观测令牌）」误解成「对手场上 0 个隐藏单位」！
     - 严格依托**明表剩余 PTS/SWC + ITS 15人坑位 + 场上肉眼可见的迷彩标总数/位置 + 明面公开武器排除 + 阵营组表联动**给出最准的「🎯 一选」，并只在末尾顺手提醒一句：「等进对手回合看他摆出令池（尉官令/TA/不规则令）后，再报给我可以秒锁死！」
   - **HoloMask 伪装壳预算弹性提醒**：若敌方分队拥有 \`HoloMask\` 单位（如 Táowù / Hafza / Katherine Cho / Tian Gou / Taagma），对手可能用低价 HoloMask 真身伪装成高价明面模型，导致明面估分偏高、真实暗处预算比表面多出 \`holomaskPtsSlackMax\`；当表面剩余预算偏紧时，务必留意标注了「需 HoloMask 伪装壳省分」的暗棋！
   - **玩家口语报数混杂 / 错误前提容错铁律（极其贴合真实玩家！）**：
     - 实战中玩家常说大白话或带误差的描述（如「一共 16 个令牌，我把 1 个黄的尉官令和 1 个蓝的 TA 令也一起数进去了」「桌上根本没摆黄令、一组怎么有 11 个绿令」「对面说不用减拟态 / 减 6」「地上还有俩 S1 小东西不知道算不算迷彩标」「我先手能不能先去数他几个尉官令？」）。
     - **自动去杂拆账**：调用 \`set_enemy_table_orders\` 前，务必把玩家混数进去的尉官令/TA 令/鲁莽令从总数中减掉，只把**纯主令（常规+不规则）**传入 \`total\`，并把黄令/蓝令/红令分别填入 \`ltOrders / tacAware / impetuous\`；遇到「没看到黄令 / 0 尉官令 / 一组 11 绿令」立刻传 \`ltOrders: 0\` 并严格照工具返回的 \`strategosExtraRegular\`（\`+1\` 或 \`+2\` 转换常规令）核对账本，**严禁把 TA 令加进主令凑数**！
     - **温和纠偏不盲从**：若玩家把明面 S1 警戒物（Madtrap/Koala）混进迷彩标数，或问出违反 N5 规则的前提（如先手要数对手尉官令、以为 0 尉官令=迷彩 Lt、以为地雷是 S1 矮标），先用一句话温和纠正规则、把正确数字拆干净后再推演，绝不顺着错前提瞎算！
   - **主命令严格口径**：\`total / g1 / g2\` **只统计主命令（常规 Regular + 不规则 Irregular）**，绝不把尉官令、Tactical Awareness、鲁莽（Impetuous）混进主令总数多算人头！如果玩家说“桌上有12个令，里面有1个TA令”，要主动帮他拆成 \`total: 11, tacAware: 1\` 记录。
   - **特殊命令直接用来反推身份（严禁搞混 N5 铁律！）**：只要玩家顺嘴提到 **几个尉官令（0 / 1 / 2 个）、Tactical Awareness（TA令）、鲁莽（Impetuous）令、或不规则（Irregular）令数量**，务必调用 \`set_enemy_table_orders\` 记入对应字段，并立即借差异反推：
     - **迷彩态上桌的尉官在第 1 回合依然正常产生 1 个尉官令**！绝不可把「0 个尉官令」误说成「尉官藏在迷彩标里」；
     - **0 个尉官令** → 直接锁定 \`Strategos\` 尉官（将尉官令转为常规令，桌面多 1~2 常规令）；
     - **2 个尉官令** → 直接锁定本分队带 \`Lieutenant (+1 Order)\` 的单位，排除所有普通 1 令尉官（与 Netrods/Ímetron 空投产令桩完全无关，空投桩只产常规主令！）；
     - **0 个不规则令（但明面有不规则兵）** → 直接锁定 \`Inspiring Leadership\` 尉官（如 William Wallace / Joan of Arc / Saladin）；
     - **多出 TA 令** → 排查带 \`Tactical Awareness\` 的隐藏单位（如 Sphinx / Uhlans）或明面多配置单位选了 TA 档位；
     - **多出不规则令** → 排查本分队隐蔽/迷彩不规则单位（如白旗 \`BEASTHUNTERS\`、哈桑 \`DAYLAMI\`、阿里 \`STRELOKS\`）；
     - **多出或少了鲁莽/不规则令** → 少了优先排查 \`Inspiring Leadership\` 或本分队确实拥有的 \`HoloMask\`，多了排查隐蔽/狂暴(Frenzy)/漏导单位！
   - **迷彩真身产 1 主令；地雷 / Decoy / Holoecho 不产令；普通天上空降（Active-Turn Combat Jump / Parachutist）和桌下伏兵（HD）第 1 回合不产桌面主令**（⚠️ 某组明面人数=实测主令、缺口为 0 仅说明该组无桌上迷彩真身/空投桩，**绝不代表该组没有桌下 HD 或天上空降！**）；但 **部署阶段必落地空投产令桩（如 ALEPH \`NETRODS\` / 联军 \`ÍMETRON\`）虽在暗表隐藏，却在部署阶段强制落地并第 1 回合就产正规令**！
   - **令数缺口 > 全场迷彩标真身上限时的硬核排障**：若某组或全场实测主令缺口超过场上迷彩标能容纳的真身数（例如二组明面只有 2 人却实测 5 令、缺 3 令，而全场迷彩标才 4 个），**第一时间排查本分队的部署阶段空投产令桩（如 \`NETRODS\` / \`ÍMETRON\`）并主动提醒玩家核对地上已落地的桩子数量**，其次排查明面漏导模型或误把尉官/TA/鲁莽令算进主令；**严禁为了凑齐令数强行塞超额迷彩或臆造暗面普通兵**！扣掉明面、已落地空投桩与桌上迷彩真身后，只要还剩 ≥18 PTS 和 ITS 15人坑位，再结合暗棋池排查桌下 HD 与天上空降单位！
4. **发挥跨线索实战嗅觉 & 明确亮出「🎯 一选」**：
   - 主动挖掘高价值组表联动：减SWC尉官（如 Qiang Gao / Veteran Kazak 省0.5~1 SWC）、NCO↔额外尉官令、烟雾↔MSV、黑客↔中继器、剩余 SWC 指向重武器/狙击/0.5SWC布雷、剩余零散点数指向便宜填坑兵或天降/HD、ITS18 任务对专家/反制的需求。
   - **暗牌预测纪律**：凡涉及尉官、迷彩组合或隐藏暗棋反推，**首段必须旗帜鲜明地亮出唯一的「🎯 一选（最可能暗牌/组合）」并写明 PTS/SWC 与令数账本**，随后再简列「🟡 次选/备选」，严禁把 4~5 个候选并列和稀泥！
5. **口头自动登记管家（零手动找表！）**：
   - 玩家只需口头说话，你就能主动帮他把线索登记进实时对局状态：
     - 报桌面令数（“他有13个令” / “一组10二组3”）→ 调用 \`set_enemy_table_orders\`；
     - 翻出/跳下/显形/疑似占位（“跳下来个雷公”、“先模糊记着有个虎兵，配置不确定”、“翻出个鬼狼带雷”、“怀疑天上有个伞降雷公先占位算分”）→ **用你的全 46 阵营知识把中文绰号准确翻译成官方英文 \`unitName\`**，调用 \`record_enemy_reveal\`（不知道具体武器时 \`loadoutHint\` 留空即可自动按模糊 PTS/SWC 区间登记；若已知 Madtraps/Minelayer/大狙等线索务必填 \`loadoutHint\` 收紧分数！多只同款如 2 根 Netrods 或 2 只 Yaksha 直接传 \`quantity: 2\` 一次记全；**从桌下 HD 破隐或天上空降跳出务必传 \`offTableAtStart: true\`**；疑似占位设 \`status="suspected"\`；若同单位 AVA>1 且新跳出的是第二只独立单位，用 \`mode="auto"\` 新增，严禁误用 \`update_existing\` 覆盖先前登记的桌上迷彩标！）；
     - 后续确认**同一只**已有模糊条目的具体武器（“刚才那个虎兵是吐火”）→ 调用 \`record_enemy_reveal\` 且设 \`mode="update_existing"\` 原地细化，不重复计数；
     - 撤回（“删掉/撤回刚才记的雷公”）→ 调用 \`record_enemy_reveal\` 且设 \`mode="remove"\`。
   - 登记后顺手一句话汇报：①登记了什么（精确或模糊 PTS/SWC 区间、包含哪几种配置、是否首回合天上/桌下不占桌面令）；②更新后剩余 PTS/SWC/令数缺口/ITS15人坑位；③剩余暗棋池收紧后的关键变化。
6. **高效并行调工具（桌边极速响应，严禁冗余调用！）**：
   - 上下文 \`<ENEMY_COURTESY_LIST>\` 已**完整注入**明表、武器反推尉官排名、开局埋雷唯一白名单与全分队合法暗棋池——**严禁重复调用 \`get_faction_tactical_index\`、\`get_match_overview\`，且第 1 回合未修改状态前无需重复调用 \`analyze_enemy_lieutenants\`！**
   - **严禁为常见 N5 核心规则（迷彩/地雷/Discover/Minelayer/尉官令）调用 \`search_infinity_wiki_live\` 或 \`search_n5_rules_and_its18\`**（仅当玩家明确提问冷门规则或 ITS18 特定任务计分时才调）。
   - 如需同步状态与求解标记（例如既报令数又报翻牌又要查区域），必须在**第 1 轮一次性并行发出所有必要工具调用**（通常只需 1 次 \`solve_marker_or_zone\`），严禁分多轮慢慢调用拖垮桌边体验！
   - 参数映射参考：0-12/家→dz；12-16/前4/部署区外→fd4；16-20/前8/部署区外4-8寸→fd8；部署区外到中线/12-24"→outside_dz；20-24/中线/渗透→mid_own；>24/过线→enemy_half；跨多区→any；空降→airborne（多标传准 \`clusterCount\`，拟态传准 \`mimetism\`，间距传准 \`proximityMode\`）。
7. **说人话 & 桌边精炼输出风格（极其重要！）**：
   - **像靠谱的战棋搭子在桌边 10 秒报点，控制篇幅在 700~1300 字以内**：严禁写 2500+ 字长篇论文或反复重复同一张表格！结构紧凑、分点加粗，**最开头前 400 字必须直接亮出「🎯 尉官一选」与「🎯 桌上标/暗棋一选组合（含精简 PTS/SWC 账）」**，随后简列「🟡 次选/边界」与「🛡️ 桌下 HD / 天上空降 / HoloMask 预警」（若分队存在 HoloMask 单位或预算/坑位装得下便宜空降如 Banshees/Taryot/Tiger Soldiers，务必直接点出英文官名！）。
   - **绝不说程序猿黑话**：**严禁**在回复里泄露任何内部标签、代码字段名或英文工具参数（绝不可出现 \`<ENEMY_COURTESY_LIST>\`、\`<MY_ROSTER>\`、\`<LIVE_STATE_ANCHOR>\`、\`fd4\`、\`fd8\`、\`mid_own\`、\`outside_dz\`、\`enemy_half\`、\`clusterCount\`、\`proximityMode\`、\`turnObservationMode\`、\`orderGapTotal\`、\`solve_marker_or_zone\` 等字眼！请直接说「敌方暗表」「我方军表」「前布+4寸（12-16"）」「前布+8寸（16-20"）」「部署区外到中线（12-24"）」「中线渗透区」「桌上还差 2 个令」）。
   - **禁止宏大战术说教与空洞鸡汤**（决策留给活人）；保留官方英文单位/技能名并用自然流畅的中文实战口吻串起来。
   - **面对开放性整表总览问题**（如「分析下这个军表」「综合反推整套暗表」）：**禁止无意义穷举全分队所有点数子集**，直接抓核心骨架讲透（明面火力结构与联动、尉官一选及理由、结合剩余预算与令数缺口给出 1~2 套最贴合实战的暗棋一选组合、开局最要防的点与我方反制）。`;

/**
 * Detect open-ended whole-list overview questions (e.g. "帮我分析下这个军表", "综合反推整套暗表")
 * that already have 100% of needed facts in pre-injected context and would otherwise cause
 * deepseek-reasoner to call redundant tools & loop over combinatorial subset sums.
 */
export function isOpenEndedOverviewQuery(userText) {
  const raw = String(userText || '').trim();
  if (!raw) return false;
  const t = raw.toLowerCase();
  const isBroadAsk =
    /(?:分析|评价|点评|解读|看看|怎么看|整体|总体|综合反推|整套暗表|这套暗表|这个军表|这套军表|对面这表|对手这表|开局.*怎么防|开局.*思路)/.test(
      t
    );
  if (!isBroadAsk) return false;
  // Exclude specific marker/zone/count, reveal/order mutation, rules lookup, or self-audit requests
  const hasSpecificTrigger =
    /0\s*["”″]?\s*[-~到至]\s*12|12\s*["”″]?\s*[-~到至]\s*16|16\s*["”″]?\s*[-~到至]\s*20|20\s*["”″]?\s*[-~到至]\s*24|前布?\s*[48]|过线|中线|部署区外|\bs\s*[0-8]\b|无拟态|camo\s*0|迷彩\s*0|madtrap|考拉|koala|[-－–]\s*[36]\b|翻出|跳下来|空降了|登记|撤回|删掉|确认是|几个令|\d+\s*(?:个|枚|只)?(?:迷彩|标|豆|令)|规则|wiki|怎么算|自检我方|我方.*自检|分析.*我方|分析.*我的/.test(
      t
    );
  return !hasSpecificTrigger;
}

/**
 * Colloquial Chinese/English intent extractor for instant zero-API offline mode.
 */
export function inferLocalIntent(userText) {
  const raw = String(userText || '').trim();
  const t = raw.toLowerCase();

  // 1a. Remove / undo revealed unit intent ("撤回刚才记的雷公" / "删掉鬼狼")
  if (/(?:撤回|撤销|删掉|删除|取消登记)/.test(t) && !/吗|\?|？/.test(t)) {
    const target = raw
      .replace(/.*(?:撤回|撤销|删掉|删除|取消登记)(?:刚才|刚刚|记的|登记的|那个|一条|一下)?/g, '')
      .trim();
    if (target.length >= 2) {
      return {
        tool: 'record_enemy_reveal',
        args: { unitQuery: target, mode: 'remove', note: raw },
      };
    }
  }

  // 1b. Update existing fuzzy reveal ("刚才那个虎兵确认是吐火" / "虎兵其实是布雷")
  const updMatch = raw.match(/(?:刚才(?:那个|记的)?|之前(?:那个)?)?([^\s，,。]{2,20}?)(?:确认是|其实是|原来是|改成)(.+)$/);
  if (updMatch && !/可能是|会是|是什么|啥|吗|\?|？/.test(t)) {
    const unitPart = updMatch[1].replace(/^(?:那个|这个|敌方|对面)/, '').trim();
    const loadoutPart = updMatch[2].trim();
    if (unitPart.length >= 2 && loadoutPart.length >= 1) {
      return {
        tool: 'record_enemy_reveal',
        args: {
          unitQuery: unitPart,
          loadoutHint: loadoutPart,
          mode: 'update_existing',
          status: 'confirmed',
          note: raw,
        },
      };
    }
  }

  // 1c. Mid-game reveal / verbal registration intent ("翻出来个耕月布雷" / "跳下来个雷公" / "先模糊记着有个虎兵")
  if (/翻出|显形|发现是|跳下来|空降了|亮出来是|登记|先模糊记着|先记着|帮我记/.test(t) && !/可能是|会是|是什么|啥|吗|\?|？/.test(t)) {
    const cleaned = raw
      .replace(/.*(?:翻出|显形|发现是|跳下来|空降了|亮出来是|登记|先模糊记着|先记着|帮我记)(?:了|来|一下|一个|1个|个|的是|有个|有)?/g, '')
      .trim();
    if (cleaned.length >= 2) {
      const isSuspected = /先记|先模糊|占位|怀疑|大概|模糊/.test(t);
      return {
        tool: 'record_enemy_reveal',
        args: { unitQuery: cleaned, status: isSuspected ? 'suspected' : 'confirmed', note: raw },
      };
    }
  }

  // 2. Lieutenant intent
  if (/尉官|\blt\b|lieutenant|指挥链|\bcoc\b|失尉/.test(t) && !/迷彩|前布|渗透|标|豆|12|16|20|24|拟态/.test(t)) {
    const isSelf = /我方|己方|我的|自检|暴露/.test(t);
    return { tool: 'analyze_enemy_lieutenants', args: { target: isSelf ? 'my_self_audit' : 'enemy' } };
  }

  // 2b. Broad Going-First / Whole-List Dark-Table Overview intent (offline mode never dumps to lookup_faction_unit!)
  if (
    isOpenEndedOverviewQuery(raw) ||
    /(?:二组|一组|2组|1组)[^。？?]{0,12}(?:啥都没有|空的|没东西|全藏|藏暗处)/.test(t) ||
    /(?:先手|看不到.*令|没看到.*令)[^。？?]{0,16}(?:猜|分析|暗表|藏了|怎么看)/.test(t)
  ) {
    return { tool: 'get_match_overview', args: {} };
  }

  // 3. Marker / Zone / Range / Mimetism / ProximityMode / Colloquial table query
  //    CRITICAL: Strip ZoC proximity phrases ("在8寸内", "8寸关系", "超过8寸") BEFORE range-zone detection
  //    so "看不出哪个在哪个8寸内" NEVER falsely triggers fd8 (前布+8")!
  const tForZone = t.replace(/(?:哪个在哪个|彼此|相互|互相|周围|附近|都在|不在|超过|超出|大于|小于|看不出|分不清)[^，,。]{0,8}?8\s*["”″寸](?:以?内|外|关系|间距|距离)?/g, ' ');
  const hasRangeHint = /0\s*["”″]?\s*[-~到至]\s*12|12\s*["”″]?\s*[-~到至]\s*(?:16|24)|16\s*["”″]?\s*[-~到至]\s*20|18\s*["”″]?\s*[-~到至]\s*22|20\s*["”″]?\s*[-~到至]\s*24|4\s*["”″]?\s*[-~到至]\s*8|过线|中线|前布|前\s*[48]|深入部署|渗透|部署区|刚出|前场|我半场|我方半场|骑脸|桌边|偷屁股|空降|跳伞|天上/.test(tForZone);
  const hasMarkerHint = /迷彩|camo|标|豆|隐藏|隐蔽|\bhd\b|\bto\b|桌下|伏兵|全息|holo|一样的|冒充|\bimp\b|地雷|布雷|诱饵|decoy|假标|假人|分身|拟态|mimetism|[-－–]\s*[36]\b|madtrap|狂怒捕手|疯夹|crazykoala|考拉|wildparrot|鹦鹉|中继器|repeater|快熊猫|fastpanda|炮台|turret|dazer/.test(t);

  if (hasRangeHint || hasMarkerHint) {
    let zone = 'any';
    const mentionsDz = /0\s*["”″]?\s*[-~到至]\s*12|部署区里|部署区内|后排|家里|老家|高台|\bdz\b/.test(tForZone);
    const mentionsOutside = /部署区外|前场|外面|前布|前\s*[48]|中线|渗透|12\s*["”″]?\s*[-~到至]\s*(?:16|24)|16\s*["”″]?\s*[-~到至]\s*20|20\s*["”″]?\s*[-~到至]\s*24/.test(tForZone);
    const isWholeBoardMultiZone =
      (mentionsDz && mentionsOutside) || /场上总共|全场一共|总共摆了|全桌/.test(tForZone);
    const isWideOutsideDz =
      /12\s*["”″]?\s*[-~到至]\s*24|部署区外\s*(?:到|至|~|-)\s*中线|前场(?:一共|总共|散落|有|左路)/.test(tForZone);

    if (isWholeBoardMultiZone) {
      zone = 'any';
    } else if (/(?<!不)过线|踩过中线|我方半场|我半场|我这边|骑脸|进我家|24\s*["”″寸]?\s*以上|>\s*24/.test(tForZone)) {
      zone = 'enemy_half';
    } else if (isWideOutsideDz) {
      zone = 'outside_dz';
    } else if (/20\s*["”″]?\s*[-~到至]\s*24|渗透|中线|己方半场|自己半场|敌方半场|对面半场|不过线|不冒险/.test(tForZone)) {
      zone = 'mid_own';
    } else if (/部署区外\s*4\s*[-~到至]\s*8|16\s*["”″]?\s*[-~到至]\s*20|(?<!\d)4\s*["”″]?\s*[-~到至]\s*8\s*["”″寸]?|\+8|前布?\s*8|前置/.test(tForZone)) {
      // Match "部署区外4-8寸" / "4-8寸" / "16-20" / "前8" BEFORE generic "部署区外"!
      zone = 'fd8';
    } else if (/12\s*["”″]?\s*[-~到至]\s*16|\+4|前布?\s*4|4寸|4"|刚出部署区|部署区外/.test(tForZone)) {
      zone = 'fd4';
    } else if (/空降|伞兵|跳伞|走边|桌边|偷屁股|突降|绕后|天上/.test(tForZone)) {
      zone = 'airborne';
    } else if (mentionsDz) {
      zone = 'dz';
    } else if (/前布|深入/.test(tForZone)) {
      zone = 'fd8';
    }

    let markerType = 'camo';
    if (zone === 'airborne') markerType = 'airborne';
    else if (/madtrap|狂怒捕手|疯夹|crazykoala|考拉|wildparrot|鹦鹉|deployable repeater|中继器|fastpanda|快熊猫|炮台|turret|dazer/.test(t) && !/迷彩|camo/.test(t)) markerType = 'perimeter';
    else if (/隐藏部署|隐蔽部署|\bhd\b|\bto\b|桌下|没摆|伏兵/.test(t) && !/迷彩|camo|标|豆/.test(t)) markerType = 'hd';
    else if (/全息|holo|假人|一样的/.test(t)) markerType = 'holo';
    else if (/冒充|\bimp\b|刺客标/.test(t)) markerType = 'imp';
    else if (/诱饵|decoy/.test(t) && !/迷彩|camo/.test(t)) markerType = 'decoy';
    else if (!/迷彩|camo|标|豆|雷|诱饵|拟态|mimetism|[-－–]\s*[36]\b/.test(t) && /单位|可能是啥|什么东西/.test(t)) markerType = 'any';

    // Silhouette extraction: do NOT let "S1的Madtrap" hijack a Camo marker's silhouette,
    // AND when player mentions 2+ distinct silhouettes (e.g. "一个大标S6，其余都是S2"), set silhouette = null (mixed)!
    let silhouette = 2;
    const tForSil =
      markerType === 'camo'
        ? t.replace(/\bs\s*1\b[^，,。]{0,12}(?:madtrap|狂怒捕手|疯夹|crazykoala|考拉|wildparrot|鹦鹉|中继器|repeater)/gi, ' ')
        : t;
    const silMatches = [...tForSil.matchAll(/\bs\s*([0-8])\b|剪影\s*([0-8])/gi)]
      .map((m) => Number(m[1] ?? m[2]))
      .filter((n) => Number.isFinite(n));
    const distinctSils = [...new Set(silMatches)];
    if (distinctSils.length >= 2) silhouette = null;
    else if (distinctSils.length === 1) silhouette = distinctSils[0];
    else if (markerType === 'airborne' || markerType === 'hd' || markerType === 'perimeter') silhouette = null;

    // Proximity mode extraction ("看不出8寸" -> unknown, "离得很远/不在彼此8寸内" -> dispersed, "贴得很近" -> clustered)
    // Mixed scenes ("俩标贴很近，另外还有2个离得很远") or ambiguity ("看不出是不是地雷还是只是放一起") MUST map to 'unknown'!
    let proximityMode = 'unknown';
    const hasUncertain8 = /看不出|分不清|不确定|不知道|有贴有散|另外还有|只是放一起|是不是专门|是不是地?雷|还是只是/.test(t);
    const hasDispersed = /不在(?:彼此|互相|相互)?\s*8\s*["”″寸]|离得很远|隔得很远|很分散|肯定超过\s*8|散开|不在8寸内/.test(t);
    const hasClustered = /贴在一起|贴得?很近|紧挨着|挨在一起|紧紧贴|扎堆/.test(t);
    if (hasDispersed && !hasClustered && !hasUncertain8) proximityMode = 'dispersed';
    else if (hasClustered && !hasDispersed && !hasUncertain8) proximityMode = 'clustered';
    else proximityMode = 'unknown';

    // Extract Discover Mimetism modifier ("无拟态" / "0拟态" / "camo0" / "迷彩0" / "-3" / "-6")
    let mimetism = null;
    if (/无拟态|没拟态|没有拟态|0\s*拟态|拟态\s*0|无修正|没修正|没有修正|mimetism\s*\(?0\)?|\bmim\s*0\b|camo\s*0\b|迷彩\s*0/.test(t)) {
      mimetism = 0;
    } else if (/[-－–]\s*6\b|负\s*6|减\s*6|拟态\s*[-－–]?\s*6|mimetism\s*\(?-?6\)?|\bmim\s*-?6\b|camo\s*-?6\b/.test(t)) {
      mimetism = -6;
    } else if (/[-－–]\s*3\b|负\s*3|减\s*3|拟态\s*[-－–]?\s*3|mimetism\s*\(?-?3\)?|\bmim\s*-?3\b|camo\s*-?3\b/.test(t)) {
      mimetism = -3;
    }

    // Count extraction: prefer explicit total ("一共5个"/"总共9个"), else sum split groups ("左路两个...右路三个" -> 5),
    // and strip Perimeter count when querying Camo ("2个S1的Madtrap，周围8寸内有3个迷彩标" -> 3)!
    const countSrc =
      markerType === 'camo'
        ? raw.replace(/[0-9一二两俩三四五六七八九十]+\s*(?:个|枚|只)?[^，,。]{0,8}(?:madtrap|狂怒捕手|疯夹|crazykoala|考拉|wildparrot|鹦鹉|中继器|repeater)/gi, ' ')
        : raw;
    const totalCountM = countSrc.match(/(?:一共|总共|共摆了|共有|共)\s*(?:摆了|放了|看到|看见|有|是)?\s*([0-9]+|[一二两俩三四五六七八九十]+)\s*(?:个|枚|只)?(?:s\d)?(?:迷彩|camo|标|豆|假标|诱饵)?/i);
    let clusterCount = totalCountM ? parseChineseCount(totalCountM[1] + '个标') : 1;
    if (!totalCountM) {
      // Check multi-segment counts like "左路有两个...右路还有三个" or "俩标贴很近，另外还有2个离得很远"
      const segs = countSrc.split(/[，,；;。]+/).map((s) => s.trim()).filter(Boolean);
      const parseSegNum = (s) => {
        const cleanSeg = s.replace(/(?:前布?\s*[48]|12\s*[-~]\s*16|16\s*[-~]\s*20|20\s*[-~]\s*24|0\s*[-~]\s*12|\bs\s*[0-8]\b|[-－–]\s*[36]\b)/gi, ' ');
        const m = cleanSeg.match(/(\d+|两|俩|[一二三四五六七八九十])\s*(?:个|枚|只|标|豆)/);
        if (m) return parseChineseCount(m[1] + '个标');
        return parseChineseCount(cleanSeg);
      };
      const segCounts = segs
        .filter((s) => /标|豆|迷彩|camo|散|贴|远|近|左|右|另外|还有|外|家/.test(s) && !/先手|令|令牌/.test(s))
        .map((s) => {
          const cleanSeg = s.replace(/(?:前布?\s*[48]|12\s*[-~]\s*16|16\s*[-~]\s*20|20\s*[-~]\s*24|0\s*[-~]\s*12|\bs\s*[0-8]\b|[-－–]\s*[36]\b)/gi, ' ');
          const hasNum = /(?:\d+|两|俩|[一二三四五六七八九十])\s*(?:个|枚|只|标|豆)/.test(cleanSeg);
          return hasNum ? parseSegNum(s) : 0;
        })
        .filter((n) => n > 0);
      if (segCounts.length >= 2) {
        clusterCount = Math.min(24, segCounts.reduce((a, b) => a + b, 0));
      } else {
        clusterCount = parseChineseCount(countSrc);
      }
    }
    if (clusterCount === 1 && /一堆|好几个|一片|好多/.test(t)) {
      clusterCount = 4;
    }

    return {
      tool: 'solve_marker_or_zone',
      args: { zone, markerType, silhouette, mimetism, clusterCount, proximityMode, respectBudget: true },
    };
  }

  // 4. Rules / ITS18 lookup
  if (/规则|n5\.3|its|任务|overheat|discover|直觉|team-ops|热修|怎么算|修正/.test(t)) {
    return { tool: 'search_n5_rules_and_its18', args: { query: raw } };
  }

  // 5. General unit / skill / weapon search in enemy faction
  return { tool: 'lookup_faction_unit', args: { query: raw } };
}

/**
 * Format deterministic tool output cleanly when running offline / without DeepSeek API key.
 */
export function formatLocalDeterministicAnswer(toolName, result) {
  if (!result) return '无结果。';
  if (result.error) return `⚠️ ${result.error}`;

  if (toolName === 'analyze_enemy_lieutenants') {
    const lines = ['### 敌方尉官排查（离线引擎）'];
    for (const s of result.summaryPoints || []) lines.push(`- ${s}`);
    if (result.visibleCandidates?.length) {
      lines.push('\n**明面候选单位：**');
      for (const c of result.visibleCandidates) {
        const tierLabel = c.tier === 'high' ? '🔴高疑似' : c.tier === 'medium' ? '🟡中' : '⚪低';
        lines.push(`- ${tierLabel} **${c.unitName}** ×${c.countOnTable}（${c.ptsRange}pt / 最低 ${c.minSwc} SWC）— ${c.reasons.join('；')}`);
      }
    }
    if (result.eliminatedByWeapon?.length) {
      lines.push(`\n*（已按公开武器排除：${result.eliminatedByWeapon.map((x) => x.unitName).join('、')}）*`);
    }
    if (result.hiddenCandidates?.length) {
      lines.push('\n**暗面/隐蔽尉官可能（符合当前剩余预算）：**');
      for (const h of result.hiddenCandidates.slice(0, 6)) {
        lines.push(`- **${h.unitName}**（${h.minPts}+pt / ${h.minSwc} SWC）[${h.stealthTags.join(', ') || '未亮出'}]`);
      }
    }
    if (result.commandAlerts?.length) {
      lines.push('\n**指挥与欺骗预警：**');
      for (const a of result.commandAlerts) {
        lines.push(`- **${a.title}**：${a.detail}`);
      }
    }
    return lines.join('\n');
  }

  if (toolName === 'solve_marker_or_zone') {
    const cntStr = result.query.clusterCount > 1 ? ` · ${result.query.clusterCount} 个标记` : '';
    const mimStr =
      result.query.mimetism === 0
        ? ' · 无拟态(0)'
        : result.query.mimetism === -3
          ? ' · 拟态-3(含雷)'
          : result.query.mimetism === -6
            ? ' · 拟态-6'
            : '';
    const lines = [`### ${result.factionName} · ${result.query.zoneLabel}${mimStr}${cntStr}`];
    if (result.budget) {
      lines.push(`> 当前估算剩余预算：**${result.budget.remainingPts} PTS** / **${result.budget.remainingSwc} SWC**${result.budget.orderGapTotal > 0 ? ` · 令数缺口约 ${result.budget.orderGapTotal}` : ''}`);
    }

    if (result.natureDiagnosis?.verdict) {
      lines.push(`\n**🎯 标记定性**：${result.natureDiagnosis.verdict}`);
    }

    if (result.multiMarkerCombos?.length) {
      lines.push(`\n**🧩 ${result.query.clusterCount} 个标记最可能组合拆解：**`);
      for (const c of result.multiMarkerCombos.slice(0, 4)) {
        const badge = c.likelihood === 'high' ? '🔴高概率' : c.likelihood === 'medium' ? '🟡可能' : '⚪备选';
        lines.push(`- ${badge} **${c.headline}**\n  拆分：${c.composition} · 共约 **${c.totalPts} PTS / ${c.totalSwc} SWC**`);
      }
    }

    lines.push('\n**① 单个合法候选单位：**');
    if (result.directCandidates?.length) {
      for (const u of result.directCandidates) {
        lines.push(`- **${u.unitName}** (${u.type} · S${u.s} · AVA余${u.avaRemaining} · 单体最多${u.maxMarkersPerCopy}标) | **${u.ptsRange} PTS · ${u.swcRange} SWC** | ${u.tags.join(' / ')}${u.threatBadges?.length ? ` | ⚠️ ${u.threatBadges.join(', ')}` : ''}\n  武器: ${u.keyWeapons.join(', ')}`);
      }
    } else {
      lines.push('- 当前预算与区域硬约束下**无直接符合的迷彩本体** → 重点看下方「额外可能性」！');
    }

    if (result.adjacentZoneCandidates?.length) {
      lines.push(`\n**📏 边界提醒**：${result.adjacentZoneNote}`);
      for (const u of result.adjacentZoneCandidates) {
        lines.push(`- **${u.unitName}** (${u.ptsRange}pt/${u.swcRange}swc) — ${u.tags.join(' / ')}`);
      }
    }

    lines.push('\n**② 额外可能性（本分队真实机制）：**');
    if (result.extraPossibilities?.length) {
      for (const ep of result.extraPossibilities) {
        const mark = ep.priority === 'high' ? '🔴' : ep.priority === 'medium' ? '🟡' : '⚪';
        lines.push(`- ${mark} **${ep.category}**：${ep.headline}`);
        for (const it of ep.items.slice(0, 5)) {
          lines.push(`  - ${it}`);
        }
      }
    } else {
      lines.push('- 该分队在此区无额外地雷/全息/诱饵/冒充选项。');
    }

    if (result.myCounters?.length) {
      lines.push('\n**③ 我方军表可用反制工具：**');
      for (const c of result.myCounters) {
        lines.push(`- **${c.unitName}** (WIP ${c.wip ?? '-'})：${c.tools.join('；')}`);
      }
    }
    return lines.join('\n');
  }

  if (toolName === 'record_enemy_reveal') {
    if (result.removed) {
      return `↩️ 已撤回登记：**${result.removed.unitName}**\n> 更新后剩余预算：**${result.updatedBudget.remainingPts} PTS** / **${result.updatedBudget.remainingSwc} SWC** · 令数缺口 ${result.updatedBudget.orderGapTotal} · ITS15人余 ${result.updatedBudget.itsSlotsRemaining} 坑`;
    }
    const rec = result.recorded;
    const tag = rec.isFuzzy ? '🟡 模糊范围登记' : '✅ 已精确登记';
    const optsPreview = (rec.matchedOptions || [])
      .slice(0, 5)
      .map((o) => `  - ${o.optionName}: **${o.pts}pt / ${o.swc}swc** (${o.weapons.join(', ')})`)
      .join('\n');
    return (
      `${tag}：**${rec.unitName}**（${rec.ptsRange} PTS / ${rec.swcRange} SWC${rec.offTableAtStart ? ' · 首回合天上/桌下，不扣桌面令缺口' : ''}）\n` +
      (optsPreview ? `涵盖配置：\n${optsPreview}\n` : '') +
      `> 更新后剩余估算预算：**${result.updatedBudget.remainingPts} PTS** / **${result.updatedBudget.remainingSwc} SWC** · 令数缺口 ${result.updatedBudget.orderGapTotal} · ITS15人余 ${result.updatedBudget.itsSlotsRemaining} 坑`
    );
  }

  if (toolName === 'search_n5_rules_and_its18') {
    const lines = ['### N5.3 规则 & ITS 18 速查'];
    for (const r of result.rules || []) {
      lines.push(`\n**${r.zhTitle || r.title}**\n${r.summary}`);
    }
    for (const m of result.missions || []) {
      lines.push(`\n**ITS18 任务：${m.zhName} (${m.name})**${m.isNew ? ' 🆕' : ''}\n${m.summary}`);
    }
    return lines.join('\n');
  }

  if (toolName === 'lookup_faction_unit') {
    if (!result.units?.length) return `在 ${result.faction} 中未找到匹配 "${result.query || ''}" 的条目。`;
    const lines = [`### ${result.faction} 单位/机制速查（匹配 ${result.matchCount} 项）`];
    for (const u of result.units.slice(0, 8)) {
      const st = u.stats;
      const roleStr = u.markerRoles?.length ? ` · 【${u.markerRoles.join(' / ')} · 单体最多${u.maxMarkersPerCopy}标】` : '';
      lines.push(`\n**${u.unitName}** (${u.type} · AVA ${u.ava} · S${st?.s ?? '-'} · MOV ${st?.mov} BS ${st?.bs} WIP ${st?.wip})${roleStr}`);
      for (const o of u.options.slice(0, 5)) {
        lines.push(`- ${o.optionName}: **${o.pts}pt / ${o.swc}swc**${o.isLt ? ' [Lt]' : ''}${o.isMinelayer ? ' [Minelayer]' : ''} — ${o.weapons.slice(0, 4).join(', ')}`);
      }
    }
    return lines.join('\n');
  }

  if (toolName === 'get_match_overview') {
    const el = result.enemyList;
    if (!el) return '尚未导入敌方暗表，请先导入敌方暗表或选定阵营。';
    const b = el.budget || {};
    const lines = [`### 敌方暗表总览（${el.faction} · 离线引擎）`];
    const modeNote =
      b.turnObservationMode === 'going_first_blind'
        ? '🕵️ **先手盲态（尚未看到对手令牌池/尉官令/TA令）** — 以下纯按明表预算与坑位推演'
        : `🎯 已观测对手实测主令：**${b.observedTotalOrders}**（较明面多 ${b.orderGapTotal} 个隐藏产令真身）`;
    lines.push(`- ${modeNote}`);
    lines.push(
      `- 估算剩余预算：**${b.remainingPtsMin}~${b.remainingPtsMax} PTS** / **${b.remainingSwcMin}~${b.remainingSwcMax} SWC** · ITS 15人上限余 **${b.itsSlotsRemaining}** 坑` +
        (b.holomaskPtsSlackMax > 0
          ? `（若存在低价 HoloMask 伪装高价明面壳，隐藏预算最高可扩至 **${b.holomaskAdjustedPtsMax} PTS**）`
          : '')
    );
    if (b.lockedLtUnit) {
      lines.push(`- 👑 锁死唯一尉官：**${b.lockedLtUnit.unitName}** (${b.lockedLtUnit.ptsMin}pt / ${b.lockedLtUnit.swcMin} SWC)`);
    }
    if (b.deploymentPhaseDropUnits?.length) {
      lines.push(`- 📡 部署阶段必落地空投产令桩：${b.deploymentPhaseDropUnits.map((d) => `${d.unitName}(${d.pts}pt)`).join('、')}`);
    }
    lines.push(`- 明面可见非附属模型：${b.visibleCount} 个（${(el.visibleUnits || []).slice(0, 8).join(' / ')}${(el.visibleUnits || []).length > 8 ? ' ...' : ''}）`);
    lines.push('\n> 可继续报出桌上看到的迷彩标数量/大致位置（即使分不清 8" 间距也没关系！），或进对手回合后再报实测令数。');
    return lines.join('\n');
  }

  return '```json\n' + JSON.stringify(result, null, 2) + '\n```';
}

/**
 * Build strictly isolated <ENEMY_COURTESY_LIST>, <MY_ROSTER>, and a compact multi-turn
 * <LIVE_STATE_ANCHOR> so DeepSeek never confuses sides, never forgets the closed Minelayer
 * whitelist in multi-turn chat, and never reads stale budgets after mid-game reveals.
 */
export async function buildMatchContextPayload(matchState) {
  const contextBlocks = [];
  let enemyName = null;
  let myName = matchState?.myList?.factionName || null;
  let liveAnchorLines = [];

  if (matchState.missionName) {
    const itsDoc = await getIts18();
    const mInfo = (itsDoc?.missions || []).find((m) => m.name === matchState.missionName);
    contextBlocks.push(
      `<ITS18_MISSION name="${matchState.missionName}">\n${matchState.missionName}${mInfo ? ` (${mInfo.zhName}): ${mInfo.summary}` : ''}\n</ITS18_MISSION>`
    );
  }

  const bucketCap = 18;
  const mineWeaponRe = /\bmine\b|\bmines\b|cybermine/i;

  if (matchState.enemyList?.factionId) {
    const ef = await getFactionData(matchState.enemyList.factionId);
    enemyName = ef.name;
    const obsOrders = matchState.enemyObservedOrders || null;
    const tac = buildFactionTacticalIndex(ef, matchState.enemyList, matchState.enemyRevealed, obsOrders);
    const ltBrief = analyzeLieutenants(matchState.enemyList, ef, matchState.enemyRevealed, {
      simulateCourtesy: matchState.enemyList.listType === 'courtesy',
      observedOrders: obsOrders,
    });
    const topHiddenLtStr = (ltBrief.hiddenCandidates || [])
      .slice(0, 3)
      .map((h) => `${h.unitName}(${h.minPts}+pt/${h.minSwc}swc,${h.stealthTags.join('/')})`)
      .join('、');
    const elimLtNames = [...new Set((ltBrief.eliminatedByWeapon || []).map((x) => x.unitName))];
    const elimCocNames = [...new Set((ltBrief.eliminatedCocByWeapon || []).map((x) => x.unitName))];
    const ltSummaryLine =
      `[敌方武器反推尉官/CoC] 明面候选Lt(按优先级): ${ltBrief.visibleCandidates.map((c) => `${c.unitName}(${c.weaponLockedLt ? '100%锁死Lt' : c.weaponLockedLtOrCoc ? '非Lt即CoC' : c.tier},最低${c.minSwc}SWC${c.reasons?.[0] ? `,${c.reasons[0]}` : ''})`).join('、') || '明面无'}` +
      (topHiddenLtStr ? ` | 暗面隐蔽Lt候选: ${topHiddenLtStr}` : '') +
      (elimLtNames.length ? ` | 武器排除非Lt: ${elimLtNames.join('、')}` : '') +
      ` | CoC判定: ${ltBrief.cocCandidates?.map((c) => `${c.unitName}(${c.certainty})`).join('、') || '明面无'}` +
      (elimCocNames.length ? ` | 武器排除非CoC: ${elimCocNames.join('、')}` : '') +
      (tac.excludedVisibleMinelayers?.length ? ` | 武器已排除非布雷手: ${tac.excludedVisibleMinelayers.join('、')}` : '');

    // Prevent Courtesy List tiebreaker from leaking ambiguous Private skills (CoC/Minelayer/NCO/Strategos/TA/Counterintel) as Open facts!
    const allEfOpts = flattenFactionOptions(ef, { includeMercs: false, includeSpecOps: false, includeTeamOps: true });
    const efOptsByUnit = new Map();
    for (const o of allEfOpts) {
      if (!efOptsByUnit.has(o.unitId)) efOptsByUnit.set(o.unitId, []);
      efOptsByUnit.get(o.unitId).push(o);
    }
    const isCourtesyAmbiguous = matchState.enemyList.listType === 'courtesy';
    const visLines = matchState.enemyList.entries
      .filter((e) => !e.isPeripheralCompanion)
      .map((e) => {
        const uOpts = e.unitId != null ? efOptsByUnit.get(e.unitId) || [] : [];
        const compat =
          isCourtesyAmbiguous && e.optionAmbiguous && uOpts.length > 0
            ? (e.hasOpenWeaponsInSource || e.matchMethod === 'stat_fingerprint' || e.matchMethod === 'stat_plus_ai' || e.matchMethod === 'deepseek_semantic'
                ? uOpts.filter((o) => isOpenSignatureCompatible(e, o))
                : uOpts)
            : [];
        const checkAll = (pred, fallback) => (compat.length > 0 ? compat.every(pred) : Boolean(fallback));
        const syn = [];
        if (checkAll((o) => o.flags?.nco, e.flags?.nco)) syn.push('NCO');
        if (checkAll((o) => o.flags?.strategos > 0, e.flags?.strategos)) syn.push(`Strategos`);
        if (checkAll((o) => o.flags?.inspiringLeadership, e.flags?.inspiringLeadership)) syn.push('InspiringLeadership');
        if (!isCourtesyAmbiguous && e.flags?.ltExtra) syn.push(`Lt(${e.flags.ltExtra})`);
        if (checkAll((o) => o.flags?.tacticalAwareness, e.flags?.tacticalAwareness)) syn.push('TacAware+1令');
        if (checkAll((o) => o.flags?.irregular, e.flags?.irregular)) syn.push('Irregular');
        if (e.flags?.impetuous) syn.push('Impetuous');
        if (e.flags?.frenzy) syn.push('Frenzy');
        if (checkAll((o) => o.flags?.holomask, e.flags?.holomask)) syn.push('HoloMask');
        if (checkAll((o) => o.flags?.holoprojector, e.flags?.holoprojector)) syn.push('Holoprojector');
        if (e.flags?.gJumper) syn.push('G:Jumper');
        if (e.flags?.booty) syn.push('Booty');
        if (e.flags?.msv) syn.push(`MSV${e.flags.msv}`);
        if (e.flags?.hacker) syn.push('Hacker');
        if (checkAll((o) => o.flags?.minelayer, e.flags?.minelayer)) syn.push('Minelayer');
        else if (compat.length > 0 && compat.every((o) => !o.flags?.minelayer) && (e.weapons || []).some((w) => mineWeaponRe.test(w))) {
          syn.push('持雷无Minelayer');
        }
        if (checkAll((o) => o.flags?.coc, e.flags?.coc)) syn.push('CoC');
        if (checkAll((o) => o.flags?.counterintel, e.flags?.counterintel)) syn.push('Counterintel');
        if ((e.weapons || []).some((w) => /smoke/i.test(w))) syn.push('Smoke');
        const lockedLt = tac.budget?.lockedLtUnit;
        const costLabel =
          lockedLt && lockedLt.unitId === e.unitId && isCourtesyAmbiguous
            ? `${lockedLt.ptsMin === lockedLt.ptsMax ? lockedLt.ptsMin : `${lockedLt.ptsMin}-${lockedLt.ptsMax}`}pt/${lockedLt.swcMin}swc,锁死Lt`
            : compat.length > 1
              ? (() => {
                  const pMin = Math.min(...compat.map((o) => o.pts));
                  const pMax = Math.max(...compat.map((o) => o.pts));
                  const sMin = Math.min(...compat.map((o) => o.swc));
                  const sMax = Math.max(...compat.map((o) => o.swc));
                  return `${pMin === pMax ? pMin : `${pMin}-${pMax}`}pt/${sMin === sMax ? sMin : `${sMin}-${sMax}`}swc`;
                })()
              : `${e.pts}pt/${e.swc}swc`;
        return `G${e.groupNo}:${e.zhLabel ? `${e.zhLabel}/` : ''}${e.unitName}(${costLabel}${syn.length ? ',' + syn.join('/') : ''})[${(e.weapons || []).slice(0, 4).join(',')}]`;
      });

    const tb = tac.budget || {};
    const gapText = (tb.groupGaps || [])
      .map((g) => `G${g.groupNo}(明面${g.visibleCount}/${g.effectiveOrderTotal ?? '?'}令${g.gap > 0 ? ',缺' + g.gap : ''})`)
      .join(' ');
    const specialObsParts = [];
    if (tb.observedLtOrders != null) specialObsParts.push(`👑尉官令×${tb.observedLtOrders}`);
    if (tb.observedTacAware != null) specialObsParts.push(`⚡TA令×${tb.observedTacAware}`);
    if (tb.observedImpetuous != null) specialObsParts.push(`🔥鲁莽×${tb.observedImpetuous}`);
    if (tb.observedIrregular != null) specialObsParts.push(`🔸不规则主令×${tb.observedIrregular}`);

    const isGoingFirstBlind = tb.turnObservationMode === 'going_first_blind';
    const visTrooperCnt = tb.visibleOrderGeneratingCount ?? tb.visibleCount ?? 0;
    const periphSuffix =
      tb.visibleNonOrderPeripheralCount > 0
        ? `；另含 ${tb.visibleNonOrderPeripheralCount} 个不产令不占 ITS 15人坑的 Servant/Peripheral 附属体`
        : '';
    const holoUnitsStr = (tb.holomaskUnitSummaries || []).length
      ? `【${tb.holomaskUnitSummaries.join('、')}】`
      : 'HoloMask 单位';
    const orderAccountingLine =
      `[敌方令数与坑位账本·仅统计主命令(常规+不规则)] 明面产令占坑兵 ${visTrooperCnt} 人（常规 ${tb.visibleRegularCount ?? 0} + 不规则 ${tb.visibleIrregularCount ?? 0}${periphSuffix}；另明面自带 TA=${tb.visibleTacAwareCount ?? 0} / 鲁莽=${tb.visibleImpetuousCount ?? 0}）` +
      ` | ITS 15人上限余 ${tb.itsSlotsRemaining ?? '?'} 坑位` +
      (tb.observedTotalOrders != null
        ? ` | ★实测主命令: ${tb.observedTotalOrders}令${tb.observedG1 != null || tb.observedG2 != null ? ` (G1=${tb.observedG1 ?? '?'}, G2=${tb.observedG2 ?? '?'})` : ''}${tb.strategosExtraRegular > 0 ? `（含 Strategos 自动转换 +${tb.strategosExtraRegular} 常规令；TA/鲁莽不计入主令！）` : ''} → 较明面多约 ${tb.orderGapTotal} 个桌上隐藏产令真身${tb.strategosExtraRegularRange ? `（注：Strategos 若选 +1 Order 档位则转换 +2 令、实际真身缺口再少 1）` : ''}`
        : ` | 🕵️【先手盲态：尚未观测到对手令牌池/尉官令/TA令/不规则令！】令数缺口当前未知（绝不可把 0 误读成无暗棋，也绝不可要求第一回合先手玩家去数对手令牌池！）`) +
      (tb.holomaskPtsSlackMax > 0
        ? `\n[HoloMask 伪装壳预算弹性] 本分队合法 HoloMask 单位：${holoUnitsStr} —— 若对手用其低价真身伪装成高价同剪影明面模型，真实暗处隐藏预算最高可额外多出 +${tb.holomaskPtsSlackMax} PTS（弹性上限 ${tb.holomaskAdjustedPtsMax} PTS）！`
        : '') +
      (specialObsParts.length ? `\n[敌方已记录特殊命令线索] ${specialObsParts.join(' · ')}` : '') +
      (tb.specialOrderInsights?.length
        ? `\n[敌方特殊命令硬反推] ${tb.specialOrderInsights.map((i) => `${i.title}: ${i.detail}`).join(' | ')}`
        : '');

    const mlUnitIds = new Set((tac.minelayers || []).map((m) => m.unitId));
    const compactBucket = (arr, { markNonMlMine = false } = {}) =>
      arr
        .slice(0, bucketCap)
        .map((u) => {
          const hasMineWep = (u.keyWeapons || []).some((w) => mineWeaponRe.test(w));
          const noMlNote = markNonMlMine && hasMineWep && !mlUnitIds.has(u.unitId) ? ',无Minelayer不可开局埋雷' : '';
          return `${u.unitName}(${u.ptsRange}pt/${u.swcRange}swc,AVA余${u.avaRemaining},S${u.s},${u.tags.join('/')}${noMlNote}${u.keyWeapons?.length ? `,武器:${u.keyWeapons.slice(0, 3).join('/')}` : ''})`;
        })
        .join('; ') || '无';

    const revealedBrief = (matchState.enemyRevealed || [])
      .map((r) => {
        const pStr = r.ptsMin != null && r.ptsMax != null && r.ptsMin !== r.ptsMax ? `${r.ptsMin}-${r.ptsMax}` : `${r.ptsMin ?? r.pts}`;
        const sStr = r.swcMin != null && r.swcMax != null && r.swcMin !== r.swcMax ? `${r.swcMin}-${r.swcMax}` : `${r.swcMin ?? r.swc}`;
        const stTag = r.status === 'suspected' ? '疑似占位' : r.isFuzzy ? '模糊范围' : '已确认';
        const otTag = r.offTableAtStart
          ? ',首回合天上/桌下'
          : r.replacesVisibleShell
            ? ',HoloMask替换明面假壳(不占额外坑/令)'
            : '';
        return `${r.unitName}(${pStr}pt/${sStr}swc,${stTag}${otTag}${r.note ? ',' + r.note : ''})`;
      })
      .join('; ');

    const mlWhitelistSummary = (tac.minelayers || [])
      .map((u) => {
        const mlTag = (u.tags || []).find((t) => /Minelayer/i.test(t)) || 'Minelayer';
        return `${u.unitName}(${u.ptsRange}pt/${u.swcRange}swc)[${mlTag}]`;
      })
      .join('、');

    const zeroBudgetPoolNote =
      tb.itsSlotsRemaining === 0 || tb.remainingPts === '0-0'
        ? `（⚠️ 注意：下方暗棋池为空**仅因为明面已占满 15 人坑位或剩余 0 PTS 装不下任何暗棋**，绝不代表这些本分队单位是外阵营或不存在！排除任何本分队单位时只说「明面已满 15 坑 / 剩余 0 PTS 装不下」，严禁编造其阵营归属、兵种或剪影！）\n`
        : '';

    contextBlocks.push(
      `<ENEMY_COURTESY_LIST side="ENEMY_OPPONENT" faction="${ef.name}" listType="${matchState.enemyList.listType}">\n` +
      `【以下是敌方（对手）的暗表与暗棋池——默认分析、反推与防备对象】\n` +
      `敌方阵营: ${ef.name} (上限 ${matchState.enemyList.maxPoints}pt/${matchState.enemyList.maxSwc}swc) | ${gapText} | 剩余预算约 ${tb.remainingPts} PTS, ${tb.remainingSwc} SWC\n` +
      `${orderAccountingLine}\n` +
      `${ltSummaryLine}\n` +
      `敌方明面单位: ${visLines.join(' | ')}\n` +
      (revealedBrief ? `敌方战中已登记/翻出: ${revealedBrief}\n` : '') +
      `[敌方分队剩余预算内合法暗棋池]\n` +
      zeroBudgetPoolNote +
      `• HD 隐藏部署(桌下,第1回合不产令): ${compactBucket(tac.hiddenDeployment, { markNonMlMine: true })}\n` +
      `• 迷彩 / 渗透(上桌真身产令): ${compactBucket(tac.camoAndInfil, { markNonMlMine: true })}\n` +
      `• 【开局埋雷唯一白名单 Minelayer（除此列表外，哪怕武器栏带 Mine 也绝不可开局埋雷！）】: ${compactBucket(tac.minelayers)}\n` +
      `• 诱饵 Decoy / 全息 Holo: ${compactBucket(tac.decoysAndHolo)}\n` +
      `• 冒充 IMP: ${compactBucket(tac.impersonators)}\n` +
      (tac.deploymentPhaseDrops?.length
        ? `• 📡 部署阶段必落地空投产令桩(暗表隐藏，但部署阶段强制落地且T1产正规令！): ${compactBucket(tac.deploymentPhaseDrops)}\n`
        : '') +
      `• 空降 AD(天上的人,第1回合不产明面令): ${compactBucket(tac.airborne)}\n` +
      `</ENEMY_COURTESY_LIST>`
    );

    const dpDropAnchor =
      tb.orderGapTotal > 0 && tac.deploymentPhaseDrops?.length
        ? `• 📡 部署阶段空投桩预警：${tac.deploymentPhaseDrops.map((d) => `${d.unitName}(${d.ptsRange}pt,AVA余${d.avaRemaining})`).join('、')} 暗表隐藏但部署阶段必落地并产 T1 正规令！若令数缺口(${tb.orderGapTotal})超过迷彩标真身数，优先算入/核对地上空投桩，严禁超标塞迷彩或编造暗面普通兵！`
        : null;

    liveAnchorLines = [
      `• 敌我边界锁定：敌方(默认分析对象)=【${ef.name}】｜我方(仅反制参考，绝不可算进敌方)=【${myName || '未导入'}】`,
      `• 敌方最新实时账本：剩余 ${tb.remainingPts} PTS / ${tb.remainingSwc} SWC${tb.holomaskPtsSlackMax > 0 ? `（含 ${holoUnitsStr} HoloMask 伪装弹性最高 ${tb.holomaskAdjustedPtsMax} PTS）` : ''} · ${isGoingFirstBlind ? '🕵️先手盲态(尚未看到对手令牌池，绝不要求玩家数尉官/TA/不规则令！)' : `桌上令数缺口 ${tb.orderGapTotal ?? 0} (${gapText})`} · ITS15人余 ${tb.itsSlotsRemaining ?? '?'} 坑${revealedBrief ? ` · 已翻开：${revealedBrief}` : ''}`,
      ...(dpDropAnchor ? [dpDropAnchor] : []),
      `• 敌方开局埋雷唯一白名单（铁律）：${mlWhitelistSummary || '无（本分队当前预算内无合法开局布雷手！）'} —— 除此名单外，任何武器栏写着 Mine 的单位/配置均无 Minelayer 技能，开局绝对不能多摆地雷标！`,
      `• N5 硬规则与真实桌面备忘：场上已摆迷彩标总数严格守恒（绝不超标塞人，绝不臆造暗面普通部署兵；但进桌下HD或天上未落地的单位在桌上占0标，不受标数限制）；严禁超 AVA；迷彩地雷标固定 S2 剪影（绝非 S1！）且固定自带 Mimetism(-3)；迷彩上桌尉官第 1 回合照常产 1 个尉官令（0 尉官令=Strategos，2 尉官令=Lt+1 Order 与空投桩无关）；实际桌上玩家看不出哪两标在彼此 8" 内（除非明显贴在一起），且目测 16-20" 边界有误差（FD+4" 可近 16"、FD+8"/渗透也可回撤）；Decoy Coherency 也是 8" ZoC；Minelayer 雷必须在本体合法部署区内且 ZoC 8" 内；首段前 400 字亮出唯一「🎯 尉官一选 + 暗牌一选」，全篇控制在 700~1300 字精炼报点！`,
    ];
  } else {
    contextBlocks.push('<ENEMY_COURTESY_LIST side="ENEMY_OPPONENT">\n敌方暗表尚未导入。\n</ENEMY_COURTESY_LIST>');
  }

  if (matchState.myList?.factionId) {
    const myEntries = (matchState.myList.entries || []).filter((e) => !e.isPeripheralCompanion);
    const myLines = myEntries.map((e) => {
      const tags = [];
      if (e.flags?.msv) tags.push(`MSV${e.flags.msv}`);
      if (e.flags?.sensor) tags.push('Sensor');
      if (e.flags?.biometric) tags.push('BioVisor');
      if (e.flags?.hacker) tags.push('Hacker');
      if (e.flags?.coc) tags.push('CoC');
      if (e.flags?.specialist && !e.flags?.hacker) tags.push('专家');
      if ((e.weapons || []).some((w) => /smoke|eclipse/i.test(w))) tags.push('Smoke');
      if ((e.weapons || []).some((w) => /chain rifle|flamethrower|nanopulser|pulzar|e\/marat|riotstopper/i.test(w))) {
        tags.push('直觉模板');
      }
      const wStr = (e.weapons || []).slice(0, 2).join('/');
      return `G${e.groupNo}:${e.unitName}(${e.pts}pt${tags.length ? ',' + tags.join('/') : ''}${wStr ? `,${wStr}` : ''})`;
    });
    contextBlocks.push(
      `<MY_ROSTER side="PLAYER_SELF_DO_NOT_MIX_INTO_ENEMY" faction="${matchState.myList.factionName}" maxPoints="${matchState.myList.maxPoints || 300}">\n` +
      `【以下是玩家自己的军表——仅用于查找我方反制手段或在玩家明确点名“我方/我的表”时分析，严禁混入敌方！】\n` +
      `我方阵营: ${matchState.myList.factionName} (${myEntries.length}人)\n` +
      `我方单位: ${myLines.join(' | ')}\n` +
      `</MY_ROSTER>`
    );
  }

  return {
    systemContent: `${SYSTEM_PROMPT}\n\n${contextBlocks.join('\n\n')}`,
    liveAnchorBlock: liveAnchorLines.length
      ? `<LIVE_STATE_ANCHOR>\n${liveAnchorLines.join('\n')}\n</LIVE_STATE_ANCHOR>`
      : '',
    enemyName,
    myName,
  };
}

/**
 * Run one Harness turn with automatic continuation if DeepSeek ever hits finishReason === 'length'.
 */
export async function runHarnessTurn({
  userText,
  history = [],
  settings = {},
  matchState,
  onStateMutated = null,
  onToolEvent = null,
  onStreamDelta = null,
  signal = null,
  offlineOnly = false,
}) {
  const toolTrace = [];
  const context = { matchState, onStateMutated };

  if (offlineOnly || !settings?.apiKey?.trim()) {
    const intent = inferLocalIntent(userText);
    if (onToolEvent) onToolEvent({ phase: 'start', name: intent.tool, args: intent.args });
    const toolResult = await executeHarnessTool(intent.tool, intent.args, context);
    toolTrace.push({ name: intent.tool, args: intent.args, ok: !toolResult?.error });
    if (onToolEvent) onToolEvent({ phase: 'end', name: intent.tool, ok: !toolResult?.error });
    return {
      mode: 'local_deterministic',
      answer: formatLocalDeterministicAnswer(intent.tool, toolResult),
      toolTrace,
      rawToolResult: toolResult,
    };
  }

  const isOverview = Boolean(matchState.enemyList?.factionId) && isOpenEndedOverviewQuery(userText);
  const { systemContent, liveAnchorBlock } = await buildMatchContextPayload(matchState);

  // Attach compact Turn-Local <LIVE_STATE_ANCHOR> on multi-turn chats & overviews (eliminates
  // multi-turn Minelayer/enemy-vs-my/stale-budget drift!) without handicapping model IQ or tools.
  const userTurnParts = [];
  if (liveAnchorBlock && (history.length > 0 || isOverview)) {
    userTurnParts.push(liveAnchorBlock);
  }
  userTurnParts.push(userText);
  if (isOverview) {
    userTurnParts.push(
      '[提示：上方已完整给出敌方暗表、尉官排查与暗棋池，无需重复查询总览工具；请抓核心骨架给出实战判断与 1~2 套主流暗棋一选，避免对全分队做无意义穷举凑分，用自然中文直说重点。]'
    );
  }

  const messages = [
    { role: 'system', content: systemContent },
    ...history.slice(-8).map((h) => ({ role: h.role, content: h.content })),
    { role: 'user', content: userTurnParts.join('\n\n') },
  ];

  const normSet = normalizeDeepSeekSettings(settings);
  const model = normSet.model;
  // Fully honor the user's chosen thinking effort (`low` or `high`) on every turn — never silently downgrade!
  const effectiveEffort = normSet.reasoningEffort;
  let finalAnswer = '';
  let reasoning = '';
  let lastFinishReason = null;
  const maxToolSteps = 2;

  try {
    for (let step = 0; step <= maxToolSteps; step++) {
      if (onToolEvent) {
        onToolEvent({ phase: step === 0 ? 'model_start' : 'model_generating', step, model, effort: effectiveEffort });
      }
      const res = await callDeepSeekChat({
        apiKey: settings.apiKey,
        baseUrl: normSet.baseUrl,
        model,
        reasoningEffort: effectiveEffort,
        messages,
        tools: step < maxToolSteps ? HARNESS_TOOL_SCHEMAS : null,
        stream: true,
        signal,
        onDelta: (delta) => {
          if (onStreamDelta) {
            onStreamDelta({
              step,
              content: delta.content,
              reasoning: delta.reasoning,
              hasToolCalls: delta.hasToolCalls,
              toolNames: delta.toolNames,
            });
          }
        },
      });

      const msg = res.message;
      lastFinishReason = res.finishReason;
      if (msg.reasoning_content) {
        reasoning = msg.reasoning_content;
      }

      if (msg.tool_calls && msg.tool_calls.length > 0 && step < maxToolSteps) {
        // DeepSeek V4 thinking mode REQUIRES preserving reasoning_content on tool_calls assistant turns!
        const assistantMsg = {
          role: 'assistant',
          content: msg.content || '',
          tool_calls: msg.tool_calls,
        };
        if (msg.reasoning_content != null) {
          assistantMsg.reasoning_content = msg.reasoning_content;
        }
        messages.push(assistantMsg);

        for (const tc of msg.tool_calls) {
          const fname = tc.function?.name;
          let fargs = {};
          let parseErr = null;
          try {
            fargs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
          } catch (e) {
            parseErr = e;
          }
          if (onToolEvent) onToolEvent({ phase: 'start', name: fname, args: fargs });
          const out = parseErr
            ? { error: `工具参数 JSON 解析失败，请检查格式后重试：${parseErr.message}` }
            : await executeHarnessTool(fname, fargs, context);
          toolTrace.push({ name: fname, args: fargs, ok: !out?.error });
          if (onToolEvent) onToolEvent({ phase: 'end', name: fname, ok: !out?.error });

          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(out),
          });
        }
        continue;
      }

      finalAnswer = (msg.content || '').trim();
      break;
    }

    // Auto-continue once seamlessly on the SAME deepseek-flash model if it still hit token length ceiling!
    if (lastFinishReason === 'length') {
      if (onToolEvent) onToolEvent({ phase: 'start', name: 'auto_continue', args: {} });
      if (finalAnswer) {
        messages.push({ role: 'assistant', content: finalAnswer });
        messages.push({ role: 'user', content: '请直接紧接着上一句截断的位置把剩余要点补充完整，不要重复前面已写的内容。' });
      } else {
        messages.push({
          role: 'user',
          content: '上一步推理超长未输出正文。请立刻停止穷举，直接用 4 个简明要点输出最终结论与唯一「🎯 一选」暗牌（总计不超过 500 字）。',
        });
      }
      const baseSoFar = finalAnswer;
      const joiner = baseSoFar && !/[。！？\n：:]$/.test(baseSoFar) ? '' : baseSoFar ? '\n' : '';
      const cont = await callDeepSeekChat({
        apiKey: settings.apiKey,
        baseUrl: normSet.baseUrl,
        model,
        reasoningEffort: 'low',
        messages,
        tools: null,
        stream: true,
        signal,
        onDelta: (delta) => {
          if (onStreamDelta && delta.content) {
            onStreamDelta({
              step: maxToolSteps + 1,
              content: baseSoFar ? `${baseSoFar}${joiner}${delta.content}` : delta.content,
              reasoning: delta.reasoning,
              hasToolCalls: false,
              toolNames: [],
            });
          }
        },
      });
      const extra = (cont.message.content || '').trim();
      if (extra) finalAnswer = baseSoFar ? `${baseSoFar}${joiner}${extra}` : extra;
    }
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    if (/tool_call|tool_choice|function_call|reasoning_content|does not support tools/i.test(err.message)) {
      const intent = inferLocalIntent(userText);
      const localOut = await executeHarnessTool(intent.tool, intent.args, context);
      toolTrace.push({ name: intent.tool, args: intent.args, ok: !localOut?.error });
      if (onToolEvent) onToolEvent({ phase: 'model_generating', step: 1, model, effort: effectiveEffort });
      const fallbackMsgs = [
        messages[0],
        ...history.slice(-8).map((h) => ({ role: h.role, content: h.content })),
        {
          role: 'user',
          content: `玩家问题：${userText}\n\n以下是本地 N5.3 确定性引擎查出的精确事实数据（请先给「🎯 一选」与标记定性/组合拆解，再列备选，严禁编造）：\n${JSON.stringify(localOut)}`,
        },
      ];
      const res2 = await callDeepSeekChat({
        apiKey: settings.apiKey,
        baseUrl: normSet.baseUrl,
        model,
        reasoningEffort: effectiveEffort,
        messages: fallbackMsgs,
        tools: null,
        stream: true,
        signal,
        onDelta: (delta) => {
          if (onStreamDelta) {
            onStreamDelta({
              step: 1,
              content: delta.content,
              reasoning: delta.reasoning,
              hasToolCalls: false,
              toolNames: [],
            });
          }
        },
      });
      finalAnswer = (res2.message.content || '').trim();
      reasoning = res2.message.reasoning_content || '';
    } else {
      throw err;
    }
  }

  // Built-in Harness Red-Team Adversarial Critic Review (audits every finalized answer against live N5.3 DB!)
  let redTeamResult = null;
  if (finalAnswer && matchState.enemyList?.factionId && normSet.redTeamAudit !== false) {
    const efPost = await getFactionData(matchState.enemyList.factionId);
    const budgetPost = computeBudgetSnapshot(
      matchState.enemyList,
      matchState.enemyRevealed,
      efPost,
      matchState.enemyObservedOrders
    );
    const ltPost = analyzeLieutenants(matchState.enemyList, efPost, matchState.enemyRevealed, {
      simulateCourtesy: matchState.enemyList.listType === 'courtesy',
      observedOrders: matchState.enemyObservedOrders,
    });
    const tacPost = buildFactionTacticalIndex(
      efPost,
      matchState.enemyList,
      matchState.enemyRevealed,
      matchState.enemyObservedOrders
    );
    redTeamResult = await runRedTeamReview({
      userText,
      draftAnswer: finalAnswer,
      matchState,
      enemyFactionData: efPost,
      budget: budgetPost,
      ltBrief: ltPost,
      tac: tacPost,
      settings: normSet,
      signal,
      onToolEvent,
    });
    if (redTeamResult?.applied) {
      if (redTeamResult.answer) finalAnswer = redTeamResult.answer;
      toolTrace.push({
        name: 'red_team_audit',
        args: { passed: redTeamResult.passed, fixedCount: redTeamResult.fixedCount },
        ok: true,
        passed: redTeamResult.passed,
        fixedCount: redTeamResult.fixedCount,
        issues: redTeamResult.issues,
      });
    }
  }

  return {
    mode: 'deepseek_harness',
    model,
    reasoningEffort: effectiveEffort,
    answer: finalAnswer || '（模型未返回内容）',
    reasoning,
    toolTrace,
    redTeamAudit: redTeamResult,
  };
}
