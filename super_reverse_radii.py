"""Suggest radii for two simple reverse curves using the active transition criteria."""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR, localcontext

import aashto_criteria
import aashto_superelevation as aashto
import Super
import tdot_criteria
from aashto_divided import controlling_edge_offset
from criteria_info import AASHTO_PROFILE_ID, MDOT_PROFILE_ID, criteria_metadata
from super_reverse import _positive, aashto_placements, automatic_inputs, curve_demand, required_reverse_tangent


_ORD_ANGLE = re.compile(r"""([0-9]+)\s*°\s*([0-9]+)\s*['′]\s*([0-9]+(?:\.[0-9]+)?)\s*["″]""")


class RangeUnavailable(ValueError):
    """The existing point check alone cannot establish a verified range."""


@dataclass(frozen=True)
class Band:
    low: float
    high: float
    demand: dict[str, float]

    def contains(self, radius):
        return self.low <= radius <= self.high


def _mdot_thresholds(values):
    speed = values["speed"]
    area = (values.get("area") or "rural").strip().lower() or "rural"
    facility = values.get("facility", "centerline").lower()
    if area.startswith("rural") and Super.RURAL_SUPER_SPEEDS[0] <= speed <= Super.RURAL_SUPER_SPEEDS[-1]:
        radii = [Super.interpolate_by_speed(Super.RURAL_SUPER_SPEEDS, row, speed)[0]
                 for row in Super.RURAL_SUPER_TABLE.values()]
    elif area.startswith("local") and Super.LOCAL_SUPER_SPEEDS[0] <= speed <= Super.LOCAL_SUPER_SPEEDS[-1]:
        index = min(range(len(Super.LOCAL_SUPER_SPEEDS)), key=lambda i: abs(Super.LOCAL_SUPER_SPEEDS[i] - speed))
        radii = [row[index] for row in Super.LOCAL_SUPER_TABLE.values()]
    elif area.startswith("urban") and speed == 50 and ("center" in facility or "edge" in facility):
        table = Super.URBAN_CENTERLINE_V50_TABLE if "center" in facility else Super.URBAN_EDGE_V50_TABLE
        radii = [row["r"] for row in table.values()]
    elif (area.startswith("urban") and "center" in facility
          and Super.URBAN_CENTERLINE_LE45_SPEEDS[0] <= speed <= Super.URBAN_CENTERLINE_LE45_SPEEDS[-1]):
        speed_row = min(Super.URBAN_CENTERLINE_LE45_SPEEDS, key=lambda row: abs(row - speed))
        radii = [row["r"] for row in Super.URBAN_CENTERLINE_LE45_TABLE[speed_row].values()]
    else:
        raise RangeUnavailable("A verified MDOT radius range is unavailable for these settings. "
                               "Use Check two radii to review a specific pair.")
    return [*radii, Super.min_radius_for_crown(speed)[0]], min(radii)


def _criteria_rows(values, turn):
    """Return the thresholds, minimum design radius and baseline-to-design offsets."""
    profile = values["criteria_profile"]
    if profile == MDOT_PROFILE_ID:
        rows, minimum = _mdot_thresholds(values)
        return rows, minimum, {"roadway": 0.0}
    if profile == tdot_criteria.TDOT_PROFILE_ID:
        rows = tdot_criteria.radius_thresholds(values["speed"], values.get("area", "rural"))
        return rows, rows[-1], {"roadway": 0.0}

    maximum = aashto._number(values, "max_superelevation", 8)
    if maximum not in aashto_criteria.MAX_RATES:
        raise ValueError("Maximum superelevation must be 4, 6, 8, 10, or 12 percent.")
    pack = values.get("aashto_tables") or aashto_criteria.built_in_tables()
    rows = aashto_criteria.radius_thresholds(pack, int(maximum), values["speed"])
    if values.get("case_ii_geometry_mode") != "shared_corridor":
        return rows, rows[-1], {"roadway": 0.0}
    offsets = {}
    for side, section in values["case_ii"].items():
        offset = aashto._number(section, "pivot_offset")
        count = aashto._number(section, "lane_count", 4)
        width = aashto._number(section, "lane_width", 12)
        edge = controlling_edge_offset(side, turn, offset, count, width)
        offsets[side] = edge if turn == "left" else -edge
    return rows, rows[-1], offsets


def _last_passing(low, high, passes):
    """Clip a monotone predicate within one known criteria regime."""
    if not passes(low):
        return None
    if passes(high):
        return high
    while math.nextafter(low, math.inf) < high:
        mid = low + (high - low) / 2
        if mid == low or mid == high:
            break
        if passes(mid):
            low = mid
        else:
            high = mid
    return low


def _first_at_threshold(low, high, offset, threshold):
    if low + offset >= threshold:
        return low
    last_lower = _last_passing(low, high, lambda radius: radius + offset < threshold)
    return math.nextafter(last_lower, math.inf) if last_lower < high else None


def _aashto_band(values, turn, low, high, offsets):
    _, placements = aashto_placements(values, low, turn)
    demand, bank_checks = {}, []
    for side, child, percent, basis, full in placements:
        if child["no_transition_required"]:
            demand[side] = 0.0
            continue
        layout = aashto.circular_layout(child["Lr"], child["Lt"], percent, basis, full)
        demand[side] = max(0.0, -layout["start"])
        rate = child["e"]
        if rate:
            bank = aashto.circular_placement_bank(child, layout, full is not None)
            if bank > 0:
                bank_checks.append((offsets[side], rate, bank))
    upper = _last_passing(low, high, lambda radius: all(
        bank < aashto.circular_bank_limit(values["speed"], radius + shift, rate, bank)
        for shift, rate, bank in bank_checks))
    return Band(low, upper, demand) if upper is not None else None


def _bands(values, turn, locked, project_min, project_max, geometric_max):
    rows, minimum, offsets = _criteria_rows(values, turn)
    if locked is not None:
        if any(locked + offset < minimum for offset in offsets.values()):
            raise ValueError(f"The locked radius is below the applicable {minimum:g} ft minimum design radius.")
        _, demand = curve_demand(values, locked, turn)
        return [Band(locked, locked, demand)]

    # Include every table regime even when it overlaps, so the closest failing pair can be explained.
    # Above the last row the demand is constant and increasing radius only uses more tangent.
    last_row = math.nextafter(max(max(rows) - shift for shift in offsets.values()), math.inf)
    low = project_min or math.nextafter(0.0, math.inf)
    high = max(low, last_row, geometric_max)
    if project_max is not None:
        high = min(high, project_max)
    if low > high:
        return []
    starts = set()
    eligible = [_first_at_threshold(low, high, shift, minimum) for shift in offsets.values()]
    if None in eligible:
        return []
    low = max(eligible)
    starts.add(low)
    for shift in offsets.values():
        for row in rows:
            boundary = _first_at_threshold(low, high, shift, row)
            if boundary is not None:
                starts.add(boundary)

    starts = sorted(starts)
    bands = []
    for start, next_start in zip(starts, [*starts[1:], math.inf]):
        end = min(high, math.nextafter(next_start, -math.inf))
        if values["criteria_profile"] == AASHTO_PROFILE_ID:
            band = _aashto_band(values, turn, start, end, offsets)
            if band is not None:
                bands.append(band)
        else:
            _, demand = curve_demand(values, start, turn)
            bands.append(Band(start, end, demand))
    return bands


def _setting(raw, label):
    return None if raw in ("", None) else _positive(raw, label)


def _angle(raw, label):
    if isinstance(raw, str) and "°" in raw:
        match = _ORD_ANGLE.fullmatch(raw.strip())
        if match is None:
            raise ValueError(f"""{label} must use decimal degrees or an ORD angle such as 10°35'43.7".""")
        degrees, minutes, seconds = map(float, match.groups())
        if minutes >= 60 or seconds >= 60:
            raise ValueError(f"{label} minutes and seconds must each be less than 60.")
        raw = degrees + minutes / 60 + seconds / 3600
    angle = _positive(raw, label)
    if angle >= 180:
        raise ValueError(f"{label} must be less than 180 degrees.")
    factor = math.tan(math.radians(angle / 2))
    if factor <= 0:
        raise ValueError(f"{label} is too small to resolve.")
    return factor


def _available(distance, factors, radii):
    return distance - (factors[0] * radii[0] + factors[1] * radii[1])


def _demand(first, second):
    combined = {side: value + second.demand[side] for side, value in first.demand.items()}
    governing = max(combined, key=combined.get)
    return combined[governing], governing


def _clip(band, other_radius, index, distance, factors, required):
    def fits(radius):
        radii = (radius, other_radius) if index == 0 else (other_radius, radius)
        return _available(distance, factors, radii) >= required
    return _last_passing(band.low, band.high, fits)


def _fit_candidates(first, second, preferences, distance, factors, required):
    # In a pair of bands the fit area has one straight tangent boundary. The L1
    # preference objective can change slope only at the preferred radii.
    bands = (first, second)
    for index, fixed in enumerate(bands):
        other = bands[1 - index]
        fixed_high = _clip(fixed, other.low, index, distance, factors, required)
        if fixed_high is None:
            continue
        preference = preferences[index]
        values = (fixed.low, fixed_high) if preference is None else (
            fixed.low, fixed_high, min(max(preference, fixed.low), fixed_high))
        for radius in values:
            other_high = _clip(other, radius, 1 - index, distance, factors, required)
            if other_high is None:
                continue
            target = preferences[1 - index]
            other_radius = other.low if target is None else min(max(target, other.low), other_high)
            yield (radius, other_radius) if index == 0 else (other_radius, radius)


def _range_label(low, high):
    with localcontext() as ctx:
        ctx.prec = 330
        left = Decimal.from_float(low).quantize(Decimal(".01"), rounding=ROUND_CEILING)
        right = Decimal.from_float(high).quantize(Decimal(".01"), rounding=ROUND_FLOOR)
    # A range narrower than the normal display precision still has valid radii.
    if left > right:
        return repr(low), repr(high)
    return format(left, "f"), format(right, "f")


def _passing_intervals(bands, index, partners, distance, factors, reserve):
    ranges = []
    for band in bands:
        high = None
        for other_radius, other_band in partners:
            demand, _ = _demand(band, other_band) if index == 0 else _demand(other_band, band)
            upper = _clip(band, other_radius, index, distance, factors, demand + reserve)
            if upper is not None and (high is None or upper > high):
                high = upper
            if high == band.high:
                break
        if high is None:
            continue
        if ranges and math.nextafter(ranges[-1][1], math.inf) == band.low:
            ranges[-1] = (ranges[-1][0], high)
        else:
            ranges.append((band.low, high))
    return ranges


def _compatible(bands, index, other_radius, other_band, distance, factors, reserve):
    if other_band is None:
        return []
    ranges = _passing_intervals(bands, index, ((other_radius, other_band),), distance, factors, reserve)
    return [{"minimum_ft": low, "maximum_ft": high, "display_ft": _range_label(low, high)}
            for low, high in ranges]


def _band_at(bands, radius):
    return next((band for band in bands if band.contains(radius)), None)


def _center_unpreferred(radii, bands, locked, preferences, distance, factors, reserve):
    chosen = list(radii)
    for index in (0, 1):
        if locked[index] is not None or preferences[index] is not None:
            continue
        other = 1 - index
        if index == 0 and preferences[other] is None:
            # Curve 2 is free to move next. Its lowest radius in each band
            # leaves the most tangent for Curve 1 at that band's demand.
            partners = [(band.low, band) for band in bands[other]]
        else:
            partners = [(chosen[other], _band_at(bands[other], chosen[other]))]
        ranges = _passing_intervals(bands[index], index, partners, distance, factors, reserve)
        low, high = max(ranges, key=lambda interval: interval[1] - interval[0])
        chosen[index] = low + (high - low) / 2
    return tuple(chosen)


def _pair(radii, bands, distance, factors, reserve):
    available = _available(distance, factors, radii)
    demand, governing = _demand(*bands)
    margin = available - (demand + reserve)
    return {"radii_ft": radii, "available_tangent_ft": available, "transition_tangent_ft": demand,
            "reserve_ft": reserve, "margin_ft": margin, "governing_carriageway": governing,
            "status": "overlap" if available < 0 else "fits" if margin >= 0 else "shortfall"}


def suggest_reverse_radii(inputs, search):
    """Find all passing radius intervals at a fixed partner and a suggested pair."""
    values = automatic_inputs(inputs)
    if not isinstance(search, dict):
        raise ValueError("Radius search inputs must be an object.")
    mode = search.get("mode")
    if mode not in ("lock_1", "lock_2", "both"):
        raise ValueError("Choose which curve radii to solve.")
    distance = _positive(search.get("distance_ft"), "Layout distance")
    reserve = aashto._number(search, "reserve_ft", 0)
    if reserve < 0:
        raise ValueError("Extra tangent must be zero or greater.")
    locked, factors, options = [], [], []
    for index in (1, 2):
        label = f"Curve {index}"
        is_locked = mode == f"lock_{index}"
        locked.append(_positive(search.get(f"radius_{index}"), f"{label} locked radius") if is_locked else None)
        factors.append(0.0 if is_locked else _angle(search.get(f"angle_{index}"), f"{label} deflection angle"))
        limits = [None, None, None] if is_locked else [
            _setting(search.get(f"{key}_{index}"), f"{label} {key} radius")
            for key in ("minimum", "maximum", "preferred")]
        if limits[0] is not None and limits[1] is not None and limits[0] > limits[1]:
            raise ValueError(f"{label} minimum radius exceeds the maximum radius.")
        options.append(limits)
    first_turn = values.get("curve_direction", "left")
    turns = (first_turn, "right" if first_turn == "left" else "left")
    result = {"result_type": "reverse_radius_search", "mode": mode,
              "calculation_metadata": {"criteria": criteria_metadata(values["criteria_profile"]),
                                       "engine_version": Super.CALCULATION_ENGINE_VERSION}}
    bands = []
    for i, (fixed, factor, limits, turn) in enumerate(zip(locked, factors, options, turns), 1):
        ceiling = distance / factor if factor else 0.0
        if not math.isfinite(ceiling):
            raise ValueError(f"Curve {i} layout distance and angle must give a finite radius.")
        try:
            bands.append(_bands(values, turn, fixed, limits[0], limits[1], ceiling))
        except RangeUnavailable as exc:
            return {**result, "status": "unavailable", "message": str(exc)}
        except ValueError as exc:
            raise ValueError(f"Curve {i}: {exc}") from exc
        if not bands[-1]:
            return {**result, "status": "no_eligible_radius",
                    "message": f"Curve {i} has no eligible radius within its limits and the selected criteria or placement."}

    preferences = [limits[2] for limits in options]
    best = closest = None
    for first in bands[0]:
        for second in bands[1]:
            demand, _ = _demand(first, second)
            required = demand + reserve
            smallest = (first.low, second.low)
            margin = _available(distance, factors, smallest) - required
            failure_key = (-margin, smallest)
            if closest is None or failure_key < closest[0]:
                closest = (failure_key, smallest, (first, second))
            if margin < 0:
                continue
            candidates = (_fit_candidates(first, second, preferences, distance, factors, required)
                          if any(preference is not None for preference in preferences) else (smallest,))
            for radii in candidates:
                difference = sum(abs(radius - preferred) for radius, preferred in zip(radii, preferences)
                                 if preferred is not None)
                remainder = _available(distance, factors, radii) - required
                key = (difference, -remainder, radii)
                if best is None or key < best[0]:
                    best = (key, radii)
    if best is None:
        _, radii, pair_bands = closest
        return {**result, "status": "no_fit", "closest_pair": _pair(radii, pair_bands, distance, factors, reserve)}

    _, radii = best
    radii = _center_unpreferred(radii, bands, locked, preferences, distance, factors, reserve)
    pair_bands = tuple(_band_at(group, radius) for group, radius in zip(bands, radii))
    selected = radii
    if mode == "both" and search.get("selected_radii") is not None:
        raw = search["selected_radii"]
        if not isinstance(raw, (list, tuple)) or len(raw) != 2:
            raise ValueError("Select one radius for each curve.")
        selected = tuple(_positive(radius, f"Curve {i} selected radius") for i, radius in enumerate(raw, 1))
    selected_bands = tuple(_band_at(group, radius)
                           for group, radius in zip(bands, selected))
    result.update(
        status="fits", suggested_pair=_pair(radii, pair_bands, distance, factors, reserve),
        check=required_reverse_tangent(inputs, *radii), selected_radii_ft=selected,
        selected_pair=_pair(selected, selected_bands, distance, factors, reserve) if all(selected_bands) else None,
        compatible_ranges={
            f"curve_{i + 1}": _compatible(group, i, selected[1 - i], selected_bands[1 - i], distance, factors, reserve)
            for i, group in enumerate(bands) if locked[i] is None
        },
    )
    return result
