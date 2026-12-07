"""AASHTO crossover crown spot check at one designer-selected cross section."""

import math

import Super
import aashto_superelevation
import super_landxml
from criteria_info import AASHTO_PROFILE_ID
from super_lane import slope_at_station


def _number(raw, label):
    try:
        value = float(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Enter a number for {label}.") from exc
    if not math.isfinite(value) or isinstance(raw, bool):
        raise ValueError(f"{label.capitalize()} must be finite.")
    return value


def _direct_slope(road):
    direction = road.get("direction")
    if direction == "level":
        return 0.0, "Entered slope"
    if direction not in {"left", "right"}:
        raise ValueError("Choose the lane's drainage direction.")
    slope = _number(road.get("slope"), "cross slope (%)")
    if not 0 <= slope <= 100:
        raise ValueError("Cross-slope magnitude must be between 0 and 100 percent.")
    return slope * (1 if direction == "right" else -1), "Entered slope"


def _lane_slope(result, station, facing_left, traffic_sign, rank):
    lanes = result["section_lanes"]
    if result.get("transition_method") == "aashto_case_ii":
        side = "right" if traffic_sign == 1 else "left"
        lanes = [lane for lane in lanes if lane["carriageway"] == side]
    elif result["section_definition"]["roadway"] == "two_way":
        side = "right" if traffic_sign == 1 else "left"
        lanes = [lane for lane in lanes if lane["side"] == side]
    lanes = sorted(lanes, key=lambda lane: lane["left_offset_ft"], reverse=facing_left)
    if rank > len(lanes):
        raise ValueError(f"Choose a lane from 1 through {len(lanes)} on the selected carriageway.")
    lane = lanes[rank - 1]
    points = [
        (event["station_ft"], (event["left_elevation_ft"] - event["right_elevation_ft"]) / lane["width_ft"] * 100)
        for event in lane["events"]
    ]
    return slope_at_station(points, station) * traffic_sign, lane["lane_name"]


def _tangent_slope(settings, facing_left, traffic_sign, rank):
    roadway = settings.get("roadway", "two_way")
    if roadway == "divided_case_ii":
        side = "right" if traffic_sign == 1 else "left"
        section = settings.get("case_ii", {}).get(side, {})
        count = _number(section.get("lane_count"), "number of lanes")
        slope = _number(section.get("initial_slope"), "initial slope") * 100
        lane = f"{side.capitalize()} carriageway"
    else:
        widths = settings.get("lane_widths", "12,12")
        count = len(widths.split(",") if isinstance(widths, str) else widths)
        section = settings.get("initial_section", "crowned")
        if roadway not in {"two_way", "one_way"} or section not in {"crowned", "single_slope"}:
            raise ValueError("Choose a supported tangent roadway and initial section.")
        if section == "crowned" and count % 2:
            raise ValueError("A centered crown requires an even lane count.")
        if roadway == "two_way":
            if section != "crowned":
                raise ValueError("Choose a crowned section for a two-way roadway.")
            count //= 2
            side = "right" if traffic_sign == 1 else "left"
        else:
            # Rank starts at the gore-facing edge of the lane group.
            left_index = rank if facing_left else count - rank + 1
            side = "left" if left_index <= count / 2 else "right"
        if section == "crowned":
            slope = _number(settings.get(f"{side}_normal_slope", 0.02), "normal cross slope") * (100 if side == "right" else -100)
        else:
            slope = _number(settings.get("initial_slope", 0.02), "initial slope") * 100
        lane = f"{side.capitalize()} side" if section == "crowned" else "One-way roadway"
    if not 1 <= rank <= count <= 7 or count % 1:
        raise ValueError("Choose an existing lane on the selected carriageway.")
    if not 1.5 <= abs(slope) <= 2.0:
        raise ValueError("Enter a normal or initial slope magnitude of 1.5–2.0 percent.")
    return slope * traffic_sign, f"{lane} · lane {rank} from gore-facing edge"


def _nearby_curves(presets, station):
    before, at, after = [], [], []
    for preset in presets:
        start = preset.get("ts_station_ft", preset["pc_station_ft"])
        end = preset.get("st_station_ft", preset["pt_station_ft"])
        (before if station > end else after if station < start else at).append(preset)
    return before[-1:] + at + after[:1]


def _curve_result(settings, equations, limits, preset=None):
    if preset is not None:
        settings = {
            **settings, "pc": preset["pc_station_label"], "pt": preset["pt_station_label"],
            "ts": preset.get("ts_station_label", ""), "st": preset.get("st_station_label", ""),
            "alignment_type": preset.get("alignment_type", "circular"),
            "radius": preset["radius_ft"], "curve_direction": preset["curve_direction"],
            "linear_unit": preset["linear_unit"],
            "geometry_provenance": {
                "source": "LandXML", "alignment": preset["alignment_name"],
                "curve_id": preset["landxml_curve_id"],
                "available_entry_tangent_ft": preset["available_entry_tangent_ft"],
                "available_exit_tangent_ft": preset["available_exit_tangent_ft"],
            },
        }
    return aashto_superelevation.calculate(settings, equations, limits)


def _modeled_slope(road, gore_left_in_traffic):
    from super_service import _station_equations, _station_range

    settings = {**road.get("settings", {}), "criteria_profile": AASHTO_PROFILE_ID}
    direction = road.get("traffic", "with_station")
    if direction not in {"with_station", "against_station"}:
        raise ValueError("Select the roadway's traffic direction relative to increasing station.")
    traffic_sign = 1 if direction == "with_station" else -1
    facing_left = gore_left_in_traffic == (traffic_sign == 1)
    rank = _number(road.get("lane", 1), "lane number from the gore-facing edge")
    if not rank.is_integer() or not 1 <= rank <= 7:
        raise ValueError("Choose a whole lane number from 1 through 7.")
    rank = int(rank)

    alignment = None
    source = road.get("landxml")
    if source:
        alignment = super_landxml.parse_landxml_text(source["content"], source["filename"], source["alignment_index"])
        if alignment.linear_unit not in {"foot", "Foot", "USSurveyFoot", "internationalFoot"}:
            raise ValueError("LandXML must explicitly declare a supported foot unit for this AASHTO check.")
        equations = alignment.station_equations
        limits = alignment.station_range()
    else:
        equations = _station_equations(settings.get("station_equations"))
        limits = _station_range(settings.get("alignment_station_range"))
        if limits and (not all(map(math.isfinite, limits)) or limits[0] >= limits[1]):
            raise ValueError("Internal station limits must be finite and increasing.")
    equations = Super.strict_station_equations(equations)
    if not str(road.get("station", "")).strip():
        raise ValueError("Enter the tie station for this roadway.")
    internal = road.get("internal_station_ft") if alignment is not None else None
    station = _number(internal, "internal tie station") if internal is not None else Super.parse_station_reference(road.get("station", ""), equations, limits)
    if not math.isfinite(station):
        raise ValueError("Tie station must be finite.")
    if alignment is not None:
        alignment.validate_station(station)

    geometry = settings.get("alignment_type", "circular")
    warnings = []
    if alignment is None and geometry == "tangent":
        slope, lane = _tangent_slope(settings, facing_left, traffic_sign, rank)
        profile = "Entered tangent section"
    elif alignment is None:
        result = _curve_result(settings, equations, limits)
        slope, lane = _lane_slope(result, station, facing_left, traffic_sign, rank)
        warnings = result.get("warnings", [])
        profile = "Entered spiral curve" if geometry == "spiral" else "Entered circular curve"
    else:
        presets = alignment.curve_records()
        candidates = _nearby_curves(presets, station)
        curve_index = road.get("curve_index")
        if curve_index is not None:
            candidates = [preset for preset in candidates if preset["landxml_curve_index"] == curve_index]
            if not candidates:
                raise ValueError("The selected curve does not border this tie station. Choose another curve or let the check select one.")
        active = []
        for preset in candidates:
            try:
                result = _curve_result(settings, equations, limits, preset)
            except ValueError as exc:
                raise ValueError(f"{preset['curve_name']}: {exc}") from exc
            if result["pnc_ft"] <= station <= result["pnc_out_ft"]:
                active.append((preset, result))
        if len(active) > 1:
            raise ValueError("More than one curve profile reaches the tie station. Select the curve that governs this lane.")
        if active:
            preset, result = active[0]
            slope, lane = _lane_slope(result, station, facing_left, traffic_sign, rank)
            profile = f"{alignment.alignment_name} · {preset['curve_name']}"
            warnings = result.get("warnings", [])
        else:
            if curve_index is not None and len(presets) > 1:
                raise ValueError("The selected curve's profile does not reach this station. Use automatic curve selection to check the adjacent profiles.")
            slope, lane = _tangent_slope(settings, facing_left, traffic_sign, rank)
            profile = f"{alignment.alignment_name} · tangent section"
    return {
        "slope_pct": slope, "lane": lane, "source": profile, "warnings": warnings,
        "station": Super.station_input_label(station, equations, limits),
        "station_ft": station,
    }


def _table_guidance(terminal_type, raw_speed):
    if terminal_type == "fork" or raw_speed in (None, ""):
        return None
    speed = _number(raw_speed, "exit or entrance curve design speed (mph)")
    if speed <= 0:
        raise ValueError("Exit or entrance curve design speed must be greater than zero.")
    band = (5, 8) if speed <= 20 else (5, 6) if speed in {25, 30} else (4, 5) if speed >= 35 else None
    return {
        "reference": "AASHTO Green Book, 7th ed. (2018), Table 9-18, p. 9-89; §10.9.6.2.14(4)",
        "speed_mph": speed, "range_pct": band,
    }


def _terminal_speed(payload):
    speed = payload.get("terminal_speed")
    if speed not in (None, "") or payload["mode"] != "geometry" or payload["terminal"] == "fork":
        return speed
    ramp = payload.get("ramp", {})
    settings = ramp.get("settings", {})
    if settings.get("roadway") == "divided_case_ii":
        side = "left" if ramp.get("traffic") == "against_station" else "right"
        return settings.get("case_ii", {}).get(side, {}).get("speed")
    return settings.get("speed")


def check(payload):
    mode, terminal = payload.get("mode"), payload.get("terminal")
    if mode not in {"direct", "geometry"} or terminal not in {"ramp", "fork"}:
        raise ValueError("Choose a valid check method and terminal type.")
    gore_side = payload.get("branch_side", "right")
    if gore_side not in {"left", "right"}:
        raise ValueError("Choose whether the branch is left or right of the primary roadway.")
    roads = {}
    for key, label, facing_left in (("mainline", "Mainline", gore_side == "left"), ("ramp", "Branch", gore_side == "right")):
        road = payload.get(key, {})
        try:
            if mode == "direct":
                slope, source = _direct_slope(road)
                roads[key] = {"slope_pct": slope, "source": source, "warnings": []}
            else:
                roads[key] = _modeled_slope(road, facing_left)
        except (ValueError, KeyError, TypeError) as exc:
            raise ValueError(f"{label}: {exc}") from exc
    difference = abs(roads["mainline"]["slope_pct"] - roads["ramp"]["slope_pct"])
    raw_limit = payload.get("project_limit")
    limit = None if raw_limit in (None, "") else _number(raw_limit, "project limit (percentage points)")
    if limit is not None and limit < 0:
        raise ValueError("Project limit must be zero or greater.")
    return {
        "difference_pp": difference, "roads": roads,
        "table_9_18": _table_guidance(terminal, _terminal_speed(payload)),
        "project_limit_pp": limit,
        "meets_project_limit": None if limit is None else difference <= limit or math.isclose(difference, limit, rel_tol=0, abs_tol=1e-9),
    }
