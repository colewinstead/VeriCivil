import unittest

import super_service


class CurveTangentLengthTests(unittest.TestCase):
    def test_circular_check_matches_stationed_results_across_profiles(self):
        for profile in ("mdot", "tdot", "aashto"):
            for basis in ("runoff", "runoff_runout"):
                with self.subTest(profile=profile, basis=basis):
                    inputs = dict(criteria_profile=profile, speed="65", radius="4000", pc="1000", pt="2500",
                                  runoff_tangent_percent="50", circular_placement_basis=basis,
                                  override_standard_placement=True, max_superelevation="8")
                    estimate = super_service.required_curve_lengths(inputs)["tangent_lengths"]
                    stationed = super_service.calculate_curve(inputs)["results"]["tangent_lengths"]
                    self.assertEqual((stationed["entry_reference"], stationed["exit_reference"]), ("PC", "PT"))
                    for key in ("approach_ft", "departure_ft"):
                        self.assertAlmostEqual(estimate["rows"]["roadway"][key], stationed["rows"]["roadway"][key])

    def test_mdot_se3a_centerline_lengths_use_width_to_the_rotation_axis(self):
        # SE-3A, 50 mph, e=7%; column B lists 252 ft runoff and 72 ft runout.
        for count, runoff, runout in ((2, 168, 48), (4, 252, 72), (5, 302.4, 86.4),
                                      (6, 335.16, 95.76), (8, 420.84, 120.24)):
            with self.subTest(total_lanes=count):
                inputs = dict(speed="50", radius="1500", pc="1000", pt="3000", lanes_rotated=str(count))
                for result in (super_service.calculate_curve(inputs)["results"],
                               super_service.required_curve_lengths(inputs)):
                    self.assertAlmostEqual(result["Lr"], runoff)
                    self.assertAlmostEqual(result["Lt"], runout)
                    self.assertEqual(result["n1"], count / 2)

    def test_mdot_urban_drawings_scale_runoff_and_runout_from_the_correct_column(self):
        # SE-2C, SE-2D, and SE-2E rows and their General Notes.
        cases = (
            (50, 1510, "centerline", 4, "B", 180, 72),
            (50, 1510, "centerline", 5, "B", 216, 86.4),
            (50, 1510, "centerline", 6, "B", 239.4, 95.76),
            (50, 1510, "centerline", 8, "B", 300.6, 120.24),
            (40, 730, "centerline", 5, "B", 141.6, 74.4),
            (50, 1510, "outside edge", 1, "A", 120, 48),
            (50, 1510, "outside edge", 2, "B", 180, 72),
            (50, 1510, "outside edge", 3, "B", 239.4, 95.76),
            (50, 1510, "outside edge", 4, "B", 300.6, 120.24),
        )
        for speed, radius, facility, count, column, runoff, runout in cases:
            with self.subTest(speed=speed, facility=facility, count=count):
                inputs = dict(speed=str(speed), radius=str(radius), pc="1000", pt="3000",
                              area="urban", facility=facility, lanes_rotated=str(count))
                for result in (super_service.calculate_curve(inputs)["results"],
                               super_service.required_curve_lengths(inputs)):
                    self.assertEqual(result["lane_adjustment"]["runoff_column"], column)
                    self.assertAlmostEqual(result["Lr"], runoff)
                    self.assertAlmostEqual(result["Lt"], runout)
        with self.assertRaisesRegex(ValueError, "SE-2D does not specify"):
            super_service.required_curve_lengths(dict(speed="50", radius="1510", area="urban",
                                                      facility="outside edge", lanes_rotated="2.5"))

    def test_mdot_untabulated_width_can_keep_normal_crown_or_use_manual_lengths(self):
        inputs = dict(speed="50", pc="1000", pt="3000", lanes_rotated="3")
        crown = super_service.required_curve_lengths(dict(inputs, radius="100000"))
        self.assertTrue(crown["normal_crown_only"])
        manual = super_service.calculate_curve(dict(inputs, radius="1500", Lr_manual="250", Lt_manual="100"))["results"]
        self.assertEqual((manual["Lr"], manual["Lt"]), (250, 100))

    def test_four_lane_tdot_and_aashto_keep_the_two_lane_adjustment(self):
        base = dict(speed="30", radius="261", area="urban", pc="1000", pt="3000")
        tdot = super_service.calculate_curve(dict(base, criteria_profile="tdot", lanes_rotated="4"))["results"]
        self.assertEqual(tdot["lane_adjustment"], {"widths_rotated": 2, "runoff_factor": .75})
        self.assertEqual(tdot["Lr"], 82)
        aashto = super_service.calculate_curve(dict(base, criteria_profile="aashto", lane_widths="12,12,12,12",
                                                     rotation_axis="centerline", area="rural", speed="60",
                                                     radius="2000", e_manual=".06", runoff_tangent_percent="70"))["results"]
        self.assertEqual((aashto["n1"], aashto["bw"], aashto["Lr"]), (2, .75, 216))

    def test_aashto_spiral_switch_moves_runout(self):
        inputs = dict(criteria_profile="aashto", alignment_type="spiral", speed="65", radius="4000",
                      max_superelevation="8")
        tangent = super_service.required_curve_lengths({**inputs, "runout_placement": "on_tangent"})
        spiral = super_service.required_curve_lengths({**inputs, "runout_placement": "in_spiral"})
        self.assertGreater(tangent["Lt"], 0)
        self.assertEqual(tangent["tangent_lengths"]["rows"]["roadway"]["approach_ft"], tangent["Lt"])
        self.assertEqual(spiral["tangent_lengths"]["rows"]["roadway"]["departure_ft"], 0)
        self.assertEqual(spiral["tangent_lengths"]["rows"]["roadway"]["spiral_ft"], spiral["Lr"] + spiral["Lt"])

    def test_tdot_rd18_drawings_and_stationed_spiral(self):
        # RD18-LR-1 urban and RD18-LR-2 rural, 60 mph, 3% e, 2 lanes.
        for area, radius in (("urban", 3530), ("rural", 5420)):
            with self.subTest(area=area):
                inputs = dict(criteria_profile="tdot", alignment_type="spiral", area=area,
                              speed="60", radius=str(radius), runout_placement="on_tangent")
                estimate = super_service.required_curve_lengths(inputs)
                self.assertEqual((estimate["e"], estimate["Lr"], estimate["Lt"]), (0.03, 72.0, 48.0))
                self.assertEqual(estimate["tangent_lengths"]["rows"]["roadway"]["spiral_ft"], 120.0)
                self.assertIn("RD18", estimate["calculation_metadata"]["criteria"]["profile_name"])
                result = super_service.calculate_curve({**inputs, "ts": "0", "pc": "120", "pt": "500", "st": "630"})
                rows = result["results"]["tangent_lengths"]["rows"]["roadway"]
                self.assertEqual((rows["approach_ft"], rows["departure_ft"]), (0.0, 0.0))
                self.assertEqual(result["results"]["alignment_anchors"], {"TS": 0, "SC": 120, "CS": 500, "ST": 630})
                self.assertTrue(any(row["station_ft"] == 0 and row["event_type"] == "Normal crown"
                                    for row in result["lanes"]["left"]))
                with self.assertRaisesRegex(ValueError, "Each TDOT RD18 spiral"):
                    super_service.calculate_curve({**inputs, "ts": "0", "pc": "119", "pt": "500", "st": "630"})

    def test_tdot_rd18_uses_revised_gradient_and_lane_factors(self):
        # RD18-LR-1: urban 20 mph at 92 ft uses 2% and 53 ft runoff for 5 lanes.
        result = super_service.required_curve_lengths(dict(criteria_profile="tdot", alignment_type="spiral",
                                                            area="urban", speed="20", radius="92", lanes_rotated="5"))
        self.assertEqual((result["relative_gradient"], result["Lr"], result["Lt"]), (0.008, 53.0, 53.0))

    def test_governing_case_ii_distance_is_independent_on_each_end(self):
        result = {"carriageways": {
            "left": dict(pc_ft=100, pt_ft=300, pnc_ft=20, pnc_out_ft=340, section_definition={"initial_section": "single_slope"}),
            "right": dict(pc_ft=100, pt_ft=300, pnc_ft=40, pnc_out_ft=390, section_definition={"initial_section": "single_slope"}),
        }}
        lengths = super_service.stationed_tangent_lengths(result)
        self.assertEqual(lengths["governing"], {"approach_ft": "left", "departure_ft": "right"})
        self.assertEqual(lengths["rows"]["left"]["section"], "Single slope")
