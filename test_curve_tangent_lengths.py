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
