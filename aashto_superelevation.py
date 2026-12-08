"""AASHTO transition solver; fixed-pivot sections and established alignments.

Lateral offsets increase to the left of alignment. Section heights are relative
to a fixed pivot. Lane slopes retain VeriCivil's outward-from-alignment signs.
"""

from __future__ import annotations
import math

import aashto_criteria as criteria

PROFILE_ID = criteria.PROFILE_ID


class TransitionError(ValueError):
    def __init__(self, message: str, findings: list[dict]):
        super().__init__(message)
        self.findings = findings


def circular_runoff_fraction(percent: float, basis: str, runoff: float, runout: float) -> float:
    """Convert the selected placement length to the fraction of runoff before PC."""
    if basis not in {"runoff", "runoff_runout"}:
        raise ValueError("Circular placement basis must be runoff or runoff_runout.")
    if not math.isfinite(percent) or not 0 <= percent <= 100:
        raise ValueError("Transition on tangent must be 0–100 percent.")
    fraction = percent / 100
    if basis == "runoff":
        return fraction
    return (fraction * (runoff + runout) - runout) / runoff if runoff else 0.0


def circular_layout(runoff, runout, percent, basis, full_super_offset=None):
    """Transition offsets relative to PC (exit placement is mirrored at PT)."""
    p = circular_runoff_fraction(percent, basis, runoff, runout)
    full = (1 - p) * runoff if full_super_offset is None else full_super_offset
    run_start = -p * runoff if full_super_offset is None else full - runoff
    return {"fraction": p, "full": full, "run_start": run_start, "start": run_start - runout}


def circular_pc_bank(layout, runoff, runout, initial_bank, zero_bank, target_bank, bank_sign, coordinated=False):
    """Actual bank at the circular boundary, shared with station-free advice."""
    start, run_start, p = layout["start"], layout["run_start"], layout["fraction"]
    if coordinated:
        if 0 <= start:
            return bank_sign * initial_bank
        if 0 < run_start and runout:
            return bank_sign * (initial_bank - start / runout * (zero_bank - initial_bank))
        if runoff:
            return bank_sign * (zero_bank + min(1, -run_start / runoff) * (target_bank - zero_bank))
        return bank_sign * target_bank
    if p >= 0:
        return abs(zero_bank + p * (bank_sign * abs(target_bank) - zero_bank))
    return bank_sign * (initial_bank - start / runout * (zero_bank - initial_bank))


def circular_bank_limit(speed, radius, rate, pc_bank):
    attained = pc_bank / rate
    return 2.15 / (1 + attained) * speed**2 / (32.2 * radius) if pc_bank > 0 else math.inf


def circular_placement_bank(result, layout, coordinated):
    design = result["circular_design"]
    return circular_pc_bank(layout, result["Lr"], result["Lt"], design["initial_bank"],
                            design["zero_bank"], design["target_bank"], design["bank_sign"], coordinated)


def circular_length_demand(result, percent, basis, full_super_offset=None):
    """Evaluate circular placement without constructing a stationed curve."""
    if result["no_transition_required"]:
        return 0.0
    layout = circular_layout(result["Lr"], result["Lt"], percent, basis, full_super_offset)
    design = result["circular_design"]
    if result["e"]:
        bank = circular_placement_bank(result, layout, full_super_offset is not None)
        limit = circular_bank_limit(design["speed"], design["radius"], result["e"], bank)
        if bank >= limit:
            message = f"Superelevation at PC/PT ({bank:.5f} ft/ft) fails Equation 3-25 (< {limit:.5f}); reduce tangent runoff proportion or review a spiral transition."
            raise TransitionError(message, [{"code": "PC_BANK_LIMIT", "severity": "block", "message": message}])
        if percent in {0, 100}:
            result["warnings"].append("Review project placement: runoff entirely on tangent or curve; AASHTO §3.3.8.2.3.")
    result["calculation_metadata"]["calculation_sources"].append({
        "component": "Transition placement", "reference": f"Project input: {percent:g}% of {basis}; AASHTO §3.3.8.2.3; Equation 3-25 bank check",
        "mode": "project_input"})
    return max(0.0, -layout["start"])


def _number(values, key, default=None):
    raw = values.get(key, default)
    if raw in (None, ""):
        if default is None:
            raise ValueError(f"{key.replace('_', ' ').capitalize()} is required.")
        raw = default
    value = float(raw)
    if not math.isfinite(value):
        raise ValueError(f"{key} must be finite.")
    return value


def _true(value):
    return value is True or str(value).lower() in {"true", "1", "yes"}


def _station(values, key, label, equations, alignment_range):
    import Super

    raw = str(values.get(key) or "").strip()
    if not raw:
        alternative = " Use Required spiral lengths to check lengths without TS/ST." if key in {"ts", "st"} else ""
        raise ValueError(f"{label} station is required for transition locations.{alternative}")
    try:
        station = Super.parse_station_reference(raw, equations, alignment_range)
    except ValueError as exc:
        if "could not convert" in str(exc):
            raise ValueError(f"Enter a valid {label} station, such as 10+00 or 1000.") from exc
        raise ValueError(f"{label} station: {exc}") from exc
    if not math.isfinite(station):
        raise ValueError(f"{label} station must be finite.")
    return station


def calculate(values: dict, station_equations=None, alignment_range=None, *, lengths_only=False, compound_sides=(), _case_ii=False, _full_super_anchors=None) -> dict:
    if values.get("roadway") == "divided_case_ii":
        from aashto_divided import calculate as calculate_divided
        return calculate_divided(values, station_equations, alignment_range, lengths_only=lengths_only)
    import Super
    from app_info import CALCULATION_ENGINE_VERSION
    from criteria_info import criteria_metadata

    station_equations = Super.strict_station_equations(station_equations)
    if alignment_range is not None:
        alignment_range = tuple(float(s) for s in alignment_range)
        if (
            len(alignment_range) != 2
            or not all(math.isfinite(s) for s in alignment_range)
            or alignment_range[1] <= alignment_range[0]
        ):
            raise ValueError(
                "Alignment range requires finite, increasing internal stations."
            )
    direction = values.get("curve_direction", "left")
    if direction not in {"left", "right"}:
        raise ValueError("Curve direction must be left or right.")
    maximum = _number(values, "max_superelevation", 8)
    if maximum not in criteria.MAX_RATES:
        raise ValueError("Maximum superelevation must be 4, 6, 8, 10, or 12 percent.")
    speed, radius = _number(values, "speed"), _number(values, "radius")
    if radius <= 0:
        raise ValueError("Radius must be positive.")
    gradient = criteria.relative_gradient(speed)
    area = values.get("area", "rural")
    if area not in {"rural", "urban_freeway", "urban_high_speed"}:
        raise ValueError(
            "AASHTO low-speed urban Method 2 / Table 3-13 is outside this profile's verified scope. Select rural/high-speed Method 5 only where applicable."
        )
    if maximum == 4 and area == "rural":
        raise ValueError(
            "Table 3-8 limits 4% maximum to urban areas; select an applicable urban freeway/high-speed context."
        )
    if maximum == 4 and speed > 60:
        raise ValueError(
            "Table 3-8 publishes 4% maximum only through 60 mph; this selection is unsupported."
        )
    if area == "urban_high_speed" and speed <= 45:
        raise ValueError(
            "Low-speed urban streets require separate Method 2 applicability review; unsupported."
        )
    if any(values.get(key) not in (None, "") for key in ("friction", "rel_grad")):
        raise ValueError(
            "Friction and relative-gradient overrides are not supported by this AASHTO profile."
        )
    if values.get("linear_unit") not in (
        None,
        "",
        "foot",
        "Foot",
        "USSurveyFoot",
        "internationalFoot",
    ):
        raise ValueError(
            "AASHTO calculations require foot-based stationing; metric geometry is unsupported by this US-unit profile."
        )
    if values.get("geometry_provenance", {}).get(
        "source"
    ) == "LandXML" and not values.get("linear_unit"):
        raise ValueError(
            "LandXML must explicitly declare a supported foot unit before AASHTO calculations."
        )
    if values.get("alignment_type", "circular") not in {"circular", "spiral"}:
        raise ValueError(
            "Only circular and established spiral–circular–spiral alignments are supported."
        )
    roadway = values.get("roadway", "two_way")
    section = values.get("initial_section", "crowned")
    pivot = values.get("rotation_axis", "centerline")
    if pivot == "":
        raise ValueError("Select the rotation axis: left or right pavement edge for a ramp.")
    if (
        roadway not in {"two_way", "one_way"}
        or section not in {"crowned", "single_slope"}
        or pivot not in {"centerline", "left_edge", "right_edge"}
    ):
        raise ValueError("Unsupported roadway, cross section, or rotation axis.")
    widths = values.get("lane_widths", "12,12")
    if widths in (None, ""):
        raise ValueError("Enter a lane width greater than zero, in feet.")
    if isinstance(widths, str) and any(not w.strip() for w in widths.split(",")):
        raise ValueError("Enter a width greater than zero for every lane, in feet.")
    widths = [
        float(w) for w in (widths.split(",") if isinstance(widths, str) else widths)
    ]
    if (
        not widths
        or len(widths) > 7
        or any(not math.isfinite(w) or w <= 0 for w in widths)
    ):
        raise ValueError("Supply 1–7 finite positive lane widths, in feet.")
    if max(widths) - min(widths) > 1e-9:
        raise ValueError(
            "Unequal lane widths require independently verified lane-adjustment criteria; unsupported in this profile."
        )
    if roadway == "two_way" and len(widths) < 2:
        raise ValueError("Two-way carriageways require at least two lanes.")
    width = sum(widths)
    crown = _number(values, "crown_from_left", width / 2)
    normal = _number(values, "normal_crown", 0.02)
    left_nc = _number(values, "left_normal_slope", normal)
    right_nc = _number(values, "right_normal_slope", normal)
    if not 0.015 <= left_nc <= 0.02 or not 0.015 <= right_nc <= 0.02:
        raise ValueError("Verified normal crown scope is 1.5–2.0 percent on each side.")
    if section == "crowned" and (
        abs(crown - width / 2) > 1e-9 or abs(left_nc - right_nc) > 1e-9
    ):
        raise ValueError(
            "Asymmetric crowns require a verified transition sequence; unsupported."
        )
    if section == "crowned":
        normal = left_nc
    boundaries = [-width / 2]
    for lane_width in reversed(widths):
        boundaries.append(boundaries[-1] + lane_width)
    if section == "crowned" and not any(abs(x) < 1e-9 for x in boundaries):
        raise ValueError("A crowned section must place the crown on a lane boundary.")
    if section == "single_slope" and values.get("initial_slope") in ("", "-"):
        raise ValueError("Enter an initial slope magnitude from 1.5% to 2.0% and select its drainage direction.")
    initial = _number(values, "initial_slope", -0.02)
    if section == "single_slope" and (
        roadway != "one_way" or not 0.015 <= abs(initial) <= 0.02
    ):
        raise ValueError(
            "Single-slope scope is a one-way carriageway with signed 1.5–2.0 percent initial cross slope (positive rises to the left)."
        )
    if section == "single_slope":
        # §§3.3.5.1 and 10.9.6.2.14: RC uses the actual tangent cross slope.
        normal = abs(initial)
    pack = values.get("aashto_tables")
    manual = values.get("e_manual") not in (None, "")
    # Preserve explicit manual requests; only automatic rates default to embedded data.
    if not pack and not manual:
        pack = criteria.built_in_tables()
    if manual:
        e = _number(values, "e_manual")
        if not 0.02 <= e <= maximum / 100:
            raise ValueError("Manual e must be between 2% and the selected maximum.")
        crown_state = "full"
        rate_source = {
            "reference": "Engineer-entered rate; automatic table applicability not established",
            "mode": "user_override",
        }
        if pack:
            criteria.check_radius(pack, int(maximum), speed, radius)
    else:
        e, crown_state, rate_source = criteria.rate(
            pack, int(maximum), speed, radius, normal
        )
    bank_sign = -1 if direction == "left" else 1
    initial_bank = initial if section == "single_slope" else -bank_sign * normal
    target_bank = initial_bank if crown_state == "normal" else bank_sign * e
    section_unchanged = section == "single_slope" and math.isclose(initial_bank, target_bank, abs_tol=1e-12)
    no_transition = crown_state == "normal" or section_unchanged
    section_transition = None
    if section == "single_slope":
        target_drainage = "left" if target_bank < 0 else "right"
        section_transition = {
            "initial_signed_slope": initial_bank,
            "target_signed_slope": target_bank,
            "curve_relative_slope": target_bank * bank_sign,
            "initial_drainage_direction": "left" if initial_bank < 0 else "right",
            "target_drainage_direction": target_drainage,
            "no_transition_required": no_transition,
            "basis": "AASHTO §3.3.8.8.2; Figure 3-8" if _case_ii else "AASHTO §§3.3.5.1 and 10.9.6.2.14",
            "note": (
                "Initial single slope is retained; no superelevation runoff or runout is required. This does not establish a zero minimum for horizontal spiral design."
                if no_transition else
                "Uniform section rotates from the entered initial slope to the curve bank."
            ),
        }
        section_transition = Super.section_transition_presentation(section_transition)
    pivot_x = {"centerline": 0.0, "left_edge": width / 2, "right_edge": -width / 2}[
        pivot
    ]
    farthest = max(abs(x - pivot_x) for x in boundaries)
    n = farthest / widths[0]
    # §10.9.6.2.14(3) also applies Table 3-15 to wider rotated ramp widths.
    bw = (1.0 if roadway == "one_way" and not _case_ii and n < 1
          else criteria.lane_factor(n, case_ii=_case_ii, ramp=roadway == "one_way" and not _case_ii))
    allowed_gradient = gradient / bw

    def profile_height(x, bank):
        if section == "single_slope":
            return bank * x
        outside_x = width / 2 if direction == "right" else -width / 2
        outside = (x * outside_x) > 0
        if outside:
            return bank * x
        # Figure 3-8: inside plane retains normal slope until adverse crown
        # removal reaches the reverse-crown section, then both planes rotate.
        return (
            -normal * abs(x)
            if abs(bank) <= normal or bank * bank_sign < 0
            else bank * x
        )

    if section == "single_slope" and (no_transition or initial * bank_sign > 0):
        runout_change = 0.0
        zero_bank = initial
    else:
        runout_change = abs(initial_bank)
        zero_bank = 0.0

    def heights(bank):
        ref = profile_height(pivot_x, bank)
        return [profile_height(x, bank) - ref for x in boundaries]

    zero_heights, full_heights = heights(zero_bank), heights(target_bank)
    nc_heights = heights(initial_bank)
    runoff_rise = max(abs(b - a) for a, b in zip(zero_heights, full_heights))
    if section == "crowned" and e > normal:
        reverse_heights = heights(bank_sign * normal)
        runoff_rise = max(
            max(abs(b - a) * e / normal for a, b in zip(zero_heights, reverse_heights)),
            max(
                abs(b - a) * e / (e - normal)
                for a, b in zip(reverse_heights, full_heights)
            ),
        )
    runout_rise = max(abs(b - a) for a, b in zip(nc_heights, zero_heights))
    Lr = runoff_rise / allowed_gradient if e else 0.0
    Lt = runout_rise / allowed_gradient if e else 0.0
    if no_transition:
        Lr = Lt = 0.0
    sources = [
        {"component": "Superelevation rate", **rate_source},
        {
            "component": "Runoff length",
            "reference": "AASHTO Equation 3-23; §3.3.8.2.1; Figure 3-8; actual fixed-pivot edge rise",
            "mode": "calculated",
        },
        {
            "component": "Tangent runout",
            "reference": "AASHTO Equation 3-24 / adverse edge rise at runoff relative gradient",
            "mode": "calculated",
        },
        {
            "component": "Lane adjustment",
            "reference": (
                ("Case II §3.3.8.8.2; Table 3-15 unrounded footnote"
                 + ("; formula-derived beyond printed 3.5-lane range" if n > 3.5 else ""))
                if _case_ii else "Table 3-15 unrounded footnote"
                if roadway == "two_way"
                else "AASHTO §10.9.6.2.14(3); Table 3-15 unrounded footnote"
                if n >= 1 else "Retained legacy centerline pivot: less than one lane rotated; unadjusted gradient"
            ),
            "mode": "formula_derived" if n > 3.5 and (_case_ii or roadway == "one_way") else "calculated",
            "value": bw,
        },
    ]
    sources.append(
        {
            "component": "Relative gradient",
            "reference": "AASHTO §3.3.8.2.1; inverse relative slope",
            "mode": "interpolation" if speed in (25, 35, 45) else "published_criterion",
            "value": gradient,
        }
    )
    if section_transition:
        sources.append({"component": "Single-slope section", "reference": section_transition["basis"], "mode": "calculated", **section_transition})
    if no_transition:
        retained = "initial single slope" if section == "single_slope" else "normal crown"
        sources[1].update(
            mode="not_applicable", reference=f"§3.3.5.1 {retained} retained; no runoff"
        )
        sources[2].update(
            mode="not_applicable", reference=f"§3.3.5.1 {retained} retained; no runout"
        )
    elif runout_rise == 0:
        sources[2].update(
            mode="not_applicable",
            reference="Uniform favorable initial slope; no adverse slope removal / tangent runout",
        )
    published = None
    if (
        pack
        and roadway == "two_way"
        and section == "crowned"
        and pivot == "centerline"
        and widths[0] == 12
        and n in {1, 2}
        and crown_state != "normal"
    ):
        published = next(
            (
                row[1 + (int(speed) - 15) // 5 * 2 + (0 if n == 1 else 1)]
                for row in pack.get("runoff", [])
                if abs(row[0] / 100 - e) < 1e-10
            ),
            None,
        )
        if published is not None:
            Lr = float(published)
            Lt = Lr * normal / e
            sources[1] = {
                "component": "Runoff length",
                "reference": "AASHTO Table 3-16a; October 2019 errata",
                "mode": "published_table_lookup",
            }
    for key, name in [("Lr_manual", "runoff_length"), ("Lt_manual", "tangent_runout")]:
        if values.get(key) not in (None, ""):
            value = _number(values, key)
            if section_unchanged and value != 0:
                raise ValueError("The initial single slope is retained. Clear transition-length overrides or enter zero; no runoff or runout is required.")
            if value < 0 or (key == "Lr_manual" and value <= 0 and not section_unchanged):
                raise ValueError(
                    "Manual transition lengths must be positive (runout may be zero)."
                )
            if key == "Lr_manual":
                Lr = value
            else:
                Lt = value
            sources.append(
                {
                    "component": name,
                    "reference": "Engineer-entered length",
                    "mode": "user_override",
                }
            )
    # Published whole-foot rounding can reduce a length by < 1 ft; retain and
    # disclose it. Manual lengths cannot use that rounding allowance.
    if not no_transition and e and (
        Lr + (1 if published is not None and not values.get("Lr_manual") else 0)
        < runoff_rise / allowed_gradient - 1e-8
        or Lt + (1 if published is not None and not values.get("Lt_manual") else 0)
        < runout_rise / allowed_gradient - 1e-8
    ):
        message = "Transition length violates the applicable adjusted relative-gradient criterion."
        raise TransitionError(
            message,
            [
                {
                    "code": "GRADIENT_LIMIT",
                    "severity": "block",
                    "message": message,
                    "details": {
                        "actual_runoff_ft": Lr,
                        "required_runoff_ft": runoff_rise / allowed_gradient,
                        "actual_runout_ft": Lt,
                        "required_runout_ft": runout_rise / allowed_gradient,
                    },
                }
            ],
        )
    if lengths_only:
        if not _case_ii and values.get("geometry_provenance", {}).get("source") == "LandXML":
            raise ValueError("Required spiral lengths is a manual-input check; use the imported alignment's established stations.")
        return {
            "result_type": "spiral_length_check",
            "e": e, "e_source": rate_source["reference"], "e_note": rate_source.get("selection", ""),
            "Lr": Lr, "Lt": Lt, "crown_state": crown_state,
            "circular_design": {"speed": speed, "radius": radius, "initial_bank": initial_bank,
                                "zero_bank": zero_bank, "target_bank": target_bank, "bank_sign": bank_sign},
            "no_transition_required": no_transition, "section_transition": section_transition,
            "minimum_spiral_on_tangent_ft": Lr,
            "minimum_spiral_in_spiral_ft": Lr + Lt,
            "section_definition": {"roadway": roadway, "initial_section": section, "rotation_axis": pivot, "lane_widths_ft": widths},
            "calculation_metadata": {
                "engine_version": CALCULATION_ENGINE_VERSION,
                "criteria": criteria_metadata(criteria.PROFILE_ID),
                "calculation_sources": sources,
                "criteria_workbook": {"storage": pack.get("storage", "user_workbook"), "table_digest": pack.get("table_digest"), "runoff_digest": criteria.RUNOFF_DIGEST, "file_sha256": pack.get("file_sha256"), "source_version": "2018 / October 2019 errata"} if pack else {},
                "manual_overrides": {"superelevation_rate": manual, "runoff_length": values.get("Lr_manual") not in (None, ""), "tangent_runout": values.get("Lt_manual") not in (None, "")},
            },
            "warnings": (["Manual rate: published radius/rate applicability must be independently verified."] if manual else []),
            "scope_note": "Minimum lengths for the superelevation transition only. Existing PC/PT remain reference stations; TS/SC/CS/ST locations and new horizontal geometry are not constructed.",
        }
    spiral = values.get("alignment_type", "circular") == "spiral"
    pc = _station(values, "pc", "SC" if spiral else "PC", station_equations, alignment_range)
    pt = _station(values, "pt", "CS" if spiral else "PT", station_equations, alignment_range)
    if not math.isfinite(pc) or not math.isfinite(pt) or pt <= pc:
        raise ValueError("PT/CS must follow PC/SC.")
    findings = []

    def finding(code, severity, message, start=None, end=None, **details):
        details["affected_lanes"] = [f"Lane {i}" for i in range(1, len(widths) + 1)]
        findings.append(
            {
                "code": code,
                "severity": severity,
                "message": message,
                "station_start_ft": start,
                "station_end_ft": end,
                "details": details,
            }
        )

    holds = []
    if spiral:
        ts = _station(values, "ts", "TS", station_equations, alignment_range)
        st = _station(values, "st", "ST", station_equations, alignment_range)
        if not math.isfinite(ts) or not math.isfinite(st) or not ts < pc < pt < st:
            raise ValueError("Spiral stations must satisfy TS < SC < CS < ST.")
        placement = values.get("runout_placement", "on_tangent")
        if placement not in {"on_tangent", "in_spiral"}:
            raise ValueError("Runout placement must be on_tangent or in_spiral.")
        required = Lr + (Lt if placement == "in_spiral" else 0)
        for end_name, length, a, b in [
            ("entry", pc - ts, ts, pc),
            ("exit", st - pt, pt, st),
        ]:
            if length < required - 1e-7:
                finding(
                    "INSUFFICIENT_SPIRAL",
                    "block",
                    f"{end_name.title()} spiral: {length:.3f} ft available; {required:.3f} ft required; deficiency {required-length:.3f} ft.",
                    a,
                    b,
                    actual_ft=length,
                    required_ft=required,
                    side=end_name,
                )
            elif not no_transition and length > required + 1e-7:
                finding(
                    "EXCESS_SPIRAL",
                    "review",
                    f"{end_name.title()} spiral is {length-required:.3f} ft longer than required for superelevation; not a maximum spiral length violation.",
                    a,
                    b,
                    actual_ft=length,
                    required_ft=required,
                )
        run_start, run_end = pc - Lr, pt + Lr
        if placement == "on_tangent":
            start, zero_start, zero_end, end = ts - Lt, ts, st, st + Lt
            for side, a, b in [("entry", ts, run_start), ("exit", run_end, st)]:
                if not no_transition and b > a + 1e-7:
                    if zero_bank:
                        holds.append(
                            {
                                "start_ft": a,
                                "end_ft": b,
                                "length_ft": b - a,
                                "section": "initial",
                            }
                        )
                        continue
                    recommendation = (
                        "Consider moving tangent runout within the spiral, subject to governing agency requirements."
                        if (pc - ts if side == "entry" else st - pt) >= Lr + Lt
                        else f"In-spiral placement needs {Lr+Lt:.3f} ft; the existing spiral is insufficient."
                    )
                    message = f"Drainage review recommended: {side} zero-crown hold of {b-a:.3f} ft from {Super.station_input_label(a,station_equations,alignment_range)} to {Super.station_input_label(b,station_equations,alignment_range)}. {recommendation}"
                    holds.append(
                        {
                            "start_ft": a,
                            "end_ft": b,
                            "length_ft": b - a,
                            "section": "zero_crown",
                            "recommendation": recommendation,
                        }
                    )
                    finding(
                        "ZERO_CROWN_HOLD",
                        "review",
                        message,
                        a,
                        b,
                        length_ft=b - a,
                        recommendation=recommendation,
                    )
            if any(h["section"] == "zero_crown" for h in holds) and not _true(
                values.get("acknowledge_spiral_override")
            ):
                finding(
                    "PLACEMENT_ACKNOWLEDGEMENT_REQUIRED",
                    "block",
                    "Longer spiral with zero-crown hold requires explicit project-specific placement acknowledgement; not verified AASHTO standard placement.",
                    ts,
                    st,
                )
        else:
            start, zero_start, zero_end, end = (
                pc - Lr - Lt,
                run_start,
                run_end,
                pt + Lr + Lt,
            )
            holds = [
                {
                    "start_ft": ts,
                    "end_ft": start,
                    "length_ft": max(0, start - ts),
                    "section": "initial",
                },
                {
                    "start_ft": end,
                    "end_ft": st,
                    "length_ft": max(0, st - end),
                    "section": "initial",
                },
            ]
        anchors = {"TS": ts, "SC": pc, "CS": pt, "ST": st}
        standard = (
            placement == "on_tangent"
            and abs(pc - ts - Lr) < 1e-7
            and abs(st - pt - Lr) < 1e-7
        )
        sources.append(
            {
                "component": "Transition placement",
                "reference": (
                    "§3.3.8.4.6 equal runoff/spiral arrangement"
                    if standard
                    else "§3.3.8.4.6; project minimum-length SC/CS anchoring; in-spiral runout is a project placement choice"
                ),
                "mode": "published_method" if standard else "project_override",
            }
        )
    else:
        placement_basis = values.get("circular_placement_basis", "runoff")
        placement_percent = 0.0 if section_unchanged else _number(values, "runoff_tangent_percent")
        p = circular_runoff_fraction(placement_percent, placement_basis, Lr, Lt)
        if placement_percent in {0, 100} and e and not no_transition:
            finding(
                "EXTREME_RUNOFF_PLACEMENT",
                "review",
                "§3.3.8.2.3 recommends avoiding runoff entirely on tangent or curve; review this project placement.",
                pc,
                pt,
            )
        layout = circular_layout(Lr, Lt, placement_percent, placement_basis)
        pc_full, pt_full = pc + layout["full"], pt - layout["full"]
        if _full_super_anchors is not None and not no_transition:
            if not _case_ii:
                raise ValueError("Common full-super anchors require a paired Case II calculation.")
            pc_full, pt_full = _full_super_anchors
            if not all(math.isfinite(s) for s in (pc_full, pt_full)):
                raise ValueError("Common full-super anchors must be finite.")
            layout = circular_layout(Lr, Lt, placement_percent, placement_basis, pc_full - pc)
        run_start, run_end = pc + layout["run_start"], pt - layout["run_start"]
        if _full_super_anchors is not None and not no_transition:
            run_end = pt_full + Lr
        start, zero_start, zero_end, end = run_start - Lt, run_start, run_end, run_end + Lt
        anchors = {"PC": pc, "PT": pt}
        sources.append(
            {
                "component": "Transition placement",
                "reference": "Project-coordinated Case II full-super anchors; §3.3.8.2.3 bank check retained" if _full_super_anchors is not None else "§3.3.8.2.3; explicit project runoff percentage" if placement_basis == "runoff" else "Project placement: percentage of total runoff + runout length around PC/PT; §3.3.8.2.3 bank check retained",
                "mode": "project_input",
                "placement_basis": placement_basis,
                "percent_on_tangent": placement_percent,
            }
        )
        if e and not no_transition:
            actual_layout = {**layout, "start": start - pc, "run_start": run_start - pc}
            pc_bank = circular_pc_bank(actual_layout, Lr, Lt, initial_bank, zero_bank, target_bank, bank_sign,
                                       _full_super_anchors is not None)
            limit = circular_bank_limit(speed, radius, e, pc_bank)
            if pc_bank >= limit and len(compound_sides) < 2:
                finding(
                    "PC_BANK_LIMIT",
                    "block",
                    f"Superelevation at PC/PT ({pc_bank:.5f} ft/ft) fails Equation 3-25 (< {limit:.5f}); reduce tangent runoff proportion or review a spiral transition.",
                    pc,
                    pt,
                )
            sources.append(
                {
                    "component": "PC/PT bank check",
                    "reference": "AASHTO Equation 3-25 (US customary); actual attained bank / design rate",
                    "mode": "calculated",
                }
            )
    full_start, full_end = (pc, pt) if spiral else (pc_full, pt_full)
    if full_start > full_end + 1e-7 and not compound_sides:
        finding(
            "TRANSITION_OVERLAP",
            "block",
            "Entering/exiting runoffs overlap on the circular arc.",
            full_end,
            full_start,
        )
    if alignment_range and (
        ("entry" not in compound_sides and start < alignment_range[0] - 1e-7)
        or ("exit" not in compound_sides and end > alignment_range[1] + 1e-7)
    ):
        finding(
            "INSUFFICIENT_TANGENT",
            "block",
            "Transition extends beyond the established alignment; available tangent/runout space is insufficient.",
            start,
            end,
        )
    geometry = values.get("geometry_provenance", {})
    tangent_demand = (
        Lt if spiral and placement == "on_tangent" else 0 if spiral else max(0, pc - start)
    )
    if e and not no_transition:
        for side, a, b in (
            ("entry", start, anchors.get("TS", pc)),
            ("exit", anchors.get("ST", pt), end),
        ):
            available = geometry.get(f"available_{side}_tangent_ft")
            if available is not None and (
                not math.isfinite(float(available)) or float(available) < 0
            ):
                raise ValueError(
                    "Available tangent length must be finite and nonnegative."
                )
            if side not in compound_sides and available is not None and tangent_demand > float(available) + 1e-7:
                finding(
                    "INSUFFICIENT_TANGENT",
                    "block",
                    f"{side.title()} tangent: {float(available):.3f} ft available; {tangent_demand:.3f} ft required for selected runout/runoff placement.",
                    a,
                    b,
                    side=side,
                    actual_ft=float(available),
                    required_ft=tangent_demand,
                )
    if any(f["severity"] == "block" for f in findings):
        raise TransitionError(
            "; ".join(f["message"] for f in findings if f["severity"] == "block"),
            findings,
        )
    entry_knots = [
        (start, initial_bank),
        (zero_start, zero_bank),
        (run_start, zero_bank),
        (full_start, target_bank),
    ]
    # Reverse crown is a real section breakpoint, not an extra length.
    if section == "crowned" and e > normal:
        entry_knots.append((run_start + Lr * normal / e, bank_sign * normal))
    exit_knots = [
        (full_end, target_bank),
        (run_end, zero_bank),
        (zero_end, zero_bank),
        (end, initial_bank),
    ]
    if section == "crowned" and e > normal:
        exit_knots.append((run_end - Lr * normal / e, bank_sign * normal))
    knots = sorted(set(entry_knots + exit_knots))
    if no_transition:
        knots = [(anchors.get("TS", pc), initial_bank), (anchors.get("ST", pt), initial_bank)]
        Lr = Lt = 0.0
        start, zero_start, run_start, full_start = pc, pc, pc, pc
        full_end, run_end, zero_end, end = pt, pt, pt, pt
        holds = []
        sources[-1] = {"component": "Transition placement", "reference": "Initial section retained; no transition placement required", "mode": "not_applicable"}

    def bank_at(station):
        if station <= knots[0][0]:
            return knots[0][1]
        for (a, va), (b, vb) in zip(knots, knots[1:]):
            if a <= station <= b:
                return vb if a == b else va + (vb - va) * (station - a) / (b - a)
        return knots[-1][1]

    stations = sorted(set([s for s, _ in knots] + list(anchors.values())))
    lane_events = []
    for index, (a, b) in enumerate(zip(boundaries, boundaries[1:]), 1):
        side = "left" if (a + b) / 2 > 0 else "right"
        sign = 1 if side == "left" else -1
        events = []
        for station in stations:
            bank = bank_at(station)
            edge = heights(bank)
            slope = (edge[index] - edge[index - 1]) / (b - a) * 100 * sign
            label = next(
                (name for name, s in anchors.items() if abs(s - station) < 1e-7), ""
            )
            if not label:
                if station in {start, end}:
                    label = (
                        "Normal section" if section == "crowned" else "Initial section"
                    )
                elif abs(bank) < 1e-9:
                    label = (
                        "Outside lane level"
                        if section == "crowned"
                        else "Level section"
                    )
                elif section == "crowned" and abs(bank - bank_sign * normal) < 1e-9:
                    label = "Reverse crown"
                elif station in {full_start, full_end}:
                    label = "Full super"
                else:
                    label = "Section transition"
            event_type = (
                "Full super"
                if abs(station - full_start) < 1e-7
                else (
                    "End full super"
                    if abs(station - full_end) < 1e-7
                    else (
                        ("Normal crown" if section == "crowned" else "Initial section")
                        if station in {start, end}
                        else "Section transition"
                    )
                )
            )
            if no_transition:
                event_type = "Initial section"
            events.append(
                {
                    "label": label,
                    "station_ft": station,
                    "slope_pct": slope,
                    "event_type": event_type,
                    "note": f"AASHTO fixed {pivot} pivot; lane {index}; elevations relative to pivot",
                    "right_elevation_ft": edge[index - 1],
                    "left_elevation_ft": edge[index],
                }
            )
        lane_events.append(
            {
                "lane_name": f"Lane {index}",
                "side": side,
                "left_offset_ft": b,
                "right_offset_ft": a,
                "width_ft": b - a,
                "left_distance_from_pivot_ft": b - pivot_x,
                "right_distance_from_pivot_ft": a - pivot_x,
                "events": events,
            }
        )
    side_events = {
        side: next((lane["events"] for lane in lane_events if lane["side"] == side), [])
        for side in ("left", "right")
    }
    warnings = [f["message"] for f in findings]
    if spiral and not no_transition:
        basis = (
            "runoff only; tangent runout is on the tangent"
            if placement == "on_tangent"
            else "runoff + tangent runout, both within the spiral"
        )
        warnings.insert(0, f"Minimum required spiral length: {required:.3f} ft ({basis}).")
    if manual:
        warnings.append(
            "Manual rate: published radius/rate applicability must be independently verified."
        )
    if not geometry:
        warnings.append(
            "Manual station-only geometry: verify actual tangent availability and curve stations independently. Coordinate overlays require matching LandXML geometry."
        )
    result = {
        "inputs": {
            **values,
            "criteria_profile": criteria.PROFILE_ID,
            "speed_mph": speed,
            "radius_ft": radius,
            "lane_width_ft": widths[0],
            "lanes_rotated": len(widths),
            "area_type": area,
            "facility": pivot,
            "normal_crown": normal,
            "roadway": roadway,
            "initial_section": section,
            "rotation_axis": pivot,
            "lane_widths": ",".join(str(w) for w in widths),
            "crown_from_left": crown,
            "left_normal_slope": left_nc,
            "right_normal_slope": right_nc,
            "initial_slope": initial,
            "alignment_type": "spiral" if spiral else "circular",
            "circular_placement_basis": values.get("circular_placement_basis", "runoff"),
            "runout_placement": (
                placement if spiral else values.get("runout_placement") or "on_tangent"
            ),
        },
        "calculation_metadata": {
            "engine_version": CALCULATION_ENGINE_VERSION,
            "criteria": criteria_metadata(criteria.PROFILE_ID),
            "manual_overrides": {
                "superelevation_rate": manual,
                "runoff_length": values.get("Lr_manual") not in (None, ""),
                "tangent_runout": values.get("Lt_manual") not in (None, ""),
                "placement": bool(e) and not no_transition and spiral and not standard,
            },
            "calculation_sources": sources,
            "criteria_workbook": (
                {
                    "file_sha256": pack.get(
                        "file_sha256", "Original file hash unavailable"
                    ),
                    "source_version": "2018 / October 2019 errata",
                    "storage": pack.get("storage", "user_workbook"),
                    "table_digest": pack.get("table_digest"),
                    "runoff_digest": criteria.RUNOFF_DIGEST,
                    "distribution_status": pack.get("distribution_status", "Local user material; redistribution rights not established"),
                }
                if pack
                else {}
            ),
        },
        "e": e,
        "e_max": maximum / 100,
        "e_source": rate_source["reference"],
        "e_note": rate_source.get("selection", ""),
        "Lr": Lr,
        "Lt": Lt,
        "bw": bw,
        "n1": n,
        "lanes_used": len(widths),
        "relative_gradient": gradient,
        "friction": None,
        "facility": pivot,
        "area_type": area,
        "crown_state": crown_state,
        "normal_crown_only": crown_state == "normal",
        "no_transition_required": no_transition,
        "section_transition": section_transition,
        "transition_method": "aashto_fixed_pivot",
        "pc_ft": pc,
        "pt_ft": pt,
        "pnc_ft": start,
        "reverse_crown_ft": run_start,
        "zero_crown_ft": zero_start,
        "full_super_ft": full_start,
        "full_super_out_ft": full_end,
        "reverse_crown_out_ft": run_end,
        "zero_crown_out_ft": zero_end,
        "pnc_out_ft": end,
        "lane_events": side_events,
        "section_lanes": lane_events,
        "pivot_offset_ft": pivot_x,
        "pivot_relationship": (
            "centerline"
            if pivot == "centerline"
            else "inside" if pivot.startswith(direction) else "outside"
        ),
        "section_definition": {
            "roadway": roadway,
            "initial_section": section,
            "lane_widths_ft": widths,
            "crown_from_left_ft": crown if section == "crowned" else None,
            "normal_slope": normal if section == "crowned" else None,
            "initial_signed_slope": initial if section == "single_slope" else None,
            "rotation_axis": pivot,
            "pivot_offset_ft": pivot_x,
        },
        "hold_intervals": holds,
        "alignment_anchors": anchors,
        "qa_findings": findings,
        "spiral_lengths": (
            {
                "entry_actual_ft": pc - ts,
                "exit_actual_ft": st - pt,
                "required_ft": required,
                "placement": placement,
            }
            if spiral
            else None
        ),
        "units": {
            "calculation": "US customary, foot-based inputs",
            "geometry": values.get("linear_unit")
            or "manual feet; exact foot definition not declared",
            "conversion": "No coordinate or station-unit conversion",
        },
        "warnings": warnings,
        "station_equations": station_equations or [],
        "alignment_station_range": list(alignment_range) if alignment_range else None,
        "segments": {"runoff": Lr, "runout": Lt, "total_transition": Lr + Lt},
        "runoff_note": (
            "Initial section retained; no runoff is required"
            if no_transition else
            "Published Table 3-16a"
            if published is not None
            else "Calculated fixed-pivot edge rise / adjusted relative gradient; no display rounding applied."
        ),
    }
    from criteria_info import criteria_for_result

    result["calculation_metadata"]["criteria"] = criteria_for_result(result)
    return result


def validate_export_curves(curves: list[dict]) -> None:
    """Recheck saved engineering results and overlaps before affected exports."""
    import copy
    import super_batch
    from aashto_divided import is_case_ii, validate_curves
    validate_curves(curves)
    curves = [curve for curve in curves if not is_case_ii(curve.get("results", {}))]
    pairs = super_batch.compound_pairs(curves)
    sides = {}
    for i, j in pairs:
        sides.setdefault(i, []).append("exit")
        sides.setdefault(j, []).append("entry")
    expected_curves = copy.deepcopy(curves)
    for index, curve in enumerate(expected_curves):
        result = curve.get("results", {})
        if result.get("transition_method") == "aashto_fixed_pivot":
            curve["results"] = calculate(result.get("inputs", {}), result.get("station_equations"),
                                         result.get("alignment_station_range"), compound_sides=tuple(sides.get(index, [])))
        elif index in sides or result.get("compound_curve_transitions"):
            import Super
            values = result["inputs"]
            arguments = [str(values[key]) if values.get(key) is not None else "" for key in
                         ("pc", "pt", "speed_mph", "radius_ft", "facility", "area_type", "lane_width_ft", "lanes_rotated",
                          "e_manual", "friction_input", "relative_gradient_input", "normal_crown", "Lr_manual", "Lt_manual")]
            curve["results"] = Super.calculate_superelevation(*arguments, result.get("station_equations"),
                result.get("alignment_station_range"), values["criteria_profile"], profile_options=values,
                compound_sides=tuple(sides.get(index, [])))
    if pairs or any(c.get("results", {}).get("compound_curve_transitions") for c in curves):
        reverse_pairs = sorted({tuple(check["paired_curve_indexes"]) for curve in curves
                                for check in curve.get("results", {}).get("reverse_curve_coordination", {}).get("checks", [])})
        expected_curves = super_batch.coordinate_reverse_curve_transitions(expected_curves, pairs=reverse_pairs)
        for actual, expected in zip(curves, expected_curves):
            if actual.get("results", {}).get("compound_curve_transitions") or expected.get("results", {}).get("compound_curve_transitions"):
                for key in ("e", "Lr", "Lt", "compound_curve_transitions", "lane_events", "section_lanes", "full_super_ft", "full_super_out_ft", "pnc_ft", "pnc_out_ft"):
                    if actual["results"].get(key) != expected["results"].get(key):
                        raise ValueError("Saved compound results differ from the current curve set/engine; recalculate all adjoining curves before exporting.")
    intervals = []
    for index, curve in enumerate(curves):
        result = curve.get("results", {})
        if result.get("result_type") == "spiral_length_check":
            raise ValueError("A spiral length check has no established transition stations and cannot be exported as a calculated curve.")
        is_aashto = result.get("transition_method") == "aashto_fixed_pivot"
        if is_aashto:
            expected = expected_curves[index]["results"]
            for key in (
                "e",
                "Lr",
                "Lt",
                "pivot_offset_ft",
                "section_lanes",
                "alignment_anchors",
                "no_transition_required",
            ):
                actual = result.get(key, bool(result.get("normal_crown_only"))) if key == "no_transition_required" else result.get(key)
                if actual != expected.get(key):
                    raise ValueError(
                        "Saved AASHTO results differ from the current inputs/engine; recalculate before exporting."
                    )
        if (
            not result.get("no_transition_required", result.get("normal_crown_only"))
            and result.get("pnc_ft") is not None
            and result.get("pnc_out_ft") is not None
        ):
            intervals.append(
                (float(result["pnc_ft"]), float(result["pnc_out_ft"]), is_aashto, index)
            )
    intervals.sort()
    for a, b in zip(intervals, intervals[1:]):
        if (a[2] or b[2]) and a[1] > b[0] + 1e-7 and (a[3], b[3]) not in pairs:
            raise ValueError(
                "AASHTO export blocked: adjacent transition intervals overlap; resolve Corridor QA findings."
            )


def override_circular_placement(result: dict, percent: float, *, basis: str = "runoff", compound_sides=()) -> dict:
    """Only station placement changes; existing DOT rate and lane model survive."""
    percent = float(percent)
    if result.get("normal_crown_only"):
        raise ValueError("Normal-crown-only curves do not have runoff placement.")
    L = result["Lr"]
    Lt = result["Lt"]
    p = circular_runoff_fraction(percent, basis, L, Lt)
    pc = result["pc_ft"]
    pt = result.get("pt_ft")
    result.update(
        reverse_crown_ft=pc - p * L,
        zero_crown_ft=pc - p * L,
        pnc_ft=pc - p * L - Lt,
        full_super_ft=pc + (1 - p) * L,
    )
    if pt is not None:
        result.update(
            reverse_crown_out_ft=pt + p * L,
            zero_crown_out_ft=pt + p * L,
            pnc_out_ft=pt + p * L + Lt,
            full_super_out_ft=pt - (1 - p) * L,
        )
        if result["full_super_ft"] > result["full_super_out_ft"] and not compound_sides:
            raise ValueError("Circular transition placement overlaps on the curve.")
    if result.get("reverse_section_ft") is not None:
        result["reverse_section_ft"] = result["zero_crown_ft"] + Lt
        if pt is not None:
            result["reverse_section_out_ft"] = result["zero_crown_out_ft"] - Lt
    result["inputs"]["runoff_tangent_percent"] = percent
    result["inputs"]["circular_placement_basis"] = basis
    result["inputs"]["override_standard_placement"] = True
    result["calculation_metadata"]["manual_overrides"]["placement"] = True
    result.setdefault("warnings", []).append(
        f"Project placement override: {percent:g}% of {'runoff + runout' if basis == 'runoff_runout' else 'runoff'} on tangent; governing DOT placement replaced."
    )
    result["runoff_tangent_fraction"] = p
    return result
