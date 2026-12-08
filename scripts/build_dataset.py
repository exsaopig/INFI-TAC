#!/usr/bin/env python3
"""
Compile Infinity N5.3 faction and metadata JSONs into a compact, pre-indexed
tactical database for the mobile PWA Harness.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
import glob
import json
import os
from pathlib import Path
import re
import urllib.request

CB_API_METADATA_URL = "https://api.corvusbelli.com/army/infinity/en/metadata"
CB_API_FACTION_URL = "https://api.corvusbelli.com/army/units/en/{fid}"
CB_API_HEADERS = {
    "Origin": "https://infinityuniverse.com",
    "Referer": "https://infinityuniverse.com/",
    "User-Agent": "INFI-TAC-Sync/1.4",
}


def fetch_cb_json(url, timeout=20):
    req = urllib.request.Request(url, headers=CB_API_HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def snapshot_existing_options():
    snap = {}
    if not OUT_FACTIONS.exists():
        return snap
    for p in sorted(OUT_FACTIONS.glob("*.json")):
        try:
            fdata = json.load(open(p, encoding="utf-8"))
        except Exception:
            continue
        fid = fdata.get("id")
        for u in fdata.get("units", []):
            for g in u.get("groups", []):
                for o in g.get("options", []):
                    key = (fid, u.get("id"), g.get("id"), o.get("id"))
                    snap[key] = {
                        "faction": fdata.get("name"),
                        "unit": u.get("name"),
                        "option": o.get("name"),
                        "pts": o.get("pts"),
                        "swc": o.get("swc"),
                        "weapons": o.get("weapons", []),
                        "skills": o.get("skills", []),
                    }
    return snap


def load_live_cb_sources():
    print(f"Fetching official Corvus Belli N5 metadata from {CB_API_METADATA_URL} ...")
    meta_raw = fetch_cb_json(CB_API_METADATA_URL)
    target_fids = sorted(
        f["id"]
        for f in meta_raw.get("factions", [])
        if f.get("id") not in NON_PLAYABLE_FACTION_IDS
    )
    print(f"Downloading {len(target_fids)} official faction JSONs from api.corvusbelli.com ...")
    faction_raws = {}
    errors = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        fut_map = {
            pool.submit(fetch_cb_json, CB_API_FACTION_URL.format(fid=fid)): fid
            for fid in target_fids
        }
        for fut in as_completed(fut_map):
            fid = fut_map[fut]
            try:
                faction_raws[fid] = fut.result()
            except Exception as exc:
                errors.append((fid, str(exc)))
    if errors:
        print(f"WARNING: {len(errors)} faction fetches failed: {errors[:5]}")
    return meta_raw, faction_raws

ROOT = Path(__file__).resolve().parent.parent
SRC_COMLOG = Path(
    os.environ.get(
        "INFI_SOURCE_COMLOG",
        str(ROOT / "scratch" / "comlog"),
    )
)
OUT_DATA = ROOT / "data"
OUT_FACTIONS = OUT_DATA / "factions"

# Metric cm -> imperial inches conversion used by Corvus Belli N5 Army JSON
CM_TO_INCH_MAP = {
    2.5: 1, 5: 2, 7.5: 3, 10: 4, 12.5: 5, 15: 6, 17.5: 7, 20: 8, 25: 10, 30: 12,
}

# Non-playable Reinforcements-only sub-faction IDs (not standalone armies)
NON_PLAYABLE_FACTION_IDS = {199, 299, 399, 499, 599, 699, 799, 899, 998, 999, 1099, 1199}

# Verified Chinese aliases for EVERY playable N5.3 faction & sectorial (audited against metadata.json)
FACTION_ZH_ALIASES = {
    101: ["泛大洋洲", "泛洋", "PanOceania", "PanO"],
    102: ["震击军", "阿空特西门托震击军", "Shock Army", "SAA"],
    103: ["军事修会", "修会", "MO", "Military Orders"],
    104: ["新特拉", "新特拉首都军", "NCA", "Neoterran"],
    105: ["瓦鲁纳", "瓦鲁纳快速反应师", "Varuna", "VIRD"],
    106: ["斯瓦拉海玛", "斯瓦拉海玛冬季部队", "冬季部队", "SWF", "WinterFor"],
    107: ["红隼", "红隼殖民军", "Kestrel", "KCF"],
    201: ["玉京", "玉京帝国", "Yu Jing", "YJ"],
    202: ["帝国勤务局", "帝勤", "ISS", "Imperial Service"],
    204: ["无敌军", "无敌军团", "IA", "Invincible Army"],
    205: ["白旗军", "白旗", "白旗部队", "WB", "White Banner"],
    301: ["阿里亚德娜", "阿联", "Ariadna"],
    302: ["苏格兰", "高地", "卡利多尼亚", "CHA", "Caledonian"],
    303: ["法联", "墨洛温", "MRRF", "Merovingian"],
    304: ["美利坚", "美游", "USARF", "USAriadna"],
    305: ["哥萨克", "鞑靼", "TAK", "Tartary"],
    306: ["太空部队", "宇宙舰队", "科斯莫", "Kosmoflot", "KF"],
    401: ["哈基斯兰", "哈基", "Haqqislam", "Haqq"],
    402: ["阿萨辛", "哈萨辛", "HB", "Hassassin"],
    403: ["卡普哈尔基", "卡普", "QK", "Qapu Khalqi"],
    404: ["拉玛", "拉玛特遣队", "RTF", "Ramah"],
    501: ["游民", "游牧", "游牧民族", "Nomads"],
    502: ["科雷吉多", "科雷", "CJC", "Corregidor"],
    503: ["巴库宁", "Bakunin"],
    504: ["通古斯卡", "TJC", "Tunguska"],
    601: ["联合军", "联军", "CA", "Combined Army"],
    602: ["莫拉特", "莫拉特侵略军", "MAF", "Morat"],
    603: ["沙斯瓦斯特", "沙族", "SEF", "Shasvastii"],
    604: ["玛瑙", "玛瑙接触部队", "OCF", "Onyx"],
    605: ["新波", "下一波", "次世代", "Next Wave", "NW"],
    701: ["阿列夫", "ALEPH"],
    702: ["钢铁方阵", "钢方", "SP", "Steel Phalanx"],
    703: ["行动分部", "SSS行动分部", "OSS", "Operations Subsection"],
    801: ["托哈", "Tohaa"],
    901: ["非结盟军", "NA2", "佣兵"],
    902: ["德鲁兹", "德鲁兹安保", "DBS", "Druze"],
    904: ["伊卡里", "伊卡里公司", "Ikari"],
    905: ["星际公司", "星辰公司", "StarCo"],
    908: ["达沙特", "达沙特公司", "Dashat", "Dahshat"],
    909: ["白公司", "白色公司", "WhiteCo", "White Company"],
    1001: ["O-12", "O12", "零一二"],
    1002: ["星图", "星图局", "星海舰队", "Starmada"],
    1003: ["火炬旅", "火炬", "Torchlight"],
    1101: ["日本分离军", "日分", "日本", "JSA"],
    1102: ["神殿部队", "新田部队", "神殿", "Shindenbutai"],
    1103: ["大番", "大番部队", "Oban", "Ōban"],
}

SPECIALIST_SKILLS = {
    "Doctor", "Engineer", "Forward Observer", "Hacker", "Paramedic",
    "Specialist Operative", "Chain of Command",
}

MINE_WEAPONS = {
    "AP Mine", "Cybermine", "E/M Mine",
    "Monofilament Mine", "PARA Mine", "Shock Mine", "Viral Mine",
}

PERIMETER_AND_DEPLOY_WEAPONS = {
    "Crazykoala", "Drop Bears", "Madtraps", "Mine Dispenser", "WildParrot",
}

# Nov 2026 N5.3 patch units released after Oct 2026 dataset snapshot
# (Verified from Corvus Belli 25th Anniversary release & official N5.3 PDF)
NOV_2026_PATCH_UNITS = [
    {
        "target_factions": [101, 201, 301, 401, 501, 701, 1001, 1101, 605],  # Vanilla human factions + Next Wave
        "unit": {
            "id": 1942,
            "idArmy": 1942,
            "name": "SHADOWCROW OPERATOR",
            "isc": "Shadowcrow Operator",
            "slug": "shadowcrow-operator",
            "category": "Elite Troops",
            "isMercs": False,
            "isSpecOps": False,
            "isTeamOps": False,
            "patchNote": "N5.3 Nov 2026 (25th Anniversary)",
            "groups": [
                {
                    "id": 1,
                    "name": "SHADOWCROW OPERATOR",
                    "type": "HI",
                    "ava": 1,
                    "stats": {
                        "mov": "6-2", "movCm": [15, 5],
                        "cc": 17, "bs": 13, "ph": 12, "wip": 13,
                        "arm": 3, "bts": 6, "w": 1, "str": False, "s": 2,
                    },
                    "statFingerprint": "6-2|17|13|12|13|3|6|1|2",
                    "baseSkills": [
                        "BS Attack (+1SD)", "Immunity (Shock)", "Mimetism (-3)",
                        "Specialist Operative", "Stealth", "No Wound Incapacitation",
                        "Super-Jump (Jet Propulsion)", "Parachutist", "Combat Jump (PH=13)",
                    ],
                    "baseEquip": [],
                    "baseChars": ["Regular", "Not Impetuous", "Cube", "Hackable"],
                    "options": [
                        {
                            "id": 2,
                            "name": "SHADOWCROW OPERATOR (Parachutist, Combat Jump (PH=13))",
                            "pts": 31,
                            "swc": 0.0,
                            "orders": ["REGULAR"],
                            "weapons": ["E/Mitter", "Drop Bears", "D-Charges", "Assault Pistol (PS=6)", "CC Weapon"],
                            "skills": [],
                            "equip": [],
                            "flags": {
                                "lt": False, "ltExtra": None, "coc": False, "strategos": 0,
                                "counterintel": False, "camo": False, "camoOneUse": False,
                                "hiddenDeploy": False, "fdInches": 0, "strategicDeployment": False,
                                "infiltration": False, "inferiorInfil": False, "superiorInfil": False,
                                "infilPh": None, "infilReRoll": False,
                                "minelayer": False, "minelayerCount": 0,
                                "mines": [], "deployables": ["Drop Bears"], "decoy": 0, "holomask": False,
                                "holoprojector": False, "impersonation": None, "parachutist": True,
                                "combatJump": True, "deploymentPhaseCombatJump": False, "seedEmbryo": False, "specialist": True,
                                "hacker": False, "msv": 0, "sensor": False, "biometric": False,
                                "mimetism": -3, "surprise": 0, "tacticalAwareness": False,
                                "nco": False, "mnemonica": False, "irregular": False,
                                "impetuous": False, "frenzy": False, "booty": False,
                                "gJumper": False, "inspiringLeadership": False,
                                "peripheral": False, "peripheralType": None,
                                "generatesOrder": True, "swcBonus": 0.0,
                            },
                        }
                    ],
                }
            ],
        },
    }
]


def clean_text(s):
    if s is None:
        return ""
    return re.sub(r"\s+", " ", str(s).replace("\u00a0", " ")).strip()


def cm_pair_to_mov(mov_list):
    if not mov_list or len(mov_list) < 2:
        return "-"
    if all(v is None or v < 0 for v in mov_list[:2]):
        return "-"
    parts = []
    for v in mov_list[:2]:
        if v is None or v < 0:
            parts.append("-")
        else:
            inch = CM_TO_INCH_MAP.get(v, round(v / 2.5, 1))
            parts.append(str(int(inch)) if float(inch).is_integer() else str(inch))
    return "-".join(parts)


def parse_swc(val):
    if val is None or val == "" or val == "-":
        return 0.0
    s = str(val).strip()
    if s.startswith("+"):
        # Positive SWC bonus (e.g. "+1" from some Lt profiles) is tracked in swcBonus; cost = 0
        return 0.0
    try:
        return float(s)
    except ValueError:
        return 0.0


def parse_swc_bonus(val):
    if val is None or val == "" or val == "-":
        return 0.0
    s = str(val).strip()
    if s.startswith("+"):
        try:
            return float(s[1:])
        except ValueError:
            return 0.0
    return 0.0


def format_item_with_extras(name, extra_ids, extras_map, is_fd=False):
    if not extra_ids:
        return name
    ex_names = []
    for eid in extra_ids:
        raw = clean_text(extras_map.get(eid, ""))
        if not raw:
            continue
        if is_fd:
            # Convert metric cm extra (+10 / +20 / 20) into inches (+4" / +8")
            m = re.match(r"^\+?(\d+(?:\.\d+)?)$", raw)
            if m:
                cm = float(m.group(1))
                inch = int(round(cm / 2.5))
                ex_names.append(f'+{inch}"')
                continue
        ex_names.append(raw)
    if not ex_names:
        return name
    return f"{name} ({', '.join(ex_names)})"


def extract_fd_inches(extra_ids, extras_map):
    best = 4  # default if FD has no extra
    if not extra_ids:
        return best
    for eid in extra_ids:
        raw = clean_text(extras_map.get(eid, ""))
        m = re.match(r"^\+?(\d+(?:\.\d+)?)$", raw)
        if m:
            cm = float(m.group(1))
            inch = int(round(cm / 2.5))
            if inch > best:
                best = inch
    return best


def build_flags(base_skills, opt_skills, base_equip, opt_equip, base_weapons, opt_weapons,
                orders, base_chars, opt_chars, skills_map, equips_map, weapons_map, extras_map,
                swc_raw="0", unit_id=None, unit_notes=""):
    all_skills = list(base_skills or []) + list(opt_skills or [])
    all_equip = list(base_equip or []) + list(opt_equip or [])
    all_weapons = list(base_weapons or []) + list(opt_weapons or [])
    all_chars = set(base_chars or []) | set(opt_chars or [])
    order_types = [(o.get("type") or "").upper() for o in (orders or []) if isinstance(o, dict) and o.get("type")]

    flags = {
        "lt": False,
        "ltExtra": None,
        "coc": False,
        "strategos": 0,
        "counterintel": False,
        "camo": False,
        "camoOneUse": False,
        "hiddenDeploy": False,
        "fdInches": 0,
        "strategicDeployment": False,
        "infiltration": False,
        "inferiorInfil": False,
        "superiorInfil": False,
        "infilPh": None,
        "infilReRoll": False,
        "minelayer": False,
        "minelayerCount": 0,
        "mines": [],
        "deployables": [],
        "decoy": 0,
        "holomask": False,
        "holoprojector": False,
        "impersonation": None,
        "parachutist": False,
        "combatJump": False,
        "deploymentPhaseCombatJump": False,
        "seedEmbryo": False,
        "specialist": False,
        "hacker": False,
        "msv": 0,
        "sensor": False,
        "biometric": False,
        "mimetism": 0,
        "surprise": 0,
        "tacticalAwareness": False,
        "nco": False,
        "mnemonica": False,
        "irregular": False,
        "impetuous": False,
        "frenzy": False,
        "booty": False,
        "gJumper": False,
        "inspiringLeadership": False,
        "peripheral": False,
        "peripheralType": None,
        "generatesOrder": len(order_types) > 0,
        "swcBonus": parse_swc_bonus(swc_raw),
    }

    for otype in order_types:
        if otype == "LIEUTENANT":
            flags["lt"] = True
        elif otype == "IRREGULAR":
            flags["irregular"] = True
        elif otype == "IMPETUOUS":
            flags["impetuous"] = True
        elif otype == "TACTICAL":
            flags["tacticalAwareness"] = True

    # Only fall back to baseChars Irregular when option orders list is empty (Regular FTOs override base Irregular!)
    if not order_types and "Irregular" in all_chars:
        flags["irregular"] = True
    if "Impetuous" in all_chars or "Extremely Impetuous" in all_chars:
        flags["impetuous"] = True
    if "Frenzy" in all_chars:
        flags["frenzy"] = True

    for sk in all_skills:
        if not isinstance(sk, dict) or not sk.get("id"):
            continue
        sn = clean_text(skills_map.get(sk["id"], ""))
        ex = sk.get("extra") or []
        ex_texts = [clean_text(extras_map.get(i, "")) for i in ex]

        if sn == "Lieutenant":
            flags["lt"] = True
            if ex_texts:
                flags["ltExtra"] = ", ".join(t for t in ex_texts if t)
        elif sn == "Chain of Command":
            flags["coc"] = True
            if not any("Non Specialist" in t or "Non-Specialist" in t for t in ex_texts):
                flags["specialist"] = True
        elif sn.startswith("Strategos"):
            m_st = re.search(r"L(\d)", sn)
            flags["strategos"] = max(flags["strategos"], int(m_st.group(1)) if m_st else 1)
        elif sn == "Counterintelligence":
            flags["counterintel"] = True
        elif sn == "Camouflage":
            flags["camo"] = True
            if any("1 Use" in t for t in ex_texts):
                flags["camoOneUse"] = True
        elif sn == "Hidden Deployment":
            flags["hiddenDeploy"] = True
        elif sn == "Forward Deployment":
            flags["fdInches"] = max(flags["fdInches"], extract_fd_inches(ex, extras_map))
        elif sn == "Strategic Deployment":
            flags["strategicDeployment"] = True
            flags["fdInches"] = max(flags["fdInches"], 4)
        elif sn == "Infiltration":
            flags["infiltration"] = True
            for t in ex_texts:
                m_ph = re.search(r"PH\s*=\s*(\d+)", t, re.I)
                if m_ph:
                    flags["infilPh"] = int(m_ph.group(1))
                if "reroll" in t.lower() or "re-roll" in t.lower():
                    flags["infilReRoll"] = True
        elif sn == "Inferior Infiltration":
            flags["inferiorInfil"] = True
            flags["infiltration"] = True
        elif sn == "Superior Infiltration":
            flags["superiorInfil"] = True
            flags["infiltration"] = True
        elif sn == "Minelayer":
            cnt = 1
            for t in ex_texts:
                if t.isdigit():
                    cnt = max(cnt, int(t))
            flags["minelayer"] = True
            flags["minelayerCount"] = max(flags["minelayerCount"], cnt)
        elif sn == "Decoy":
            cnt = 1
            for t in ex_texts:
                if t.isdigit():
                    cnt = max(cnt, int(t))
            flags["decoy"] = max(flags["decoy"], cnt)
        elif sn == "Impersonation":
            flags["impersonation"] = "IMP-2" if any("IMP-2" in t for t in ex_texts) else "IMP-1"
        elif sn == "Parachutist":
            flags["parachutist"] = True
        elif sn == "Combat Jump":
            flags["combatJump"] = True
            notes_l = str(unit_notes or "").lower()
            if (
                unit_id in (595, 527)  # NETRODS, ÍMETRON (must deploy by Combat Jump during Deployment Phase)
                or ("combat jump" in notes_l and "deployment phase" in notes_l)
            ):
                flags["deploymentPhaseCombatJump"] = True
        elif sn == "Seed-Embryo" or (sn == "Transmutation" and any("Hatching" in t for t in ex_texts)):
            flags["seedEmbryo"] = True
        elif sn == "Sensor":
            flags["sensor"] = True
        elif sn == "Mimetism":
            for t in ex_texts:
                if t in ("-3", "-6"):
                    flags["mimetism"] = min(flags["mimetism"], int(t))
            if flags["mimetism"] == 0:
                flags["mimetism"] = -3
        elif sn == "Surprise Attack":
            for t in ex_texts:
                if t in ("-3", "-6"):
                    flags["surprise"] = min(flags["surprise"], int(t))
            if flags["surprise"] == 0:
                flags["surprise"] = -3
        elif sn == "Tactical Awareness":
            flags["tacticalAwareness"] = True
        elif sn == "NCO":
            flags["nco"] = True
        elif sn == "Mnemonica":
            flags["mnemonica"] = True
        elif sn == "Inspiring Leadership":
            flags["inspiringLeadership"] = True
        elif sn in ("Jumper", "G: Jumper"):
            flags["gJumper"] = True
        elif sn == "Frenzy":
            flags["frenzy"] = True
        elif sn == "Booty":
            flags["booty"] = True
        elif sn == "Peripheral":
            flags["peripheral"] = True
            ex_join = " ".join(ex_texts).lower()
            if "servant" in ex_join:
                flags["peripheralType"] = "servant"
            elif "control" in ex_join:
                flags["peripheralType"] = "control"
            elif "cyberplug" in ex_join:
                flags["peripheralType"] = "cyberplug"
            elif "synchronized" in ex_join:
                flags["peripheralType"] = "synchronized"
        elif sn == "Hacker":
            flags["hacker"] = True
            flags["specialist"] = True
        elif sn in SPECIALIST_SKILLS:
            flags["specialist"] = True

    for eq in all_equip:
        if not isinstance(eq, dict) or not eq.get("id"):
            continue
        en = clean_text(equips_map.get(eq["id"], ""))
        if en == "Holomask":
            flags["holomask"] = True
        elif en == "Holoprojector":
            flags["holoprojector"] = True
        elif en == "Biometric Visor":
            flags["biometric"] = True
        elif en == "Multispectral Visor L1":
            flags["msv"] = max(flags["msv"], 1)
        elif en == "Multispectral Visor L2":
            flags["msv"] = max(flags["msv"], 2)
        elif en == "Multispectral Visor L3":
            flags["msv"] = max(flags["msv"], 3)
        elif en in ("Hacking Device", "Hacking Device Plus", "Killer Hacking Device", "EVO Hacking Device"):
            flags["hacker"] = True
            flags["specialist"] = True
        elif en in ("Deployable Repeater", "Deployable Cover", "Dazer", "FastPanda"):
            if en not in flags["deployables"]:
                flags["deployables"].append(en)

    for w in all_weapons:
        if not isinstance(w, dict) or not w.get("id"):
            continue
        wn = clean_text(weapons_map.get(w["id"], ""))
        if wn in MINE_WEAPONS:
            if wn not in flags["mines"]:
                flags["mines"].append(wn)
        elif wn in PERIMETER_AND_DEPLOY_WEAPONS:
            if wn not in flags["deployables"]:
                flags["deployables"].append(wn)

    return flags


def compile_all(sync_live=False):
    OUT_FACTIONS.mkdir(parents=True, exist_ok=True)
    prev_snap = snapshot_existing_options()

    if sync_live:
        meta_raw, live_faction_raws = load_live_cb_sources()
        faction_sources = [(fid, live_faction_raws[fid]) for fid in sorted(live_faction_raws.keys())]
    else:
        meta_raw = json.load(open(SRC_COMLOG / "src" / "data" / "metadata.json", encoding="utf-8"))
        faction_files = sorted(glob.glob(str(SRC_COMLOG / "public" / "data" / "factions" / "*.json")))
        faction_sources = [
            (int(Path(fpath).stem), json.load(open(fpath, encoding="utf-8")))
            for fpath in faction_files
            if Path(fpath).stem.isdigit()
        ]

    skills_map = {s["id"]: clean_text(s["name"]) for s in meta_raw.get("skills", [])}
    equips_map = {e["id"]: clean_text(e["name"]) for e in meta_raw.get("equips", [])}
    weapons_map = {w["id"]: clean_text(w["name"]) for w in meta_raw.get("weapons", [])}

    # Build faction summary list (skip non-playable reinforcement-only IDs ending in 99)
    factions_index = []
    parent_names = {f["id"]: clean_text(f["name"]) for f in meta_raw.get("factions", [])}
    factions_by_id = {f["id"]: f for f in meta_raw.get("factions", [])}

    total_units = 0
    total_options = 0

    for fid, raw in faction_sources:
        fmeta = factions_by_id.get(fid)
        if not fmeta or fid in NON_PLAYABLE_FACTION_IDS:
            continue
        is_legacy = bool(fmeta.get("discontinued"))
        filters = raw.get("filters", {})
        extras_map = {ex["id"]: clean_text(ex["name"]) for ex in filters.get("extras", [])}
        types_map = {t["id"]: clean_text(t["name"]) for t in filters.get("type", [])}
        chars_map = {c["id"]: clean_text(c["name"]) for c in filters.get("chars", [])}
        cats_map = {c["id"]: clean_text(c["name"]) for c in filters.get("category", [])}
        resume_by_id = {r["id"]: r for r in raw.get("resume", [])}

        # Merge any faction-local weapon/skill/equip names
        local_skills = dict(skills_map)
        for s in filters.get("skills", []):
            local_skills[s["id"]] = clean_text(s["name"])
        local_equips = dict(equips_map)
        for e in filters.get("equip", []):
            local_equips[e["id"]] = clean_text(e["name"])
        local_weapons = dict(weapons_map)
        for w in filters.get("weapons", []):
            local_weapons[w["id"]] = clean_text(w["name"])

        compiled_units = []
        seen_ids = set()

        for u in raw.get("units", []):
            uid = u.get("id")
            if uid in seen_ids:
                continue
            seen_ids.add(uid)

            res = resume_by_id.get(uid, {})
            slug = res.get("slug") or clean_text(u.get("name", "")).lower().replace(" ", "-")
            is_mercs = bool(uid >= 10000 or slug.startswith("merc-"))
            uname = clean_text(u.get("name", ""))
            u_upper = uname.upper()
            is_specops = "SPEC-OPS" in u_upper
            is_teamops = "TEAM-OPS" in u_upper
            category = cats_map.get(res.get("category"), "")

            # Collect (groupId, optionId) pairs referenced by active unit-level bundle options
            # (e.g., EQUIPE MIRAGE-5 Margot & Duroc, JAZZ & BILLIE, POLARIS TEAM, SCARFACE & CORDELIA, SCYLLA, ZOE & PI-WELL, ZONDNAUTICA)
            bundled_member_keys = set()
            for uo in u.get("options") or []:
                if uo.get("disabled"):
                    continue
                for inc in uo.get("includes") or []:
                    gid = inc.get("group")
                    oid = inc.get("option")
                    if gid is not None and oid is not None:
                        bundled_member_keys.add((gid, oid))

            groups_out = []
            for pg in u.get("profileGroups", []):
                profiles = pg.get("profiles") or []
                if not profiles:
                    continue
                p0 = profiles[0]
                mov_cm = p0.get("move") or []
                mov_str = cm_pair_to_mov(mov_cm)
                stats = {
                    "mov": mov_str,
                    "movCm": mov_cm,
                    "cc": p0.get("cc"),
                    "bs": p0.get("bs"),
                    "ph": p0.get("ph"),
                    "wip": p0.get("wip"),
                    "arm": p0.get("arm"),
                    "bts": p0.get("bts"),
                    "w": p0.get("w"),
                    "str": bool(p0.get("str")),
                    "s": p0.get("s"),
                }
                fp = f"{mov_str}|{stats['cc']}|{stats['bs']}|{stats['ph']}|{stats['wip']}|{stats['arm']}|{stats['bts']}|{stats['w']}|{stats['s']}"

                base_skills_fmt = []
                for sk in (p0.get("skills") or []):
                    if not isinstance(sk, dict) or not sk.get("id"):
                        continue
                    sn = local_skills.get(sk["id"], f"Skill#{sk['id']}")
                    base_skills_fmt.append(
                        format_item_with_extras(sn, sk.get("extra"), extras_map, is_fd=(sn == "Forward Deployment"))
                    )
                base_equip_fmt = []
                for eq in (p0.get("equip") or []):
                    if not isinstance(eq, dict) or not eq.get("id"):
                        continue
                    en = local_equips.get(eq["id"], f"Equip#{eq['id']}")
                    base_equip_fmt.append(format_item_with_extras(en, eq.get("extra"), extras_map))

                base_chars_fmt = [chars_map.get(cid, "") for cid in (p0.get("chars") or []) if chars_map.get(cid)]
                base_weapons_raw = p0.get("weapons") or []

                opts_out = []
                for op in pg.get("options", []):
                    if op.get("disabled") and (pg.get("id"), op.get("id")) not in bundled_member_keys:
                        continue
                    op_skills_fmt = []
                    for sk in (op.get("skills") or []):
                        if not isinstance(sk, dict) or not sk.get("id"):
                            continue
                        sn = local_skills.get(sk["id"], f"Skill#{sk['id']}")
                        op_skills_fmt.append(
                            format_item_with_extras(sn, sk.get("extra"), extras_map, is_fd=(sn == "Forward Deployment"))
                        )
                    op_equip_fmt = []
                    for eq in (op.get("equip") or []):
                        if not isinstance(eq, dict) or not eq.get("id"):
                            continue
                        en = local_equips.get(eq["id"], f"Equip#{eq['id']}")
                        op_equip_fmt.append(format_item_with_extras(en, eq.get("extra"), extras_map))
                    op_weapons_fmt = []
                    for w in list(base_weapons_raw) + list(op.get("weapons") or []):
                        if not isinstance(w, dict) or not w.get("id"):
                            continue
                        wn = local_weapons.get(w["id"], f"Weapon#{w['id']}")
                        op_weapons_fmt.append(format_item_with_extras(wn, w.get("extra"), extras_map))

                    op_chars_fmt = [chars_map.get(cid, "") for cid in (op.get("chars") or []) if chars_map.get(cid)]
                    orders_list = [clean_text(o.get("type", "")).upper() for o in (op.get("orders") or []) if o.get("type")]

                    swc_raw = str(op.get("swc", "0")).strip()
                    flags = build_flags(
                        p0.get("skills"), op.get("skills"),
                        p0.get("equip"), op.get("equip"),
                        base_weapons_raw, op.get("weapons"),
                        op.get("orders"),
                        base_chars_fmt, op_chars_fmt,
                        local_skills, local_equips, local_weapons, extras_map,
                        swc_raw=swc_raw,
                        unit_id=uid,
                        unit_notes=u.get("notes") or pg.get("notes") or "",
                    )

                    opts_out.append({
                        "id": op.get("id"),
                        "name": clean_text(op.get("name", uname)),
                        "pts": int(op.get("points") or 0),
                        "swc": parse_swc(swc_raw),
                        "swcRaw": swc_raw,
                        "orders": orders_list,
                        "weapons": op_weapons_fmt,
                        "skills": op_skills_fmt,
                        "equip": op_equip_fmt,
                        "flags": flags,
                    })
                    total_options += 1

                # Secondary profile (e.g. Synchronized bot, Transmutation form)
                extra_profiles = []
                for px in profiles[1:]:
                    px_mov = cm_pair_to_mov(px.get("move") or [])
                    px_fp = f"{px_mov}|{px.get('cc')}|{px.get('bs')}|{px.get('ph')}|{px.get('wip')}|{px.get('arm')}|{px.get('bts')}|{px.get('w')}|{px.get('s')}"
                    extra_profiles.append({
                        "name": clean_text(px.get("name", "")),
                        "type": types_map.get(px.get("type"), ""),
                        "s": px.get("s"),
                        "mov": px_mov,
                        "cc": px.get("cc"), "bs": px.get("bs"), "ph": px.get("ph"),
                        "wip": px.get("wip"), "arm": px.get("arm"), "bts": px.get("bts"),
                        "w": px.get("w"), "str": bool(px.get("str")),
                        "statFingerprint": px_fp,
                        "isCompanion": False,
                    })

                groups_out.append({
                    "id": pg.get("id"),
                    "name": clean_text(p0.get("name") or pg.get("isc") or uname),
                    "type": types_map.get(p0.get("type"), ""),
                    "ava": p0.get("ava"),
                    "stats": stats,
                    "statFingerprint": fp,
                    "baseSkills": base_skills_fmt,
                    "baseEquip": base_equip_fmt,
                    "baseChars": base_chars_fmt,
                    "extraProfiles": extra_profiles,
                    "options": opts_out,
                })

            # Attach empty-option companion G2 groups (Antipode, Siriusbot, Auxbot, Devabot, Scindron, Pilot...)
            # directly onto primary group's extraProfiles so parsers recognize them as 0-PTS companion cards!
            primary_groups = [g for g in groups_out if g["options"]]
            companion_groups = [g for g in groups_out if not g["options"]]
            if primary_groups and companion_groups:
                for cg in companion_groups:
                    st = cg["stats"]
                    primary_groups[0]["extraProfiles"].append({
                        "name": cg["name"],
                        "type": cg["type"],
                        "s": st["s"],
                        "mov": st["mov"],
                        "cc": st["cc"], "bs": st["bs"], "ph": st["ph"],
                        "wip": st["wip"], "arm": st["arm"], "bts": st["bts"],
                        "w": st["w"], "str": st["str"],
                        "statFingerprint": cg["statFingerprint"],
                        "isCompanion": True,
                    })

            compiled_units.append({
                "id": uid,
                "idArmy": u.get("idArmy", uid),
                "name": uname,
                "isc": clean_text(u.get("isc") or uname),
                "slug": slug,
                "category": category,
                "isMercs": is_mercs,
                "isSpecOps": is_specops,
                "isTeamOps": is_teamops,
                "groups": groups_out,
            })
            total_units += 1

        # Inject Nov 2026 N5.3 patch units where applicable
        for patch in NOV_2026_PATCH_UNITS:
            if fid in patch["target_factions"]:
                if not any(u["slug"] == patch["unit"]["slug"] for u in compiled_units):
                    compiled_units.append(patch["unit"])
                    total_units += 1
                    total_options += sum(len(g["options"]) for g in patch["unit"]["groups"])

        # Summary stats for faction quick info
        normal_units = [u for u in compiled_units if not u["isMercs"]]
        faction_out = {
            "id": fid,
            "parent": fmeta.get("parent", fid),
            "name": clean_text(fmeta["name"]),
            "slug": fmeta.get("slug", str(fid)),
            "isVanilla": fmeta.get("parent", fid) == fid,
            "isLegacy": is_legacy,
            "zhAliases": FACTION_ZH_ALIASES.get(fid, []),
            "version": raw.get("version", "N5.3"),
            "units": compiled_units,
        }
        with open(OUT_FACTIONS / f"{fid}.json", "w", encoding="utf-8") as fh:
            json.dump(faction_out, fh, ensure_ascii=False, separators=(",", ":"))

        factions_index.append({
            "id": fid,
            "parent": fmeta.get("parent", fid),
            "parentName": parent_names.get(fmeta.get("parent", fid), clean_text(fmeta["name"])),
            "name": clean_text(fmeta["name"]),
            "slug": fmeta.get("slug", str(fid)),
            "isVanilla": fmeta.get("parent", fid) == fid,
            "isLegacy": is_legacy,
            "zhAliases": FACTION_ZH_ALIASES.get(fid, []),
            "unitCount": len(normal_units),
        })

    factions_index.sort(key=lambda x: (x["parent"], 0 if x["isVanilla"] else 1, x["id"]))

    today_str = date.today().isoformat()
    meta_out = {
        "edition": "Infinity N5.3 + ITS Season 18 (Overheat)",
        "dataDate": today_str,
        "sourceNote": (
            f"Official Corvus Belli Army N5 live sync ({len(factions_index)} playable factions/sectorials, {today_str})"
            if sync_live
            else f"N5.3 structured profiles ({len(factions_index)} playable factions/sectorials)"
        ),
        "factions": factions_index,
        "hackPrograms": [
            {
                "name": clean_text(h.get("name")),
                "skillType": h.get("skillType", []),
                "damage": clean_text(h.get("damage")),
                "burst": clean_text(h.get("burst")),
                "attack": clean_text(h.get("attack")),
                "opponent": clean_text(h.get("opponent")),
                "target": h.get("target", []),
                "special": clean_text(h.get("special")),
            }
            for h in meta_raw.get("hack", [])
        ],
    }

    with open(OUT_DATA / "meta.json", "w", encoding="utf-8") as fh:
        json.dump(meta_out, fh, ensure_ascii=False, indent=2)

    # Build lightweight universal cross-faction statFingerprint -> factionIds index
    # Enables instant language-independent faction auto-detection across ALL 46 playable factions!
    fp_index = {}
    for p in sorted(OUT_FACTIONS.glob("*.json")):
        fdata = json.load(open(p, encoding="utf-8"))
        fid = fdata["id"]
        seen_fps = set()
        for u in fdata.get("units", []):
            if u.get("isMercs") or u.get("isSpecOps"):
                continue
            for g in u.get("groups", []):
                fp = g.get("statFingerprint")
                if fp and fp not in seen_fps:
                    seen_fps.add(fp)
                    fp_index.setdefault(fp, []).append(fid)

    with open(OUT_DATA / "fp_index.json", "w", encoding="utf-8") as fh:
        json.dump(fp_index, fh, ensure_ascii=False, separators=(",", ":"))

    print(f"Compiled {len(factions_index)} factions, {total_units} units, {total_options} options, {len(fp_index)} unique fingerprints.")
    total_bytes = sum(p.stat().st_size for p in OUT_FACTIONS.glob("*.json"))
    print(f"Total faction bundle size: {total_bytes / 1024 / 1024:.2f} MB (avg {total_bytes / max(len(factions_index),1) / 1024:.1f} KB/faction)")

    if prev_snap:
        new_snap = snapshot_existing_options()
        added = [k for k in new_snap if k not in prev_snap]
        removed = [k for k in prev_snap if k not in new_snap]
        changed_pts = [
            (k, prev_snap[k], new_snap[k])
            for k in new_snap
            if k in prev_snap and (prev_snap[k]["pts"] != new_snap[k]["pts"] or prev_snap[k]["swc"] != new_snap[k]["swc"])
        ]
        changed_kit = [
            (k, prev_snap[k], new_snap[k])
            for k in new_snap
            if k in prev_snap
            and prev_snap[k]["pts"] == new_snap[k]["pts"]
            and prev_snap[k]["swc"] == new_snap[k]["swc"]
            and (prev_snap[k]["weapons"] != new_snap[k]["weapons"] or prev_snap[k]["skills"] != new_snap[k]["skills"])
        ]
        print(
            f"Diff vs previous local snapshot: +{len(added)} added, -{len(removed)} removed, "
            f"{len(changed_pts)} PTS/SWC changes, {len(changed_kit)} weapon/skill changes."
        )
        for k, old, cur in changed_pts[:15]:
            print(f"  [PTS/SWC] {cur['faction']} | {cur['unit']} ({cur['option']}): {old['pts']}pt/{old['swc']} -> {cur['pts']}pt/{cur['swc']}")
        for k in added[:15]:
            cur = new_snap[k]
            print(f"  [ADDED]   {cur['faction']} | {cur['unit']} ({cur['option']}): {cur['pts']}pt/{cur['swc']}")
        for k in removed[:10]:
            old = prev_snap[k]
            print(f"  [REMOVED] {old['faction']} | {old['unit']} ({old['option']}): {old['pts']}pt/{old['swc']}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Compile Infinity N5 dataset for INFI-TAC PWA.")
    parser.add_argument("--sync-live", action="store_true", help="Fetch latest official JSON directly from api.corvusbelli.com")
    args = parser.parse_args()
    compile_all(sync_live=args.sync_live)
