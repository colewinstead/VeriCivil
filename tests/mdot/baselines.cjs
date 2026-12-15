// Frozen JavaScript comparison inputs and results. Never shipped to the renderer.
const ss2a = require("./SS-2A/calculations.js");
const ss3 = require("./SS-3/calculations.js");
const junction = require("./JB-1/calculations.js");
const excavation = require("./StrExc/calculations.js");

const two = require("./SS-2A/evidence/legacy-grid-results.json").cases.map(
  ({ length, width, height, pavement, openings }) => ({
    length,
    width,
    height,
    pavement,
    openings: openings.map(([count, row, col]) => ({ count, pipeId: (col ? 12 : 1) + row })),
  }),
);
const three = require("./SS-3/evidence/legacy-results.json").cases.map(
  ({ type, choice, typedHeight, height }) => ({ type, pipeId: choice, height: typedHeight ?? height }),
);
const boxes = require("./JB-1/evidence/legacy-cases.json").map(({ input }) => input);
const blank = { span: 0, rise: 0, skew: 0, thickness: 0 };
const jb2 = junction.pipeSizes.map(({ span, rise, thickness }, i) => ({
  type: "JB-2",
  pipes: [{ span, rise, thickness, skew: span < 60 && i % 2 ? 16 : 0 }, blank, blank, blank],
}));
const pipes = excavation.sizes.flatMap(({ size }, i) =>
  [0, 1, 2].map((fes) => ({
    id: String(i),
    station: "010+02.0",
    size,
    length: 63.5,
    depth: 4.25,
    fes,
  })),
);
function schedule(tool, rows, calculate, totals) {
  const values = rows.map(calculate);
  return { tool, rows, values, totals: totals(values) };
}
const cases = [
  schedule("ss2a", two, ss2a.calculate, ss2a.totals),
  schedule("ss3", three, ss3.calculate, ss3.totals),
  schedule("junction", boxes, junction.calculateBox, junction.totalQuantities),
  schedule("junction", boxes.concat(jb2), junction.calculateBox, junction.totalQuantities),
  schedule("excavation", pipes, excavation.calculate, excavation.totals),
];
if (require.main === module) process.stdout.write(JSON.stringify(cases));
module.exports = cases;
