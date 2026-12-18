import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { loadPyodide } from "pyodide";

const runtimeRoot = new URL("../public/python/", import.meta.url);
const pyodide = await loadPyodide();
await pyodide.loadPackage(["micropip", "pyproj", "numpy", "fonttools", "Pillow"]);
await pyodide.runPythonAsync(`
import micropip
await micropip.install(["reportlab==4.4.7", "ezdxf==1.4.4"])
`);

pyodide.FS.mkdirTree("/app");
const manifest = JSON.parse(await readFile(new URL("manifest.json", runtimeRoot), "utf8"));
const allModules = [...new Set(Object.values(manifest.calculators).flatMap((bundle) => bundle.modules))];
for (const moduleName of allModules) {
  const slash = moduleName.lastIndexOf("/");
  if (slash >= 0) pyodide.FS.mkdirTree(`/app/${moduleName.slice(0, slash)}`);
  pyodide.FS.writeFile(`/app/${moduleName}`, await readFile(new URL(moduleName, runtimeRoot), "utf8"), { encoding: "utf8" });
}

await pyodide.runPythonAsync(`
import sys
sys.path.insert(0, "/app")
import super_service
`);

const freeEntitlement = { plan: "free", status: "active" };
const proEntitlement = { plan: "pro", status: "active" };

const aashtoInputs = {
  criteria_profile: "aashto-green-book-2018-2019-10", pc: "1000", pt: "2000",
  speed: "60", radius: "1500", area: "rural", e_manual: "0.06",
  lane_widths: "12,12", normal_crown: "0.02", runoff_tangent_percent: "70", curve_direction: "left",
};
const nativePython = process.platform === "win32" ? "python" : "python3";
const native = (operation, input) => JSON.parse(execFileSync(nativePython, ["-c",
  "import json,sys,super_service; print(json.dumps(super_service.dispatch(sys.argv[1],sys.stdin.read()),default=list))", operation],
{ cwd: new URL("../../", import.meta.url), input: JSON.stringify(input), encoding: "utf8" }));
const browser = (operation, input) => {
  pyodide.globals.set("aashto_payload", JSON.stringify(input));
  pyodide.globals.set("aashto_operation", operation);
  return JSON.parse(pyodide.runPython("__import__('json').dumps(super_service.dispatch(aashto_operation,aashto_payload),default=list)"));
};
const convertWorkerResult = runInNewContext(
  `${await readFile(new URL("../public/pyodide-worker.js", import.meta.url), "utf8")}\nconvertResult;`,
  { self: { location: { protocol: "https:" } } },
);
const goreRequest = { entitlement: proEntitlement, mode: "geometry", terminal: "ramp", terminal_speed: 45, project_limit: 5,
  mainline: { station: "105+25", settings: { alignment_type: "tangent", roadway: "two_way", lane_widths: [12, 12] } },
  ramp: { station: "10+00", settings: { ...aashtoInputs, roadway: "one_way", initial_section: "single_slope",
    initial_slope: 0.02, lane_widths: [12], rotation_axis: "left_edge", speed: 45, radius: 700, e_manual: "" } },
};
const gore = browser("gore_cross_slope", goreRequest);
assert.deepEqual(gore, native("gore_cross_slope", goreRequest));
assert.ok(Math.abs(gore.difference_pp - 7.6) < 1e-9);
assert.equal(gore.meets_project_limit, false);
pyodide.globals.set("gore_payload", JSON.stringify(goreRequest));
const goreWorkerResult = structuredClone(convertWorkerResult(pyodide.runPython('super_service.dispatch_safe("gore_cross_slope", gore_payload)')));
assert.deepEqual(JSON.parse(JSON.stringify(goreWorkerResult.result)), gore);
const goreXml = execFileSync(nativePython, ["-c", [
  "from test_super_gore_geometry import alignment, document, line",
  "print(document(alignment('Mainline',line(0,0,800,0),10000),alignment('Ramp',line(0,0,300,0)+line(300,0,800,50),500)))",
].join("; ")], { cwd: new URL("../../", import.meta.url), encoding: "utf8" });
const goreGeometry = { entitlement: proEntitlement, ...Object.fromEntries(["mainline", "ramp"].map((road, index) => [road, {
  landxml: { content: goreXml, filename: "gore.xml", alignment_index: index }, edge_offset: 0,
}])) };
const gorePlan = browser("gore_geometry", goreGeometry);
assert.deepEqual(gorePlan, native("gore_geometry", goreGeometry));
assert.equal(gorePlan.automatic, true);
assert.deepEqual(gorePlan.candidates[0].point, [300, 0]);
assert.equal(gorePlan.candidates[0].roads.mainline.station_ft, 10300);
assert.equal(gorePlan.candidates[0].roads.ramp.station_ft, 800);
const gorePick = { ...goreGeometry, point: [240, 10] };
assert.deepEqual(browser("gore_geometry", gorePick), native("gore_geometry", gorePick));
assert.throws(() => browser("gore_geometry", { ...goreGeometry, entitlement: freeEntitlement }));
for (const profile of ["mdot", "tdot", "aashto"]) {
  const request = {entitlement:proEntitlement, radius_1:4000, radius_2:3000,
    inputs:{criteria_profile:profile, speed:65, area:"rural", runoff_tangent_percent:50,
      circular_placement_basis:"runoff_runout"}};
  assert.deepEqual(browser("required_reverse_tangent",request),native("required_reverse_tangent",request));
  const search = { entitlement: proEntitlement, inputs: request.inputs,
    search: { mode: "both", distance_ft: 1000, angle_1: 10, angle_2: "10°35'43.7\"", preferred_1: 3000, preferred_2: 3500 } };
  const found = browser("suggest_reverse_radii", search);
  // Native and wasm libm can differ by an ulp when solving a tangent boundary.
  const comparable = value => JSON.parse(JSON.stringify(value, (_, field) =>
    typeof field === "number" && Number.isFinite(field) ? Number(field.toFixed(8)) : field));
  assert.deepEqual(comparable(found), comparable(native("suggest_reverse_radii", search)));
  assert.equal(found.status, "fits");
  assert.deepEqual(found.suggested_pair.radii_ft, [3000, 3500]);
}
for (const mode of ["coordinated", "independent"]) {
  const request={entitlement:proEntitlement,radius_1:4000,radius_2:3000,inputs:{criteria_profile:"aashto",speed:65,
    roadway:"divided_case_ii",case_ii_geometry_mode:"shared_corridor",case_ii_placement_mode:mode,
    runoff_tangent_percent:50,circular_placement_basis:"runoff_runout",
    case_ii:Object.fromEntries(["left","right"].map(side=>[side,{lane_count:side==="left"?2:4,lane_width:12,
      pivot_offset:side==="left"?-12:12,initial_slope:side==="left"?-.02:.02,
      runoff_tangent_percent:50,circular_placement_basis:"runoff_runout"}]))}};
  assert.deepEqual(browser("required_reverse_tangent",request),native("required_reverse_tangent",request));
}
for (const direction of ["left", "right"]) {
  const request = { entitlement: proEntitlement, inputs: {
    criteria_profile: "aashto-green-book-2018-2019-10", roadway: "divided_case_ii", pc: "1000", pt: "3000", curve_direction: direction,
    case_ii: { left: { speed: 65, radius: 3000, lane_count: 4, lane_width: 12, pivot_offset: -20, runoff_tangent_percent: 70 },
      right: { speed: 65, radius: 3000, lane_count: 4, lane_width: 12, pivot_offset: 20, runoff_tangent_percent: 70 } },
  } };
  const result = browser("calculate", request);
  assert.deepEqual(result, native("calculate", request));
  const corridor = { entitlement: proEntitlement, curves: [{ results: result.results, meta: { curve_direction: direction } }] };
  assert.deepEqual(browser("corridor_diagram", corridor), native("corridor_diagram", corridor));
  assert.deepEqual(browser("required_spiral_lengths", request), native("required_spiral_lengths", request));
  const inspection = { entitlement: proEntitlement, results: result.results, direction, station: 1000 };
  assert.deepEqual(browser("diagram_lookup", inspection), native("diagram_lookup", inspection));
  assert.equal(browser("diagram_lookup", inspection).cross_section.pivots.length, 2);
  // Exercise the worker conversion and the JSON request back to Python, not only Python's JSON output.
  pyodide.globals.set("aashto_payload", JSON.stringify(request));
  const message = structuredClone(convertWorkerResult(pyodide.runPython('super_service.dispatch_safe("calculate", aashto_payload)')));
  assert.equal(message.ok, true);
  assert.equal(message.result.results.carriageways.left.friction, null);
  assert.deepEqual(JSON.parse(JSON.stringify(message.result)), JSON.parse(JSON.stringify(result)));
  const curves = [{ results: message.result.results, meta: { curve_direction: direction } }];
  const saved = browser("project_save", { entitlement: proEntitlement, project: { version: 6, vars: request.inputs, curves } });
  const loaded = browser("project_load", { entitlement: proEntitlement, content: saved }).project;
  assert.deepEqual(loaded.curves.map(curve => curve.results), JSON.parse(JSON.stringify(curves.map(curve => curve.results))));
  for (const operation of ["export_pdf", "export_detail_dxf"]) {
    assert.ok(browser(operation, { entitlement: proEntitlement, curves: loaded.curves }).content.length > 1000);
  }
  loaded.curves[0].results.carriageways.left.Lr += 1;
  assert.throws(() => browser("export_pdf", { entitlement: proEntitlement, curves: loaded.curves }), /recalculate both carriageways/);
}
for (const direction of ["left", "right"]) {
  const request = {entitlement:proEntitlement, inputs:{criteria_profile:aashtoInputs.criteria_profile,
    roadway:"divided_case_ii",case_ii_geometry_mode:"shared_corridor",case_ii_placement_mode:"coordinated",
    radius:4000,curve_direction:direction,pc:"100+00",pt:"110+00",max_superelevation:8,
    runoff_tangent_percent:50,circular_placement_basis:"runoff_runout",
    case_ii:Object.fromEntries(["left","right"].map(side=>[side,{speed:65,lane_count:4,lane_width:12,
      initial_slope:side==="left"?-.02:.02,pivot_offset:side==="left"?-12:12}]))}};
  const calculation = browser("calculate",request);
  assert.deepEqual(calculation,native("calculate",request));
  for (const child of Object.values(calculation.results.carriageways)) {
    assert.equal(child.full_super_ft,10192);
    assert.equal(child.full_super_out_ft,10808);
    assert.equal(child.radius_provenance.source,"baseline_offset");
  }
  const saved=browser("project_save",{entitlement:proEntitlement,project:{version:7,vars:request.inputs,last_results:calculation.results}});
  const loaded=browser("project_load",{entitlement:proEntitlement,content:saved});
  assert.equal(loaded.project.vars.case_ii_geometry_mode,"shared_corridor");
  assert.deepEqual(browser("diagram_lookup",{entitlement:proEntitlement,results:loaded.project.last_results,station:10192,direction}),
    native("diagram_lookup",{entitlement:proEntitlement,results:loaded.project.last_results,station:10192,direction}));
}
const rampFactorRequest={entitlement:proEntitlement,inputs:{...aashtoInputs,roadway:"one_way",initial_section:"single_slope",
  initial_slope:.02,rotation_axis:"left_edge",lane_widths:"12,12",speed:65,radius:3000,pt:3000}};
const rampFactors=browser("calculate",rampFactorRequest);
assert.deepEqual(rampFactors,native("calculate",rampFactorRequest));
assert.equal(rampFactors.results.bw,.75);
assert.ok(Math.abs(rampFactors.results.Lr-216)<1e-9);
assert.ok(Math.abs(rampFactors.results.Lt-72)<1e-9);
const spacingXml = await readFile(new URL("../../tests/fixtures/reverse_spacing_synthetic.xml", import.meta.url), "utf8");
const spacingInputs = { speed: "30", e_manual: "0.06", Lr_manual: "100", Lt_manual: "25" };
const spacingCurves = browser("build_all_landxml_curves", { entitlement: proEntitlement, content: spacingXml, shared_inputs: spacingInputs });
const selectionRequest = { entitlement: proEntitlement, content: spacingXml, shared_inputs: spacingInputs, excluded_curve_indexes: [0] };
const selectedCurves = browser("build_all_landxml_curves", selectionRequest);
assert.deepEqual(selectedCurves, native("build_all_landxml_curves", selectionRequest));
assert.equal(selectedCurves.length, 1);
assert.equal(selectedCurves[0].meta.landxml_curve_index, 1);
const individualRequest = { entitlement: proEntitlement, content: spacingXml, shared_inputs: spacingInputs,
  curve_inputs: { "1": { speed: "35", override_standard_placement: true,
    circular_placement_basis: "runoff_runout", runoff_tangent_percent: "40" } } };
const individualCurves = browser("build_all_landxml_curves", individualRequest);
assert.deepEqual(individualCurves, native("build_all_landxml_curves", individualRequest));
assert.equal(individualCurves[0].results.inputs.speed_mph, 30);
assert.equal(individualCurves[1].results.inputs.speed_mph, 35);
assert.equal(individualCurves[1].results.calculation_metadata.criteria.circular_placement.tangent_percent, 70);
assert.equal(individualCurves[1].results.inputs.runoff_tangent_percent, undefined);
const multiXml = spacingXml.replace(/(<Alignment\b[\s\S]*?<\/Alignment>)/, "$1$1");
const multiRequest = { ...selectionRequest, content: multiXml, alignment_index: 1 };
assert.deepEqual(browser("parse_landxml", multiRequest), native("parse_landxml", multiRequest));
assert.equal(browser("parse_landxml", multiRequest).source.alignment_index, 1);
assert.equal(browser("parse_landxml", multiRequest).alignments.length, 2);
const multiCurves = browser("build_all_landxml_curves", multiRequest);
assert.deepEqual(multiCurves, native("build_all_landxml_curves", multiRequest));
assert.deepEqual(browser("corridor_qa", { ...multiRequest, curves: multiCurves }), native("corridor_qa", { ...multiRequest, curves: multiCurves }));
for (const curves of [[], spacingCurves]) {
  const request = { entitlement: proEntitlement, content: spacingXml, curves, shared_inputs: spacingInputs };
  const report = browser("corridor_qa", request);
  assert.deepEqual(report, native("corridor_qa", request));
  const overlap = report.findings.find(finding => finding.reverse_curve_candidate);
  assert.equal(overlap.overlap_ft, 170);
  assert.equal(overlap.basis, curves.length ? "calculated_lane_events" : "current_inputs_preview");
}
// Run the public synthetic boundary/selection cases in the browser engine too.
pyodide.FS.writeFile("/app/test_aashto_criteria.py", await readFile(new URL("../../test_aashto_criteria.py", import.meta.url), "utf8"), { encoding: "utf8" });
pyodide.FS.writeFile("/app/test_super_cross_section.py", await readFile(new URL("../../test_super_cross_section.py", import.meta.url), "utf8"), { encoding: "utf8" });
pyodide.runPython(`
import unittest
from test_super_cross_section import CrossSectionTests
section_checks = unittest.TestResult()
unittest.defaultTestLoader.loadTestsFromTestCase(CrossSectionTests).run(section_checks)
assert section_checks.wasSuccessful(), repr(section_checks.errors + section_checks.failures)
`);
for (const overrides of [{}, { rotation_axis: "left_edge", curve_direction: "right" },
  { roadway: "one_way", initial_section: "single_slope", initial_slope: "0.02", lane_widths: "11,11,11", rotation_axis: "right_edge" }]) {
  const request = { entitlement: proEntitlement, inputs: { ...aashtoInputs, ...overrides } };
  const { results } = browser("calculate", request);
  const diagramRequest = { entitlement: proEntitlement, results, direction: overrides.curve_direction || "left" };
  assert.deepEqual(browser("curve_diagram", diagramRequest), native("curve_diagram", diagramRequest));
  for (const station of [results.pnc_ft, results.zero_crown_ft, results.full_super_ft, (results.zero_crown_ft + results.full_super_ft) / 2]) {
    const inspection = { ...diagramRequest, station };
    assert.deepEqual(browser("diagram_lookup", inspection), native("diagram_lookup", inspection));
  }
}
pyodide.runPython(`
import unittest
from test_aashto_criteria import TableSelectionTests, AASHTOTests
selection_checks = unittest.TestResult()
unittest.defaultTestLoader.loadTestsFromTestCase(TableSelectionTests).run(selection_checks)
assert selection_checks.wasSuccessful(), repr(selection_checks.errors + selection_checks.failures)
assert selection_checks.testsRun > 0
sign_checks = unittest.TestResult()
for name in ('test_ramp_display_signs_preserve_physical_lane_events',
             'test_saved_ramp_labels_refresh_without_changing_engineering_results'):
    AASHTOTests(name).run(sign_checks)
assert sign_checks.wasSuccessful(), repr(sign_checks.errors + sign_checks.failures)
`);
console.log("Synthetic AASHTO automatic table-selection checks passed in Pyodide.");

pyodide.FS.mkdirTree("/app/tests/fixtures");
pyodide.FS.writeFile("/app/tests/fixtures/compound_synthetic.xml", await readFile(new URL("../../tests/fixtures/compound_synthetic.xml", import.meta.url), "utf8"));
pyodide.FS.writeFile("/app/test_compound_transitions.py", await readFile(new URL("../../test_compound_transitions.py", import.meta.url), "utf8"));
pyodide.FS.writeFile("/app/tests/fixtures/reverse_spacing_synthetic.xml", spacingXml);
pyodide.FS.writeFile("/app/test_super_qa.py", await readFile(new URL("../../test_super_qa.py", import.meta.url), "utf8"));
pyodide.runPython(`
from test_compound_transitions import CompoundTransitionTests
compound_checks = unittest.TestResult()
unittest.defaultTestLoader.loadTestsFromTestCase(CompoundTransitionTests).run(compound_checks)
assert compound_checks.wasSuccessful(), repr(compound_checks.errors + compound_checks.failures)
from test_super_qa import ReverseSpacingTests
reverse_checks = unittest.TestResult()
ReverseSpacingTests('test_single_slope_reverse_pair_checks_initial_section_recovery').run(reverse_checks)
assert reverse_checks.wasSuccessful(), repr(reverse_checks.errors + reverse_checks.failures)
assert compound_checks.testsRun > 0
`);
const compoundXml = await readFile(new URL("../../tests/fixtures/compound_synthetic.xml", import.meta.url), "utf8");
const compoundRequest = { entitlement: proEntitlement, content: compoundXml, shared_inputs: {
  ...aashtoInputs, speed: "45", e_manual: "0.05", Lr_manual: "200", Lt_manual: "100",
} };
let compoundCurves = browser("build_all_landxml_curves", compoundRequest);
assert.deepEqual(compoundCurves, native("build_all_landxml_curves", compoundRequest));
const compoundEdit = { entitlement: proEntitlement, curves: compoundCurves, curve_index: 0,
  inputs: { ...compoundCurves[0].results.inputs, speed: "45", radius: "1000", e_manual: "0.03" } };
const editedCompound = browser("calculate", compoundEdit);
assert.deepEqual(editedCompound, native("calculate", compoundEdit));
compoundCurves[0].results = editedCompound.results;
const compoundCoordination = { entitlement: proEntitlement, curves: compoundCurves, pairs: [] };
compoundCurves = browser("coordinate_reverse_curves", compoundCoordination);
assert.deepEqual(compoundCurves, native("coordinate_reverse_curves", compoundCoordination));
assert.ok(Math.abs(compoundCurves[0].results.compound_curve_transitions.exit.length_ft - 80) < 1e-7);
const compoundQa = { ...compoundRequest, curves: compoundCurves };
assert.deepEqual(browser("corridor_qa", compoundQa), native("corridor_qa", compoundQa));
console.log("Compound runoff regression checks and native/Pyodide batch, edit, coordination, and QA parity passed.");

for (const maximum of [4, 6, 8, 10, 12]) {
  const request = { entitlement: proEntitlement, inputs: {
    ...aashtoInputs, e_manual: "", speed: 40, radius: 1824.076,
    max_superelevation: maximum, area: maximum === 4 ? "urban_freeway" : "rural",
  } };
  const result = browser("calculate", request);
  assert.deepEqual(result, native("calculate", request), `Embedded AASHTO ${maximum}% parity`);
  assert.equal(result.results.calculation_metadata.criteria_workbook.storage, "embedded_python");
  if (maximum === 8) assert.deepEqual([result.results.e, result.results.Lr, result.results.Lt], [0.04, 84, 42]);
}
console.log("Embedded AASHTO criteria passed native/Pyodide parity for all five maxima without a workbook.");

for (const maximum of [4, 6, 8, 10, 12]) {
  const request = { entitlement: proEntitlement, inputs: {
    ...aashtoInputs, e_manual: "", speed: 40, radius: 1824.076,
    max_superelevation: maximum, area: maximum === 4 ? "urban_freeway" : "rural",
    pc: "", pt: "", ts: "", st: "", alignment_type: "spiral", runoff_tangent_percent: "",
  } };
  const check = browser("required_spiral_lengths", request);
  assert.deepEqual(check, native("required_spiral_lengths", request));
  assert.equal(check.result_type, "spiral_length_check");
  assert.equal(check.minimum_spiral_on_tangent_ft, check.Lr);
  assert.equal(check.minimum_spiral_in_spiral_ft, check.Lr + check.Lt);
  assert.equal(check.alignment_anchors, undefined);
}
console.log("Manual spiral length checks passed native/Pyodide parity for all five maxima without stations.");

for (const maximum of [4, 6, 8, 10, 12]) {
  for (const direction of ["left", "right"]) {
    for (const radius of [5000, 30000]) {
      const request = { entitlement: proEntitlement, inputs: {
        ...aashtoInputs, e_manual: "", speed: 45, radius, max_superelevation: maximum,
        area: maximum === 4 ? "urban_freeway" : "rural", curve_direction: direction,
        roadway: "one_way", initial_section: "single_slope", initial_slope: "0.02",
        lane_widths: "12,12", rotation_axis: "right_edge", pc: "", pt: "", ts: "", st: "",
      } };
      const check = browser("required_spiral_lengths", request);
      assert.deepEqual(check, native("required_spiral_lengths", request));
      if (radius === 30000 || (direction === "right" && maximum <= 8)) {
        assert.equal(check.no_transition_required, true);
        assert.equal(check.Lr, 0);
        assert.equal(check.Lt, 0);
        assert.equal(check.section_transition.target_signed_slope, 0.02);
      } else if (direction === "left" && maximum <= 8) {
        assert.equal(check.Lr, 67.5);
        assert.equal(check.Lt, 67.5);
      }
    }
  }
}
const retainedRampRequest = { entitlement: proEntitlement, inputs: {
  ...aashtoInputs, e_manual: "", speed: 45, radius: 5000, max_superelevation: 8,
  roadway: "one_way", initial_section: "single_slope", lane_widths: "12",
  rotation_axis: "left_edge", initial_slope: "0.02", curve_direction: "right", runoff_tangent_percent: "",
} };
const retainedRamp = browser("calculate", retainedRampRequest);
assert.deepEqual(retainedRamp, native("calculate", retainedRampRequest));
const retainedCurve = { results: retainedRamp.results, meta: { curve_direction: "right" } };
const retainedExport = { entitlement: proEntitlement, curves: [retainedCurve] };
assert.deepEqual(browser("export_ord_csv", retainedExport), native("export_ord_csv", retainedExport));
assert.deepEqual(browser("lookup", { results: retainedRamp.results, direction: "right", station: "1000" }), native("lookup", { results: retainedRamp.results, direction: "right", station: "1000" }));
console.log("Single-slope NC/RC and retained ramp exports passed native/Pyodide parity.");

const wideRampRequest = { entitlement: proEntitlement, inputs: {
  ...aashtoInputs, e_manual: "", pc: "10+00", pt: "15+00", speed: 45, radius: 700,
  max_superelevation: 8, roadway: "one_way", initial_section: "single_slope",
  lane_widths: "16", rotation_axis: "left_edge", initial_slope: "0.02",
  curve_direction: "right", runoff_tangent_percent: 50,
} };
const wideRamp = browser("calculate", wideRampRequest);
assert.deepEqual(wideRamp, native("calculate", wideRampRequest));
assert.equal(wideRamp.results.Lr, 180);
const wideRampExport = { entitlement: proEntitlement, curves: [{ results: wideRamp.results, meta: { curve_direction: "right" } }] };
for (const engine of [native, browser]) {
  const report = engine("export_pdf", wideRampExport);
  const text = execFileSync(nativePython, ["-c",
    "import io,sys; from pypdf import PdfReader; print(' '.join(' '.join(p.extract_text() for p in PdfReader(io.BytesIO(sys.stdin.buffer.read())).pages).split()))"],
  { input: Buffer.from(report.content), encoding: "utf8" });
  for (const phrase of ["Criteria AASHTO Green Book 2018 (October 2019 errata)", "Rotated width (max) 16.00 ft", "Lane-width ratio (to 12 ft) 1.3333", "Lane adjustment factor 1.0000"]) {
    assert.ok(text.includes(phrase), phrase);
  }
  assert.doesNotMatch(text, /embedded_python|SHA-256/);
  assert.ok(!text.includes(wideRamp.results.calculation_metadata.criteria_workbook.file_sha256));
}
console.log("16-ft ramp PDF values and criteria labels passed native/Pyodide checks.");

// Independently compare the embedded data with the private reviewed source when available.
let localWorkbook;
try {
  localWorkbook = await readFile(new URL("../../local/references/AASHTO Super Tables.xlsx", import.meta.url));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  console.log("Licensed AASHTO workbook absent: private table parity skipped; synthetic selection cases passed.");
}
if (localWorkbook) {
  const payload = { content_base64: localWorkbook.toString("base64") };
  const pack = browser("import_aashto_workbook", payload);
  assert.deepEqual(pack, native("import_aashto_workbook", payload));
  for (const maximum of [4, 6, 8, 10, 12]) {
    const request = { entitlement: proEntitlement, inputs: {
      ...aashtoInputs, aashto_tables: pack, e_manual: "", speed: 40, radius: 1824.076,
      max_superelevation: maximum, area: maximum === 4 ? "urban_freeway" : "rural",
    } };
    const result = browser("calculate", request);
    assert.deepEqual(result, native("calculate", request), `Automatic AASHTO ${maximum}% parity`);
    if (maximum === 8) assert.equal(result.results.e, 0.04);
  }
  console.log("Local AASHTO workbook import and automatic rates passed native/Pyodide parity for all five maxima.");
}
const aashtoCases = [
  ...[4, 6, 8, 10, 12].map(maximum => ({ max_superelevation: maximum, e_manual: String(maximum/100), area: maximum===4 ? "urban_freeway" : "rural" })),
  ...[0, 25, 50, 100].map(percent => ({ runoff_tangent_percent: percent })),
  ...[0, 25, 50, 100].map(percent => ({ circular_placement_basis: "runoff_runout", runoff_tangent_percent: percent })),
  ...["left", "right"].flatMap(direction => ["centerline", "left_edge", "right_edge"].map(pivot => ({ curve_direction: direction, rotation_axis: pivot }))),
  ...["on_tangent", "in_spiral"].map(placement => ({ alignment_type: "spiral", ts: "700", st: "2250", runout_placement: placement, acknowledge_spiral_override: true })),
  ...["-0.02", "0.02"].map(slope => ({ roadway: "one_way", initial_section: "single_slope", lane_widths: "12", rotation_axis: "left_edge", initial_slope: slope })),
];
for (const changes of aashtoCases) {
  const request = { entitlement: proEntitlement, inputs: { ...aashtoInputs, ...changes } };
  assert.deepEqual(browser("calculate", request), native("calculate", request), `AASHTO native/Pyodide parity: ${JSON.stringify(changes)}`);
}
for (const profile of ["mdot", "tdot"]) {
  const request = { entitlement: proEntitlement, inputs: { ...aashtoInputs,
    criteria_profile: profile, speed: "45", radius: "1000", e_manual: "",
    override_standard_placement: true, circular_placement_basis: "runoff_runout", runoff_tangent_percent: "50" } };
  assert.deepEqual(browser("calculate", request), native("calculate", request), `${profile} total-transition placement parity`);
}
const ramp = browser("calculate", { entitlement: proEntitlement, inputs: { ...aashtoInputs, roadway: "one_way", initial_section: "single_slope", lane_widths: "12", rotation_axis: "left_edge" } });
const rampCurve = { results: ramp.results, meta: { curve_direction: "left" } };
const rampExport = { entitlement: proEntitlement, curves: [rampCurve] };
assert.deepEqual(browser("export_ord_csv", rampExport), native("export_ord_csv", rampExport));
assert.deepEqual(Object.keys(browser("lookup", { results: ramp.results, direction: "left", station: "1000" }).station.slopes), ["Lane 1"]);
const syntheticXml = execFileSync(nativePython, ["-c", "from test_aashto_criteria import synthetic_alignment; print(synthetic_alignment(200,300,'right')[0],end='')"], { cwd: new URL("../../", import.meta.url), encoding: "utf8" });
assert.deepEqual(browser("parse_landxml", { entitlement: proEntitlement, content: syntheticXml, filename: "synthetic.xml" }), native("parse_landxml", { entitlement: proEntitlement, content: syntheticXml, filename: "synthetic.xml" }));
pyodide.globals.set("synthetic_spiral_xml", syntheticXml);
const coordinates = pyodide.runPython("[super_service.super_landxml.parse_landxml_text(synthetic_spiral_xml).xy_at_station(s) for s in (700,1100,1400)]");
const xy = coordinates.toJs({ create_proxies: false }); coordinates.destroy();
const expectedXy = JSON.parse(execFileSync(nativePython, ["-c", "import json,super_landxml,sys; d=super_landxml.parse_landxml_text(sys.stdin.read()); print(json.dumps([d.xy_at_station(s) for s in (700,1100,1400)]))"], { cwd: new URL("../../", import.meta.url), input: syntheticXml, encoding: "utf8" }));
xy.forEach((point,i) => point.forEach((value,j) => assert.ok(Math.abs(value-expectedXy[i][j])<1e-7)));

const payload = JSON.stringify({
  entitlement: freeEntitlement,
  inputs: {
    pc: "10+00", pt: "12+00", speed: "45", radius: "1000",
    facility: "centerline", area: "rural", lane_width: "12",
    lanes_rotated: "2", normal_crown: "0.02", curve_direction: "right",
  },
});
pyodide.globals.set("payload", payload);
const calculationProxy = pyodide.runPython(`super_service.dispatch("calculate", payload)`);
const calculation = calculationProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
calculationProxy.destroy();

pyodide.globals.set("pro_calculation_payload", JSON.stringify({
  entitlement: proEntitlement,
  inputs: JSON.parse(payload).inputs,
}));
const proCalculationProxy = pyodide.runPython(`super_service.dispatch("calculate", pro_calculation_payload)`);
const proCalculation = proCalculationProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
proCalculationProxy.destroy();
assert.deepEqual(proCalculation, calculation, "Entitlement tier must not alter an authorized calculation");

assert.deepEqual(
  {
    e: calculation.results.e,
    Lr: calculation.results.Lr,
    Lt: calculation.results.Lt,
    reverse_crown_ft: calculation.results.reverse_crown_ft,
    full_super_ft: calculation.results.full_super_ft,
  },
  { e: 0.08, Lr: 178, Lt: 44, reverse_crown_ft: 875.4, full_super_ft: 1053.4 },
);
assert.ok(calculation.lanes.left.length > 0);
assert.ok(calculation.lanes.right.length > 0);

pyodide.globals.set("pc_pt_regression_payload", JSON.stringify({
  entitlement: freeEntitlement,
  inputs: {
    pc: "20+08.438", pt: "30+07.098", speed: "25", radius: "1250",
    facility: "centerline", area: "rural", lane_width: "12", lanes_rotated: "2",
    normal_crown: "0.02", e_manual: "0.026", curve_direction: "right",
  },
}));
const pcPtRegressionProxy = pyodide.runPython(`super_service.dispatch("calculate", pc_pt_regression_payload)`);
const pcPtRegression = pcPtRegressionProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
pcPtRegressionProxy.destroy();
for (const [lane, expected] of [[pcPtRegression.lanes.left, 1.82], [pcPtRegression.lanes.right, -2]]) {
  assert.ok(Math.abs(lane.find((row) => row.label === "PC").slope_pct - expected) < 1e-9);
  assert.ok(Math.abs(lane.find((row) => row.label === "PT").slope_pct - expected) < 1e-9);
}
const insideEntryNc = pcPtRegression.lanes.right.find((row) => row.event_type === "Normal crown");
const insidePc = pcPtRegression.lanes.right.find((row) => row.label === "PC");
const insideRotation = pcPtRegression.lanes.right.find((row) => row.label === "BEGIN ROTATION");
assert.ok(insideEntryNc.station_ft < insidePc.station_ft);
assert.ok(insideRotation.station_ft > insidePc.station_ft);

pyodide.globals.set("diagram_payload", JSON.stringify({ results: calculation.results, direction: "right" }));
const diagramProxy = pyodide.runPython(`super_service.dispatch("curve_diagram", diagram_payload)`);
const diagram = diagramProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
diagramProxy.destroy();
assert.ok(diagram.profiles.left.length > 0);
assert.ok(diagram.markers.some((marker) => marker.kind === "PC"));

pyodide.globals.set("corridor_diagram_payload", JSON.stringify({
  curves: [
    { results: calculation.results, meta: { curve_name: "Curve A", curve_direction: "right" } },
    { results: calculation.results, meta: { curve_name: "Curve B", curve_direction: "left" } },
  ],
}));
const corridorDiagramProxy = pyodide.runPython(`super_service.dispatch("corridor_diagram", corridor_diagram_payload)`);
const corridorDiagram = corridorDiagramProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
corridorDiagramProxy.destroy();
assert.equal(corridorDiagram.curve_count, 2);
assert.deepEqual(corridorDiagram.curves.map((curve) => curve.curve_name), ["Curve A", "Curve B"]);

const reverseCurvePayload = {
  entitlement: proEntitlement,
  enabled: true,
  pairs: [[0, 1]],
  curves: [
    { results: structuredClone(calculation.results), meta: { curve_name: "Curve A", curve_direction: "right" } },
    { results: structuredClone(calculation.results), meta: { curve_name: "Curve B", curve_direction: "left" } },
  ],
};
reverseCurvePayload.curves[0].results.pt_ft = 1200;
reverseCurvePayload.curves[1].results.pc_ft = 1500;
reverseCurvePayload.curves[1].results.full_super_ft = 1553.4;
pyodide.globals.set("reverse_curve_payload", JSON.stringify(reverseCurvePayload));
const reverseCurveProxy = pyodide.runPython(`super_service.dispatch("coordinate_reverse_curves", reverse_curve_payload)`);
const reverseCurves = reverseCurveProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
reverseCurveProxy.destroy();
assert.equal(reverseCurves[0].results.full_super_out_ft, calculation.results.full_super_out_ft);
assert.equal(reverseCurves[1].results.full_super_ft, 1553.4);
assert.equal(reverseCurves[0].results.reverse_curve_coordination.checks[0].status, "coordinated");
assert.equal(reverseCurves[0].results.reverse_curve_coordination.checks[0].transition_rate_status, "standard");
assert.ok(["normal_crown_hold", "standard_rate_intersection"].includes(
  reverseCurves[0].results.reverse_curve_coordination.checks[0].lanes.left.mode,
));

pyodide.globals.set("free_reverse_curve_payload", JSON.stringify({ ...reverseCurvePayload, entitlement: freeEntitlement }));
const freeReverseCurveProxy = pyodide.runPython(`super_service.dispatch_safe("coordinate_reverse_curves", free_reverse_curve_payload)`);
const freeReverseCurve = freeReverseCurveProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
freeReverseCurveProxy.destroy();
assert.equal(freeReverseCurve.ok, false);
assert.equal(freeReverseCurve.error.type, "EntitlementRequiredError");

const tdotRequest = {
  entitlement: proEntitlement,
  inputs: {
    criteria_profile: "tdot-rd18-2026-10-30",
    pc: "10+00", pt: "20+00", speed: "60", radius: "1200",
    facility: "undivided", area: "rural", lane_width: "12",
    lanes_rotated: "2", normal_crown: "0.02", curve_direction: "left",
  },
};
pyodide.globals.set("free_tdot_payload", JSON.stringify({
  ...tdotRequest,
  entitlement: freeEntitlement,
}));
const freeTdotProxy = pyodide.runPython(`super_service.dispatch_safe("calculate", free_tdot_payload)`);
const freeTdot = freeTdotProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
freeTdotProxy.destroy();
assert.equal(freeTdot.ok, false);
assert.equal(freeTdot.error.type, "EntitlementRequiredError");

const tdot = browser("calculate", tdotRequest);
assert.deepEqual(tdot, native("calculate", tdotRequest));
assert.equal(tdot.results.calculation_metadata.criteria.profile_id, "tdot-rd18-2026-10-30");
assert.deepEqual(
  { e: tdot.results.e, Lr: tdot.results.Lr },
  { e: 0.08, Lr: 192 },
);
assert.ok(tdot.lanes.left.length > 0);
assert.ok(tdot.lanes.right.length > 0);

const tdotProject = browser("project_save", {
  entitlement: proEntitlement,
  project: { version: 7, vars: tdotRequest.inputs, last_results: tdot.results },
});
const restoredTdot = browser("project_load", {
  entitlement: proEntitlement, content: tdotProject,
}).project;
assert.equal(restoredTdot.vars.criteria_profile, tdotRequest.inputs.criteria_profile);
assert.equal(restoredTdot.last_results.Lr, 192);

const landxmlPayload = JSON.stringify({
  entitlement: proEntitlement,
  filename: "tdot-coordinate-test.xml",
  content: `<?xml version="1.0"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">
  <Units><Imperial linearUnit="USSurveyFoot" /></Units>
  <CoordinateSystem horizontalDatum="NAD83(2011)" horizontalCoordinateSystemName="TN83/2011F" />
  <Alignments><Alignment name="TDOT Test" length="100" staStart="0"><CoordGeom>
    <Line length="100"><Start>500000 1200000 0</Start><End>500100 1200000 0</End></Line>
  </CoordGeom></Alignment></Alignments>
</LandXML>`,
});
pyodide.globals.set("landxml_payload", landxmlPayload);
const landxmlProxy = pyodide.runPython(`super_service.dispatch("parse_landxml", landxml_payload)`);
const landxml = landxmlProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
landxmlProxy.destroy();
assert.equal(landxml.summary.coordinate_system.status, "recognized");
assert.equal(landxml.summary.coordinate_system.code, "6576");
assert.equal(landxml.summary.coordinate_system.preserve_xy, true);

const corridorContent = `<?xml version="1.0"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">
  <Units><Imperial linearUnit="USSurveyFoot" /></Units>
  <Alignments><Alignment name="QA Test" length="2785.398" staStart="0"><CoordGeom>
    <Line length="1000"><Start>0 0 0</Start><End>0 1000 0</End></Line>
    <Curve rot="ccw" radius="500" length="785.398"><Start>0 1000 0</Start><Center>-500 1000 0</Center><End>-500 1500 0</End></Curve>
    <Line length="1000"><Start>-500 1500 0</Start><End>-500 2500 0</End></Line>
  </CoordGeom></Alignment></Alignments>
</LandXML>`;
const batchPayload = JSON.stringify({
  entitlement: proEntitlement,
  content: corridorContent,
  filename: "qa-test.xml",
  shared_inputs: { speed: "30", facility: "centerline", area: "rural", lane_width: "12", lanes_rotated: "2", normal_crown: "0.02" },
});
pyodide.globals.set("batch_payload", batchPayload);
const batchProxy = pyodide.runPython(`super_service.dispatch("build_all_landxml_curves", batch_payload)`);
const batchCurves = batchProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
batchProxy.destroy();
pyodide.globals.set("qa_payload", JSON.stringify({ entitlement: proEntitlement, content: corridorContent, filename: "qa-test.xml", curves: batchCurves }));
const qaProxy = pyodide.runPython(`super_service.dispatch("corridor_qa", qa_payload)`);
const qa = qaProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
qaProxy.destroy();
assert.equal(qa.status, "pass");
assert.equal(qa.curve_count, 1);

const cwContent = await readFile(new URL("../../tests/fixtures/cw_reverse_curve.xml", import.meta.url), "utf8");
pyodide.globals.set("cw_payload", JSON.stringify({
  entitlement: proEntitlement,
  content: cwContent,
  filename: "cw_reverse_curve.xml",
  shared_inputs: {
    speed: "65", facility: "centerline", area: "rural", lane_width: "12",
    lanes_rotated: "2", normal_crown: "0.02",
  },
}));
const cwProxy = pyodide.runPython(`super_service.dispatch("build_all_landxml_curves", cw_payload)`);
const cwCurves = cwProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
cwProxy.destroy();
assert.equal(cwCurves.length, 2);
pyodide.globals.set("cw_coordinate_payload", JSON.stringify({
  entitlement: proEntitlement,
  enabled: true,
  pairs: [[0, 1]],
  curves: cwCurves,
}));
const cwCoordinateProxy = pyodide.runPython(`super_service.dispatch("coordinate_reverse_curves", cw_coordinate_payload)`);
const coordinatedCwCurves = cwCoordinateProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
cwCoordinateProxy.destroy();
const cwCheck = coordinatedCwCurves[0].results.reverse_curve_coordination.checks[0];
assert.equal(cwCheck.status, "coordinated");
assert.ok(Math.abs(cwCheck.available_tangent_ft - 123) < 1e-6);
assert.ok(Math.abs(cwCheck.minimum_tangent_ft - 86.1) < 1e-6);
assert.equal(cwCheck.transition_rate_status, "standard");
assert.equal(cwCheck.lanes.left.mode, "normal_crown_hold");
assert.equal(cwCheck.lanes.right.mode, "normal_crown_hold");
assert.ok(cwCheck.lanes.left.normal_crown_hold.length_ft > 0);
assert.ok(cwCheck.lanes.right.normal_crown_hold.length_ft > 0);

pyodide.globals.set("plan_payload", JSON.stringify({ entitlement: proEntitlement, content: corridorContent, filename: "qa-test.xml", curves: batchCurves }));
const planProxy = pyodide.runPython(`super_service.dispatch("plan_view", plan_payload)`);
const plan = planProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
planProxy.destroy();
assert.ok(plan.entities.some((entity) => entity.type === "LINE"));
assert.ok(plan.entities.some((entity) => entity.type === "TEXT"));
assert.ok(
  plan.entities.some((entity) => entity.type === "TEXT" && entity.text_style === "Engineering Regular"),
  "Plan View should preserve the exported Engineering Regular text style",
);
assert.equal(plan.layers.ALI_DESIGN_ML_CURVES.color, 8);
assert.equal(plan.background, "#101010");
assert.equal(plan.curve_paths, undefined);

pyodide.globals.set("invalid_project_payload", JSON.stringify({ entitlement: proEntitlement, content: "" }));
const invalidProjectProxy = pyodide.runPython(`super_service.dispatch_safe("project_load", invalid_project_payload)`);
const invalidProject = invalidProjectProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
invalidProjectProxy.destroy();
assert.equal(invalidProject.ok, false);
assert.match(invalidProject.error.message, /not valid JSON/);
assert.doesNotMatch(invalidProject.error.message, /Traceback/);

pyodide.globals.set("excluded_qa_payload", JSON.stringify({
  entitlement: proEntitlement,
  content: corridorContent,
  filename: "qa-test.xml",
  curves: [],
  excluded_curve_indexes: [0],
}));
const excludedQaProxy = pyodide.runPython(`super_service.dispatch("corridor_qa", excluded_qa_payload)`);
const excludedQa = excludedQaProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
excludedQaProxy.destroy();
assert.equal(excludedQa.status, "pass");
assert.equal(excludedQa.curve_count, 0);
assert.equal(excludedQa.excluded_count, 1);

pyodide.globals.set("results_payload", JSON.stringify({
  entitlement: proEntitlement,
  curves: [{ results: calculation.results, meta: { curve_direction: "right" }, notes: "" }],
}));
const csvProxy = pyodide.runPython(`super_service.dispatch("export_ord_csv", results_payload)`);
const csv = csvProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
csvProxy.destroy();
assert.match(csv.content, /SuperelevationLane,Station,CrossSlope/);

const pdfProxy = pyodide.runPython(`super_service.dispatch("export_pdf", results_payload)`);
const pdf = pdfProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
pdfProxy.destroy();
assert.equal(String.fromCharCode(...pdf.content.slice(0, 4)), "%PDF");

const dxfProxy = pyodide.runPython(`super_service.dispatch("export_detail_dxf", results_payload)`);
const dxf = dxfProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
dxfProxy.destroy();
assert.match(new TextDecoder().decode(dxf.content), /SECTION/);

assert.deepEqual(manifest.calculators.crushed_stone_base.pyodide_packages, []);
assert.deepEqual(manifest.calculators.crushed_stone_base.micropip_packages, []);
const stonePyodide = await loadPyodide();
stonePyodide.FS.mkdirTree("/app");
for (const moduleName of manifest.calculators.crushed_stone_base.modules) {
  const slash = moduleName.lastIndexOf("/");
  if (slash >= 0) stonePyodide.FS.mkdirTree(`/app/${moduleName.slice(0, slash)}`);
  stonePyodide.FS.writeFile(`/app/${moduleName}`, await readFile(new URL(moduleName, runtimeRoot), "utf8"), { encoding: "utf8" });
}
await stonePyodide.runPythonAsync(`
import sys
sys.path.insert(0, "/app")
import vericivil_service
`);
stonePyodide.globals.set("stone_payload", JSON.stringify({
  segments: [{ name: "Mainline", length_ft: 100, pavement_width_ft: 20, shoulder_width_ft: 5, shoulder_slope_percent: 0, side_slope_h_to_v: 4, thickness_in: 6 }],
  tons_per_cubic_yard: 1.6875,
  waste_percent: 0,
}));
const stoneProxy = stonePyodide.runPython(
  `vericivil_service.dispatch_safe("crushed_stone_base", "calculate", stone_payload)`,
);
const stone = stoneProxy.toJs({ dict_converter: Object.fromEntries, create_proxies: false });
stoneProxy.destroy();
assert.equal(stone.ok, true);
assert.equal(stone.result.segments[0].equivalent_width_per_side_ft, 1);
assert.equal(stone.result.segments[0].equivalent_width_both_sides_ft, 2);
assert.equal(stone.result.totals.cubic_feet, 1600);
assert.equal(stone.result.totals.base_tons, 100);

const tdotSpiralInputs = {
  criteria_profile: "tdot", alignment_type: "spiral", area: "rural", speed: "60", radius: "5420",
};
for (const [operation, inputs] of [
  ["required_curve_lengths", tdotSpiralInputs],
  ["calculate", { ...tdotSpiralInputs, ts: "0", pc: "120", pt: "500", st: "620" }],
]) {
  const request = { entitlement: proEntitlement, inputs };
  const response = browser(operation, request);
  assert.deepEqual(response, native(operation, request));
  const result = response.results || response;
  assert.deepEqual([result.e, result.Lr, result.Lt], [0.03, 72, 48]);
  assert.equal(result.tangent_lengths.rows.roadway.approach_ft, 0);
  assert.equal(result.tangent_lengths.rows.roadway.departure_ft, 0);
}

console.log("Pyodide superelevation and crushed stone base parity passed.");
