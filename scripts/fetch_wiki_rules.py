#!/usr/bin/env python3
"""
Build authoritative, concise Infinity N5.3 + ITS Season 18 (Overheat) rule cards
and bilingual glossary for instant offline mobile lookup and DeepSeek Harness grounding.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DATA = ROOT / "data"

N53_RULE_ENTRIES = [
    {
        "id": "n53_core_changes",
        "title": "Infinity N5.3 核心规则更新要点 (2026-09)",
        "zhTitle": "N5.3 最新规则改动速查",
        "category": "N5.3更新",
        "tags": ["n5.3", "更新", "改动", "热修", "deployable cover", "impetuous", "guts", "mines", "aerial", "baggage"],
        "summary": (
            "1) Deployable Cover 增强：变为 Disposable (2)、获得 Perimeter 特性，可在 Trooper 的 ZoC（8\"）内放置。\n"
            "2) Impetuous（鲁莽）限制：处于 Impetuous 状态的单位在命令结束时明确不可卧倒（Prone）。\n"
            "3) Guts Roll 与 LoF 时机收紧：判定是否处于敌方 LoF 严格以攻击发生瞬间为准。\n"
            "4) 地雷与补给：各类地雷规则条目合并统一；Baggage 补给一次性装备/弹药的范围与措辞明确扩展。\n"
            "5) Aerial 特性澄清：Aerial 单位不触发 Boost 类武器；Jump、Berserk、Terrain 与 Hacking 措辞清理。"
        ),
    },
    {
        "id": "its18_overheat_rules",
        "title": "ITS Season 18: Overheat 赛季通用规则 (2026-2027)",
        "zhTitle": "ITS 18 赛季规则 (Overheat)",
        "category": "ITS18",
        "tags": ["its", "its18", "overheat", "team-ops", "key-ops", "tactical support", "赛季规则", "spec-ops"],
        "summary": (
            "1) 回归 20 个正式锦标赛任务，新增 4 个任务：Neutralization、Data-Harvest、The Dig、Double Bind（非对称主目标自选）。\n"
            "2) 新增 TEAM-OPs 扩展：取代传统单人 Spec-Ops，允许带自定义精英单位并获得额外 Haris 联队资格。\n"
            "3) 取消 Key-Ops（Direct Action 任务不再带 Key-Ops）；移除上赛季 Treasure Hunters；Tactical Supports 暂存停用。\n"
            "4) 2026-09 热修：The Dig 控制台动作更名为 Analyze Hyperthermal Tech；Double Bind 天线允许 Engineer/GizmoKit 操作，主目标组在选定部署时立刻选定；Crossing Lines 不使用 HVT 与 Classified Deck。"
        ),
    },
    {
        "id": "camo_geometry_cheatsheet",
        "title": "桌面部署距离与迷彩几何硬约束",
        "zhTitle": "部署区 & 前布/渗透/地雷距离表",
        "category": "部署几何",
        "tags": ["前布", "渗透", "距离", "部署区", "中线", "minelayer", "zoc", "暗表", "迷彩", "几何"],
        "summary": (
            "标准 48\"×48\" 桌面（300分常见 12\" DZ，中线 24\"）：\n"
            "• 常规部署区（DZ）：0\" ~ 12\"。\n"
            "• Forward Deployment (+4\")：0\" ~ 16\"。\n"
            "• Forward Deployment (+8\")：0\" ~ 20\"（距中线仅 4\"！）。\n"
            "• Infiltration（渗透）：己方半场 0\" ~ 24\" 自动成功（实战常态是不冒险过线，常落在 16\"~20\" 或 12\"~16\" 掩体后）；跨中线进入敌方半场需过 PH-3 检定（不可进敌方 DZ）。\n"
            "• 向下兼容常态：部署能力是上限而非必选位置——FD +8\" 极常只摆在 FD +4\"（12\"~16\"）掩体后，Infiltration 也常回撤到前4/前8甚至 DZ。\n"
            "• Inferior Infiltration：仅限己方半场，且需过检定；Superior Infiltration：跨中线 PH+3。\n"
            "• Minelayer 地雷硬约束（N5.3）：开局地雷必须在本体 ZoC（8\"）内，且严格位于本体自身允许部署的区域内（绝不可超出本体部署上限！例如 DZ 布雷手只能在 0\"~12\" 放雷，FD +8\" 布雷手最远只能在 20\" 内放雷）；若本体带 Hidden Deployment，本体可藏桌下但地雷 Camo 标记（固定 S2、自带 Mimetism -3）留在场上！"
        ),
    },
    {
        "id": "private_information",
        "title": "Private Information & Courtesy List",
        "zhTitle": "私密信息与暗表 (Courtesy List)",
        "category": "暗表规则",
        "tags": ["暗表", "明表", "courtesy list", "private information", "open information", "私密信息", "公开信息"],
        "summary": (
            "• 公开信息（Open Info）：对手每个战斗组的令数（Regular/Irregular 总数）、场上摆出的模型配置（除私密技能/装备外）、剪影尺寸（S）、当前状态标记（Camo 标记但不知真身）。\n"
            "• 私密信息（Private Info，暗表不显示）：谁是 Lieutenant（尉官）、Hidden Deployment（隐藏部署）、Airborne Deployment（伞兵/战斗突降未上桌）、Camo 标记背后的真身、Holomask 真实身份、Holoecho 哪个是真的、Decoy 哪个是真的、Impersonation、Chain of Command、Counterintelligence、单位 PTS/SWC。\n"
            "• 反推核心抓手：战斗组总令数 - 场上可见常规/非正规模型数 = 暗处模型/迷彩/空降/隐藏部署缺口！"
        ),
    },
    {
        "id": "lieutenant",
        "title": "Lieutenant & Loss of Lieutenant (LoL)",
        "zhTitle": "尉官与失尉 (Lt / LoL)",
        "category": "指挥系统",
        "tags": ["尉官", "lt", "lieutenant", "失尉", "lol", "指挥官", "壳子游戏", "shell game"],
        "summary": (
            "• 每份军表必须恰好包含 1 名 Lieutenant，且身份属于私密信息。\n"
            "• 尉官必须在游戏开始时以模型或标记（如 Camo/Holoecho/Impersonation）形态在场上！若把带 Hidden Deployment 或 Airborne Deployment 的尉官留在桌下不开局上场，回合开始立刻触发 Loss of Lieutenant（除非特殊规则豁免）。\n"
            "• 失尉（LoL）：己方回合开始时若尉官处于孤立（Isolated）/晕厥/阵亡/脱战状态且无人通过 Chain of Command 接任，本回合所有 Regular 单位转为 Irregular（无法用普通正规令池互相驱动，除非有 Veteran 或 NCO 等特殊规则）。"
        ),
    },
    {
        "id": "chain_of_command",
        "title": "Chain of Command / Strategos / Counterintelligence",
        "zhTitle": "指挥链 / 战略家 / 反情报",
        "category": "指挥系统",
        "tags": ["指挥链", "coc", "chain of command", "战略家", "strategos", "反情报", "counterintelligence", "nco"],
        "summary": (
            "• Chain of Command（私密信息）：当己方尉官阵亡/失能/孤立时自动接任新尉官，避免进入失尉（LoL），同时自身是 Specialist。\n"
            "• Strategos（L1/L2）：允许把尉官令当普通正规令给全队使用，并调整部署顺位（保留更多模型后手摆）。\n"
            "• Counterintelligence（私密信息）：限制对手开局用指挥点扣己方令池时只能扣 1 令（或防止削减效果叠加）。\n"
            "• NCO：可使用尉官令当作自己的正规令，常见于“藏死便宜尉官 + NCO 强攻手花尉官令”的组合。"
        ),
    },
    {
        "id": "camouflage",
        "title": "Camouflage & Camouflaged State",
        "zhTitle": "迷彩与破迷彩 (Camouflage)",
        "category": "隐蔽与标记",
        "tags": ["迷彩", "camo", "camouflage", "1 use", "破迷彩", "marker", "前置迷彩"],
        "summary": (
            "• 迷彩标记（CAMO Marker）属于 Marker State：剪影尺寸（S）通常等于本体（地雷/可部署装备为 S2，注意 N5 规则检查具体条目）。\n"
            "• 对手不能直接对未发现的 Camo 标记宣告 BS Attack / Hacking Attack / CC Attack（除 Intuitive Attack 或带 MSV L3 等特例），必须先成功 Discover。\n"
            "• Camouflage (1 Use)：开局可迷彩部署，一旦破迷彩后整局无法再重新进入迷彩状态（常见于 Moonraker 等前布轻装遥控/侦察兵）。\n"
            "• 破迷彩触发：宣告任何攻击、特殊技能（除 Move/Dodge/Cautious Move/Reset 等允许保持迷彩的动作）或被对手成功 Discover。"
        ),
    },
    {
        "id": "discover",
        "title": "Discover (发现 / 侦测)",
        "zhTitle": "发现检定 (Discover)",
        "category": "隐蔽与标记",
        "tags": ["发现", "侦测", "discover", "wip", "射程", "反迷彩", "距离修正"],
        "summary": (
            "• 短技能（Short Skill）/ ARO，做普通 WIP 检定（受距离修正 + 目标 Mimetism 修正影响；MSV 可按等级无视或减免 Mimetism 罚值）。\n"
            "• 距离修正速查（N5）：0\"-8\" (+3) | 8\"-16\" (0) | 16\"-24\" (0) | 24\"-32\" (0) | 32\"-48\" (-3) | 48\"+ (-6)（注意 N5 中 24\"-32\" 为 0 修正，非 N4 的 -3）。\n"
            "• 迷彩地雷排雷铁律（N5）：所有迷彩地雷（Shock/AP/E/M/Viral/Cybermine）在迷彩标状态下固定自带 Mimetism (-3) 且为 S2 迷彩标！Discover 对手报无拟态(0)或 -6 时 100% 排除地雷。\n"
            "• 失败限制：同一单位在同一回合内对同一个标记 Discover 失败后，本回合不能再对该标记尝试 Discover，需换其他单位或改用 Sensor / Intuitive Attack。\n"
            "• Discover + Shoot：主动回合先宣言 Discover，再宣言 BS Attack（仅在 Discover 成功时执行射击；若失败则射击无效）。"
        ),
    },
    {
        "id": "intuitive_attack",
        "title": "Intuitive Attack (直觉攻击)",
        "zhTitle": "直觉攻击 (盲烧迷彩)",
        "category": "隐蔽与标记",
        "tags": ["直觉攻击", "直觉射击", "intuitive attack", "模板", "喷火", "盲烧", "反迷彩"],
        "summary": (
            "• 整令技能（Entire Order），允许使用直射模板武器（如 Chain Rifle、Flamethrower、Nanopulser、Heavy Shotgun 模板模式）直接攻击未发现的 Camo 标记或隔烟攻击。\n"
            "• 需过普通 WIP 检定（受目标 Mimetism 减值，不吃距离修正，但必须在模板覆盖范围内）。成功则直接命中目标且迫使其破迷彩；目标若宣告 ARO 射击/反击，将与你的 WIP 拼骰（Face-to-Face）！\n"
            "• 实战提醒：若目标其实是地雷（Mine），直觉攻击前走近可能已经先触发地雷（除非用射程更远的模板或先清雷）。"
        ),
    },
    {
        "id": "forward_deployment",
        "title": "Forward Deployment (+4\" / +8\")",
        "zhTitle": "前布 / 深入部署 (FD)",
        "category": "部署技能",
        "tags": ["前布", "深入部署", "前置部署", "forward deployment", "+4", "+8", "dz"],
        "summary": (
            "• 允许单位在部署阶段将己方部署区向前延伸指定距离（常见 +4\" 达 16\"，或 +8\" 达 20\"），无需检定，稳定可靠。\n"
            "• 极易与 Infiltration 混淆：在 48\" 桌上，FD +8\" 已经能摆到距中线仅 4\" 的位置（20\"），很多新手以为中场附近的迷彩一定是 Infiltration，其实往往是更便宜的 FD +8\" 单位（如 Moonraker、Nightshade、Libertos 外的各类前布兵）！"
        ),
    },
    {
        "id": "infiltration",
        "title": "Infiltration / Inferior / Superior",
        "zhTitle": "渗透 (Infiltration)",
        "category": "部署技能",
        "tags": ["渗透", "infiltration", "过线", "敌方半场", "ph-3", "inferior", "superior"],
        "summary": (
            "• 普通 Infiltration：摆在己方半场任意位置（0\"-24\"）自动成功；若想越过中线摆进敌方半场（但不可进敌方 DZ），须在部署阶段过 PH-3 检定。\n"
            "• 失败惩罚：若过线检定失败，模型必须以非迷彩/非隐藏的明面实体贴着己方桌边部署（同时损失开局 Camo/HD 状态及关联 Minelayer 地雷）。\n"
            "• Inferior Infiltration：仅限己方半场，且过线/前推需检定。\n"
            "• Superior Infiltration：越过中线检定享有 PH+3 奖励，且能更容易塞进极刁钻位置。"
        ),
    },
    {
        "id": "hidden_deployment",
        "title": "Hidden Deployment (隐藏部署)",
        "zhTitle": "隐藏部署 (HD / TO)",
        "category": "隐蔽与标记",
        "tags": ["隐藏部署", "hd", "to", "hidden deployment", "伏兵", "未上桌", "暗表"],
        "summary": (
            "• 属于私密信息：模型完全不摆在桌面上，也不摆任何标记，由玩家私下拍照/记录精确站位。\n"
            "• 隐藏部署的单位不向令池贡献订单（直到其显形后的下一回合），但仍计入所在战斗组名额与总分/SWC。\n"
            "• 破隐方式：可在敌方回合作为 ARO 突然显形开火（通常附带 Surprise Attack 惩罚），或在己方回合花自己的令显形行动。\n"
            "• 暗表侦测信号：对手战斗组显示有缺口或明面总分明显偏低（缺 25-45 分、缺 0.5-1.5 SWC）+ 关键高台/箱子旁看似“空防”时，极可能蹲着 HD 伏兵！"
        ),
    },
    {
        "id": "minelayer_and_mines",
        "title": "Minelayer & Mines (布雷手与地雷)",
        "zhTitle": "布雷手与地雷 (Minelayer)",
        "category": "额外可能性",
        "tags": ["布雷手", "布雷", "minelayer", "地雷", "mine", "冲击地雷", "电磁地雷", "cybermine", "zoc"],
        "summary": (
            "• Minelayer 允许在部署本体时，在其 ZoC（8\"）内且合法区域免费额外放 1 枚 Camo 状态的地雷（或特定可部署装备），计入弹药消耗（Disposable）。\n"
            "• 两个紧挨（8\" 以内）的 S2 Camo 标记可能是【1 个 Minelayer 本体 + 1 颗地雷】，但也完全可能是【多个独立迷彩真身扎堆抢同一掩体/侧翼】，单凭站位贴近无法直接断定是雷（Discover 报 0 或 -6 可 100% 排除地雷）。\n"
            "• 单独一个位置极诡异（贴路口/没掩体/卡死角）的 S2 Camo 标记：极可能是 Minelayer 扔出来的雷，本体甚至可能在 8\" 外的墙后（或处于 Hidden Deployment 完全没摆标记！）。\n"
            "• 地雷类型常见：Shock Mine（冲击杀1血）、E/M Mine（电磁瘫痪重步兵/REM/TAG）、Cybermine（针对黑客/可骇客目标）、Monofilament Mine（单分子斩杀高甲）。"
        ),
    },
    {
        "id": "holoprojector_holomask",
        "title": "Holoprojector (Holoecho) & HoloMask",
        "zhTitle": "全息投影与全息伪装",
        "category": "额外可能性",
        "tags": ["全息", "全息幻影", "全息伪装", "holoprojector", "holoecho", "holomask", "假人", "分身", "三个标记"],
        "summary": (
            "• Holoprojector（产生 Holoecho）：部署时可额外放 2 个同剪影的 Holoecho 标记（一共 3 个看似一样的模型/标记），对手不知哪个是真身，Discover 成功或触发攻击/模板时假身消失。\n"
            "• HoloMask（私密信息）：将自身伪装成己方同阵营/分队内另一款同剪影 S 的合法模型（甚至把暗表里显示的单位名直接伪装成那个壳子！），极具欺骗性。\n"
            "• 排查重点：如果对手阵营有 HoloMask 单位（如 O-12 的 Katherine Cho、Haqq 的 Hafza、Nomads/CA/PanO 部分特工），桌上某个站位异常的普通廉价步兵可能是伪装后的强力单位或 CoC/尉官！"
        ),
    },
    {
        "id": "decoy_impersonation",
        "title": "Decoy (诱饵) & Impersonation (冒充)",
        "zhTitle": "诱饵与冒充 (Decoy / IMP)",
        "category": "额外可能性",
        "tags": ["诱饵", "decoy", "冒充", "impersonation", "imp-1", "imp-2", "cybermask", "假标记"],
        "summary": (
            "• Decoy (1/2)：部署时在本体 ZoC 内放置 1 或 2 个假标记（或与 Ambush Camo 类似效果），配合 Camo 使用时会大幅制造“标记数 > 实际模型数”的假象！\n"
            "• Impersonation (IMP-1 / IMP-2)：属于私密信息，可直接部署进敌方半场甚至敌方部署区附近（IMP-1 进敌 DZ 需过 WIP，己方外自动成功；IMP-2 类似）。N5 规则下发现 IMP-1 标记承受 WIP-3 惩罚（非 N4 的 -6），首次成功降级为 IMP-2！\n"
            "• 反制：Biometric Visor 无视 HoloMask/Impersonation 的伪装减值；模板武器直觉攻击或近距离多单位 Discover。"
        ),
    },
    {
        "id": "airborne_deployment",
        "title": "Airborne Deployment (Parachutist / Combat Jump)",
        "zhTitle": "空降部署 (伞兵 / 战斗突降)",
        "category": "额外可能性",
        "tags": ["空降", "伞兵", "战斗突降", "parachutist", "combat jump", "ad", "偷屁股", "侧翼"],
        "summary": (
            "• 属于私密信息：开局留在桌下不部署，不显示在暗表单位列表中（但战斗组订单总数可能暴露出有未上桌单位，或该单位在显形前不提供常规令）。\n"
            "• Parachutist：从左右/后侧合法桌边直接走入战场，无需过 PH 检定，稳定绕后。\n"
            "• Combat Jump：可空投至战场任意合法落点（需过 PH 检定，带 Evo Hacker 可享加成），失败则落回己方部署区边缘。\n"
            "• 暗表警惕：当敌方明面总分明显偏少（差 20-40 分）且该分队有强力 Combat Jump/Parachutist（如 O-12 Shadowcrow/Delta、PanO Crusader、YJ Liu Xing/Tiger、Nomads Hellcat）时，务必留后防看边角！"
        ),
    },
    {
        "id": "sensor_msv_biometric",
        "title": "Sensor / Multispectral Visor / Biometric Visor",
        "zhTitle": "反隐装备速查 (Sensor / MSV / 生物目镜)",
        "category": "反制工具",
        "tags": ["sensor", "传感器", "msv", "多光谱", "biometric", "生体识别", "反隐", "反迷彩", "烟雾"],
        "summary": (
            "• Sensor：短技能（Short Skill），过一次 WIP+6 检定即可一次性翻开自身 ZoC（8\"）内所有敌方 Camo 标记与 Hidden Deployment 单位（无视 LoF！），还能给普通 Discover +6 奖励。\n"
            "• MSV L1：无视 Mimetism -3（-6 减为 -3），看穿低能见度区。\n"
            "• MSV L2：完全无视 Mimetism (-3/-6) 且直接看穿烟雾（Smoke）射击。\n"
            "• MSV L3：无视 Mimetism + 看穿烟雾 + 可直接射击未 Discover 的 Camo 标记（无需先 Discover！）。\n"
            "• Biometric Visor：无视 HoloMask / Holoprojector / Impersonation 伪装与 Discover 惩罚，克制冒充刺客。"
        ),
    },
    {
        "id": "mimetism_surprise",
        "title": "Mimetism (-3/-6) & Surprise Attack",
        "zhTitle": "拟态与偷袭攻击",
        "category": "战斗修正",
        "tags": ["拟态", "mimetism", "偷袭", "surprise attack", "-3", "-6", "对射修正"],
        "summary": (
            "• Mimetism (-3 / -6)：所有需要 LoF 的敌方攻击及 Discover 检定承受 -3 或 -6 修正（MSV 可抵消）。\n"
            "• Surprise Attack (-3 / -6)：仅在主动回合从 Camo / Hidden Deployment / Holoecho / Impersonation 破隐发动攻击时触发，给目标的拼骰（BS/CC/Dodge/Reset 等）施加额外 -3/-6 惩罚。\n"
            "• Sixth Sense（第六感，如 4+ 人联队奖励或单位自带）：免疫 Surprise Attack 惩罚！"
        ),
    },
    {
        "id": "perimeter_deployables",
        "title": "Perimeter Weapons & Deployable Repeaters",
        "zhTitle": "警戒武器与可部署中继器",
        "category": "额外可能性",
        "tags": ["警戒", "perimeter", "koala", "crazykoala", "madtrap", "狂怒捕手", "考拉", "repeater", "中继器"],
        "summary": (
            "• CrazyKoala / MadTrap / WildParrot 等属于 Perimeter 武器，通常明面摆在场上（不伪装成 Camo，但可随 Minelayer 开局前放至 ZoC 内），敌人进入其 8\" 触发区立即冲锋锁死/爆炸。\n"
            "• Deployable Repeater（可部署中继器）与 FastPanda：为敌方黑客扩展 8\" 骇客区（Hacking Area）。看到对手前场带 Minelayer/中继器 + 暗表有杀手黑客/升级黑客（如 Cyberghost/Gangbuster），务必防黑客 ARO 锁重步兵/REM！"
        ),
    },
]

ITS18_MISSIONS = [
    {"name": "Akial Interference", "zhName": "阿基亚尔干扰", "dz": "12\"", "classifieds": 2, "keyRoles": ["Hacker", "Specialist", "Midfield Control"], "isNew": False, "summary": "中场控制台激活 + 区域干扰控制，前布专家与黑客中继网络高发。"},
    {"name": "Annihilation", "zhName": "歼灭战", "dz": "12\"", "classifieds": 2, "keyRoles": ["Killing Power", "Lt Hunting", "Survival"], "isNew": False, "summary": "纯杀伤点数 + 猎杀敌方尉官 + 保己方尉官。对手常藏死尉官或带 CoC，高威胁 HD 狙击/空降多。"},
    {"name": "Area of Interest", "zhName": "利益区域", "dz": "12\"", "classifieds": 2, "keyRoles": ["Zone Control", "Specialist", "TAG/HI"], "isNew": False, "summary": "多回合控区计分，重型高分单位与末轮跳出来偷区的潜伏/隐藏部署常见。"},
    {"name": "Battleground", "zhName": "战场争夺", "dz": "12\"", "classifieds": 2, "keyRoles": ["Zone Control", "Killing Power", "Classifieds"], "isNew": False, "summary": "前线压制控区，前布/渗透抢占关键掩体与中场视野极强。"},
    {"name": "B-Pong", "zhName": "B-Pong 传球", "dz": "12\"", "classifieds": 2, "keyRoles": ["Fast Runners", "Specialist", "Midfield"], "isNew": False, "summary": "围绕目标物争夺投递，中场布雷封路与高机动跑手多。"},
    {"name": "Corporate Appropriation", "zhName": "企业挪用", "dz": "12\"", "classifieds": 2, "keyRoles": ["Engineer", "GizmoKit", "Anti-Materiel"], "isNew": False, "summary": "天线/目标互动与破坏，Engineer / GizmoKit 与 D-Charges 价值拉满。"},
    {"name": "Critical Intervention", "zhName": "关键干预", "dz": "12\"", "classifieds": 2, "keyRoles": ["Specialist", "Midfield"], "isNew": False, "summary": "多节点快速干预激活，中场迷彩专家 + 防渗透雷区核心。"},
    {"name": "Crossing Lines", "zhName": "越界行动", "dz": "12\"", "classifieds": 0, "keyRoles": ["Advancing Troops", "Zone Control", "Airborne/Infiltration"], "isNew": False, "summary": "【ITS18 热修】不使用 HVT 与 Classified Deck！纯拼推进越线控区与杀伤，空降/渗透极具威胁。"},
    {"name": "Cutthroat", "zhName": "割喉战", "dz": "12\"", "classifieds": 2, "keyRoles": ["Assassination", "Lt/HVT Hunting", "Infiltration"], "isNew": False, "summary": "高价值目标猎杀，渗透/冒充/隐藏部署/空降刺客极高概率出没。"},
    {"name": "Data-Harvest", "zhName": "数据收割", "dz": "12\"", "classifieds": 2, "keyRoles": ["Hacker", "Specialist", "Forward Deployment"], "isNew": True, "summary": "【ITS18 新任务】Shinju 数据节点收割，极依赖多专家/黑客与中场前布迷彩卡点。"},
    {"name": "Double Bind", "zhName": "双重束缚", "dz": "12\"", "classifieds": 2, "keyRoles": ["Engineer", "GizmoKit", "Flexible Specialists"], "isNew": True, "summary": "【ITS18 新任务+热修】非对称任务：选定部署时立刻自选主目标组；天线可用 Engineer 或 GizmoKit 操作。对手选的目标直接反推其暗表配置！"},
    {"name": "Evacuation", "zhName": "撤离行动", "dz": "12\"", "classifieds": 2, "keyRoles": ["Specialist", "Escort", "Smoke/Mobility"], "isNew": False, "summary": "护送撤离目标，烟雾掩护、高机动与中场布雷阻截是核心。"},
    {"name": "Hardlock", "zhName": "硬锁", "dz": "12\"", "classifieds": 2, "keyRoles": ["Zone Control", "Hacker", "Specialist"], "isNew": False, "summary": "锁定中场核心节点，黑客网络、中继器与前布卡点非常密集。"},
    {"name": "Last Launch", "zhName": "最后发射", "dz": "12\"", "classifieds": 2, "keyRoles": ["Specialist", "Center Control", "Zone Control"], "isNew": False, "summary": "中央发射区争夺，中场渗透与布雷封锁极常见。"},
    {"name": "Neutralization", "zhName": "中和行动", "dz": "12\"", "classifieds": 2, "keyRoles": ["Specialist", "Anti-Threat", "Midfield"], "isNew": True, "summary": "【ITS18 新任务】Interplanetario 首发，强调对关键目标的中和压制与前线清理。"},
    {"name": "Uplink Center", "zhName": "上行中心", "dz": "12\"", "classifieds": 2, "keyRoles": ["Specialist", "Midfield Control", "Hacker"], "isNew": False, "summary": "中场多天线/上行节点控制争夺，前布/渗透专家与中场布雷封锁高发。"},
    {"name": "Provisioning", "zhName": "物资补给", "dz": "12\"", "classifieds": 2, "keyRoles": ["Specialist", "Carry Objectives", "Fast Units"], "isNew": False, "summary": "开箱取物资并保护携带者，前布/渗透开箱手 + 隐藏伏兵蹲箱子是经典套路！"},
    {"name": "Resilience Operations", "zhName": "韧性行动", "dz": "12\"", "classifieds": 2, "keyRoles": ["Balanced Roster", "Specialists", "Survival"], "isNew": False, "summary": "多目标抽选组合，军表通常均衡，注意防各类奇兵。"},
    {"name": "Superiority", "zhName": "优势压制", "dz": "12\"", "classifieds": 2, "keyRoles": ["Zone Control", "High Cost Models", "Specialists"], "isNew": False, "summary": "四象限控区 + 中央控制台，末轮 HD/空降/潜伏高分模型偷象限极其常见！"},
    {"name": "The Dig", "zhName": "挖掘行动", "dz": "12\"", "classifieds": 2, "keyRoles": ["Specialist", "Midfield Control", "Close Quarters"], "isNew": True, "summary": "【ITS18 新任务+热修】控制台动作更名为 Analyze Hyperthermal Tech，强调近中距争夺与中场迷彩专家/雷区。"},
]

GLOSSARY_ZH = {
    "skills": {
        "深入部署": "Forward Deployment",
        "前布": "Forward Deployment",
        "前置部署": "Forward Deployment",
        "渗透": "Infiltration",
        "劣质渗透": "Inferior Infiltration",
        "高级渗透": "Superior Infiltration",
        "迷彩": "Camouflage",
        "拟态": "Mimetism",
        "隐藏部署": "Hidden Deployment",
        "隐蔽部署": "Hidden Deployment",
        "布雷者": "Minelayer",
        "布雷手": "Minelayer",
        "尉官": "Lieutenant",
        "指挥链": "Chain of Command",
        "战略家": "Strategos",
        "反情报": "Counterintelligence",
        "潜行": "Stealth",
        "偷袭攻击": "Surprise Attack",
        "勇气": "Courage",
        "无视伤痛": "No Wound Incapacitation",
        "强化攀爬": "Climbing Plus",
        "超级跳跃": "Super-Jump",
        "伞兵": "Parachutist",
        "战斗突降": "Combat Jump",
        "空降": "Combat Jump",
        "前线观测员": "Forward Observer",
        "专家行动员": "Specialist Operative",
        "黑客": "Hacker",
        "医生": "Doctor",
        "工程师": "Engineer",
        "军医": "Paramedic",
        "第二指挥": "Number 2",
        "全息伪装": "Holomask",
        "全息投影": "Holoprojector",
        "全息幻影": "Holoprojector",
        "诱饵": "Decoy",
        "冒充": "Impersonation",
        "传感器": "Sensor",
        "发现": "Discover",
        "远程进驻": "Remote Presence",
        "附属": "Peripheral",
        "同步": "Synchronized",
        "狂战士": "Berserk",
        "鲁莽": "Impetuous",
        "虔信部队": "Religious Troop",
        "无掩体": "No Cover",
        "有限掩体": "Limited Cover",
        "变身": "Transmutation",
        "免疫": "Immunity",
        "地形适应": "Terrain",
        "射击攻击": "BS Attack",
        "武术": "Martial Arts",
        "闪避": "Dodge",
        "顽强": "Dogged",
        "战术意识": "Tactical Awareness",
        "记者": "Journalist",
        "久经沙场": "Veteran",
        "老兵": "Veteran",
        "士官": "NCO",
        "神射手": "Marksmanship",
        "精准射击": "Marksmanship",
        "火力组教官": "FT Master",
        "第六感": "Sixth Sense",
        "全面反应": "Total Reaction",
        "神经动力学": "Neurocinetics",
        "再生": "Regeneration",
        "生物免疫": "Bioimmunity",
        "天生战士": "Natural Born Warrior",
        "战利品": "Booty",
        "超化学": "MetaChemistry",
        "工兵": "Sapper",
    },
    "equipment": {
        "多光谱目镜1级": "Multispectral Visor L1",
        "多光谱目镜2级": "Multispectral Visor L2",
        "多光谱目镜3级": "Multispectral Visor L3",
        "生体识别目镜": "Biometric Visor",
        "全视野目镜": "360º Visor",
        "X目镜": "X Visor",
        "反照": "Albedo",
        "电子对抗装置": "ECM",
        "中继器": "Repeater",
        "可部署中继器": "Deployable Repeater",
        "可部署掩体": "Deployable Cover",
        "关闭器": "Deactivator",
        "黑客装置": "Hacking Device",
        "升级黑客装置": "Hacking Device Plus",
        "杀手黑客装置": "Killer Hacking Device",
        "进化者黑客装置": "EVO Hacking Device",
        "辎重": "Baggage",
        "医疗包": "MediKit",
        "维修包": "GizmoKit",
        "铁皮机器人": "TinBot",
        "纳米护盾": "Nanoscreen",
    },
    "types": {
        "轻步兵": "LI",
        "中型步兵": "MI",
        "重步兵": "HI",
        "散兵": "SK",
        "战士团": "WB",
        "遥控机": "REM",
        "机甲": "TAG",
    },
    "weapons": {
        "冲锋枪": "Submachine Gun",
        "重机枪": "Heavy Machine Gun",
        "穿甲重机枪": "AP Heavy Machine Gun",
        "多用途重机枪": "MULTI Heavy Machine Gun",
        "速射炮": "Spitfire",
        "喷火炮": "Spitfire",
        "穿甲速射炮": "AP Spitfire",
        "多用途步枪": "MULTI Rifle",
        "穿甲步枪": "AP Rifle",
        "病毒步枪": "Viral Rifle",
        "步枪": "Rifle",
        "多用途狙击步枪": "MULTI Sniper Rifle",
        "K1狙击步枪": "K1 Sniper Rifle",
        "病毒狙击步枪": "Viral Sniper Rifle",
        "狙击步枪": "Sniper Rifle",
        "穿甲神射手步枪": "AP Marksman Rifle",
        "K1神射手步枪": "K1 Marksman Rifle",
        "神射手步枪": "Marksman Rifle",
        "马克": "Mk12",
        "电磁卡宾枪": "E/M Carbine",
        "等离子卡宾枪": "Plasma Carbine",
        "导弹发射器": "Missile Launcher",
        "重型火箭筒": "Heavy Rocket Launcher",
        "轻型火箭筒": "Light Rocket Launcher",
        "费尔巴哈": "Feuerbach",
        "铁拳": "Panzerfaust",
        "重型火焰喷射器": "Heavy Flamethrower",
        "轻型火焰喷射器": "Light Flamethrower",
        "灭虫器": "Zapper",
        "纳米脉冲器": "Nanopulser",
        "闪光脉冲": "Flash Pulse",
        "电磁喷射枪": "E/Marat",
        "穿甲地雷": "AP Mine",
        "电磁地雷": "E/M Mine",
        "冲击地雷": "Shock Mine",
        "网络地雷": "Cybermine",
        "单分子地雷": "Monofilament Mine",
        "重型霰弹枪": "Heavy Shotgun",
        "登舰霰弹枪": "Boarding Shotgun",
        "轻型霰弹枪": "Light Shotgun",
        "黏胶步枪": "Adhesive Launcher",
        "重型镇爆枪": "Heavy Riotstopper",
        "轻型镇爆枪": "Light Riotstopper",
        "红怒机枪": "Red Fury",
        "狂怒捕手": "Madtraps",
        "疯考拉": "Crazykoala",
        "爆破装置": "D-Charges",
        "电磁发射器": "E/Mitter",
        "复合步枪": "Combi Rifle",
        "碎链步枪": "Chain Rifle",
        "链式手枪": "Chain Colt",
        "烟雾手雷": "Smoke Grenade",
        "日蚀烟雾手雷": "Eclipse Grenade",
        "手枪": "Pistol",
        "重型手枪": "Heavy Pistol",
        "穿甲重型手枪": "AP Heavy Pistol",
        "破盾手枪": "Breaker Pistol",
        "突击手枪": "Assault Pistol",
        "震撼手枪": "Stun Pistol",
        "多用途手枪": "MULTI Pistol",
        "瘫痪近战武器": "PARA CC Weapon",
        "电磁近战武器": "E/M CC Weapon",
        "双重作用近战武器": "DA CC Weapon",
        "冲击近战武器": "Shock CC Weapon",
        "爆炸近战武器": "EXP CC Weapon",
        "穿甲近战武器": "AP CC Weapon",
        "病毒近战武器": "Viral CC Weapon",
        "单分子近战武器": "Monofilament CC Weapon",
        "近战武器": "CC Weapon",
    },
}


def main():
    OUT_DATA.mkdir(parents=True, exist_ok=True)
    with open(OUT_DATA / "rules_n5.json", "w", encoding="utf-8") as fh:
        json.dump(
            {
                "edition": "Infinity N5.3",
                "generatedAt": "2026-11-30",
                "entries": N53_RULE_ENTRIES,
            },
            fh,
            ensure_ascii=False,
            indent=2,
        )
    with open(OUT_DATA / "its18_missions.json", "w", encoding="utf-8") as fh:
        json.dump(
            {
                "season": "ITS Season 18: Overheat (2026-2027)",
                "highlights": N53_RULE_ENTRIES[1]["summary"],
                "missions": ITS18_MISSIONS,
            },
            fh,
            ensure_ascii=False,
            indent=2,
        )
    with open(OUT_DATA / "glossary_zh.json", "w", encoding="utf-8") as fh:
        json.dump(GLOSSARY_ZH, fh, ensure_ascii=False, indent=2)
    print(f"Wrote {len(N53_RULE_ENTRIES)} N5.3 rule cards, {len(ITS18_MISSIONS)} ITS18 missions, and ZH glossary.")


if __name__ == "__main__":
    main()
