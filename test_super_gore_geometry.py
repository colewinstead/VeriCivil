import math
import unittest

from super_gore_geometry import geometry
from test_aashto_criteria import synthetic_alignment
from test_super_gore import RAMP, TANGENT, check


def line(x1, y1, x2, y2):
    return (f'<Line length="{math.hypot(x2 - x1, y2 - y1)}">'
            f'<Start>{y1} {x1}</Start><End>{y2} {x2}</End></Line>')


def alignment(name, geometry_xml, start=0, equations=""):
    return f'<Alignment name="{name}" staStart="{start}"><CoordGeom>{geometry_xml}</CoordGeom>{equations}</Alignment>'


def document(*alignments):
    return ('<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2">'
            '<Units><Imperial linearUnit="USSurveyFoot"/></Units><Alignments>'
            + "".join(alignments) + '</Alignments></LandXML>')


def source(xml, index=0):
    return {"content": xml, "alignment_index": index, "filename": "gore.xml"}


def road(xml, baseline, *, edge=None, offset=None, traffic="with_station"):
    return {"landxml": source(xml, baseline), "edge_source": source(xml, edge) if edge is not None else None,
            "edge_offset": offset, "traffic": traffic}


def curve_from_east(x, y, radius=1000, angle=0.4):
    return (f'<Curve radius="{radius}" length="{radius * angle}" rot="ccw">'
            f'<Start>{y} {x}</Start><Center>{y + radius} {x}</Center>'
            f'<End>{y + radius * (1 - math.cos(angle))} {x + radius * math.sin(angle)}</End></Curve>')


class GoreGeometryTests(unittest.TestCase):
    def test_explicit_edges_use_last_shared_point_and_each_baseline_projection(self):
        xml = document(
            alignment("Mainline", line(0, -12, 200, -12), 1000, '<StaEquation staInternal="1120" staBack="1120" staAhead="1080"/>'),
            alignment("Ramp", line(160, 70, 0, -90), 900),
            alignment("Mainline edge", line(0, 0, 200, 0)),
            alignment("Ramp edge", line(0, 0, 30, 0) + line(30, 0, 100, 0) + line(100, 0, 180, 55)),
        )
        payload = {"mainline": road(xml, 0, edge=2), "ramp": road(xml, 1, edge=3, traffic="against_station")}
        result = geometry(payload)
        self.assertTrue(result["automatic"], result["message"])
        self.assertEqual(len(result["paths"]), 4)
        candidate, = result["candidates"]
        self.assertEqual(candidate["point"], (100, 0))
        self.assertEqual(candidate["roads"]["mainline"]["station"], "11+00.000R1")
        self.assertEqual(candidate["roads"]["mainline"]["offset_ft"], 12)
        ramp = candidate["roads"]["ramp"]
        self.assertAlmostEqual(ramp["station_ft"], 900 + 65 * math.sqrt(2))
        self.assertAlmostEqual(ramp["xy"][0], 95)
        self.assertAlmostEqual(ramp["xy"][1], 5)
        self.assertEqual(geometry({**payload, "point": [100, 0]}), candidate)
        typed = geometry({**payload, "stations": {"mainline": "11+00R1", "ramp": ramp["station"]}})
        self.assertIsNone(typed["point"])
        self.assertIsNone(typed["roads"]["mainline"]["offset_ft"])

    def test_offset_edges_and_straight_mainline_to_curved_ramp(self):
        end_x = 200.123456 + 1000 * math.sin(.4)
        end_y = 6 + 1000 * (1 - math.cos(.4))
        xml = document(alignment("Mainline", line(0, -12, 650, -12), 10000),
                       alignment("Ramp", line(0, 6, 200.123456, 6) + curve_from_east(200.123456, 6) +
                                 line(end_x, end_y, end_x + 500 * math.cos(.4), end_y + 500 * math.sin(.4)), 500))
        mainline, ramp = road(xml, 0, offset=12), road(xml, 1, offset=-6)
        plan = geometry({"mainline": mainline, "ramp": ramp})
        self.assertTrue(plan["automatic"], plan["message"])
        split = plan["candidates"][0]
        self.assertAlmostEqual(split["point"][0], 200.123456)
        self.assertAlmostEqual(split["point"][1], 0)
        self.assertAlmostEqual(split["roads"]["mainline"]["station_ft"], 10200.123456)
        self.assertAlmostEqual(split["roads"]["ramp"]["station_ft"], 700.123456)
        self.assertAlmostEqual(split["roads"]["ramp"]["offset_ft"], -6)
        result = check(
            {**mainline, **_station_input(split, "mainline"), "settings": TANGENT},
            {**ramp, **_station_input(split, "ramp"), "settings": RAMP},
        )
        self.assertEqual(result["roads"]["mainline"]["source"], "Mainline · tangent section")
        self.assertAlmostEqual(result["roads"]["ramp"]["station_ft"], 700.123456)

    def test_clothoid_tangential_departure_returns_start_instead_of_visible_gap(self):
        ramp = synthetic_alignment(200, 300, "right")[0]
        ramp_inner = ramp.split("<Alignments>")[1].split("</Alignments>")[0]
        xml = document(alignment("Mainline", line(0, 0, 1800, 0), 10000), ramp_inner)
        result = geometry({"mainline": road(xml, 0, offset=0), "ramp": road(xml, 1, offset=0)})
        self.assertTrue(result["automatic"], result["message"])
        split = result["candidates"][0]
        self.assertEqual(split["point"], (500, 0))
        self.assertEqual(split["roads"]["ramp"]["station_ft"], 500)
        from super_landxml import parse_landxml_text
        alignment_data = parse_landxml_text(xml, "gore.xml", 1)
        x, y = alignment_data.xy_at_station(612.345678)
        tx, ty = alignment_data.tangent_at_station(612.345678)
        point = [x - 10 * ty, y + 10 * tx]
        picked = geometry({"mainline": road(xml, 0), "ramp": road(xml, 1), "point": point})
        self.assertAlmostEqual(picked["roads"]["ramp"]["station_ft"], 612.345678, places=5)
        self.assertAlmostEqual(picked["roads"]["ramp"]["offset_ft"], 10, places=5)

    def test_different_parent_radii_can_share_the_same_offset_arc(self):
        angle = 0.2
        radius = 1010
        end_x = radius * math.sin(angle)
        end_y = 1000 - radius * math.cos(angle)
        xml = document(
            alignment("Mainline", curve_from_east(0, 0, 1000, .4), 2000),
            alignment("Ramp", curve_from_east(0, -10, radius, angle)
                      + line(end_x, end_y, end_x + 200 * math.cos(angle), end_y + 200 * math.sin(angle)), 500),
        )
        result = geometry({"mainline": road(xml, 0, offset=10), "ramp": road(xml, 1, offset=20)})
        self.assertTrue(result["automatic"], result["message"])
        tie = result["candidates"][0]
        self.assertAlmostEqual(tie["point"][0], 990 * math.sin(angle))
        self.assertAlmostEqual(tie["point"][1], 1000 - 990 * math.cos(angle))
        self.assertAlmostEqual(tie["roads"]["mainline"]["station_ft"], 2200)
        self.assertAlmostEqual(tie["roads"]["ramp"]["station_ft"], 702)

    def test_separate_files_and_unconfirmed_coordinate_frame(self):
        main = document(alignment("Mainline", line(0, 0, 600, 0)))
        ramp = document(alignment("Ramp", line(0, 0, 200, 0) + line(200, 0, 600, 70)))
        payload = {"mainline": road(main, 0, offset=0), "ramp": road(ramp, 0, offset=0)}
        with self.assertRaisesRegex(ValueError, "Confirm"):
            geometry(payload)
        self.assertTrue(geometry({**payload, "shared_frame": True})["automatic"])
        meter = ramp.replace('USSurveyFoot', 'meter')
        with self.assertRaisesRegex(ValueError, "same declared foot units"):
            geometry({**payload, "ramp": road(meter, 0, offset=0), "shared_frame": True})

    def test_no_invented_tie_for_gap_crossing_or_finite_endpoint(self):
        for other in (line(0, 2, 200, 2), line(0, -10, 200, 10), line(100, 0, 200, 10), line(0, 0, 100, 0)):
            with self.subTest(other=other):
                xml = document(alignment("Mainline", line(0, 0, 200, 0)), alignment("Ramp", other))
                result = geometry({"mainline": road(xml, 0, offset=0), "ramp": road(xml, 1, offset=0)})
                self.assertFalse(result["automatic"])
                self.assertEqual(result["candidates"], [])
        with self.assertRaisesRegex(ValueError, "in-range"):
            geometry({"mainline": road(xml, 0), "ramp": road(xml, 1), "point": [150, 0]})

    def test_multiple_splits_are_candidates_and_missing_edge_keeps_the_viewer(self):
        xml = document(alignment("Mainline", line(0, 0, 200, 0)),
                       alignment("Ramp", line(0, 0, 50, 0) + line(50, 0, 100, 20) +
                                 line(100, 20, 150, 0) + line(150, 0, 200, 0)))
        main, ramp = road(xml, 0, offset=0), road(xml, 1, offset=0)
        result = geometry({"mainline": main, "ramp": ramp})
        self.assertFalse(result["automatic"])
        self.assertEqual([item["point"][0] for item in result["candidates"]], [50, 150])
        view = geometry({"mainline": road(xml, 0), "ramp": road(xml, 1)})
        self.assertEqual(len(view["paths"]), 2)
        self.assertFalse(view["automatic"])

    def test_invalid_optional_edge_keeps_baseline_view_and_picking(self):
        xml = document(alignment("Mainline", line(0, -12, 400, -12)),
                       alignment("Ramp", line(0, 5, 400, 5)),
                       alignment("Invalid edge", '<Line length="20"><End>0 20</End></Line>'))
        payload = {"mainline": road(xml, 0, edge=2), "ramp": road(xml, 1, offset=-5)}
        result = geometry(payload)
        self.assertFalse(result["automatic"])
        self.assertIn("missing required XY", result["message"])
        self.assertEqual(geometry({**payload, "point": [200, 0]})["roads"]["mainline"]["station_ft"], 200)


def _station_input(split, key):
    item = split["roads"][key]
    return {"station": item["station"], "internal_station_ft": item["station_ft"]}
