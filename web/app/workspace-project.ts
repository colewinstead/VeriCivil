export const PROJECT_FORMAT = "vericivil.workspace";
export const PROJECT_VERSION = 9;
export const MAX_WORKSPACE_BYTES = 64 * 1024 * 1024;
export const MDOT = ["ss2a", "ss3", "junction", "excavation"] as const;
export type MdotTool = typeof MDOT[number];
export const TOOLS = ["superelevation", "guardrail", "crushed_stone_base", ...MDOT] as const;
export type Tool = typeof TOOLS[number];
export type Section = Record<string, unknown>;
export type Sections = Partial<Record<Tool, Section>>;
export const PROJECT_FIELDS = ["name", "number", "county"] as const;
export type ProjectField = typeof PROJECT_FIELDS[number];
export type ProjectInfo = Record<ProjectField, string>;
export const EMPTY_PROJECT_INFO: ProjectInfo = { name: "", number: "", county: "" };

export function legacyProjectInfo(sections: Sections) {
  const candidates: Record<ProjectField, { tool: Tool; value: string }[]> = { name: [], number: [], county: [] };
  function collect(tool: Tool, field: ProjectField, value: unknown) {
    if (typeof value === "string" && value.trim() && !candidates[field].some(item => item.value === value)) {
      candidates[field].push({ tool, value });
    }
  }
  const superVars = sections.superelevation?.vars;
  if (object(superVars)) collect("superelevation", "name", superVars.project_name);
  const guardrailSection = sections.guardrail;
  const firstInstallation = Array.isArray(guardrailSection?.installations) ? guardrailSection.installations[0] : undefined;
  const guardrail = guardrailSection?.values ?? firstInstallation?.values;
  if (object(guardrail)) {
    collect("guardrail", "name", guardrail.project);
    collect("guardrail", "number", guardrail.job_number);
  }
  for (const tool of MDOT) {
    const section = sections[tool];
    collect(tool, "county", section?.county);
    if (tool === "excavation") collect(tool, "name", section?.name);
    else collect(tool, "number", section?.projectNumber);
  }
  return candidates;
}

export type Landxml = { filename: string; content: string; sha256: string; alignment_index?: number };

export function object(value: unknown): value is Section {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function boundedText(content: string) {
  if (new TextEncoder().encode(content).byteLength > MAX_WORKSPACE_BYTES) {
    throw new Error("Project exceeds 64 MiB.");
  }
}

async function source(value: unknown): Promise<Landxml> {
  if (!object(value) || typeof value.filename !== "string" || typeof value.content !== "string" ||
      !value.content.trim() || typeof value.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(value.sha256)) {
    throw new Error("Invalid embedded LandXML source.");
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value.content));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  if (hash !== value.sha256) throw new Error("Embedded LandXML failed its integrity check.");
  return value as Landxml;
}

function mdotTool(value: Section): MdotTool | undefined {
  if (value.schema === "ss2a-project-v1") return "ss2a";
  if (value.schema === "ss3-project-v1") return "ss3";
  if (value.schema === "jb1-project-v1" || value.schema === "jb-project-v1") return "junction";
  if (value.app === "StrExc" && value.version === 1) return "excavation";
}

function validateMdot(tool: MdotTool, project: Section) {
  const excavation = tool === "excavation";
  const junction = tool === "junction";
  const rows = excavation ? project.pipes : junction ? project.boxes : project.inlets;
  const text = (v: unknown, max = 80) => typeof v === "string" && v.length <= max;
  const scalar = (v: unknown) => text(v) || (typeof v === "number" && Number.isFinite(v));
  const choice = (v: unknown, count: number) => Number.isInteger(v) && Number(v) >= 1 && Number(v) <= count;
  const date = project.date;
  const validDate = typeof date === "string" && (!date || (/^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date));
  if (mdotTool(project) !== tool || project.landxml_source !== undefined || project.format !== undefined ||
      !text(project.county, 160) || !text(excavation ? project.name : project.projectNumber, 160) ||
      !validDate || (!junction && !excavation && !text(project.preparedBy, 160)) ||
      !Array.isArray(rows) || (!excavation && !rows.length) ||
      rows.length > (excavation ? 500 : tool === "ss3" ? 200 : 50)) throw new Error("Invalid MDOT project.");
  for (const row of rows) {
    if (!object(row) || !text(row.station) || !text(junction ? row.number : row.id)) throw new Error("Invalid record ID or station.");
    if (excavation) {
      if (!text(row.size) || !scalar(row.length) || !scalar(row.depth) || !scalar(row.fes)) throw new Error("Invalid pipe record.");
    } else if (junction) {
      if ((project.schema !== "jb1-project-v1" && row.type !== "JB-1" && row.type !== "JB-2") ||
          (row.worksheetNumber !== undefined && !text(row.worksheetNumber)) ||
          (row.height != null && !scalar(row.height)) || !Array.isArray(row.pipes) || row.pipes.length !== 4 ||
          row.pipes.some(p => !object(p) || !["span","rise","skew","thickness"].every(k => scalar(p[k])))) {
        throw new Error("Invalid junction box.");
      }
    } else if (tool === "ss2a") {
      if (!scalar(row.width) || !scalar(row.height) || ![5,10,15].includes(row.length as number) ||
          typeof row.pavement !== "boolean" || !Array.isArray(row.openings) || row.openings.length > 50 ||
          row.openings.some(o => !object(o) || !choice(o.pipeId,19) || !scalar(o.count))) {
        throw new Error("Invalid SS-2A inlet.");
      }
    } else if ((row.type !== "SS-3" && row.type !== "SS-4") || !choice(row.pipeId,row.type === "SS-4" ? 4 : 19) || !scalar(row.height)) {
      throw new Error("Invalid SS-3 or SS-4 inlet.");
    }
    if ((junction || tool === "ss2a") && row.side !== "L" && row.side !== "R") throw new Error("Invalid roadway side.");
  }
  if (project.schema === "jb1-project-v1") {
    project.schema = "jb-project-v1";
    project.boxes = rows.map(row => ({ ...row, type: "JB-1" }));
  }
}

function checkSection(tool: Tool, section: unknown, guardrailFields?: string[]): asserts section is Section {
  if (!object(section)) throw new Error(`Invalid ${tool} project section.`);
  if (MDOT.includes(tool as MdotTool)) validateMdot(tool as MdotTool, section);
  if (tool === "superelevation" && (!Number.isInteger(section.version) || Number(section.version) < 1 ||
      Number(section.version) > 7 || !object(section.vars) ||
      (section.curves !== undefined && !Array.isArray(section.curves)))) {
    throw new Error("Unsupported Superelevation project.");
  }
  if (tool === "guardrail") {
    const validInputs = (row: Section) => object(row.values) &&
      Object.values(row.values).every(value => typeof value === "string" && value.length <= 1000) &&
      (row.drawing === undefined || object(row.drawing)) &&
      (!guardrailFields || (Object.keys(row.values).every(key => guardrailFields.includes(key)) &&
        guardrailFields.every(key => key === "clear_zone_criteria" || Object.hasOwn(row.values as Section, key))));
    if (section.format !== "vericivil.guardrail") throw new Error("Unsupported Guardrail project.");
    if (section.version === 1) {
      if (!validInputs(section)) throw new Error("Guardrail project inputs are incomplete or unsupported.");
    } else if (section.version === 2) {
      const rows: unknown = section.installations;
      if (!Array.isArray(rows) || rows.length === 0 || rows.length > 100 ||
          rows.some(row => !object(row) || !validInputs(row) || typeof row.id !== "string" || !row.id ||
            typeof row.name !== "string" || !row.name.trim() || row.name.length > 100 ||
            !["alignment", "station", "notes"].every(key =>
              typeof row[key] === "string" && (row[key] as string).length <= 1000)) ||
          new Set(rows.map(row => row.id)).size !== rows.length ||
          !rows.some(row => row.id === section.active_id)) {
        throw new Error("Invalid Guardrail installations or selection.");
      }
    } else throw new Error("Unsupported Guardrail project version.");
  }
  if (tool === "crushed_stone_base" && (section.version !== 1 || typeof section.density !== "string" ||
      typeof section.waste !== "string" || !Array.isArray(section.segments) || !section.segments.length ||
      section.segments.some(row => !object(row) || !Number.isSafeInteger(row.id) ||
        Object.entries(row).some(([key, value]) => key !== "id" && typeof value !== "string")) ||
      new Set(section.segments.map(row => row.id)).size !== section.segments.length)) {
    throw new Error("Unsupported Crushed Stone Base project.");
  }
}

function migrateGuardrail(section: Section): Section {
  if (section.version !== 1) return section;
  const { values, drawing, landxml_source, ...metadata } = section;
  return { ...metadata, version: 2, active_id: "guardrail-1", installations: [{
    id: "guardrail-1", name: "Guardrail 1", alignment: "",
    station: object(values) && typeof values.route_location === "string" ? values.route_location : "",
    notes: "",
    values, ...(drawing === undefined ? {} : { drawing }),
    ...(landxml_source == null ? {} : { landxml_source }),
  }] };
}

function extract(sections: Sections) {
  const files: Record<string, { content: string }> = {};
  const calculators: Sections = { ...sections };
  function extractSource(record: Section): Section {
    if (record.landxml_source == null) return record;
    if (!object(record.landxml_source)) throw new Error("Invalid embedded LandXML source.");
    const { content, ...ref } = record.landxml_source;
    if (typeof content !== "string" || typeof ref.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(ref.sha256)) {
      throw new Error("Invalid embedded LandXML source.");
    }
    if (files[ref.sha256]?.content !== undefined && files[ref.sha256].content !== content) {
      throw new Error("LandXML source references disagree.");
    }
    files[ref.sha256] = { content };
    return { ...record, landxml_source: ref };
  }
  for (const tool of ["superelevation", "guardrail"] as const) {
    const section = calculators[tool];
    if (!section) continue;
    calculators[tool] = tool === "guardrail" && section.version === 2
      ? { ...section, installations: (section.installations as Section[]).map(extractSource) }
      : extractSource(section);
  }
  return { calculators, landxml: files };
}

export function writeProject(sections: Sections, active: Tool, project?: ProjectInfo) {
  const content = JSON.stringify({ format: PROJECT_FORMAT, version: project ? PROJECT_VERSION : 8, active, project, ...extract(sections) });
  boundedText(content);
  return content;
}

export async function readProject(content: string, guardrailFields?: string[]):
  Promise<{ sections: Sections; active: Tool; legacy: boolean; project?: ProjectInfo }> {
  boundedText(content);
  const parsed: unknown = JSON.parse(content);
  if (!object(parsed)) throw new Error("Choose a saved roadway project.");
  if (parsed.format !== PROJECT_FORMAT) {
    if (parsed.format !== undefined && parsed.format !== "vericivil.guardrail") {
      throw new Error("Unsupported roadway project format.");
    }
    const tool = parsed.format === "vericivil.guardrail" ? "guardrail" : mdotTool(parsed) ?? "superelevation";
    if (tool === "guardrail" && parsed.version !== 1) throw new Error("Open a saved roadway workspace.");
    if (tool === "guardrail" && new TextEncoder().encode(content).byteLength > 64 * 1024) {
      throw new Error("Legacy Guardrail projects are limited to 64 KiB.");
    }
    checkSection(tool, parsed, guardrailFields);
    if (parsed.landxml_source) {
      const embedded = parsed.landxml_source;
      if (!object(embedded) || typeof embedded.content !== "string") throw new Error("Invalid embedded LandXML source.");
      if (embedded.sha256) await source(embedded);
    }
    return { sections: { [tool]: tool === "guardrail" ? migrateGuardrail(parsed) : parsed } as Sections, active: tool, legacy: true };
  }
  if ((parsed.version !== 8 && parsed.version !== PROJECT_VERSION) || !object(parsed.calculators) || !object(parsed.landxml) ||
      !TOOLS.includes(parsed.active as Tool)) throw new Error("Unsupported roadway project version.");
  let project: ProjectInfo | undefined;
  if (parsed.version === PROJECT_VERSION) {
    const info = parsed.project;
    if (!object(info) || PROJECT_FIELDS.some(field => typeof info[field] !== "string")) {
      throw new Error("Invalid shared project information.");
    }
    project = { name: info.name as string, number: info.number as string, county: info.county as string };
  }
  const sections: Sections = {};
  const checked = new Map<string, string>();
  const files = parsed.landxml;
  async function restoreSource(record: Section): Promise<Section> {
    const ref = record.landxml_source;
    if (ref == null) return record;
    if (!object(ref) || typeof ref.sha256 !== "string" || typeof ref.filename !== "string" ||
        !Object.hasOwn(files, ref.sha256)) {
      throw new Error("Missing embedded LandXML source.");
    }
    const item = files[ref.sha256];
    const embedded = { ...ref, content: object(item) ? item.content : undefined };
    if (!checked.has(ref.sha256)) checked.set(ref.sha256, (await source(embedded)).content);
    return { ...record, landxml_source: { ...embedded, content: checked.get(ref.sha256) } };
  }
  for (const [key, raw] of Object.entries(parsed.calculators)) {
    const tool = key as Tool;
    if (!TOOLS.includes(tool)) throw new Error("This project contains a calculator this version cannot preserve.");
    checkSection(tool, raw, guardrailFields);
    if (tool === "guardrail" && raw.version === 2) {
      const rows = [];
      for (const item of raw.installations as Section[]) {
        const installation = { ...await restoreSource(item) };
        delete installation.side;
        rows.push(installation);
      }
      sections[tool] = { ...raw, installations: rows };
    } else {
      const restored = await restoreSource(raw);
      sections[tool] = tool === "guardrail" ? migrateGuardrail(restored) : restored;
    }
  }
  return { sections, active: parsed.active as Tool, legacy: false, project };
}
