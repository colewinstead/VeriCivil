"""Reverse-curve ranges checked at geometry and criteria boundaries."""

import json
import math
import unittest

import aashto_superelevation
import super_service
from super_reverse import required_reverse_tangent
from super_reverse_radii import suggest_reverse_radii
from test_super_reverse import inputs


def locked_first(**changes):
    return {"mode": "lock_1", "radius_1": 3000, "distance_ft": 700, "angle_2": 10, **changes}


def both(**changes):
    return {"mode": "both", "distance_ft": 900, "angle_1": 10, "angle_2": 10,
            "preferred_1": 3500, "preferred_2": 3500, **changes}


class ReverseRadiusTests(unittest.TestCase):
    def test_ord_deflection_angles_match_decimal_degrees(self):
        values = inputs()
        decimal = 10 + 35 / 60 + 43.7 / 3600
        result = suggest_reverse_radii(values, both(angle_1=decimal, angle_2=decimal))
        self.assertEqual(suggest_reverse_radii(values, both(
            angle_1="10°35'43.7\"", angle_2=" 10° 35′ 43.7″ ")), result)
        for angle, message in (("10°60′00″", "minutes and seconds"), ("10°35′60″", "minutes and seconds"),
                               ("180°00′00″", "less than 180"), ("10°35′", "an ORD angle")):
            with self.subTest(angle=angle), self.assertRaisesRegex(ValueError, message):
                suggest_reverse_radii(values, locked_first(angle_2=angle))

    def test_locked_modes_use_the_unlocked_angle_and_respect_project_limits(self):
        first = suggest_reverse_radii(inputs(), locked_first(
            preferred_2=4500, maximum_2=4000, minimum_2=3500, reserve_ft=20))
        second = suggest_reverse_radii(inputs(), {"mode": "lock_2", "radius_2": 3000,
            "distance_ft": 700, "angle_1": 10, "preferred_1": 4500, "maximum_1": 4000,
            "minimum_1": 3500, "reserve_ft": 20})
        self.assertEqual(first["suggested_pair"]["radii_ft"], (3000, 4000))
        self.assertEqual(second["suggested_pair"]["radii_ft"], (4000, 3000))
        self.assertAlmostEqual(first["suggested_pair"]["available_tangent_ft"], 350.045345896304)
        self.assertAlmostEqual(first["suggested_pair"]["margin_ft"], 7.345345896304)
        self.assertEqual(first["compatible_ranges"]["curve_2"], second["compatible_ranges"]["curve_1"])
        self.assertEqual(first["compatible_ranges"]["curve_2"][0]["display_ft"], ("3500.00", "4000.00"))

    def test_either_unpreferred_radius_is_centered_in_its_passing_range(self):
        first = suggest_reverse_radii(inputs(), locked_first(minimum_2=3500, maximum_2=4000, reserve_ft=20))
        second = suggest_reverse_radii(inputs(), {"mode": "lock_2", "radius_2": 3000,
            "distance_ft": 700, "angle_1": 10, "minimum_1": 3500, "maximum_1": 4000, "reserve_ft": 20})
        self.assertEqual(first["suggested_pair"]["radii_ft"], (3000, 3750))
        self.assertEqual(second["suggested_pair"]["radii_ft"], (3750, 3000))

    def test_midpoint_uses_one_passing_range_when_there_is_a_gap(self):
        result = suggest_reverse_radii(inputs("tdot"), locked_first(distance_ft=487, reserve_ft=31))
        wide, narrow = result["compatible_ranges"]["curve_2"]
        self.assertLess(wide["maximum_ft"], narrow["minimum_ft"])
        midpoint = (wide["minimum_ft"] + wide["maximum_ft"]) / 2
        self.assertAlmostEqual(result["suggested_pair"]["radii_ft"][1], midpoint)
        self.assertEqual(result["suggested_pair"]["status"], "fits")

    def test_solve_both_centers_the_second_radius_at_the_first(self):
        values = inputs("aashto")
        result = suggest_reverse_radii(values, both(distance_ft=4000, preferred_1=None, preferred_2=None,
                                                    minimum_1=20000, maximum_1=24000,
                                                    minimum_2=20000, maximum_2=24000))
        first, second = result["suggested_pair"]["radii_ft"]
        self.assertEqual(first, 22000)
        second_range, = result["compatible_ranges"]["curve_2"]
        self.assertAlmostEqual(second, (second_range["minimum_ft"] + second_range["maximum_ft"]) / 2)
        self.assertEqual(result["suggested_pair"]["status"], "fits")

    def test_solve_both_centers_the_radius_without_a_preference(self):
        result = suggest_reverse_radii(inputs("aashto"), both(preferred_1=None))
        first, second = result["suggested_pair"]["radii_ft"]
        self.assertEqual(second, 3500)
        first_range, = result["compatible_ranges"]["curve_1"]
        self.assertAlmostEqual(first, (first_range["minimum_ft"] + first_range["maximum_ft"]) / 2)

    def test_tdot_threshold_can_create_separate_passing_ranges(self):
        values = inputs("tdot")
        result = suggest_reverse_radii(values, locked_first(distance_ft=487, reserve_ft=31, preferred_2=2710))
        ranges = result["compatible_ranges"]["curve_2"]
        self.assertEqual(result["suggested_pair"]["radii_ft"], (3000, 2710))
        self.assertEqual([interval["minimum_ft"] for interval in ranges], [1480, 2710])
        self.assertLess(ranges[0]["maximum_ft"], 2705)
        self.assertLess(ranges[1]["maximum_ft"], 2730)
        for interval in ranges:
            for radius in map(float, interval["display_ft"]):
                demand = required_reverse_tangent(values, 3000, radius)["independent_tangent_ft"]
                self.assertGreaterEqual(487 - radius * math.tan(math.radians(5)), demand + 31)

    def test_aashto_placement_can_end_a_band_before_the_next_table_row(self):
        values = inputs("aashto", runoff_tangent_percent=100, circular_placement_basis="runoff")
        result = suggest_reverse_radii(values, locked_first(radius_1=1000000, distance_ft=50000, angle_2=5))
        upper = result["compatible_ranges"]["curve_2"][0]["maximum_ft"]
        self.assertAlmostEqual(upper, 1808.35921325)
        self.assertGreater(required_reverse_tangent(values, 1000000, upper)["independent_tangent_ft"], 0)
        with self.assertRaises(aashto_superelevation.TransitionError):
            required_reverse_tangent(values, 1000000, math.nextafter(upper, math.inf))

    def test_both_ranges_depend_on_selected_partner(self):
        values = inputs("aashto")
        result = suggest_reverse_radii(values, both())
        self.assertEqual(result["suggested_pair"]["radii_ft"], (3500, 3500))
        extremes = [result["compatible_ranges"][f"curve_{i}"][-1]["maximum_ft"] for i in (1, 2)]
        changed = suggest_reverse_radii(values, both(selected_radii=extremes))
        self.assertEqual(changed["suggested_pair"], result["suggested_pair"])
        self.assertEqual(changed["selected_pair"]["status"], "shortfall")
        for i in (1, 2):
            self.assertLess(changed["compatible_ranges"][f"curve_{i}"][-1]["maximum_ft"], extremes[i-1])

    def test_case_ii_with_different_widths_and_directions_uses_baseline_radii(self):
        sides = {"left": {"lane_count": 2, "lane_width": 12, "pivot_offset": -12, "initial_slope": -.02,
                          "runoff_tangent_percent": 50, "circular_placement_basis": "runoff_runout"},
                 "right": {"lane_count": 4, "lane_width": 12, "pivot_offset": 12, "initial_slope": .02,
                           "runoff_tangent_percent": 50, "circular_placement_basis": "runoff_runout"}}
        for direction in ("left", "right"):
            for placement in ("coordinated", "independent"):
                values = inputs("aashto", roadway="divided_case_ii", case_ii=sides,
                                curve_direction=direction, case_ii_placement_mode=placement)
                with self.subTest(direction=direction, placement=placement):
                    result = suggest_reverse_radii(values, both(distance_ft=1200))
                    pair = result["suggested_pair"]
                    self.assertEqual(pair["radii_ft"], (3500, 3500))
                    check = required_reverse_tangent(values, *pair["radii_ft"])
                    self.assertEqual(pair["transition_tangent_ft"], check["independent_tangent_ft"])
                    self.assertEqual(pair["governing_carriageway"], check["governing_carriageway"])
                    # The adjustable inside pavement edges have different design-radius offsets.
                    minimums = [result["compatible_ranges"][f"curve_{i}"][0]["minimum_ft"] for i in (1, 2)]
                    self.assertEqual(sorted(minimums), [1516, 1540])

    def test_no_fit_explains_transition_shortfall_or_overlap(self):
        values = inputs()
        config = locked_first(distance_ft=600, minimum_2=3000, maximum_2=3000, reserve_ft=10)
        result = suggest_reverse_radii(values, config)
        self.assertEqual(result["status"], "no_fit")
        self.assertEqual(result["closest_pair"]["radii_ft"], (3000, 3000))
        self.assertAlmostEqual(result["closest_pair"]["margin_ft"], -18.265990577772)
        self.assertEqual(suggest_reverse_radii(values, {**config, "distance_ft": 100})["closest_pair"]["status"], "overlap")

    def test_mdot_table_minimum_and_formula_fallback_are_distinct(self):
        for changes in ({}, {"facility": "outside edge"}, {"area": "urban", "speed": 50},
                        {"area": "urban", "speed": 50, "facility": "outside edge"},
                        {"area": "urban", "speed": 40}, {"area": "local", "speed": 30}):
            with self.subTest(changes=changes):
                values = inputs(**changes)
                self.assertEqual(suggest_reverse_radii(values, locked_first(
                    distance_ft=1200, maximum_2=1))["status"], "no_eligible_radius")
                self.assertEqual(suggest_reverse_radii(values, locked_first(distance_ft=1200))["status"], "fits")
        with self.assertRaisesRegex(ValueError, "locked radius.*below"):
            suggest_reverse_radii(inputs(), locked_first(radius_1=1))
        self.assertEqual(suggest_reverse_radii(inputs(area="urban", speed=65), locked_first())["status"], "unavailable")

    def test_service_enforces_profiles_and_blocks_export(self):
        payload = {"inputs": inputs("tdot"), "search": locked_first()}
        self.assertFalse(super_service.dispatch_safe("suggest_reverse_radii", json.dumps(payload))["ok"])
        payload["entitlement"] = {"plan": "pro", "status": "active"}
        result = super_service.dispatch("suggest_reverse_radii", json.dumps(payload))
        self.assertEqual(result["status"], "fits")
        with self.assertRaisesRegex(ValueError, "cannot be exported"):
            super_service.dispatch("export_pdf", json.dumps({
                "entitlement": payload["entitlement"], "curves": [{"results": result}]}))


if __name__ == "__main__":
    unittest.main()
