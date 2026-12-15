"""JB-1 recovered single-precision operations and separate JB-2 drawing rules."""

import math

from .engine import TABLES, f

ARCH = {
    22: 0.053,
    29: 0.087,
    36: 0.129,
    44: 0.195,
    51: 0.245,
    58: 0.318,
    65: 0.394,
    73: 0.489,
    88: 0.688,
}
PI = 3.141593


def calculate(row):
    second = row.get("type") == "JB-2"
    if row.get("type", "JB-1") not in ("JB-1", "JB-2") or len(row["pipes"]) != 4:
        raise ValueError("Choose JB-1 or JB-2 and enter four sides.")
    pipes = []
    for i, side in enumerate(row["pipes"], 1):
        values = [side[k] for k in ("span", "rise", "thickness", "skew")]
        if any(type(v) not in (float, int) or not math.isfinite(v) for v in values):
            raise ValueError(f"Side {i} needs finite dimensions and skew.")
        span, rise, thickness, skew = values if second else map(f, values)
        if not any((span, rise, thickness, skew)):
            pipes.append(None)
            continue
        if min(span, rise, thickness) <= 0 or max(abs(skew), abs(side["skew"])) >= 90:
            raise ValueError(
                f"Side {i} needs positive dimensions and skew strictly between −90° and 90°."
            )
        if second:
            entry = next(
                (
                    p
                    for p in TABLES["junction"]
                    if (span, rise, thickness) == (p["span"], p["rise"], p["thickness"])
                ),
                None,
            )
            if not entry:
                raise ValueError(f"Side {i} needs a listed JB-2 pipe and thickness.")
            pipes.append(dict(entry, skew=skew))
        else:
            if span != rise and span not in ARCH:
                raise ValueError(f"Side {i} has an unsupported noncircular span.")
            pipes.append(dict(span=span, rise=rise, thickness=thickness, skew=skew))
    if not pipes[0]:
        raise ValueError("Side 1 must contain the outflow pipe.")
    height = row.get("height")
    if height is not None and (type(height) not in (float, int) or not math.isfinite(height)):
        raise ValueError("Enter a finite box height.")
    result = jb2(pipes, height) if second else jb1(pipes, height)
    if result["concreteCubicYards"] <= 0 or any(b["count"] >= 2**53 for b in result["bars"]):
        raise ValueError("Check box dimensions and opening deductions.")
    return result


def jb1(sides, height):
    pipes = [p or dict(span=0, rise=0, thickness=0, skew=0) for p in sides]
    widths = [
        max(30, f((p["span"] + 2 * p["thickness"]) / math.cos(f(p["skew"] * PI / 180)) + 21))
        for p in pipes
    ]
    w, v = max(widths[::2]), max(widths[1::2])
    minimum = f(
        max(
            f(
                p["rise"]
                + 2 * p["thickness"]
                + 12
                + (pipes[0]["thickness"] if p["rise"] != pipes[0]["rise"] else 0)
            )
            for p in pipes
        )
        / 12
    )
    h = minimum if height is None else f(height)
    if h < minimum:
        raise ValueError(f"Box height must be at least {minimum:.6f} ft.")
    top = v * f(w * 5) + (w - 12.5) * (v - 12.5)
    base = f(max(p["thickness"] for p in pipes) + 6)
    combined = v * f(w * base) + top
    wall = f((f(h * 12) - base) * 12)
    gross = f(f((v + f(w - 12)) * wall + combined) / 46656)
    deduction = 0
    warnings = []
    for p in pipes:
        if p["span"] == p["rise"]:
            radius = f(p["span"] / 2) + p["thickness"]
            deduction = f(deduction + radius**2 * PI * 6 / 46656)
        else:
            deduction = f(deduction + f(ARCH[p["span"]]))
            if not warnings:
                warnings.append(
                    "Noncircular opening deductions use the original span lookup, independent of entered rise, thickness, and skew."
                )
    a, b = f(w / 12), f(v / 12)
    widths = [a, b, a, b]
    bars = [
        dict(
            mark=f"A{i + 1}",
            count=2 if p else 0,
            lengthInches=f(math.sqrt((widths[i] * 6 + 2) ** 2 + 196)) if p else 0,
        )
        for i, p in enumerate(sides)
    ]
    for mark, count, length in [
        ("B", 2, a * 12 - 6),
        ("C", 2, b * 12 - 6),
        ("D", 4, h * 12 - 6),
        ("E", 2 * (math.floor(a * 12 / 9 + 0.5) + 1), b * 12 - 4),
        ("F", 2 * (math.floor(b * 12 / 9 + 0.5) + 1), a * 12 - 4),
    ]:
        bars.append(dict(mark=mark, count=count, lengthInches=f(length)))
    inches = f(sum(f(bar["count"] * bar["lengthInches"]) for bar in bars))
    return dict(
        widthsFeet=widths,
        minimumHeightFeet=minimum,
        heightFeet=h,
        grossConcreteCubicYards=gross,
        openingDeductionCubicYards=deduction,
        concreteCubicYards=f(gross - deduction),
        steelPounds=f(inches * 0.055663),
        bars=bars,
        warnings=warnings,
    )


def jb2(pipes, height):
    present = list(filter(None, pipes))
    wall = 8 if any(p["deduction6"] is None for p in present) else 6
    widths = [
        max(30, (p["span"] + 2 * p["thickness"]) / math.cos(p["skew"] * math.pi / 180) + 2 * wall + 9)
        if p
        else 30
        for p in pipes
    ]
    w, v = max(widths[::2]), max(widths[1::2])
    if max(w, v) > 111:
        raise ValueError("JB-2 exceeds the drawing maximum width of 9 ft 3 in.")
    out = pipes[0]
    t = out["thickness"]
    minimum = (
        max(
            p["rise"] + 2 * p["thickness"] + 12 + (t if p["rise"] != out["rise"] else 0) for p in present
        )
        / 12
    )
    height = minimum if height is None else height
    if height < minimum:
        raise ValueError(f"Box height must be at least {minimum:.6f} ft.")
    h = height * 12
    q1 = 8 * w * v + (w - 2 * wall - 0.5) * (v - 2 * wall - 0.5) + (t + 6) * w * v
    q2 = 2 * wall * (h - (t + 6)) * (w - 2 * wall + v)
    gross = (q1 + q2) / 46656
    deduction = sum(p[f"deduction{wall}"] for p in present)

    def interior(run):
        return max(0, math.ceil(run / 12) - 1)

    a, b = pipes[::2].count(None), pipes[1::2].count(None)
    size = 6 if wall == 6 else 7
    bars = [
        dict(
            mark=f"A{i + 1}",
            size=4,
            count=2 if p else 0,
            lengthInches=math.sqrt(196 + ((v if i % 2 else w) / 2 + 2) ** 2) if p else 0,
        )
        for i, p in enumerate(pipes)
    ]
    for mark, diameter, count, length in [
        ("B", size, 3 + (2 if pipes[2] else 0) + a * interior(h), w - 4),
        ("C", size, 2 + 2 * (2 - b) + b * interior(h), v - 4),
        ("D", size, 4 + 2 * len(present) + a * interior(w) + b * interior(v), h),
        ("E", 6, 2 * (math.floor(w / 6 + 0.5) + 1), v - 4),
        ("F", 6, 2 * (math.floor(v / 6 + 0.5) + 1), w - 4),
    ]:
        bars.append(dict(mark=mark, size=diameter, count=count, lengthInches=length))
    weights = {4: 0.668, 6: 1.502, 7: 2.044}
    # Python 3.12+ sum compensates float errors. Match the original ordered additions.
    steel = 0
    for bar in bars:
        steel += bar["count"] * bar["lengthInches"] / 12 * weights[bar["size"]]
    steel += 3.3
    warnings = []
    if a + b:
        warnings.append(
            "Solid-wall bars use the agreed end-bar convention: ceil(run / 12 in.) - 1 interior bars per wall; H for B/C, the wall width for D."
        )
    if any(abs(p["skew"]) > 15 for p in present):
        warnings.append(
            "JB-2 note 5 requires pipes over 15 degrees skew, or conflicting openings, to be broken back to the wall. This plan schematic does not detail that treatment."
        )
    return dict(
        type="JB-2",
        wallThicknessInches=wall,
        widthsFeet=[w / 12, v / 12, w / 12, v / 12],
        heightFeet=height,
        minimumHeightFeet=minimum,
        concreteCubicYards=gross - deduction,
        grossConcreteCubicYards=gross,
        openingDeductionCubicYards=deduction,
        steelPounds=steel,
        bars=bars,
        warnings=warnings,
    )
