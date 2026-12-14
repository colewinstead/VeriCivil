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
const crushed_stone_base = { version: 1, density: "1.6", waste: "3", segments: [{ id: 1, name: "Run 1" }] };

test("portable projects deduplicate source text and preserve independent selections", async () => {
  const sections = { superelevation, guardrail, crushed_stone_base };
  const saved = writeProject(sections, "guardrail");
  assert.equal(saved.split(content).length, 2);
  const loaded = await readProject(saved);
  assert.equal(loaded.active, "guardrail");
  assert.deepEqual(loaded.sections, sections);
  assert.equal(loaded.legacy, false);

  const fromFreeBrowser = { ...loaded.sections, guardrail: { ...guardrail, values: { adt: "6,001" } } };
  const reopened = await readProject(writeProject(fromFreeBrowser, "guardrail"));
  assert.deepEqual(reopened.sections.superelevation, superelevation);
  assert.deepEqual(reopened.sections.crushed_stone_base, crushed_stone_base);
});

test("legacy files keep their own schemas and migrate without inheriting another tool's settings", async () => {
  const superProject = await readProject(JSON.stringify(superelevation));
  assert.deepEqual(superProject, { sections: { superelevation }, active: "superelevation", legacy: true });
  const oldGuardrail = { format: "vericivil.guardrail", version: 1, values: { adt: "6000" } };
  const migrated = await readProject(JSON.stringify(oldGuardrail));
  assert.deepEqual(migrated, { sections: { guardrail: oldGuardrail }, active: "guardrail", legacy: true });
});

test("future, corrupt, foreign and incomplete projects fail before replacing the active project", async () => {
  const valid = writeProject({ superelevation, guardrail }, "guardrail");
  const parsed = JSON.parse(valid);
  const wrongHash = { ...parsed, landxml: { [sha256]: { content: content + "changed" } } };
  const missing = { ...parsed, landxml: {} };
  const wrongVersion = { ...parsed, version: 9 };
  const unknownTool = { ...parsed, calculators: { ...parsed.calculators, future: {} } };
  await assert.rejects(readProject(JSON.stringify(wrongHash)), /integrity/);
  await assert.rejects(readProject(JSON.stringify(missing)), /Missing embedded/);
  await assert.rejects(readProject(JSON.stringify(wrongVersion)), /Unsupported roadway project version/);
  await assert.rejects(readProject(JSON.stringify(unknownTool)), /cannot preserve/);
  await assert.rejects(readProject(JSON.stringify({ format: "foreign", version: 1, vars: {} })), /format/);
});
