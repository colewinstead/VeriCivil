"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import manifest from "./generated/guardrail.json";
import commercial from "./generated/commercial-manifest.json";
import { allows, CAPABILITIES, EMPTY_FREE_ENTITLEMENT, isLocalEntitlementDevelopment,
  LocalDevelopmentEntitlementProvider, localSnapshot, RemoteEntitlementProvider,
  type CommercialManifest } from "./entitlements";
import type { DesktopHost } from "../lib/desktop";
import type { ToolWorkspace } from "./CalculatorWorkspace";
import type { Landxml, Section } from "./workspace-project";
import "./calculator-form.css";
import "./guardrail.css";

type Values = typeof manifest.defaults;
type Field = keyof Values;
type Calculation = {
  results: Record<string, number>;
  roadway: { L2_opp: number; added_distance: number };
  LA: number; L1: number; terminal: number;
  engine_version: string; source_commit: string; limitations: string;
};
type Download = { filename: string; mime: string; content: string | Uint8Array };
type Loaded = { values: Values; calculation: Calculation; engine_changed: boolean };
type Drawing = { mode: "standalone" | "landxml"; bridge_length: string; divided_layout: string;
  alignment_index: number; bridge_start: string; bridge_end: string; shared: boolean };
type Inspection = { sha256: string; alignments: { index: number; name: string; linear_unit: string;
  station_regions: string[] }[]; rejected_alignments: string[] };
const defaultDrawing: Drawing = { mode: "standalone", bridge_length: "100", divided_layout: "outside",
  alignment_index: -1, bridge_start: "", bridge_end: "", shared: false };

type Installation = {
  id: string; name: string; alignment: string; station: string; side: string; notes: string;
  values: Values; drawing: Drawing; landxml_source?: Landxml;
};
type Review = { signature: string; data?: Calculation; error?: string };

const defaultInstallationName = "Bridge No. ";

function installation(id: string, name: string, saved?: Section): Installation {
  const values = { ...manifest.defaults, ...saved?.values as Partial<Values> };
  return { id, name, alignment: "", side: "", notes: "", ...saved,
    station: typeof saved?.station === "string" ? saved.station : values.route_location,
    values,
    drawing: { ...defaultDrawing, ...saved?.drawing as Partial<Drawing> },
    landxml_source: saved?.landxml_source as Landxml | undefined };
}

function initialInstallations(saved?: Section) {
  return saved?.version === 2
    ? (saved.installations as Installation[]).map(item => installation(item.id, item.name, {
        ...item, station: item.station || (!item.alignment ? item.values.route_location : ""),
      }))
    : [installation("guardrail-1", defaultInstallationName, saved ? {
        values: saved.values, drawing: saved.drawing, landxml_source: saved.landxml_source,
      } : undefined)];
}

function download(file: Download) {
  const url = URL.createObjectURL(new Blob([file.content as BlobPart], { type: file.mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function calculationSignature(values: Values) {
  return JSON.stringify({
    ...values, project: "", route_location: "", job_number: "", prepared_by: "", checked_by: "",
    calculation_date: "", pdf_style: manifest.defaults.pdf_style, include_appendices: manifest.defaults.include_appendices,
  });
}

const format = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 });

export default function GuardrailCalculator({ desktop, workspace }: { desktop?: DesktopHost; workspace?: ToolWorkspace } = {}) {
  const [installations, setInstallations] = useState(() => initialInstallations(workspace?.initial));
  const [activeId, setActiveId] = useState(() => (workspace?.initial?.active_id as string) || installations[0].id);
  const active = installations.find(item => item.id === activeId) ?? installations[0];
  const { values, drawing, landxml_source: source } = active;
  const [baseline, setBaseline] = useState(() => ({ installations, activeId }));
  const [inspections, setInspections] = useState<Record<string, Inspection>>({});
  const inspection = source && inspections[source.sha256];
  const [entitlement, setEntitlement] = useState(EMPTY_FREE_ENTITLEMENT);
  const [runtime, setRuntime] = useState<"loading" | "ready" | "error">("loading");
  const [status, setStatus] = useState("Loading the browser calculation engine…");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [openPdf, setOpenPdf] = useState(true);
  const [reviews, setReviews] = useState<Record<string, Review>>({});
  const reviewing = useRef(new Map<string, { signature: string }>());
  const worker = useRef<Worker | null>(null);
  const pending = useRef(new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>());
  const nextId = useRef(0);
  const latest = useRef(installations);
  useEffect(() => { latest.current = installations; }, [installations]);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirty = installations !== baseline.installations || activeId !== baseline.activeId;
  const inputKey = calculationSignature(values);
  const current = reviews[active.id]?.signature === inputKey;
  const displayed = runtime === "ready" ? reviews[active.id]?.data : undefined;
  const result = current ? displayed : undefined;
  const calculationError = current && reviews[active.id]?.error;
  const updating = runtime === "ready" && !current;
  const divided = values.facility === "divided_highway";
  const clearzone = values.offset_source === "clearzone";
  const threeR = values.clear_zone_criteria === "3r";
  const changedSource = drawing.shared && workspace?.sharedSource?.sha256 !== source?.sha256;
  const canDraw = allows(entitlement, CAPABILITIES.overlayDxf);
  const canImportXml = allows(entitlement, CAPABILITIES.landxml);

  const request = useCallback(<T,>(operation: string, payload: object): Promise<T> => {
    const id = ++nextId.current;
    return new Promise<unknown>((resolve, reject) => {
      if (!worker.current) { reject(new Error("Reload the page to restart the calculation engine.")); return; }
      pending.current.set(id, { resolve, reject });
      worker.current.postMessage({ id, calculator: "guardrail", operation, payload });
    }).then(value => value as T);
  }, []);

  useEffect(() => {
    const instance = new Worker("/pyodide-worker.js");
    worker.current = instance;
    const requests = pending.current;
    const fail = (message: string) => {
      setRuntime("error"); setStatus(message);
      requests.forEach(({ reject }) => reject(new Error(message))); requests.clear();
    };
    instance.onmessage = ({ data }) => {
      if (data.type === "status") setStatus(data.message);
      if (data.type === "ready") {
        if (data.manifest.source_commit !== manifest.source_commit) {
          fail("The engine version changed. Reload this page before calculating."); return;
        }
        setRuntime("ready"); setStatus("Python engine ready · processing locally");
      }
      if (data.type === "fatal") fail(data.message || "Engine unavailable. Reload the page to try again.");
      if (data.type === "response") {
        const item = requests.get(data.id);
        requests.delete(data.id);
        if (data.ok) item?.resolve(data.result);
        else item?.reject(new Error(data.error?.message || "Operation failed. Try again."));
      }
    };
    instance.onerror = () => fail("Engine unavailable. Reload the page to try again.");
    instance.postMessage({ calculator: "guardrail", operation: "initialize" });
    return () => {
      requests.forEach(({ reject }) => reject(new Error("Calculator closed.")));
      requests.clear(); instance.terminate(); worker.current = null;
    };
  }, []);

  const calculateInstallation = useCallback((item: Installation, force = false) => {
    const signature = calculationSignature(item.values);
    const requests = reviewing.current;
    if (!force && requests.get(item.id)?.signature === signature) return;
    const token = { signature };
    requests.set(item.id, token);
    const accept = (review: Review) => {
      const currentItem = latest.current.find(row => row.id === item.id);
      if (requests.get(item.id) === token && currentItem && calculationSignature(currentItem.values) === signature) {
        setReviews(previous => ({ ...previous, [item.id]: review }));
      } else if (requests.get(item.id) === token) {
        requests.delete(item.id);
      }
    };
    void request<Calculation>("calculate", { values: JSON.parse(signature) })
      .then(data => accept({ signature, data }), error => accept({ signature, error: error.message }));
  }, [request]);

  useEffect(() => {
    if (runtime !== "ready") return;
    const timer = setTimeout(() => {
      for (const item of installations) calculateInstallation(item);
    }, 350);
    return () => clearTimeout(timer);
  }, [calculateInstallation, runtime, installations]);

  useEffect(() => {
    if (!dirty || workspace) return;
    const navigation = (window as Window & { navigation?: { currentEntry?: { index: number } } }).navigation;
    let previousIndex = navigation?.currentEntry?.index;
    let restoring = false;
    const beforeHistory = (event: PopStateEvent) => {
      const currentIndex = navigation?.currentEntry?.index;
      if (restoring) { restoring = false; event.stopImmediatePropagation(); return; }
      if (previousIndex === undefined || currentIndex === undefined || previousIndex === currentIndex) return;
      if (window.confirm("Leave without saving your Guardrail project? Unsaved changes will be lost.")) {
        previousIndex = currentIndex; return;
      }
      // Restore the traversed history entry before the client router discards the form.
      event.stopImmediatePropagation(); restoring = true; history.go(previousIndex - currentIndex);
    };
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    const beforeLink = (event: MouseEvent) => {
      const anchor = (event.target as Element).closest("a[href]");
      if (!anchor || anchor.hasAttribute("download") || anchor.getAttribute("target") === "_blank" || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (!window.confirm("Leave without saving your Guardrail project? Unsaved changes will be lost.")) {
        event.preventDefault(); event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("popstate", beforeHistory, true);
    document.addEventListener("click", beforeLink, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("popstate", beforeHistory, true);
      document.removeEventListener("click", beforeLink, true);
    };
  }, [dirty, workspace]);

  useEffect(() => {
    const policy = commercial as CommercialManifest;
    if (desktop) { setEntitlement(localSnapshot(policy, "pro")); return; }
    const provider = isLocalEntitlementDevelopment()
      ? new LocalDevelopmentEntitlementProvider(policy) : new RemoteEntitlementProvider(policy);
    let active = true;
    const refresh = () => void provider.refresh().then(next => { if (active) setEntitlement(next); });
    refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, [desktop]);

  useEffect(() => {
    if (!workspace) return;
    if (!dirty) { workspace.restoreInitial(); return; }
    workspace.publish({ format: "vericivil.guardrail", version: 2,
      installations: installations.map(item => item.name.trim() ? item : { ...item, name: defaultInstallationName }), active_id: activeId,
      source_commit: manifest.source_commit, engine_version: manifest.calculation_engine_version }, dirty);
  }, [workspace, dirty, installations, activeId]);

  const { onBusy } = workspace ?? {};
  useEffect(() => { onBusy?.(busy); }, [onBusy, busy]);

  useEffect(() => {
    if (runtime !== "ready" || !source || inspection || !canImportXml || changedSource) return;
    let active = true;
    void request<Inspection>("inspect_landxml", { content: source.content, entitlement }).then(info => {
      if (active && info.sha256 === source.sha256) setInspections(previous => ({ ...previous, [info.sha256]: info }));
    }).catch(reason => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [request, runtime, source, inspection, entitlement, canImportXml, changedSource, activeId]);

  function editInstallation(edit: (item: Installation) => Installation) {
    setInstallations(previous => previous.map(item => item.id === active.id ? edit(item) : item));
    setError(""); setNotice("");
  }

  function update(name: Field, value: string) {
    editInstallation(item => ({ ...item, values: { ...item.values, [name]: value } }));
  }

  function selectInstallation(id: string) {
    setActiveId(id); setError(""); setNotice("");
  }

  function addInstallation(copy = false) {
    if (installations.length >= 100) return;
    const name = copy ? `${active.name.slice(0, 95)} copy` : defaultInstallationName;
    const id = crypto.randomUUID();
    const next = installation(id, name, copy ? { ...active, id, name } : undefined);
    setInstallations(previous => [...previous, next]);
    selectInstallation(id);
  }

  function deleteInstallation() {
    if (!window.confirm(`Delete "${active.name}" from this project?`)) return;
    const remaining = installations.filter(item => item.id !== active.id);
    if (!remaining.length) return;
    reviewing.current.delete(active.id);
    setReviews(previous => {
      const next = { ...previous };
      delete next[active.id];
      return next;
    });
    setInstallations(remaining);
    selectInstallation(remaining[Math.min(installations.indexOf(active), remaining.length - 1)].id);
  }

  function submittedValues(item: Installation) {
    return workspace ? { ...item.values,
      project: workspace.projectInfo.name || item.values.project,
      job_number: workspace.projectInfo.number || item.values.job_number,
      route_location: [item.alignment, item.station, item.side].filter(Boolean).join(" · ").slice(0, 1000),
    } : item.values;
  }

  function reviewStatus(item: Installation) {
    const review = reviews[item.id];
    if (review?.signature !== calculationSignature(item.values)) return "Awaiting calculation";
    return review.data ? "Calculated" : "Needs review";
  }

  const anyValid = installations.some(item => reviewStatus(item) === "Calculated");

  async function exportFile(operation: "export_pdf" | "project_save" | "export_dxf" | "export_project_pdf") {
    if (operation === "project_save" && workspace) { await workspace.save(); return; }
    const combined = operation === "export_project_pdf";
    if ((combined ? !anyValid : !result) || busy) return;
    if (operation === "export_dxf" && drawing.mode === "landxml" && (changedSource || !source || !inspection)) {
      setError("Review and select the LandXML alignment before exporting the overlay."); return;
    }
    setBusy(true); setError(""); setNotice("");
    const submitted = installations;
    try {
      const file = await request<Download>(operation, {
        ...(combined ? { installations: submitted.map(item => ({
          name: item.name.trim() || "Guardrail", alignment: item.alignment, station: item.station, side: item.side,
          status: reviewStatus(item), values: submittedValues(item),
        })) } : { values: operation === "export_pdf" ? submittedValues(active) : values }),
        project: workspace?.projectInfo.name, project_number: workspace?.projectInfo.number,
        installation_name: workspace ? active.name.trim() || "Guardrail" : undefined,
        county: workspace?.projectInfo.county, entitlement, drawing: {
          ...drawing, content: source?.content, sha256: source?.sha256,
        },
      });
      if (latest.current !== submitted) throw new Error("Inputs changed. Review the current results and download again.");
      if (desktop && file.content instanceof Uint8Array) {
        if (await desktop.saveFile(file.filename, file.content, false, (operation === "export_pdf" || combined) && openPdf) === "cancelled") return;
      } else download(file);
      if (operation === "project_save") setBaseline({ installations: submitted, activeId });
      setNotice(operation === "project_save" ? "Project download started. Keep the JSON file to reopen these inputs."
        : operation === "export_dxf" ? "Review drawing coordinates and guardrail placement in CAD."
        : "Review the calculation sheet before use.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Download failed. Try again."); }
    finally { setBusy(false); }
  }

  async function selectSource(filename: string, content: string, shared: boolean) {
    if (source && !window.confirm("Replace the drawing alignment? Review the bridge stations and select the alignment again.")) return;
    setBusy(true); setError("");
    try {
      const info = await request<Inspection>("inspect_landxml", { content, entitlement });
      setInspections(previous => ({ ...previous, [info.sha256]: info }));
      editInstallation(item => ({ ...item, landxml_source: { filename, content, sha256: info.sha256 },
        drawing: { ...item.drawing, shared, alignment_index: -1 } }));
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }

  function editDrawing<K extends keyof Drawing>(field: K, value: Drawing[K]) {
    editInstallation(item => ({ ...item, drawing: { ...item.drawing, [field]: value } }));
  }

  async function openProject(file: File) {
    setBusy(true); setError(""); setNotice("");
    try {
      if (file.size > 64 * 1024) throw new Error("Choose a Guardrail JSON project smaller than 64 KiB.");
      const loaded = await request<Loaded>("project_load", { content: await file.text() });
      if (dirty && !window.confirm("Replace your unsaved Guardrail inputs with this project?")) return;
      const next = [installation(activeId, active.name, { values: loaded.values })];
      reviewing.current.clear();
      setInstallations(next); setBaseline({ installations: next, activeId });
      setReviews({ [activeId]: { signature: calculationSignature(loaded.values), data: loaded.calculation } });
      setNotice(loaded.engine_changed ? "Project reopened and recalculated with the currently bundled engine. Its source revision differs from the saved project; review the results." : "Project reopened and recalculated. Saved result numbers are never reused.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not open this project. Your inputs are unchanged."); }
    finally { setBusy(false); if (fileInput.current) fileInput.current.value = ""; }
  }

  function field(name: Field, label: string, unit?: string, props: { type?: string; hint?: string; readOnly?: boolean } = {}) {
    return <label className="calculator-field" key={name}><span>{label}{unit && <small>{unit}</small>}</span><input name={name} type={props.type || "text"} inputMode={unit ? "decimal" : undefined} value={values[name]} onChange={event => update(name, event.target.value)} readOnly={props.readOnly} autoComplete="off" aria-describedby={props.hint ? `${name}-hint` : undefined} />{props.hint && <small id={`${name}-hint`}>{props.hint}</small>}</label>;
  }

  function select(name: Field, label: string, options: readonly (readonly [string, string])[]) {
    return <label className="calculator-field" key={name}><span>{label}</span><select name={name} value={values[name]} onChange={event => update(name, event.target.value)}>{options.map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>;
  }

  return <main className="calculator-shell">
    <header className="calculator-header">
      <div>
        <h1>Guardrail <span>Length of Need</span></h1>
        <p>Calculate near-side and opposing-side lengths using Mississippi Department of Transportation (MDOT) design criteria and export a PDF calculation sheet. Free to use. {desktop ? "Calculations and project files stay on this computer." : "Calculations and project files stay in this browser."}</p>
      </div>
      <p className={`calculator-runtime guardrail-runtime ${runtime}`} role="status">{status}</p>
    </header>
    {!workspace && <div className="guardrail-toolbar" aria-label="Project files">
      <button type="button" disabled={runtime !== "ready" || busy} onClick={() => fileInput.current?.click()}>Open project…</button>
      <input ref={fileInput} className="guardrail-file-input" type="file" accept=".json,application/json" aria-label="Open Guardrail project file" onChange={event => { const file = event.target.files?.[0]; if (file) void openProject(file); }} />
      <button type="button" disabled={!result || runtime !== "ready" || busy} onClick={() => void exportFile("project_save")}>Save project…</button>
      <span>{dirty ? "Unsaved changes" : "Inputs unchanged"}</span><small>Engine {manifest.calculation_engine_version} · feet / mph</small>
    </div>}
    <div className={workspace ? "guardrail-installations-layout" : undefined}>
    {workspace && <aside className="guardrail-installations" aria-label="Guardrail installations">
      <h2>Installations</h2>
      <button type="button" disabled={busy || installations.length >= 100} onClick={() => addInstallation()}>Add guardrail calculation</button>
      <ul>{installations.map(item => {
        const status = reviewStatus(item);
        const saved = status === "Calculated" ? reviews[item.id]?.data : undefined;
        return <li key={item.id}><button type="button" aria-current={item.id === active.id} disabled={busy}
          onClick={() => selectInstallation(item.id)}>
          <strong>{item.name}</strong>
          <span>{[item.alignment, item.station, item.side].filter(Boolean).join(" · ")}</span>
          <small>{status}{saved && ` · Required rail: near ${format(saved.results.B_required)} ft / Opposing ${format(saved.results.D_required)} ft`}</small>
        </button></li>;
      })}</ul>
      <button type="button" disabled={busy || runtime !== "ready" || !anyValid}
        onClick={() => void exportFile("export_project_pdf")}>{desktop ? "Save combined PDF…" : "Download combined PDF"}</button>
    </aside>}
    <div className="guardrail-editor">
    {workspace && <fieldset disabled={busy} className="guardrail-drawing-fields">
      <legend>Installation details</legend>
      <label className="calculator-field"><span>Installation name</span><input aria-label="Installation name" maxLength={100}
        value={active.name} onChange={event => {
          const name = event.target.value;
          editInstallation(item => ({ ...item, name }));
        }} onBlur={() => { if (!active.name.trim()) editInstallation(item => ({ ...item, name: defaultInstallationName })); }} /></label>
      {(["alignment", "station", "notes"] as const).map(key => <label className="calculator-field" key={key}>
        <span>{{ alignment: "Alignment name", station: "Station / location", notes: "Notes" }[key]}</span>
        <input maxLength={key === "notes" ? 1000 : 100} value={active[key]} onChange={event => {
          const value = event.target.value;
          editInstallation(item => ({ ...item, [key]: value,
            values: key === "station" ? { ...item.values, route_location: "" } : item.values }));
        }} />
      </label>)}
      <label className="calculator-field"><span>Roadway side</span><select value={active.side} onChange={event => {
        const side = event.target.value; editInstallation(item => ({ ...item, side }));
      }}><option value="">Unspecified</option><option value="LT">LT</option><option value="RT">RT</option><option value="Both sides">Both sides</option></select></label>
      <button type="button" disabled={installations.length >= 100} onClick={() => addInstallation(true)}>Duplicate installation</button>
      <button type="button" disabled={installations.length < 2} onClick={deleteInstallation}>Delete installation</button>
    </fieldset>}
    <details className="guardrail-drawing">
      <summary>DXF drawing (Beta){!canDraw && " · Pro"}</summary>
      {canDraw && <fieldset className="guardrail-drawing-fields" disabled={busy || runtime !== "ready"} aria-label="DXF drawing settings">
        <label className="calculator-field"><span>Drawing placement</span><select value={drawing.mode} onChange={event => editDrawing("mode", event.target.value as Drawing["mode"])}>
          <option value="standalone">Standalone</option><option value="landxml">LandXML overlay</option>
        </select></label>
        {divided && <label className="calculator-field"><span>Divided layout</span><select value={drawing.divided_layout} onChange={event => editDrawing("divided_layout", event.target.value)}>
          <option value="outside">Outside opposing clear zone</option><option value="inside">Inside opposing clear zone</option>
        </select></label>}
        {drawing.mode === "standalone"
          ? <label className="calculator-field"><span>Bridge length (ft)</span><input value={drawing.bridge_length} onChange={event => editDrawing("bridge_length", event.target.value)} /></label>
          : canImportXml && <>
            <label className="calculator-field"><span>LandXML file</span><input type="file" accept=".xml,text/xml,application/xml" onChange={event => {
              const file = event.target.files?.[0]; event.target.value = "";
              if (!file) return;
              if (file.size > 10 * 1024 * 1024) { setError("Choose a LandXML file of at most 10 MiB."); return; }
              void file.text().then(content => selectSource(file.name, content, false)).catch(() => setError("Could not read the LandXML file."));
            }} /></label>
            {workspace?.sharedSource && <button type="button" onClick={() => {
              const shared = workspace.sharedSource!;
              void selectSource(shared.filename, shared.content, true);
            }}>Use project LandXML</button>}
            {Array.from(new Map(installations.flatMap(item => item.landxml_source && item.landxml_source.sha256 !== source?.sha256
              ? [[item.landxml_source.sha256, item.landxml_source] as const] : [])).values()).map(file =>
              <button key={file.sha256} type="button" onClick={() => void selectSource(file.filename, file.content, false)}>Use {file.filename}</button>)}
            {source && <><p className="calculator-help">{source.filename}</p><button type="button"
              onClick={() => editInstallation(item => ({ ...item, landxml_source: undefined,
                drawing: { ...item.drawing, mode: "standalone", shared: false, alignment_index: -1 } }))}>Remove LandXML</button></>}
            {changedSource && <p role="alert">Requires review. Select the updated project LandXML and confirm the bridge stations.</p>}
            {inspection && !changedSource && <>
              <label className="calculator-field"><span>Alignment</span><select value={drawing.alignment_index} onChange={event => editDrawing("alignment_index", Number(event.target.value))}>
                <option value={-1}>Select alignment</option>
                {inspection.alignments.map(item => <option key={item.index} value={item.index}>
                  {item.name} (alignment {item.index + 1}, {item.linear_unit}, {item.station_regions.join(" | ")})
                </option>)}
              </select></label>
              {inspection.rejected_alignments.map(text => <p key={text}>{text}</p>)}
            </>}
            <label className="calculator-field"><span>Bridge start station</span><input value={drawing.bridge_start} onChange={event => editDrawing("bridge_start", event.target.value)} /></label>
            <label className="calculator-field"><span>Bridge end station</span><input value={drawing.bridge_end} onChange={event => editDrawing("bridge_end", event.target.value)} /></label>
          </>}
        <button type="button" disabled={!result || (drawing.mode === "landxml" &&
          (!canImportXml || changedSource || !inspection || drawing.alignment_index < 0))}
          onClick={() => void exportFile("export_dxf")}>Export DXF</button>
      </fieldset>}
    </details>
    <div className="guardrail-messages">
      {error && <p className="guardrail-error" role="alert">{error}</p>}
      <p role="status">{busy ? "Preparing your file…" : notice}</p>
    </div>
    <div className="calculator-workspace">
      <form onSubmit={event => event.preventDefault()} aria-label="Guardrail inputs">
        <fieldset disabled={busy} className="guardrail-inputs">
          <legend className="sr-only">Calculation inputs</legend>
          <section><h2>Roadway &amp; traffic</h2><div className="calculator-fields">
            {select("facility", "Facility", [["two_lane_two_way", "Two-lane, two-way"], ["divided_highway", "Divided highway"]])}
            {select("speed", "Design speed (mph)", manifest.speeds.map(speed => [String(speed), String(speed)]))}
            {field("adt", "Design ADT", "vehicles/day", { hint: "Grouped thousands are accepted, for example 6,000." })}
            {field("lane_width", "Lane width", "ft")}
            {field("L2", "Near-side barrier offset, L2", "ft")}
            {divided && <>
              {field("lanes_this", "Lanes this direction", "lanes")}
              {field("lanes_opposing", "Lanes opposing", "lanes")}
              {field("median_width", "Median width", "ft")}
              {select("opposing_distance_mode", "Opposing crossing distance", [["manual", "Enter a custom distance"], ["calculated", "Use calculated distance"]])}
              {values.opposing_distance_mode === "manual" && field("added_distance", "Added opposing distance", "ft", { hint: "Added to L2. A custom crossing is used for calculation and PDF only." })}
            </>}
          </div><p className="calculator-help">{divided ? "Calculated crossing uses both directions’ lane counts, lane width, and median width." : "Opposing offset is L2 plus one lane width."} Opposing L2 used: <strong>{result ? format(result.roadway.L2_opp) + " ft" : "—"}</strong>. Added crossing distance: <strong>{result ? format(result.roadway.added_distance) + " ft" : "—"}</strong>.</p></section>
          <section><h2>Hazard &amp; barrier</h2><div className="calculator-fields">
            {select("offset_source", "Hazard offset source", [["clearzone", "Select from clear-zone table"], ["direct", "Enter LA directly"]])}
            {clearzone ? <>
              {select("clear_zone_criteria", "Clear-zone criteria", [["new_construction", "New construction · Table 9-2-A"], ["3r", "3R rural non-freeway · Table 12-2-B"]])}
              {select("slope", "Roadside slope", [["6:1_or_flatter", "6:1 or flatter"], ["5:1_to_4:1", "5:1 to 4:1"]])}
              {select("clear_zone_selection", "Clear-zone selection", [["min", "Minimum"], ["mid", "Midpoint"], ["max", "Maximum"], ["custom", "Custom"]])}
              {values.clear_zone_selection === "custom" && field("custom_clear_zone", "Custom clear zone", "ft")}
            </> : field("LA", "Hazard extent / offset, LA", "ft")}
            {select("L1_mode", "Transition length, L1", [["standard", "Standard · 18′-1.75″"], ["custom", "Custom length"]])}
            {values.L1_mode === "custom" && field("L1", "Custom L1", "ft")}
            {select("terminal_mode", "Terminal section", [["default", "Default · 25 ft"], ["custom", "Custom length"]])}
            {values.terminal_mode === "custom" && field("terminal", "Custom terminal section", "ft")}
            {select("flare_rate", "Flare rate (a:b)", manifest.flare_rates.map(rate => [String(rate), rate === 0 ? "Non-flared" : `${rate}:1`]))}
          </div>
          {clearzone && threeR && (
            <p className="calculator-help">3R applies to recoverable fill slopes on non-curbed rural non-freeways where Chapter 9 is infeasible. Supported design speeds are 30–65 mph. The starred 15-ft allowance requires project review and is not applied automatically.</p>
          )}
          <p className="calculator-help">{result ? <>LA used: <strong>{format(result.LA)} ft</strong> · L1: {format(result.L1)} ft · Terminal: {format(result.terminal)} ft</> : "Complete the active fields to calculate. Lengths are entered in decimal feet."}</p></section>
          <details className="guardrail-project" open><summary>{workspace ? "Report details" : "Project details"} <span>Optional · included in the PDF</span></summary><div className="calculator-fields">
            {workspace ? <>{(["name", "number"] as const).map(key =>
              <label className="calculator-field" key={key}>
                <span>{key === "name" ? "Project name" : "Project number"}</span>
                <input name={key === "name" ? "project" : "job_number"} value={workspace.projectInfo[key]} maxLength={1000}
                  onChange={event => workspace.updateProjectInfo({ [key]: event.target.value })} />
              </label>)}</> : <>{field("project", "Project")}{field("route_location", "Route / location")}{field("job_number", "Project Number")}</>}
            {field("prepared_by", "Prepared by")}{field("checked_by", "Checked by")}{field("calculation_date", "Calculation date", undefined, { type: "date", hint: "Uses the generation date when blank." })}
          </div></details>
          <p className="calculator-help">Results update after you pause typing. Saving a project includes its inputs, selections, and PDF settings. Reopening validates and recalculates them.</p>
        </fieldset>
      </form>
      <aside className="calculator-review guardrail-review" aria-labelledby="guardrail-results">
        <h2 id="guardrail-results">Length review</h2>
        <p className="calculator-help" role="status" id="guardrail-result-status">
          {runtime === "error" ? "Reload to restart the engine." : runtime === "loading" ? "Preparing local calculations…"
            : updating ? (displayed ? "Updating… Showing previous lengths." : "Calculating lengths…")
            : calculationError ? "Review the active inputs." : "Lengths are current."}
        </p>
        <table className="guardrail-results" aria-describedby="guardrail-result-status"><caption>Calculated lengths in feet</caption><thead><tr><th scope="col">Length</th><th scope="col">Near side</th><th scope="col">Opposing</th></tr></thead><tbody>
          {([
            ["Runout, LR", "LR", "LR"], ["Minimum X", "X_min_near", "X_min_opp"],
            ["Required rail, B / D", "B_required", "D_required"], ["Rounded rail, B / D", "B", "D", true],
            ["Overall, A / C", "A", "C", true], ["Including gating", "A_plus_gating", "C_plus_gating"],
          ] as const).map(([label, near, opposing, highlight]) => <tr key={label} className={highlight ? "guardrail-length-emphasis" : undefined}><th scope="row">{label}</th><td>{displayed ? format(displayed.results[near]) : "—"}</td><td>{displayed ? format(displayed.results[opposing]) : "—"}</td></tr>)}
        </tbody></table>
        {calculationError && <p className="guardrail-error" role="alert">{calculationError}</p>}
        <fieldset className="guardrail-pdf" disabled={busy}><legend>Calculation PDF</legend>
          {select("pdf_style", "Package content", [["1", "Summary calculation sheet"], ["2", "Detailed calculations"], ["3", "Complete calculation package"]])}
          <label className="guardrail-checkbox"><input type="checkbox" checked={values.include_appendices === "yes"} onChange={event => update("include_appendices", event.target.checked ? "yes" : "no")} /><span>Append MDOT reference documents<small>Roadway manual + {divided ? "GR-4" : "GR-4a"}, selected for this facility. {clearzone && threeR && "For 3R, obtain the Table 12-2-B source page separately."}</small></span></label>
          <button type="button" disabled={runtime !== "ready" || busy} onClick={() => calculateInstallation(active, true)}>Calculate</button>
          <button type="button" className="primary" disabled={!result || runtime !== "ready" || busy} onClick={() => void exportFile("export_pdf")}>{desktop ? "Save calculation PDF…" : "Download calculation PDF"}</button>
          {desktop && <label><input type="checkbox" checked={openPdf} onChange={event => setOpenPdf(event.target.checked)} /> Open PDF after saving</label>}
        </fieldset>
        <section className="guardrail-method"><h3>Source &amp; applicability</h3><p>{manifest.references.TABLE_9_6_A}. {clearzone ? manifest.references[threeR ? "TABLE_12_2_B" : "TABLE_9_2_A"].replace(" (existing simplified transcription)", "") : "LA is entered directly."}</p></section>
      </aside>
    </div>
    </div>
    </div>
  </main>;
}
