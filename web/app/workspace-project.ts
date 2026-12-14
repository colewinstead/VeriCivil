export const PROJECT_FORMAT = "vericivil.workspace";
export const PROJECT_VERSION = 8;
export const MAX_WORKSPACE_BYTES = 64 * 1024 * 1024;
export const TOOLS = ["superelevation", "guardrail", "crushed_stone_base"] as const;
export type Tool = typeof TOOLS[number];
export type Section = Record<string, unknown>;
export type Sections = Partial<Record<Tool, Section>>;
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

function checkSection(tool: Tool, section: unknown, guardrailFields?: string[]): asserts section is Section {
  if (!object(section)) throw new Error(`Invalid ${tool} project section.`);
  if (tool === "superelevation" && (!Number.isInteger(section.version) || Number(section.version) < 1 ||
      Number(section.version) > 7 || !object(section.vars) ||
      (section.curves !== undefined && !Array.isArray(section.curves)))) {
    throw new Error("Unsupported Superelevation project.");
  }
  if (tool === "guardrail" && (section.format !== "vericivil.guardrail" || section.version !== 1 ||
      !object(section.values) || Object.values(section.values).some(value => typeof value !== "string" || value.length > 1000) ||
      (section.drawing !== undefined && !object(section.drawing)))) {
    throw new Error("Unsupported Guardrail project.");
  }
  if (tool === "guardrail" && guardrailFields && object(section.values)) {
    const values = section.values;
    if (Object.keys(values).some(key => !guardrailFields.includes(key)) ||
        guardrailFields.some(key => key !== "clear_zone_criteria" && !Object.hasOwn(values, key))) {
      throw new Error("Guardrail project inputs are incomplete or unsupported.");
    }
  }
  if (tool === "crushed_stone_base" && (section.version !== 1 || typeof section.density !== "string" ||
      typeof section.waste !== "string" || !Array.isArray(section.segments) || !section.segments.length ||
      section.segments.some(row => !object(row) || !Number.isSafeInteger(row.id) ||
        Object.entries(row).some(([key, value]) => key !== "id" && typeof value !== "string")) ||
      new Set(section.segments.map(row => row.id)).size !== section.segments.length)) {
    throw new Error("Unsupported Crushed Stone Base project.");
  }
}

function extract(sections: Sections) {
  const files: Record<string, { content: string }> = {};
  const calculators: Sections = { ...sections };
  for (const tool of ["superelevation", "guardrail"] as const) {
    const section = calculators[tool];
    if (!section || !object(section.landxml_source)) continue;
    const { content, ...ref } = section.landxml_source;
    if (typeof content !== "string" || typeof ref.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(ref.sha256)) {
      throw new Error("Invalid embedded LandXML source.");
    }
    if (files[ref.sha256]?.content !== undefined && files[ref.sha256].content !== content) {
      throw new Error("LandXML source references disagree.");
    }
    files[ref.sha256] = { content };
    calculators[tool] = { ...section, landxml_source: ref };
  }
  return { calculators, landxml: files };
}

export function writeProject(sections: Sections, active: Tool) {
  const content = JSON.stringify({ format: PROJECT_FORMAT, version: PROJECT_VERSION, active, ...extract(sections) });
  boundedText(content);
  return content;
}

export async function readProject(content: string, guardrailFields?: string[]):
  Promise<{ sections: Sections; active: Tool; legacy: boolean }> {
  boundedText(content);
  const parsed: unknown = JSON.parse(content);
  if (!object(parsed)) throw new Error("Choose a saved roadway project.");
  if (parsed.format !== PROJECT_FORMAT) {
    if (parsed.format !== undefined && parsed.format !== "vericivil.guardrail") {
      throw new Error("Unsupported roadway project format.");
    }
    const tool = parsed.format === "vericivil.guardrail" ? "guardrail" : "superelevation";
    if (tool === "guardrail" && new TextEncoder().encode(content).byteLength > 64 * 1024) {
      throw new Error("Legacy Guardrail projects are limited to 64 KiB.");
    }
    checkSection(tool, parsed, guardrailFields);
    if (parsed.landxml_source) {
      const embedded = parsed.landxml_source;
      if (!object(embedded) || typeof embedded.content !== "string") throw new Error("Invalid embedded LandXML source.");
      if (embedded.sha256) await source(embedded);
    }
    return { sections: { [tool]: parsed } as Sections, active: tool, legacy: true };
  }
  if (parsed.version !== PROJECT_VERSION || !object(parsed.calculators) || !object(parsed.landxml) ||
      !TOOLS.includes(parsed.active as Tool)) throw new Error("Unsupported roadway project version.");
  const sections: Sections = {};
  const checked = new Map<string, string>();
  for (const [key, raw] of Object.entries(parsed.calculators)) {
    const tool = key as Tool;
    if (!TOOLS.includes(tool)) throw new Error("This project contains a calculator this version cannot preserve.");
    checkSection(tool, raw, guardrailFields);
    const ref = raw.landxml_source;
    if (ref == null) {
      sections[tool] = raw;
      continue;
    }
    if (!object(ref) || typeof ref.sha256 !== "string" || !Object.hasOwn(parsed.landxml, ref.sha256)) {
      throw new Error("Missing embedded LandXML source.");
    }
    const item = parsed.landxml[ref.sha256];
    const embedded = { ...ref, content: object(item) ? item.content : undefined };
    if (!checked.has(ref.sha256)) checked.set(ref.sha256, (await source(embedded)).content);
    sections[tool] = { ...raw, landxml_source: { ...embedded, content: checked.get(ref.sha256) } };
  }
  return { sections, active: parsed.active as Tool, legacy: false };
}
