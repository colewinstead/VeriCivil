import assert from "node:assert/strict";
import test from "node:test";
import { reverseAdviceReady, reverseRadiusRequest, reverseTangentRequest } from "../lib/reverse-tangent.ts";

test("reverse advice sends shared section inputs without inherited overrides or geometry", () => {
  const request = reverseTangentRequest({criteria_profile:"aashto", speed:65, radius:4000, reverse_radius:3000,
    roadway:"divided_case_ii", case_ii_geometry_mode:"explicit_radii", pc:"1000", pt:"2000", alignment_type:"spiral",
    e_manual:.06, Lr_manual:100, friction:.1, rel_grad:.005, override_standard_placement:true,
    geometry_provenance:{source:"LandXML"}, landxml_source:{content:"private"},
    case_ii:{left:{lane_count:2, pivot_offset:-12, radius:123, speed:50, Lr_manual:99},
      right:{lane_count:4, pivot_offset:12, e_manual:.08}}});
  assert.equal(request.radius_1,4000);
  assert.equal(request.radius_2,3000);
  assert.deepEqual(request.inputs,{criteria_profile:"aashto",speed:65,roadway:"divided_case_ii",
    case_ii_geometry_mode:"shared_corridor",case_ii:{left:{lane_count:2,pivot_offset:-12},right:{lane_count:4,pivot_offset:12}}});
});

test("radius search sends only the geometry and limits for the current mode", () => {
  const inputs = {criteria_profile: "mdot", speed: "65", reverse_radius_mode: "lock_2", radius: "3900",
    reverse_radius: "3100", reverse_distance_lock_1: "700", reverse_distance_lock_2: "600",
    reverse_angle_1: "10", reverse_angle_2: "12", reverse_reserve: "15", reverse_preferred_1: "3500",
    reverse_maximum_2: "4000", pc: "1000", Lr_manual: "100"};
  const request = reverseRadiusRequest(inputs);
  assert.equal(reverseAdviceReady(inputs), true);
  assert.equal(reverseAdviceReady({...inputs, reverse_angle_1: ""}), false);
  assert.equal(reverseAdviceReady({...inputs, reverse_radius_mode: "both"}), false);
  assert.deepEqual(JSON.parse(JSON.stringify(request)), {
    inputs: {criteria_profile: "mdot", speed: "65"},
    search: {mode: "lock_2", distance_ft: "600", reserve_ft: "15", angle_1: "10",
      preferred_1: "3500", radius_2: "3100"},
  });
  const both = reverseRadiusRequest({...inputs, reverse_radius_mode: "both", reverse_distance_both: "1100"}, [3000, 3500]);
  assert.deepEqual(both.search.selected_radii, [3000, 3500]);
  assert.equal(both.search.angle_2, "12");
  assert.equal(both.search.maximum_2, "4000");
  assert.equal(both.search.radius_2, undefined);
});
