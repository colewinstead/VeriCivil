import type { MdotTool, Section } from "../workspace-project";

export const schedules = {
  ss2a: { title: "Storm Sewer Inlets · SS-2A", unit: "inlet", key: "inlets", limit: 50 },
  ss3: { title: "Storm Sewer Inlets · SS-3 / SS-4", unit: "inlet", key: "inlets", limit: 200 },
  junction: { title: "Junction Boxes · JB-1 / JB-2", unit: "box", key: "boxes", limit: 50 },
  excavation: { title: "Structure Excavation", unit: "pipe", key: "pipes", limit: 500 },
} as const;

export type Dimension = number | string;
export type Pipe = { span: Dimension; rise: Dimension; thickness: Dimension; skew: Dimension };
export type Row = {
  id?: string;
  number?: string;
  station: string;
  side?: string;
  worksheetNumber?: string;
  length?: Dimension;
  width?: Dimension;
  height?: Dimension | null;
  pavement?: boolean;
  openings?: { pipeId: number; count: Dimension }[];
  type?: string;
  pipeId?: number;
  pipes?: Pipe[];
  size?: string;
  depth?: Dimension;
  fes?: Dimension;
};
export type Spec = { id: number; label: string; minHeight: number; deduction: number };
export type Tables = {
  ss2a: Spec[];
  "SS-3": Spec[];
  "SS-4": Spec[];
  junction: (Pipe & { id: string; label: string })[];
  excavation: { size: string; type: string }[];
};
export type Quantities = Record<string, number>;
export type Result = Quantities & {
  warnings?: string[];
  widthsFeet?: number[];
  pipeLabel?: string;
  bars?: { mark: string; count: number; size?: number; lengthInches: number }[];
  openingDetails?: { label: string; count: number; deductionEach: number }[];
};
export type Schedule = { rows: { value?: Result; error?: string }[]; totals: Quantities | null };
export type Project = Section & {
  date: string;
  county: string;
  projectNumber?: string;
  name?: string;
  preparedBy?: string;
};
export const empty = { span: 0, rise: 0, thickness: 0, skew: 0 };
const round = { span: 24, rise: 24, thickness: 3, skew: 0 };

export function fresh(tool: MdotTool, id: string, previous?: Row): Row {
  const common = { id, station: "" };
  switch (tool) {
    case "ss2a":
      return {
        ...common,
        side: "L",
        length: 5,
        width: "4",
        height: "4",
        pavement: false,
        openings: [{ pipeId: 1, count: 1 }],
      };
    case "ss3":
      return { ...common, type: "SS-3", pipeId: 1, height: "3.5" };
    case "junction":
      return {
        number: id,
        station: "",
        worksheetNumber: previous?.worksheetNumber ?? "",
        side: "L",
        type: previous?.type ?? "JB-1",
        height: null,
        pipes: [round, empty, round, empty],
      };
    case "excavation":
      return { ...common, size: "18", length: "", depth: "", fes: 0 };
  }
}

export function createProject(tool: MdotTool): Project {
  const today = new Date();
  const date = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const meta = { date, county: "" };
  if (tool === "excavation") return { ...meta, app: "StrExc", version: 1, name: "", pipes: [] };
  if (tool === "junction")
    return { ...meta, schema: "jb-project-v1", projectNumber: "", boxes: [fresh(tool, "1")] };
  return { ...meta, schema: tool + "-project-v1", projectNumber: "", preparedBy: "", inlets: [fresh(tool, "1")] };
}

function numeric(value: Dimension) {
  const n = Number(value);
  return String(value).trim() === "" || !Number.isFinite(n) ? "" : n;
}

export function inputs(row: Row) {
  if (row.pipes)
    return {
      ...row,
      height: row.height == null ? null : numeric(row.height),
      pipes: row.pipes.map((p) => ({
        span: numeric(p.span),
        rise: numeric(p.rise),
        skew: numeric(p.skew),
        thickness: numeric(p.thickness),
      })),
    };
  if (row.openings) return { ...row, openings: row.openings.map((o) => ({ ...o, count: numeric(o.count) })) };
  return row;
}

const calculationFields = {
  ss2a: ["length", "width", "height", "pavement", "openings"],
  ss3: ["type", "pipeId", "height"],
  junction: ["type", "height", "pipes"],
  excavation: ["size", "length", "depth", "fes"],
} as const satisfies Record<MdotTool, readonly (keyof Row)[]>;

export function scheduleInputKey(tool: MdotTool, rows: Row[]) {
  return JSON.stringify(rows.map(row => {
    const values = inputs(row);
    const fields = Object.fromEntries(calculationFields[tool].map(field => [field, values[field]]));
    // Excavation requires an ID for validation, while its text only labels the record.
    return tool === "excavation" ? { ...fields, id: typeof row.id === "string" && row.id.trim() ? "pipe" : "" } : fields;
  }));
}

export function quantities(tool: MdotTool, values: Quantities) {
  if (tool === "excavation")
    return [
      ["Length (ft)", values.length],
      ["Trench (CY)", values.trench],
      ["Flared ends (CY)", values.ends],
      ["Excavation (CY)", values.total],
    ] as const;
  if (tool === "junction")
    return [
      ["Concrete (CY)", values.concreteCubicYards],
      ["Steel (lb)", values.steelPounds],
    ] as const;
  const basic = [
    ["Concrete (CY)", values.concrete],
    ["Steel (lb)", values.steel],
  ] as const;
  return tool === "ss2a"
    ? basic
    : ([...basic, ["Grate (lb)", values.grate], ["Frame (lb)", values.frame]] as const);
}
