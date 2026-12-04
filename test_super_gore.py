import json
import unittest

from commercial_entitlements import LocalDevelopmentEntitlementProvider
from super_service import dispatch
from test_aashto_criteria import synthetic_alignment


TANGENT = {"alignment_type": "tangent", "roadway": "two_way", "lane_widths": [12, 12]}
RAMP = {
    "roadway": "one_way", "initial_section": "single_slope", "initial_slope": 0.02,
    "rotation_axis": "left_edge", "lane_widths": [12], "speed": 45, "radius": 700,
    "pc": "10+00", "pt": "15+00", "curve_direction": "left", "runoff_tangent_percent": 70,
}


def tangent_xml(name="Mainline", unit="USSurveyFoot"):
    return (
        '<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2">'
        f'<Units><Imperial linearUnit="{unit}"/></Units><Alignments>'
        f'<Alignment name="{name}" staStart="10000" length="1000"><CoordGeom>'
        '<Line length="1000"><Start>0 0</Start><End>0 1000</End></Line>'
        '</CoordGeom></Alignment></Alignments></LandXML>'
    )


def check(mainline, ramp, *, plan="pro", mode="geometry", terminal="ramp", **options):
    entitlement = LocalDevelopmentEntitlementProvider(plan).snapshot().as_dict()
    return dispatch("gore_cross_slope", json.dumps({
        "entitlement": entitlement, "mode": mode, "terminal": terminal,
        "mainline": mainline, "ramp": ramp, **options,
    }))


class GoreCrossSlopeTests(unittest.TestCase):
    def test_direct_slopes_and_green_book_ranges(self):
        mainline = {"slope": 2, "direction": "left"}
        ramp = {"slope": 4, "direction": "right"}
        for speed, band in ((20, (5, 8)), (22, None), (25, (5, 6)), (30, (5, 6)), (35, (4, 5))):
            with self.subTest(speed=speed):
                result = check(mainline, ramp, mode="direct", terminal_speed=speed, project_limit=6)
                self.assertEqual(result["difference_pp"], 6)
                self.assertEqual(result["table_9_18"]["range_pct"], band)
                self.assertTrue(result["meets_project_limit"])
        same_direction = check(mainline, {**ramp, "direction": "left"}, mode="direct", terminal="fork", terminal_speed=30, project_limit=1.9)
        self.assertEqual(same_direction["difference_pp"], 2)
        self.assertIsNone(same_direction["table_9_18"])
        self.assertFalse(same_direction["meets_project_limit"])
        self.assertEqual(check(mainline, {"direction": "level"}, mode="direct")["difference_pp"], 2)
        with self.assertRaisesRegex(PermissionError, "AASHTO|criteria|profile"):
            check(mainline, ramp, mode="direct", plan="free")

    def test_mainline_tie_and_ramp_transition_have_independent_stations(self):
        mainline = {"station": "105+25", "settings": TANGENT}
        ramp = {"station": "10+00", "settings": RAMP}
        result = check(mainline, ramp)
        self.assertEqual(result["roads"]["mainline"]["station_ft"], 10525)
        self.assertEqual(result["roads"]["ramp"]["station_ft"], 1000)
        self.assertEqual(result["table_9_18"]["speed_mph"], 45)
        # At PC 70% of the 8% leftward bank has developed. It opposes the 2% mainline slope.
        self.assertAlmostEqual(result["difference_pp"], 7.6)
        flipped = check(mainline, {**ramp, "traffic": "against_station"})
        self.assertAlmostEqual(flipped["difference_pp"], 3.6)
        self.assertAlmostEqual(check(mainline, {**ramp, "station": "8+00"})["difference_pp"], 0)

    def test_crowned_lanes_use_physical_slope_and_gore_edge(self):
        settings = {**RAMP, "initial_section": "crowned", "lane_widths": [12, 12]}
        mainline = {"station": "100", "settings": TANGENT}
        road = {"station": "400", "settings": settings}
        self.assertAlmostEqual(check(mainline, road)["difference_pp"], 4)
        self.assertAlmostEqual(check(mainline, {**road, "lane": 2})["difference_pp"], 0)
        with self.assertRaisesRegex(ValueError, "Choose a lane from 1 through 2"):
            check(mainline, {**road, "lane": 3})

    def test_divided_side_follows_traffic_direction(self):
        settings = {
            "roadway": "divided_case_ii", "alignment_type": "circular", "radius": 4000,
            "pc": "100+00", "pt": "110+00", "curve_direction": "left",
            "case_ii_geometry_mode": "shared_corridor", "case_ii_placement_mode": "coordinated",
            "runoff_tangent_percent": 50, "circular_placement_basis": "runoff_runout",
            "case_ii": {side: {"speed": 65, "lane_count": 4, "lane_width": 12,
                             "pivot_offset": -12 if side == "left" else 12}
                        for side in ("left", "right")},
        }
        mainline = {"station": "105+25", "settings": settings}
        ramp = {"station": "10+00", "settings": RAMP}
        along = check(mainline, ramp)["roads"]["mainline"]
        against = check({**mainline, "traffic": "against_station"}, ramp)["roads"]["mainline"]
        self.assertIn("Right carriageway", along["lane"])
        self.assertIn("Left carriageway", against["lane"])
        self.assertLess(along["slope_pct"], 0)
        self.assertGreater(against["slope_pct"], 0)

    def test_landxml_shared_file_and_separate_files(self):
        spiral = synthetic_alignment(200, 300, "right")[0]
        tangent = tangent_xml()
        shared = tangent.replace("</Alignments>", spiral.split("<Alignments>")[1].split("</Alignments>")[0] + "</Alignments>")
        main = {"station": "105+25", "settings": TANGENT}
        ramp = {"station": "7+00", "settings": RAMP}
        for main_xml, ramp_xml, ramp_index in ((shared, shared, 1), (tangent, spiral, 0)):
            with self.subTest(ramp_index=ramp_index):
                result = check(
                    {**main, "landxml": {"filename": "main.xml", "content": main_xml, "alignment_index": 0}},
                    {**ramp, "landxml": {"filename": "ramp.xml", "content": ramp_xml, "alignment_index": ramp_index}},
                )
                self.assertEqual(result["roads"]["mainline"]["source"], "Mainline · tangent section")
                self.assertEqual(result["roads"]["ramp"]["source"], "Synthetic · Curve 1")
                self.assertGreater(result["roads"]["ramp"]["slope_pct"], 2)
        mixed = check(main, {**ramp, "landxml": {"filename": "ramp.xml", "content": spiral, "alignment_index": 0}})
        self.assertAlmostEqual(mixed["difference_pp"], result["difference_pp"])
        with self.assertRaisesRegex(ValueError, "foot unit"):
            check({**main, "landxml": {"filename": "metric.xml", "content": tangent_xml(unit="meter"), "alignment_index": 0}}, ramp)

    def test_tie_station_respects_the_selected_region(self):
        mainline = {"station": "0+75", "settings": {**TANGENT, "station_equations": "1+00=0+50"}}
        ramp = {"station": "10+00", "settings": RAMP}
        with self.assertRaisesRegex(ValueError, "more than one side of a station equation"):
            check(mainline, ramp)
        result = check({**mainline, "station": "0+75R2"}, ramp)
        self.assertEqual(result["roads"]["mainline"]["station_ft"], 125)
