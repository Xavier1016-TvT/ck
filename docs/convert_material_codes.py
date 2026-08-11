# -*- coding: utf-8 -*-
"""将原物料表旧位号编码转换为新编码对照表（覆盖输出）。

包装位（旧料号字母前缀后的 01/02/03）只对 L/D/ZD/Q/U 生效：
  L / D / ZD / Q : 01=小盘(-X)  02=大盘(-D)
  U              : 01=托盘(-T)  02=小盘(-X)  03=大盘(-D)  04管装→-D
电阻/电容中间两位多数是封装尺寸，不加 -X/-D/-T；但以下类型码单独分前缀：
  R06 → PA 合金电阻；  R07 → PB 排阻；  RT → PN 热敏电阻
  C07 → PT 钽电容；    C08 → PS 固态电容
新号示例：PL-X0001、SD-D0003、SI-T0001、PR0042、PA0001、PB0001、PT0001。
"""

from __future__ import annotations

import csv
import re
from collections import Counter, defaultdict
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

SRC = Path(r"E:\仓库系统\docs\原物料表.xlsx")
OUT_XLSX = Path(r"E:\仓库系统\docs\物料编码对照表-新6位.xlsx")
OUT_CSV = Path(r"E:\仓库系统\docs\物料编码对照表-新6位.csv")

# 旧前缀 -> 包装码映射（旧号中字母后两位 01/02/03）
# 值: {旧包装码: (后缀字母, 中文名)}
PACK_RULES = {
    "L": {"01": ("X", "小盘"), "02": ("D", "大盘")},
    "D": {"01": ("X", "小盘"), "02": ("D", "大盘")},
    "ZD": {"01": ("X", "小盘"), "02": ("D", "大盘")},
    "Q": {"01": ("X", "小盘"), "02": ("D", "大盘")},
    # U04 原为管装，按你的要求并入大盘(-D)
    "U": {
        "01": ("T", "托盘"),
        "02": ("X", "小盘"),
        "03": ("D", "大盘"),
        "04": ("D", "大盘(原管装)"),
    },
}

# 旧前缀 -> (新前缀, 大类code, 大类名, 子类名, 默认物料名, 备注说明)
PREFIX_MAP = {
    "R": ("PR", "passive", "无源元器件", "电阻", "贴片电阻", ""),
    "RT": ("PN", "passive", "无源元器件", "热敏电阻", "NTC热敏电阻", "原前缀RT"),
    "C": ("PC", "passive", "无源元器件", "电容", "贴片电容", ""),
    "L": ("PL", "passive", "无源元器件", "电感", "贴片电感", ""),
    "FB": ("PF", "passive", "无源元器件", "滤波器", "磁珠", "原前缀FB磁珠"),
    "D": ("SD", "semiconductor", "半导体器件", "二极管", "二极管", ""),
    "ZD": ("SD", "semiconductor", "半导体器件", "二极管", "稳压二极管", "原前缀ZD"),
    "LED": ("SD", "semiconductor", "半导体器件", "二极管", "LED灯", "原前缀LED，归二极管"),
    "Q": ("SM", "semiconductor", "半导体器件", "MOS", "MOS管", ""),
    "Y": ("PX", "passive", "无源元器件", "晶振", "晶振", ""),
    "CN": ("CW", "connector", "连接器", "线对板针座", "连接器", "原前缀CN"),
    "J": ("CU", "connector", "连接器", "USB连接器", "USB插口", "原前缀J"),
    "BZ": ("CW", "connector", "连接器", "", "蜂鸣器", "原前缀BZ，归连接器，子类留空"),
    "ANT": ("KL", "switch_fuse", "开关、保险丝", "", "天线/天线座", "原前缀ANT，归开关类，子类留空"),
    "CB": ("KL", "switch_fuse", "开关、保险丝", "", "铜条/金属件", "原前缀CB，归开关类，子类留空"),
    "SW": ("KP", "switch_fuse", "开关、保险丝", "按键开关", "开关", "原前缀SW"),
    "K": ("KT", "switch_fuse", "开关、保险丝", "", "继电器", "原前缀K，归开关类，子类留空"),
    "F": ("KR", "switch_fuse", "开关、保险丝", "自恢复保险丝 PTC", "保险丝/PTC", "原前缀F"),
    "FL": ("PF", "passive", "无源元器件", "滤波器", "滤波器", "原前缀FL"),
    "U": ("SI", "semiconductor", "半导体器件", "IC", "芯片", ""),
    "PRES": ("SN", "semiconductor", "半导体器件", "传感器", "传感器", "原前缀PRES"),
    "S": ("SN", "semiconductor", "半导体器件", "传感器", "传感器", "原前缀S"),
    "OC": ("SI", "semiconductor", "半导体器件", "IC", "光耦", "原前缀OC，归IC"),
    "M": ("MD", "mod", "半成品", "MOD", "模块", "原前缀M，归半成品/MOD"),
}

# 电阻/电容：字母后两位为类型码时，覆盖 PREFIX_MAP 默认映射
# R06=合金电阻；R07=排阻；C07=钽电容；C08=固态电容（RT 已在 PREFIX_MAP）
TYPE_CODE_OVERRIDES = {
    ("R", "06"): ("PA", "passive", "无源元器件", "合金电阻", "合金电阻", "旧号R06，从电阻中分出"),
    ("R", "07"): ("PB", "passive", "无源元器件", "排阻", "排阻", "旧号R07，从电阻中分出"),
    ("C", "07"): ("PT", "passive", "无源元器件", "钽电容", "钽电容", "旧号C07，从电容中分出"),
    ("C", "08"): ("PS", "passive", "无源元器件", "固态电容", "固态电容", "旧号C08，从电容中分出"),
}

# 电阻号段（欧姆）——在同一封装组内再套用
R_SEGMENTS = [
    (0, 1000, 1, 199),
    (1000, 10000, 200, 399),
    (10000, 100000, 400, 599),
    (100000, float("inf"), 600, 799),
]

# 常见 SMT 封装面积排序（越小越靠前）
SMT_ORDER = {
    "01005": 1,
    "0201": 2,
    "0402": 3,
    "0603": 4,
    "0805": 5,
    "1206": 6,
    "1210": 7,
    "1806": 8,
    "1812": 9,
    "2010": 10,
    "2512": 11,
    "2725": 12,
}


def old_prefix(code: str) -> str:
    code = code.strip().upper()
    for p in sorted(PREFIX_MAP.keys(), key=len, reverse=True):
        if code.startswith(p):
            return p
    m = re.match(r"^[A-Z]+", code)
    return m.group(0) if m else "?"


def mid_type_code(old_code: str, old_pref: str) -> str:
    """字母前缀后的两位数字（封装尺寸或类型码）。"""
    rest = old_code.strip().upper()[len(old_pref) :]
    m = re.match(r"^(\d{2})", rest)
    return m.group(1) if m else ""


def resolve_mapping(old_code: str, old_pref: str):
    """返回 (新前缀, 大类code, 大类名, 子类, 物料名, 备注)。"""
    base = PREFIX_MAP[old_pref]
    type_code = mid_type_code(old_code, old_pref)
    override = TYPE_CODE_OVERRIDES.get((old_pref, type_code))
    return override if override else base


def clean_spec_model(old_pref: str, text: str) -> str:
    """规格型号清洗：LED 类去掉规格开头的 LED 字样。"""
    s = (text or "").replace("\n", " ").strip()
    s = re.sub(r"\s+", " ", s)
    if old_pref == "LED":
        s = re.sub(r"^LED\s*", "", s, flags=re.IGNORECASE).strip()
    return s


def parse_pack_info(old_code: str, old_pref: str) -> tuple[str, str, str]:
    """从旧料号解析包装。返回 (包装码, 后缀字母, 中文名)；不适用则全空。"""
    rules = PACK_RULES.get(old_pref)
    if not rules:
        return "", "", ""
    rest = old_code.strip().upper()[len(old_pref) :]
    m = re.match(r"^(\d{2})", rest)
    if not m:
        return "", "", ""
    pack_code = m.group(1)
    mapped = rules.get(pack_code)
    if not mapped:
        return pack_code, "", f"未知包装码{pack_code}"
    suffix, label = mapped
    return pack_code, suffix, label


def parse_resistance_ohm(text: str) -> float | None:
    if text is None:
        return None
    s = str(text).upper().replace(" ", "").replace("\n", "")
    # 尝试从字符串中抓阻值（兼容排阻料号）
    m = re.search(r"([\d.]+)\s*([RKM])(?:\b|/|%|$)", s)
    if not m:
        s2 = s.split("/")[0].split("-")[0].replace("Ω", "R").replace("OHM", "R")
        m = re.match(r"^([\d.]+)\s*([RKM])?", s2)
        if not m:
            return None
        val = float(m.group(1))
        unit = m.group(2) or "R"
    else:
        val = float(m.group(1))
        unit = m.group(2)
    if unit == "K":
        return val * 1_000
    if unit == "M":
        return val * 1_000_000
    return val


def parse_cap_pf(text: str) -> float | None:
    if text is None:
        return None
    s = str(text).upper().replace(" ", "").replace("\n", "")
    s = s.split("/")[0]
    m = re.match(r"^([\d.]+)\s*(PF|NF|UF|MF|P|N|U)?", s)
    if not m:
        return None
    val = float(m.group(1))
    unit = (m.group(2) or "PF").upper()
    if unit in ("PF", "P"):
        return val
    if unit in ("NF", "N"):
        return val * 1_000
    if unit in ("UF", "U"):
        return val * 1_000_000
    if unit == "MF":
        return val * 1_000_000_000
    return val


def parse_inductance_nh(text: str) -> float | None:
    if text is None:
        return None
    s = str(text).upper().replace(" ", "").replace("\n", "")
    m = re.search(r"([\d.]+)\s*(NH|UH|H|N|U)?", s)
    if not m:
        return None
    val = float(m.group(1))
    unit = (m.group(2) or "NH").upper()
    if unit in ("NH", "N"):
        return val
    if unit in ("UH", "U"):
        return val * 1_000
    if unit == "H":
        return val * 1_000_000_000
    return val


def parse_freq_mhz(text: str) -> float | None:
    if text is None:
        return None
    s = str(text).upper().replace(" ", "")
    m = re.search(r"([\d.]+)\s*MHZ", s)
    if m:
        return float(m.group(1))
    m = re.search(r"([\d.]+)\s*KHZ", s)
    if m:
        return float(m.group(1)) / 1000
    return None


def normalize_package(pkg: str) -> str:
    s = str(pkg or "").strip().replace("\n", " ")
    s = re.sub(r"\s+", " ", s)
    return s


def package_sort_key(pkg: str):
    """封装相近的排一起，并按封装大小排序。"""
    raw = normalize_package(pkg)
    up = raw.upper().replace(" ", "")

    # 标准四位贴片封装
    m = re.search(r"(01005|0201|0402|0603|0805|1206|1210|1806|1812|2010|2512|2725)", up)
    if m:
        code = m.group(1)
        return (0, SMT_ORDER.get(code, 50), code, raw)

    # 其它数字封装如 1210、2016
    m = re.search(r"(?<!\d)(\d{4})(?!\d)", up)
    if m:
        code = m.group(1)
        area = int(code[:2]) * int(code[2:])
        return (1, area, code, raw)

    # SOT / SOD / SOIC 等：提取数字作相对大小
    m = re.search(r"(SOT|SOD|SOIC|SOP|SSOP|TSSOP|QFN|QFP|DFN|BGA|LGA|SMA|SMB|SMC)[^\d]*(\d+)", up)
    if m:
        family = m.group(1)
        num = int(m.group(2))
        family_order = {
            "SOD": 10, "SOT": 20, "DFN": 30, "QFN": 40, "LGA": 50,
            "SOP": 60, "SOIC": 70, "SSOP": 80, "TSSOP": 90, "QFP": 100,
            "SMA": 110, "SMB": 120, "SMC": 130, "BGA": 140,
        }
        return (2, family_order.get(family, 200), num, raw)

    m = re.search(r"(SOT|SOD|SOIC|SOP|SSOP|TSSOP|QFN|QFP|DFN|BGA|LGA|SMA|SMB|SMC)", up)
    if m:
        family = m.group(1)
        return (2, 200, family, raw)

    # 带尺寸 mm
    m = re.search(r"(\d+(?:\.\d+)?)\s*[xX×*]\s*(\d+(?:\.\d+)?)", raw)
    if m:
        a, b = float(m.group(1)), float(m.group(2))
        return (3, a * b, f"{a}x{b}", raw)

    if not raw:
        return (9, 999999, "", "")
    return (8, 0, raw.upper(), raw)


def value_sort_key(new_prefix: str, spec_model: str, pkg: str, old_pref: str):
    pkg_key = package_sort_key(pkg)
    if new_prefix in ("PR", "PA", "PB", "PN"):
        ohm = parse_resistance_ohm(spec_model)
        return (*pkg_key, 0 if ohm is not None else 1, ohm if ohm is not None else 0, old_pref, spec_model)
    if new_prefix in ("PC", "PT", "PS"):
        pf = parse_cap_pf(spec_model)
        return (*pkg_key, 0 if pf is not None else 1, pf if pf is not None else 0, spec_model)
    if new_prefix == "PL":
        nh = parse_inductance_nh(spec_model)
        return (*pkg_key, 0 if nh is not None else 1, nh if nh is not None else 0, spec_model)
    if new_prefix == "PX":
        mhz = parse_freq_mhz(spec_model)
        return (*pkg_key, 0 if mhz is not None else 1, mhz if mhz is not None else 0, spec_model)
    return (*pkg_key, old_pref, spec_model)


def allocate_resistor_codes(items: list[dict], new_prefix: str = "PR") -> None:
    """先按封装排序，同封装内按阻值；号段仍按阻值落入预留区间（仅普通电阻 PR）。"""
    items.sort(key=lambda x: value_sort_key(new_prefix, x["规格型号"], x["封装"], x["旧前缀"]))
    # 合金/热敏：独立前缀，各自从 0001 顺序编号，不再挤占 PR 号段
    if new_prefix != "PR":
        for i, it in enumerate(items, start=1):
            if i > 9999:
                raise RuntimeError(f"{new_prefix} 超过 9999")
            it["新料号"] = f"{new_prefix}{i:04d}"
            ohm = parse_resistance_ohm(it["规格型号"])
            pkg = it["封装"] or "（空）"
            extra = f"；阻值≈{ohm}Ω" if ohm is not None else ""
            it["排序依据"] = f"封装[{pkg}]优先{extra}"
        return

    used: set[int] = set()
    overflow = 800

    for it in items:
        ohm = parse_resistance_ohm(it["规格型号"])
        assigned = None
        if ohm is not None:
            for lo, hi, start, end in R_SEGMENTS:
                if lo <= ohm < hi:
                    for n in range(start, end + 1):
                        if n not in used:
                            assigned = n
                            break
                    break
        if assigned is None:
            while overflow in used:
                overflow += 1
            assigned = overflow
            overflow += 1
        used.add(assigned)
        it["新料号"] = f"PR{assigned:04d}"
        if ohm is None:
            it["排序依据"] = f"封装优先；阻值未解析→备用{assigned}"
        else:
            it["排序依据"] = f"封装优先；阻值≈{ohm}Ω"


def _sort_extra(new_prefix: str, it: dict) -> str:
    pkg = it["封装"] or "（空）"
    if new_prefix in ("PC", "PT", "PS"):
        v = parse_cap_pf(it["规格型号"])
        extra = f"；容值≈{v}pF" if v is not None else ""
    elif new_prefix == "PL":
        v = parse_inductance_nh(it["规格型号"])
        extra = f"；感值≈{v}nH" if v is not None else ""
    elif new_prefix == "PX":
        v = parse_freq_mhz(it["规格型号"])
        extra = f"；频率≈{v}MHz" if v is not None else ""
    elif new_prefix in ("PR", "PA", "PB", "PN"):
        v = parse_resistance_ohm(it["规格型号"])
        extra = f"；阻值≈{v}Ω" if v is not None else ""
    else:
        extra = f"；旧前缀{it['旧前缀']}"
    pack = it.get("包装") or ""
    pack_bit = f"；包装{pack}" if pack else ""
    return f"封装[{pkg}]优先{extra}{pack_bit}"


def allocate_sequential(items: list[dict], new_prefix: str) -> None:
    """同新前缀内编号。有包装后缀的按「前缀-后缀」各自从 0001 起；无包装的仍用 前缀+流水。"""
    with_pack = [it for it in items if it.get("包装后缀")]
    plain = [it for it in items if not it.get("包装后缀")]

    # 无包装：SD 里的 LED 等
    plain.sort(key=lambda x: value_sort_key(new_prefix, x["规格型号"], x["封装"], x["旧前缀"]))
    for i, it in enumerate(plain, start=1):
        if i > 9999:
            raise RuntimeError(f"{new_prefix} 超过 9999")
        it["新料号"] = f"{new_prefix}{i:04d}"
        it["排序依据"] = _sort_extra(new_prefix, it)

    # 有包装：PL-X / PL-D / SI-T … 各自流水
    by_suffix: dict[str, list[dict]] = defaultdict(list)
    for it in with_pack:
        by_suffix[it["包装后缀"]].append(it)

    # 后缀顺序：托盘T → 小盘X → 大盘D，其余按字母
    suffix_order = {"T": 0, "X": 1, "D": 2}
    for suffix in sorted(by_suffix.keys(), key=lambda s: (suffix_order.get(s, 9), s)):
        group = by_suffix[suffix]
        group.sort(key=lambda x: value_sort_key(new_prefix, x["规格型号"], x["封装"], x["旧前缀"]))
        for i, it in enumerate(group, start=1):
            if i > 9999:
                raise RuntimeError(f"{new_prefix}-{suffix} 超过 9999")
            it["新料号"] = f"{new_prefix}-{suffix}{i:04d}"
            it["排序依据"] = _sort_extra(new_prefix, it)


def needs_review(remark: str, sub: str, old_pref: str, pack_suffix: str, pack_label: str) -> str:
    if not sub:
        return "是"
    keys = ("子类留空", "请人工", "确认")
    if any(k in remark for k in keys):
        return "是"
    # 适用包装规则却没解析出合法后缀
    if old_pref in PACK_RULES and not pack_suffix:
        return "是"
    if pack_label.startswith("未知包装"):
        return "是"
    return ""


def main():
    wb = openpyxl.load_workbook(SRC, data_only=True)
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))[1:]

    items: list[dict] = []
    unknown = []
    for idx, r in enumerate(rows, start=2):
        if not r or r[0] is None or str(r[0]).strip() == "":
            continue
        old = str(r[0]).strip()
        # 原表：名称 -> 规格型号；规格 -> 封装
        origin_name = "" if r[1] is None else str(r[1]).strip()
        origin_spec = "" if r[2] is None else str(r[2]).strip()
        pref = old_prefix(old)
        if pref not in PREFIX_MAP:
            unknown.append((old, origin_name, origin_spec))
            continue
        new_pref, cat, cat_label, sub, mat_name, remark = resolve_mapping(old, pref)
        pack_code, pack_suffix, pack_label = parse_pack_info(old, pref)
        spec_model = clean_spec_model(pref, origin_name)
        package = normalize_package(origin_spec)
        items.append(
            {
                "Excel行号": idx,
                "旧料号": old,
                "旧前缀": pref,
                "规格型号": spec_model,
                "封装": package,
                "旧包装码": pack_code,
                "包装后缀": pack_suffix,
                "包装": pack_label if pack_suffix else "",
                "新前缀": new_pref,
                "大类代码": cat,
                "大类": cat_label,
                "子类": sub,
                "物料名称": mat_name,
                "映射说明": remark,
                "需人工确认": needs_review(remark, sub, pref, pack_suffix, pack_label),
                "新料号": "",
                "排序依据": "",
            }
        )

    groups = defaultdict(list)
    for it in items:
        groups[it["新前缀"]].append(it)

    for resistor_pref in ("PR", "PA", "PB", "PN"):
        if resistor_pref in groups:
            allocate_resistor_codes(groups[resistor_pref], resistor_pref)
    for pref, group in groups.items():
        if pref in ("PR", "PA", "PB", "PN"):
            continue
        allocate_sequential(group, pref)

    items.sort(key=lambda x: x["新料号"])

    headers = [
        "新料号",
        "旧料号",
        "旧前缀",
        "物料名称",
        "规格型号",
        "封装",
        "包装",
        "旧包装码",
        "大类",
        "大类代码",
        "子类",
        "排序依据",
        "映射说明",
        "需人工确认",
        "Excel行号",
    ]

    out_wb = openpyxl.Workbook()
    out_ws = out_wb.active
    out_ws.title = "编码对照"
    out_ws.append(headers)

    header_fill = PatternFill("solid", fgColor="1F4E79")
    header_font = Font(color="FFFFFF", bold=True)
    review_fill = PatternFill("solid", fgColor="FFF2CC")
    thin = Border(
        left=Side(style="thin", color="D9D9D9"),
        right=Side(style="thin", color="D9D9D9"),
        top=Side(style="thin", color="D9D9D9"),
        bottom=Side(style="thin", color="D9D9D9"),
    )

    for col, h in enumerate(headers, 1):
        cell = out_ws.cell(1, col, h)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")

    for it in items:
        row = [
            it["新料号"],
            it["旧料号"],
            it["旧前缀"],
            it["物料名称"],
            it["规格型号"],
            it["封装"],
            it["包装"],
            it["旧包装码"],
            it["大类"],
            it["大类代码"],
            it["子类"],
            it["排序依据"],
            it["映射说明"],
            it["需人工确认"],
            it["Excel行号"],
        ]
        out_ws.append(row)
        if it["需人工确认"] == "是":
            for c in range(1, len(headers) + 1):
                out_ws.cell(out_ws.max_row, c).fill = review_fill

    for row in out_ws.iter_rows(min_row=1, max_row=out_ws.max_row, max_col=len(headers)):
        for cell in row:
            cell.border = thin
            cell.alignment = Alignment(vertical="center", wrap_text=True)

    widths = [12, 12, 8, 12, 36, 22, 8, 8, 12, 14, 14, 32, 26, 10, 8]
    for i, w in enumerate(widths, 1):
        out_ws.column_dimensions[get_column_letter(i)].width = w
    out_ws.freeze_panes = "A2"
    out_ws.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{out_ws.max_row}"

    sum_ws = out_wb.create_sheet("转换汇总")
    sum_ws.append(["旧前缀", "新前缀", "大类", "子类", "数量", "映射说明"])
    cnt = Counter((it["旧前缀"], it["新前缀"], it["大类"], it["子类"], it["映射说明"]) for it in items)
    for (op, np_, cat, sub, rem), n in sorted(cnt.items(), key=lambda x: (-x[1], x[0][0])):
        sum_ws.append([op, np_, cat, sub or "（空）", n, rem])
    sum_ws.append([])
    sum_ws.append(["合计物料", len(items)])
    sum_ws.append(["需人工确认条数", sum(1 for it in items if it["需人工确认"] == "是")])
    sum_ws.append(["未能识别前缀", len(unknown)])
    if unknown:
        sum_ws.append([])
        sum_ws.append(["未识别旧料号", "原名称", "原规格"])
        for u in unknown:
            sum_ws.append(list(u))

    rule_ws = out_wb.create_sheet("规则说明")
    for line in [
        "字段：原表「名称」→规格型号；原表「规格」→封装",
        "排序：同一新前缀内先按封装归类/大小，再按阻值/容值等",
        "包装（仅 L/D/ZD/Q/U）：读旧号字母后两位，写进新号两个字母后的 -X/-D/-T",
        "  L/D/ZD/Q：01小盘→-X  02大盘→-D    例 L01601→PL-X0001；L02704→PL-D0001",
        "  U芯片：01托盘→-T  02小盘→-X  03大盘→-D  04管装→并入-D    例 U01101→SI-T0001；U04101→SI-D…",
        "电阻R/电容C/LED 中间两位多数是封装尺寸，不加 -X/-D/-T；特例单独分前缀：",
        "  R06→PA合金电阻；R07→PB排阻；RT→PN热敏电阻；C07→PT钽电容；C08→PS固态电容",
        "蜂鸣器BZ→连接器CW；模块M→半成品(MD)；原 PCBA(A1) 归产品档案；天线ANT/铜条CB/继电器K→开关类",
        "LED→二极管SD（无包装后缀）；普通电阻PR号段：0001-0199(≤1K)/0200-0399/0400-0599/0600-0799/0800+",
        "黄色行=需人工确认（子类留空，或包装码解析失败）",
    ]:
        rule_ws.append([line])
    rule_ws.column_dimensions["A"].width = 110

    xlsx_saved = None
    for candidate in [
        OUT_XLSX,
        OUT_XLSX.with_name(OUT_XLSX.stem + ".tmp.xlsx"),
        OUT_XLSX.with_name(OUT_XLSX.stem + "-新.xlsx"),
    ]:
        try:
            out_wb.save(candidate)
            xlsx_saved = candidate
            break
        except PermissionError:
            continue
    if xlsx_saved == OUT_XLSX:
        for stale in (
            OUT_XLSX.with_name(OUT_XLSX.stem + ".tmp.xlsx"),
            OUT_XLSX.with_name(OUT_XLSX.stem + "-新.xlsx"),
        ):
            if stale.exists():
                try:
                    stale.unlink()
                except OSError:
                    pass
    elif xlsx_saved is not None:
        print(f"WARN: 原 xlsx 被占用，已写入: {xlsx_saved}")
        print("请关闭 Excel 后告诉我，我再盖回正式文件。")
    else:
        print("WARN: 所有 xlsx 目标都被占用，跳过 Excel，仅更新 CSV。")

    with OUT_CSV.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=headers, extrasaction="ignore")
        writer.writeheader()
        for it in items:
            writer.writerow(
                {
                    "新料号": it["新料号"],
                    "旧料号": it["旧料号"],
                    "旧前缀": it["旧前缀"],
                    "物料名称": it["物料名称"],
                    "规格型号": it["规格型号"],
                    "封装": it["封装"],
                    "包装": it["包装"],
                    "旧包装码": it["旧包装码"],
                    "大类": it["大类"],
                    "大类代码": it["大类代码"],
                    "子类": it["子类"],
                    "排序依据": it["排序依据"],
                    "映射说明": it["映射说明"],
                    "需人工确认": it["需人工确认"],
                    "Excel行号": it["Excel行号"],
                }
            )

    print(f"OK items={len(items)} review={sum(1 for it in items if it['需人工确认']=='是')} unknown={len(unknown)}")
    for pref in sorted(groups.keys()):
        g = groups[pref]
        print(pref, len(g), g[0]["新料号"], "...", g[-1]["新料号"])


if __name__ == "__main__":
    main()
