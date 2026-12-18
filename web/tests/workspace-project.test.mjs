import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readProject, writeProject } from "../app/workspace-project.ts";

const content = "<LandXML>shared</LandXML>";
const sha256 = createHash("sha256").update(content).digest("hex");
const source = { filename: "shared.xml", content, sha256 };
const superelevation = { version: 7, vars: { alignment_review_required: true },
  landxml_source: { ...source, alignment_index: 2 } };
const guardrail = { format: "vericivil.guardrail", version: 1, values: { adt: "6,000" },
  landxml_source: source, drawing: { alignment_index: 0, bridge_start: "10+00 R2", shared: true } };
const legacyInstallation = { id: "guardrail-1", name: "Guardrail 1", alignment: "", station: "", notes: "" };
const guardrailV2 = { format: "vericivil.guardrail", version: 2, active_id: legacyInstallation.id,
  installations: [{ ...legacyInstallation, values: guardrail.values, drawing: guardrail.drawing, landxml_source: source }] };
const crushed_stone_base = { version: 1, density: "1.6", waste: "3", segments: [{ id: 1, name: "Run 1" }] };

test("portable projects deduplicate source text and preserve independent selections", async () => {
  const sections = { superelevation, guardrail, crushed_stone_base };
  const saved = writeProject(sections, "guardrail");
  assert.equal(saved.split(content).length, 2);
  const loaded = await readProject(saved);
  assert.equal(loaded.active, "guardrail");
  assert.deepEqual(loaded.sections, { ...sections, guardrail: guardrailV2 });
  assert.equal(loaded.legacy, false);

  const fromFreeBrowser = { ...loaded.sections, guardrail: { ...guardrail, values: { adt: "6,001" } } };
  const reopened = await readProject(writeProject(fromFreeBrowser, "guardrail"));
  assert.deepEqual(reopened.sections.superelevation, superelevation);
  assert.deepEqual(reopened.sections.crushed_stone_base, crushed_stone_base);
});

test("legacy files keep their own schemas and migrate without inheriting another tool's settings", async () => {
  const superProject = await readProject(JSON.stringify(superelevation));
  assert.deepEqual(superProject, { sections: { superelevation }, active: "superelevation", legacy: true });
  const oldGuardrail = { format: "vericivil.guardrail", version: 1, values: { adt: "6000", route_location: "SR 8" } };
  const migrated = await readProject(JSON.stringify(oldGuardrail));
  assert.deepEqual(migrated, { sections: { guardrail: { ...guardrailV2,
    installations: [{ ...legacyInstallation, station: "SR 8", values: oldGuardrail.values }] } }, active: "guardrail", legacy: true });
});

test("future, corrupt, foreign and incomplete projects fail before replacing the active project", async () => {
  const valid = writeProject({ superelevation, guardrail }, "guardrail");
  const parsed = JSON.parse(valid);
  const wrongHash = { ...parsed, landxml: { [sha256]: { content: content + "changed" } } };
  const missing = { ...parsed, landxml: {} };
  const wrongVersion = { ...parsed, version: 99 };
  const unknownTool = { ...parsed, calculators: { ...parsed.calculators, future: {} } };
  await assert.rejects(readProject(JSON.stringify(wrongHash)), /integrity/);
  await assert.rejects(readProject(JSON.stringify(missing)), /Missing embedded/);
  await assert.rejects(readProject(JSON.stringify(wrongVersion)), /Unsupported roadway project version/);
  await assert.rejects(readProject(JSON.stringify(unknownTool)), /cannot preserve/);
  await assert.rejects(readProject(JSON.stringify({ format: "foreign", version: 1, vars: {} })), /format/);
});

test("five MDOT input formats round-trip in a mixed project without touching protected sections", async () => {
  const meta={date:"2026-02-01",projectNumber:"0001",county:"Test",preparedBy:"Engineer"};
  const id={id:"001",station:"015+00.123"};
  const inlet={...id,side:"L",length:5,width:"4",height:"4",pavement:false,openings:[]};
  const pipe={span:24,rise:24,thickness:3,skew:0};
  const box={number:"002",station:id.station,side:"R",pipes:[pipe,pipe,pipe,pipe]};
  const inputs=[
    {...meta,schema:"ss2a-project-v1",inlets:[inlet]},
    {...meta,schema:"ss3-project-v1",inlets:[{...id,type:"SS-4",pipeId:1,height:"4"}]},
    {...meta,schema:"jb1-project-v1",boxes:[box]},
    {...meta,schema:"jb-project-v1",boxes:[{...box,type:"JB-2",worksheetNumber:"0004"}]},
    {app:"StrExc",version:1,name:"P",county:"",date:"",pipes:[{...id,size:"18",length:"",depth:"",fes:0}]}
  ];
  const sections={superelevation,guardrail,crushed_stone_base};
  for(const input of inputs) {
    const legacy=await readProject(JSON.stringify(input));
    assert.equal(legacy.legacy,true);
    if(input.schema==="jb1-project-v1") assert.equal(legacy.sections.junction.boxes[0].type,"JB-1");
    Object.assign(sections,legacy.sections);
    const restored=await readProject(writeProject(sections,legacy.active));
    assert.deepEqual(restored.sections,{ ...sections, guardrail: guardrailV2 });
    assert.equal(restored.active,legacy.active);
  }
  await assert.rejects(readProject(JSON.stringify({...inputs[1],inlets:[{}]})));
  await assert.rejects(readProject(JSON.stringify({...inputs[4],version:2})));
});


test("workspace version 9 preserves shared metadata and the selected calculator", async () => {
  const project = { name: "Road widening", number: "001234/301000", county: "Rankin" };
  const saved = writeProject({}, "guardrail", project);
  assert.equal(JSON.parse(saved).version, 9);
  const reopened = await readProject(saved);
  assert.deepEqual(reopened.project, project);
  assert.equal(reopened.active, "guardrail");
  await assert.rejects(readProject(saved.replace('"001234/301000"', '1234')), /Invalid shared project information/);
});


test("Guardrail installations preserve their IDs, active record, and shared or separate drawings", async () => {
  const ramp = "<LandXML>ramp</LandXML>";
  const rampSource = { filename: "ramp.xml", content: ramp, sha256: createHash("sha256").update(ramp).digest("hex") };
  const rows = [
    guardrailV2.installations[0],
    { ...legacyInstallation, id: "ramp", name: "Ramp", alignment: "Ramp E", station: "9+50",
      notes: "Private drawing", values: { adt: "7000" }, drawing: { alignment_index: 1, bridge_start: "9+50" }, landxml_source: rampSource },
    { ...legacyInstallation, id: "copy", name: "Mainline copy", values: { adt: "4000" }, landxml_source: source },
    { ...legacyInstallation, id: "no-file", name: "Standalone", values: { adt: "2500" } },
  ];
  const section = { ...guardrailV2, active_id: "ramp", installations: rows };
  const saved = writeProject({ superelevation, guardrail: section }, "guardrail");
  const json = JSON.parse(saved);
  assert.equal(Object.keys(json.landxml).length, 2);
  assert.equal(saved.split(content).length, 2);
  assert.deepEqual((await readProject(saved)).sections.guardrail, section);
  json.calculators.guardrail.installations[1].side = "Both sides";
  assert.deepEqual((await readProject(JSON.stringify(json))).sections.guardrail, section);

  delete json.landxml[rampSource.sha256];
  await assert.rejects(readProject(JSON.stringify(json)), /Missing embedded/);
  await assert.rejects(readProject(writeProject({ guardrail: { ...section, installations: [rows[0], rows[0]] } }, "guardrail")), /Invalid Guardrail/);
});
