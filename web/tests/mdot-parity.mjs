import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { loadPyodide } from "pyodide";
import assert from "node:assert/strict";
import cases from "../../tests/mdot/baselines.cjs";
import jb from "../../tests/mdot/JB-1/xlsx.js";
import se from "../../tests/mdot/StrExc/xlsx.js";
import { createWorkbook as boxes } from "../app/mdot/JB-1.mjs";
import { createWorkbook as excavation } from "../app/mdot/StrExc.mjs";

const cwd = new URL("../../", import.meta.url);
const root = new URL("../public/python/", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("manifest.json", root)));
const python = process.platform === "win32" ? "python" : "python3";
execFileSync(python, ["test_mdot.py"], { cwd, input: JSON.stringify(cases) });
const py = await loadPyodide();
const bundle = manifest.calculators.ss2a;
for (const name of [...bundle.modules, ...bundle.assets]) {
  py.FS.mkdirTree("/app/" + name.slice(0, name.lastIndexOf("/") + 1));
  py.FS.writeFile("/app/" + name, await readFile(new URL(name, root)));
}
py.FS.writeFile("/app/test_mdot.py", await readFile(new URL("test_mdot.py", cwd)));
py.globals.set("samples", JSON.stringify(cases));
py.runPython(
  "import sys,json; sys.path.insert(0,'/app'); import test_mdot\nfor case in json.loads(samples): test_mdot.compare(case)",
);
for (const c of cases) assert.deepEqual(manifest.calculators[c.tool], bundle);
const mixed = cases[3];
const project = {
  projectNumber: "MDOT",
  county: "Test",
  date: "",
  boxes: mixed.rows.map((box, i) => ({
    ...box,
    type: box.type ?? "JB-1",
    number: String(i),
    side: "R",
    station: "001+10",
    worksheetNumber: "03",
  })),
};
assert.deepEqual(boxes(project, mixed.values), jb.createWorkbook(project, mixed.values));
const pipes = { app: "StrExc", version: 1, name: "Test", county: "", date: "", pipes: cases[4].rows };
assert.deepEqual(excavation(pipes, cases[4].values, cases[4].totals), se.createWorkbook(pipes));
console.log(
  "MDOT JavaScript, native Python and Pyodide quantities agree. Both Excel schedules match the original bytes.",
);
