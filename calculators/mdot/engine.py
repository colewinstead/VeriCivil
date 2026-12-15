"""MDOT drainage quantities. Keep float32 stores at the original operation boundaries."""

import json
import math
import re
import struct
from pathlib import Path

TABLES = json.loads(Path(__file__).with_name("tables.json").read_text())
MAX_CY = (2**53 - 1) / 1000


def f(value):
    try:
        rounded = struct.unpack("<f", struct.pack("<f", value))[0]
    except OverflowError as error:
        raise ValueError("Quantity exceeds the numerical range.") from error
    if not math.isfinite(rounded):
        raise ValueError("Quantity exceeds the numerical range.")
    return rounded


def number(value, label, decimal=False):
    if isinstance(value, str):
        value = value.strip()
        if decimal and not re.fullmatch(r"[0-9]+(?:\.[0-9]*)?|\.[0-9]+", value):
            raise ValueError(f"Enter a decimal {label}.")
        if "_" in value:
            raise ValueError(f"Invalid {label}.")
        try:
            value = float(value)
        except ValueError as error:
            raise ValueError(f"Enter a finite {label}.") from error
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError(f"Enter a finite {label}.")
    return float(value)


def pipe(table, key, value):
    if type(value) is not bool:
        for row in TABLES[table]:
            if row[key] == value:
                return row
    raise ValueError("Choose a supported pipe size.")


def ss2a(row):
    length = number(row["length"], "length")
    width = number(row["width"], "width")
    height = number(row["height"], "height")
    bases = {5: (14.611, 121, 73), 10: (38.641, 231, 100), 15: (62.671, 341, 127)}
    if length not in bases or type(row["pavement"]) is not bool:
        raise ValueError("Choose a 5, 10 or 15 ft length and pavement option.")
    if width <= 0 or height <= 0.5:
        raise ValueError("Width must be positive and height must exceed 0.5 ft.")
    base, steel, pavement = bases[length]
    h = f(height - 0.5)
    gross = f((width * h + 5.5 * width + 6 * h + f(base)) / 27)
    reinforcement = f(
        width * 8.68
        + h * 9.350001
        + f(math.floor(width + 0.5)) * 3.79
        + f(math.floor(h - 1.58 + 0.5)) * 7.57
        + steel
    )
    deduction = count = 0
    details = []
    if not isinstance(row["openings"], list):
        raise ValueError("Pipe openings must be a list.")
    for opening in row["openings"]:
        spec = pipe("ss2a", "id", opening["pipeId"])
        n = opening["count"]
        if type(n) is not int or n < 1 or count + n > 50:
            raise ValueError("Use positive whole counts and at most 50 openings.")
        count += n
        for _ in range(n):
            deduction = f(deduction + spec["deduction"])
        details.append(
            dict(pipeId=spec["id"], label=spec["label"], count=n, deductionEach=spec["deduction"])
        )
    addition = pavement if row["pavement"] else 0
    concrete = f(gross - deduction)
    net_steel = f(reinforcement + addition)
    if min(concrete, net_steel) <= 0:
        raise ValueError("Opening deductions must leave positive quantities.")
    return dict(
        length=length,
        width=width,
        height=height,
        calculationHeight=h,
        pavement=row["pavement"],
        concrete=concrete,
        steel=net_steel,
        grossConcrete=gross,
        grossSteel=reinforcement,
        concreteDeduction=deduction,
        steelDeduction=0,
        pavementSteel=addition,
        openingCount=count,
        openingDetails=details,
    )


def ss3(row):
    kind = row["type"]
    if kind not in ("SS-3", "SS-4"):
        raise ValueError("Choose SS-3 or SS-4.")
    spec = pipe(kind, "id", row["pipeId"])
    height = f(number(row["height"], "height"))
    minimum = spec["minHeight"]
    if height < f(minimum):
        raise ValueError(f"Height must be at least {minimum} ft for this pipe.")
    extra = f(height - f(minimum))
    three = kind == "SS-3"
    concrete = f(extra * (0.184 if three else 0.185))
    steel = f(extra * 17) if three else 0
    base = f(spec["baseConcrete"])
    return dict(
        type=kind,
        pipeId=spec["id"],
        pipeLabel=spec["label"],
        height=height,
        minHeight=minimum,
        baseConcrete=base,
        baseSteel=spec["baseSteel"],
        extraHeight=extra,
        extraConcrete=concrete,
        extraSteel=steel,
        concrete=f(base + concrete),
        steel=f(spec["baseSteel"] + steel),
        grate=200 if three else 0,
        frame=244 if three else 0,
    )


def excavation(row):
    spec = pipe("excavation", "size", row["size"])
    length, depth, fes = (number(row[key], key, True) for key in ("length", "depth", "fes"))
    if length <= 0 or depth <= 0 or fes not in (0, 1, 2):
        raise ValueError("Length and depth must be positive. Choose 0, 1 or 2 flared ends.")
    width = (spec["span"] + 24) / 12
    trench = width * length * depth / 27
    ends = fes * spec["factor"] * depth
    if trench + ends > MAX_CY:
        raise ValueError("Quantity is too large to report to 0.001 CY.")
    return dict(
        type=spec["type"],
        span=spec["span"],
        factor=spec["factor"],
        width=width,
        trench=trench,
        ends=ends,
        total=trench + ends,
        length=length,
    )


def totals(tool, results):
    keys = {
        "ss2a": ("concrete", "steel"),
        "ss3": ("concrete", "steel", "grate", "frame"),
        "junction": ("concreteCubicYards", "steelPounds"),
        "excavation": ("length", "trench", "ends", "total"),
    }
    single = tool == "ss2a" or (tool == "junction" and not any(r.get("type") == "JB-2" for r in results))
    out = dict.fromkeys(keys[tool], 0)
    for row in results:
        for key in out:
            value = out[key] + row[key]
            if not math.isfinite(value) or (tool == "excavation" and value > MAX_CY):
                raise ValueError("Project total exceeds the supported range.")
            out[key] = f(value) if single else value
    if tool in ("ss2a", "ss3"):
        out["count"] = len(results)
    return out
