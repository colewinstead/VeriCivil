"""Locate the end of a shared travel-lane edge in the original LandXML grid."""

from bisect import bisect_left, bisect_right
from dataclasses import dataclass
import hashlib
import math

import Super
from super_landxml import ArcSegment, LineSegment, parse_landxml_text
from super_spiral import SpiralSegment


# Match the existing LandXML clothoid endpoint consistency tolerance, in feet.
XY_TOL = 0.001
STATION_TOL = 1e-6
TANGENT_TOL = 1e-6
ROADS = ("mainline", "ramp")


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1]


def _delta(a, b):
    return a[0] - b[0], a[1] - b[1]


def _left(tangent):
    return -tangent[1], tangent[0]


def _number(value, label):
    try:
        number = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Enter {label}.") from exc
    if isinstance(value, bool) or not math.isfinite(number):
        raise ValueError(f"{label.capitalize()} must be finite.")
    return number


@dataclass(frozen=True)
class EdgePiece:
    segment: LineSegment | ArcSegment | SpiralSegment
    station: float
    offset: float
    heading: float
    curvature: float
    rate: float = 0.0

    @property
    def length(self):
        return self.segment.length

    def speed(self, along):
        if isinstance(self.segment, LineSegment):
            return math.dist(self.segment.start, self.segment.end) / self.length
        return 1 - self.offset * (self.curvature + self.rate * along)

    def distance(self, along):
        if isinstance(self.segment, LineSegment):
            return along * self.speed(0)
        return along * (1 - self.offset * (self.curvature + self.rate * along / 2))

    def along(self, distance):
        initial = self.speed(0)
        root = math.sqrt(max(0, initial**2 - 2 * self.offset * self.rate * distance))
        return min(self.length, max(0, 2 * distance / (initial + root)))

    def pose(self, along):
        segment = self.segment
        if isinstance(segment, SpiralSegment):
            point, tangent = segment.xy(along), segment.tangent(along)
        elif isinstance(segment, LineSegment):
            dx, dy = _delta(segment.end, segment.start)
            length = math.hypot(dx, dy)
            ratio = along / self.length
            point = segment.start[0] + ratio * dx, segment.start[1] + ratio * dy
            tangent = dx / length, dy / length
        else:
            angle = self.heading + self.curvature * along
            tangent = math.cos(angle), math.sin(angle)
            point = (segment.center[0] + tangent[1] / self.curvature,
                     segment.center[1] - tangent[0] / self.curvature)
        normal = _left(tangent)
        return (point[0] + self.offset * normal[0], point[1] + self.offset * normal[1]), tangent

    def signature(self, along, direction):
        _, tangent = self.pose(along)
        speed = self.speed(along)
        return (
            (direction * tangent[0], direction * tangent[1]),
            direction * (self.curvature + self.rate * along) / speed,
            self.rate / speed**3,
            direction * 3 * self.offset * self.rate**2 / speed**5,
        )

    def normal_feet(self, point):
        start, tangent = self.pose(0)
        if isinstance(self.segment, LineSegment):
            along = _dot(_delta(point, start), tangent) / self.speed(0)
        elif isinstance(self.segment, ArcSegment):
            center = self.segment.center
            if math.dist(center, point) <= XY_TOL:
                return []
            angle = math.atan2(point[1] - center[1], point[0] - center[0])
            start_angle = math.atan2(start[1] - center[1], start[0] - center[0])
            sweep = (math.copysign(1, self.curvature) * (angle - start_angle)) % math.tau
            if sweep >= math.tau - abs(self.curvature) * XY_TOL:
                sweep -= math.tau
            along = sweep / abs(self.curvature)
        else:
            return self._spiral_feet(point)
        if not -XY_TOL <= along <= self.length + XY_TOL:
            return []
        along = min(self.length, max(0, along))
        xy, tangent = self.pose(along)
        return [along] if abs(_dot(_delta(xy, point), tangent)) <= XY_TOL else []

    def _spiral_feet(self, point):
        def evaluate(along):
            xy, tangent = self.pose(along)
            residual = _delta(xy, point)
            curvature = self.curvature + self.rate * along
            return _dot(residual, tangent), self.speed(along) + curvature * _dot(residual, _left(tangent)), math.hypot(*residual)

        roots, pending = [], [(0.0, self.length)]
        while pending:
            lo, hi = pending.pop()
            mid = (lo + hi) / 2
            half = (hi - lo) / 2
            value, derivative, distance = evaluate(mid)
            speed = max(self.speed(lo), self.speed(hi))
            bend = max(abs(self.curvature + self.rate * lo), abs(self.curvature + self.rate * hi))
            reach = distance + speed * half
            if abs(value) > (speed + bend * reach) * half + STATION_TOL:
                continue
            variation = (abs(self.rate) * (abs(self.offset) + reach) + bend**2 * reach) * half
            if derivative < -variation:
                continue  # A distance maximum is not a station-and-offset foot.
            if derivative > variation:
                a, b = evaluate(lo)[0], evaluate(hi)[0]
                if a > STATION_TOL or b < -STATION_TOL:
                    continue
                if a >= 0 or b <= 0:
                    roots.append(lo if a >= 0 else hi)
                    continue
                while hi - lo > STATION_TOL:
                    mid = (lo + hi) / 2
                    if evaluate(mid)[0] < 0:
                        lo = mid
                    else:
                        hi = mid
                roots.append((lo + hi) / 2)
            elif hi - lo > STATION_TOL:
                pending.extend(((lo, mid), (mid, hi)))
            else:
                raise ValueError("A clothoid station-and-offset match is numerically ambiguous.")
        return roots


class EdgeTrace:
    def __init__(self, alignment, offset=0.0):
        self.alignment = alignment
        self.pieces = []
        self.stations = [alignment.start_station]
        self.distances = [0.0]
        if not math.isfinite(alignment.start_station) or not alignment._segments:
            raise ValueError("The selected alignment has no usable geometry or start station.")
        for segment in alignment._segments:
            if not math.isfinite(segment.length) or segment.length <= 0 or not all(
                math.isfinite(value) for point in (segment.start, segment.end) for value in point
            ):
                raise ValueError("LandXML geometry requires finite coordinates and positive lengths.")
            if isinstance(segment, ArcSegment):
                if not math.isfinite(segment.radius) or segment.radius <= 0:
                    raise ValueError("A circular edge or baseline requires a positive radius.")
                if not all(math.isfinite(value) for value in segment.center):
                    raise ValueError("A circular arc is missing a finite center.")
                sweep = segment.length / segment.radius
                if sweep >= math.tau or abs(sweep - math.pi) * segment.radius <= XY_TOL:
                    raise ValueError("The circular arc sweep cannot be uniquely verified from its endpoints.")
                if abs(math.dist(segment.start, segment.center) - segment.radius) > XY_TOL:
                    raise ValueError("Circular arc start and radius are inconsistent.")
                sign = alignment._arc_sweep_sign(segment)
                dx, dy = _delta(segment.start, segment.center)
                heading = math.atan2(dy, dx) + sign * math.pi / 2
                curvature, rate = sign / segment.radius, 0.0
            elif isinstance(segment, SpiralSegment):
                heading, curvature = segment.heading, segment.start_curvature
                rate = (segment.end_curvature - curvature) / segment.length
            else:
                geometric_length = math.dist(segment.start, segment.end)
                if not geometric_length or abs(geometric_length - segment.length) > XY_TOL:
                    raise ValueError("A line's length and endpoints are inconsistent.")
                heading, curvature, rate = 0.0, 0.0, 0.0
            piece = EdgePiece(segment, self.stations[-1], offset, heading, curvature, rate)
            if min(piece.speed(0), piece.speed(piece.length)) <= STATION_TOL:
                raise ValueError("The entered offset crosses a center of curvature. Select a LandXML edge.")
            start, _ = piece.pose(0)
            end, tangent = piece.pose(piece.length)
            expected = tuple(value + offset * normal for value, normal in zip(segment.end, _left(tangent)))
            if math.dist(end, expected) > XY_TOL:
                raise ValueError("An alignment element's length and endpoint are inconsistent.")
            if self.pieces and math.dist(self.pieces[-1].pose(self.pieces[-1].length)[0], start) > XY_TOL:
                raise ValueError("The selected geometry has a gap or a discontinuous offset. Select a continuous LandXML edge.")
            self.pieces.append(piece)
            self.stations.append(piece.station + piece.length)
            self.distances.append(self.distances[-1] + piece.distance(piece.length))

    def at(self, station, direction=1):
        if direction > 0:
            index = bisect_right(self.stations, station + STATION_TOL) - 1
        else:
            index = bisect_left(self.stations, station - STATION_TOL) - 1
        if not 0 <= index < len(self.pieces):
            return None
        piece = self.pieces[index]
        return index, piece, min(piece.length, max(0, station - piece.station))

    def point(self, station):
        _, piece, along = self.at(station) or self.at(station, -1)
        return piece.pose(along)[0]

    def along_distance(self, station):
        index, piece, along = self.at(station) or self.at(station, -1)
        return self.distances[index] + piece.distance(along)

    def point_at_distance(self, distance):
        distance = min(self.distances[-1], max(0, distance))
        index = min(bisect_right(self.distances, distance) - 1, len(self.pieces) - 1)
        piece = self.pieces[index]
        return piece.pose(piece.along(distance - self.distances[index]))[0]

    def matches(self, point, at_edge=False):
        stations = []
        for piece in self.pieces:
            if at_edge and math.dist(point, piece.pose(0)[0]) > piece.distance(piece.length) + XY_TOL:
                continue
            for along in piece.normal_feet(point):
                if not at_edge or math.dist(point, piece.pose(along)[0]) <= XY_TOL:
                    stations.append(piece.station + along)
        result = []
        for station in sorted(stations):
            if not result or station - result[-1] > XY_TOL:
                result.append(station)
        return result

    def preview(self):
        points = [self.pieces[0].pose(0)[0]]
        for piece in self.pieces:
            curvature = max(abs(piece.curvature), abs(piece.curvature + piece.rate * piece.length))
            count = max(1, min(1024, math.ceil(piece.length * math.sqrt(curvature / 0.8))))
            points.extend(piece.pose(piece.length * step / count)[0] for step in range(1, count + 1))
        return points


def _same_support(first, second):
    return math.dist(first[0], second[0]) <= TANGENT_TOL and all(
        math.isclose(a, b, rel_tol=1e-7, abs_tol=tolerance)
        for a, b, tolerance in zip(first[1:], second[1:], (1e-10, 1e-13, 1e-15))
    )


def _has_split(traces, stations, directions):
    origin = [trace.along_distance(station) for trace, station in zip(traces, stations)]
    ahead, behind = [], []
    common_limits = []
    for trace, station, direction in zip(traces, stations, directions):
        incoming, outgoing = trace.at(station, -direction), trace.at(station, direction)
        if incoming is None or outgoing is None:
            return False
        _, piece, along = incoming
        behind.append(piece.signature(along, direction))
        common_limits.append(piece.distance(along) if direction > 0 else piece.distance(piece.length) - piece.distance(along))
        _, piece, along = outgoing
        ahead.append(piece.signature(along, direction))
    if not _same_support(*behind) or _same_support(*ahead):
        return False

    def gap(distance):
        return math.dist(*(trace.point_at_distance(start + sign * distance)
                           for trace, start, sign in zip(traces, origin, directions)))

    shared = min(common_limits)
    if shared <= 8 * XY_TOL or any(gap(-shared * part) > XY_TOL for part in (0.25, 0.5, 0.9)):
        return False
    available = min(trace.distances[-1] - start if sign > 0 else start
                    for trace, start, sign in zip(traces, origin, directions))
    probe = min(1.0, available / 8)
    while probe < available:
        later = min(probe * 2, available)
        if gap(probe) > 2 * XY_TOL and gap(later) > 2 * XY_TOL:
            return True
        probe = later
    return False


def _split_stations(traces):
    options = []
    for index, trace in enumerate(traces):
        for station in trace.stations[1:-1]:
            point = trace.point(station)
            for other in traces[1 - index].matches(point, at_edge=True):
                pair = (station, other) if index == 0 else (other, station)
                if any(all(abs(a - b) <= XY_TOL for a, b in zip(pair, old)) for old in options):
                    continue
                # An imported edge can be stationed independently of its parent baseline.
                if any(_has_split(traces, pair, directions) for directions in ((1, 1), (1, -1), (-1, 1), (-1, -1))):
                    options.append(pair)
    return sorted(options)


def _source(value, cache):
    digest = hashlib.sha256(value["content"].encode("utf-8")).hexdigest()
    key = digest, value["alignment_index"]
    if key not in cache:
        cache[key] = parse_landxml_text(value["content"], value["filename"], value["alignment_index"], strict_geometry=True)
    return cache[key], key


def _verify_frame(cache, confirmed):
    alignments = list(cache.values())
    units = {a.linear_unit.lower() for a in alignments}
    if len(units) != 1 or not units <= {"foot", "ussurveyfoot", "internationalfoot"}:
        raise ValueError("Use LandXML alignments with the same declared foot units.")
    frames = [a.coordinate_system for a in alignments]
    declared = {(frame.authority, frame.code) if frame.authority and frame.code else frame.canonical_name
                for frame in frames if frame.status == "recognized"}
    if len(declared) > 1 or any(frame.status == "conflicting" for frame in frames):
        raise ValueError("The LandXML files declare conflicting coordinate systems. Use one project grid.")
    if len({key[0] for key in cache}) > 1 and confirmed is not True:
        raise ValueError("Confirm the LandXML files use the same project grid and foot units.")


def _locate(trace, point, station=None):
    if station is None:
        feet = sorted((math.dist(point, trace.point(foot)), foot) for foot in trace.matches(point))
        if not feet or (len(feet) > 1 and feet[1][0] - feet[0][0] <= XY_TOL):
            raise ValueError(f"{trace.alignment.alignment_name} needs one in-range station-and-offset match.")
        distance, station = feet[0]
        if any(math.dist(point, trace.point(endpoint)) + XY_TOL < distance for endpoint in trace.stations):
            raise ValueError(f"The selected point falls outside a continuous station-and-offset match on {trace.alignment.alignment_name}.")
    if not math.isfinite(station):
        raise ValueError("Tie station must be finite.")
    trace.alignment.validate_station(station)
    _, piece, along = trace.at(station) or trace.at(station, -1)
    xy, tangent = piece.pose(along)
    if point is not None:
        other_side = trace.at(station, -1)
        if math.dist(point, xy) > XY_TOL and other_side and math.dist(other_side[1].pose(other_side[2])[1], tangent) > TANGENT_TOL:
            raise ValueError(f"{trace.alignment.alignment_name} has two tangent directions at the selected point.")
    equations = Super.strict_station_equations(trace.alignment.station_equations)
    return {
        "station": Super.station_input_label(station, equations, trace.alignment.station_range()),
        "station_ft": station, "xy": xy,
        "offset_ft": _dot(_delta(point, xy), _left(tangent)) if point is not None else None,
    }


def geometry(payload):
    """Return plan traces, automatic candidates, or an inspected station pair."""
    cache = {}
    inputs = [payload.get(road, {}) for road in ROADS]
    if any(not road.get("landxml") for road in inputs):
        raise ValueError("Select a LandXML alignment for each roadway.")
    baselines = [_source(road["landxml"], cache) for road in inputs]
    if baselines[0][1] == baselines[1][1]:
        raise ValueError("Select two different roadway baseline alignments.")
    _verify_frame(cache, payload.get("shared_frame"))
    traces = [EdgeTrace(alignment) for alignment, _ in baselines]

    def tie(point, stations=None):
        positions = stations or [None, None]
        return {"point": point, "roads": {key: _locate(trace, point, station)
                  for key, trace, station in zip(ROADS, traces, positions)}}

    if payload.get("point") is not None:
        raw = payload["point"]
        if not isinstance(raw, list) or len(raw) != 2:
            raise ValueError("Select a plan point with two coordinates.")
        point = tuple(_number(value, "a plan coordinate") for value in raw)
        return tie(point)
    if payload.get("stations") is not None:
        stations = [Super.parse_station_reference(payload["stations"][key], Super.strict_station_equations(trace.alignment.station_equations),
                                                  trace.alignment.station_range()) for key, trace in zip(ROADS, traces)]
        return tie(None, stations)

    edges, edge_traces, edge_errors = [], [], []
    for key, road, (alignment, _) in zip(ROADS, inputs, baselines):
        edge = None
        try:
            trace = None
            if road.get("edge_source"):
                edge_cache = dict(cache)
                edge, _ = _source(road["edge_source"], edge_cache)
                _verify_frame(edge_cache, payload.get("shared_frame"))
                trace = EdgeTrace(edge)
            elif road.get("edge_offset") not in (None, ""):
                trace = EdgeTrace(alignment, _number(road["edge_offset"], "the signed baseline offset"))
        except (ValueError, TypeError) as error:
            trace = None
            edge_errors.append(f"{key.capitalize()} edge: {error}")
        edges.append(edge)
        edge_traces.append(trace)

    paths = [
        {"road": key, "kind": kind, "name": trace.alignment.alignment_name, "points": trace.preview()}
        for key, baseline, edge in zip(ROADS, traces, edge_traces)
        for kind, trace in (("baseline", baseline), ("edge", edge)) if trace is not None
    ]
    candidates, message = [], " ".join(edge_errors) or "Select or define both gore-facing lane edges to detect the split."
    if all(edge_traces):
        pairs = _split_stations(edge_traces)
        message = "The lane edges do not establish a shared interval followed by separation."
        unresolved = []
        for pair in pairs:
            point = edge_traces[0].point(pair[0])
            inherited = [station if edge is None else None for edge, station in zip(edges, pair)]
            try:
                candidates.append(tie(point, inherited))
            except ValueError as error:
                unresolved.append(str(error))
        if unresolved:
            message = "Some splits could not be mapped to both baselines. " + unresolved[0]
        elif candidates:
            message = "" if len(candidates) == 1 else "More than one split found. Choose the tie to check."
    return {"paths": paths, "candidates": candidates, "automatic": len(candidates) == 1 and not message, "message": message}
