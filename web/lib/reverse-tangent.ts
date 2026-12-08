/* Engineering calculations remain in the shared Python engine. */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Dict = Record<string, any>;

export function reverseTangentRequest(inputs: Dict) {
  const fields = ["criteria_profile", "speed", "curve_direction", "facility", "area", "lane_width", "lanes_rotated",
    "normal_crown", "max_superelevation", "roadway", "initial_section", "rotation_axis", "lane_widths",
    "crown_from_left", "left_normal_slope", "right_normal_slope", "initial_slope", "aashto_tables",
    "runoff_tangent_percent", "circular_placement_basis", "case_ii_placement_mode"];
  const sideFields = ["lane_count", "lane_width", "pivot_offset", "initial_slope", "runoff_tangent_percent", "circular_placement_basis"];
  return { radius_1: inputs.radius, radius_2: inputs.reverse_radius,
    inputs: { ...Object.fromEntries(fields.filter(key => inputs[key] !== undefined).map(key => [key, inputs[key]])),
      ...(inputs.roadway === "divided_case_ii" ? {case_ii_geometry_mode: "shared_corridor",
        case_ii: Object.fromEntries(["left", "right"].map(side => [side, Object.fromEntries(sideFields
          .filter(key => inputs.case_ii?.[side]?.[key] !== undefined).map(key => [key, inputs.case_ii[side][key]]))]))} : {}) } };
}

export function reverseRadiusRequest(inputs: Dict, selectedRadii?: [number, number]) {
  const mode = inputs.reverse_radius_mode;
  const search: Dict = { mode, distance_ft: inputs[`reverse_distance_${mode}`], reserve_ft: inputs.reverse_reserve };
  for (const curve of [1, 2]) {
    if (mode === `lock_${curve}`) {
      search[`radius_${curve}`] = curve === 1 ? inputs.radius : inputs.reverse_radius;
    } else {
      search[`angle_${curve}`] = inputs[`reverse_angle_${curve}`];
      for (const key of ["minimum", "maximum", "preferred"]) {
        search[`${key}_${curve}`] = inputs[`reverse_${key}_${curve}`];
      }
    }
  }
  if (mode === "both" && selectedRadii) search.selected_radii = selectedRadii;
  return { inputs: reverseTangentRequest(inputs).inputs, search };
}

export function reverseAdviceReady(inputs: Dict) {
  const present = (value: unknown) => !!String(value ?? "").trim();
  if (!inputs.reverse_radius_mode || inputs.reverse_radius_mode === "check") {
    return [inputs.speed, inputs.radius, inputs.reverse_radius].every(present);
  }
  const { search } = reverseRadiusRequest(inputs);
  return [inputs.speed, search.distance_ft,
    search.mode === "lock_1" ? search.radius_1 : search.angle_1,
    search.mode === "lock_2" ? search.radius_2 : search.angle_2].every(present);
}
