"use client";

import { useEffect, useMemo, useState } from "react";
import { CASE_II_DEFAULTS, CaseIIInputs } from "./CaseIICarriageways";
import GorePlanView, { type GorePlan, type GoreTie, type Point, type RoadKey } from "./GorePlanView";

/* Worker packets follow the shared Python service. */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Dict = Record<string, any>;
type XmlSource = { filename: string; content: string; alignment_index: number; sha256?: string };
type Alignments = { source: XmlSource; alignments: { alignment_index: number; alignment_name: string }[] };
type Edge = { kind: string; offset: string; index: string; file: Alignments | null };
type RoadDraft = {
  slope: string; direction: string; station: string; traffic: string; lane: string;
  imported: Dict | null; curve: string; settings: Dict; edge: Edge;
};
type GeometryRoad = { landxml: XmlSource; edge_source?: XmlSource; edge_offset?: string; traffic: string };
type GeometryRequest = Record<RoadKey, GeometryRoad> & { shared_frame: boolean };
type TieSelection = { request: GeometryRequest; tie: GoreTie; kind: "Detected tie" | "Picked point" | "Entered stations" };
type ResultRoad = { slope_pct: number; lane?: string; source: string; station?: string; warnings: string[] };
type GoreResult = {
  difference_pp: number; roads: Record<RoadKey, ResultRoad>;
  table_9_18: { reference: string; speed_mph: number; range_pct: [number, number] | null } | null;
  project_limit_pp: number | null; meets_project_limit: boolean | null;
};

const roads: RoadKey[] = ["mainline", "ramp"];
const speeds = Array.from({ length: 15 }, (_, index) => String(15 + 5 * index));
const options = (values: string[]) => values.map(value => <option key={value}>{value}</option>);
const display = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 6 });
const unsetEdge: Edge = { kind: "", offset: "", index: "", file: null };

function newRoad(primary: boolean): RoadDraft {
  return {
    slope: "", direction: "right", station: "", traffic: "with_station", lane: "1",
    imported: null, curve: "", edge: unsetEdge,
    settings: {
      alignment_type: primary ? "tangent" : "circular", roadway: primary ? "two_way" : "one_way",
      initial_section: primary ? "crowned" : "single_slope", lane_count: primary ? "2" : "1", lane_width: "12",
      rotation_axis: primary ? "centerline" : "left_edge", normal_percent: "2", initial_drainage: "right",
      speed: "", curve_direction: "left", area: "rural", max_superelevation: "8", circular_placement_basis: "runoff",
      runoff_tangent_percent: "", runout_placement: "on_tangent", acknowledge_spiral_override: false,
      case_ii_geometry_mode: "shared_corridor", case_ii_placement_mode: "coordinated", case_ii: CASE_II_DEFAULTS,
    },
  };
}

function roadRequest(road: RoadDraft, tie?: GoreTie["roads"][RoadKey]) {
  const { settings } = road;
  const { lane_count: count, normal_percent: normal, initial_drainage: drainage, ...criteria } = settings;
  const initial = normal === "" ? "" : Number(normal) / 100;
  return {
    station: tie?.station ?? road.station, internal_station_ft: tie?.station_ft,
    traffic: road.traffic, lane: road.lane,
    landxml: road.imported?.source,
    curve_index: road.curve === "" ? null : Number(road.curve),
    settings: {
      ...criteria, lane_widths: Array.from({ length: Number(count) }, () => settings.lane_width),
      left_normal_slope: initial, right_normal_slope: initial,
      initial_slope: initial === "" ? "" : (drainage === "left" ? -initial : initial),
    },
  };
}

function geometryRoad(baseline: XmlSource, edge: Edge, traffic: string): GeometryRoad {
  return {
    landxml: baseline, traffic,
    edge_source: edge.kind === "alignment" && edge.index !== ""
      ? { ...(edge.file?.source ?? baseline), alignment_index: Number(edge.index) } : undefined,
    edge_offset: edge.kind === "offset" ? edge.offset : undefined,
  };
}

function EdgeInputs({ road, label, update, loadFile }: {
  road: RoadDraft; label: string; update: (edge: Edge) => void; loadFile: (file: File) => void;
}) {
  const edge = road.edge;
  const source = edge.file ?? (road.imported as Alignments);
  return <>
    <label className="field"><span>Gore-facing lane edge</span><select value={edge.kind} onChange={event => update({ ...edge, kind: event.target.value })}>
      <option value="">Select edge geometry</option><option value="alignment">LandXML edge alignment</option><option value="offset">Constant baseline offset</option>
    </select></label>
    {edge.kind === "offset" && <label className="field"><span>Baseline to lane edge (ft)</span>
      <input type="number" step="any" value={edge.offset} onChange={event => update({ ...edge, offset: event.target.value })} />
      <small>Positive left, negative right, looking along increasing station. Enter 0 if the baseline follows the edge.</small>
    </label>}
    {edge.kind === "alignment" && <div className="full">
      <div className="gore-actions">
        <label className="button gore-file-button">Open edge LandXML<input type="file" accept=".xml,.landxml" aria-label={`Open ${label} edge LandXML`}
          onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) loadFile(file); }} /></label>
        {edge.file && <button type="button" onClick={() => update({ ...edge, file: null, index: "" })}>Use baseline file</button>}
      </div>
      <label className="field"><span>Edge alignment · {source.source.filename}</span>
        <select value={edge.index} onChange={event => update({ ...edge, index: event.target.value })}>
          <option value="">Select travel-lane edge</option>
          {source.alignments.map(item => <option key={item.alignment_index} value={item.alignment_index}>{item.alignment_name}</option>)}
        </select>
      </label>
    </div>}
  </>;
}

function RoadSettings({ road, update }: { road: RoadDraft; update: (patch: Dict) => void }) {
  const settings = road.settings;
  const presets = road.imported?.curve_presets || [];
  const preset = presets.find((item: Dict) => String(item.landxml_curve_index) === road.curve) || (presets.length === 1 ? presets[0] : null);
  const isCaseII = settings.roadway === "divided_case_ii";
  const tangent = road.imported ? presets.length === 0 : settings.alignment_type === "tangent";
  const spiral = road.imported ? (preset ? preset.alignment_type === "spiral" : presets.some((item: Dict) => item.alignment_type === "spiral")) : settings.alignment_type === "spiral";
  const circular = road.imported ? (preset ? preset.alignment_type !== "spiral" : presets.some((item: Dict) => item.alignment_type !== "spiral")) : settings.alignment_type === "circular";
  const field = (key: string, label: string, numeric = false) => <label className="field"><span>{label}</span><input type={numeric ? "number" : "text"} step={numeric ? "any" : undefined} value={settings[key] ?? ""} onChange={event => update({ [key]: event.target.value })} /></label>;
  const select = (key: string, label: string, choices: Record<string, string>) => <label className="field"><span>{label}</span><select value={settings[key]} onChange={event => update({ [key]: event.target.value })}>{Object.entries(choices).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>;
  const setRoadway = (roadway: string) => update({
    roadway, lane_count: roadway === "two_way" ? "2" : "1", initial_section: roadway === "two_way" ? "crowned" : "single_slope",
    rotation_axis: roadway === "two_way" ? "centerline" : "left_edge",
  });
  return <div className="form-grid gore-fields">
    {!road.imported && select("alignment_type", "Geometry", { tangent: "Tangent", circular: "Circular curve", spiral: "Spiral–circular–spiral" })}
    <label className="field"><span>Roadway section</span><select value={settings.roadway} onChange={event => setRoadway(event.target.value)}><option value="two_way">Two-way undivided</option><option value="one_way">One-way / ramp</option><option value="divided_case_ii">Divided roadway — Case II</option></select></label>
    {tangent && <p className="helper full">Use tangent geometry where the lane retains its normal or initial cross slope.</p>}
    {!tangent && !road.imported && <>
      {select("curve_direction", "Curve direction with increasing station", { left: "Left", right: "Right" })}
      {!isCaseII && field("radius", "Radius (ft)", true)}
      {spiral && field("ts", "TS station")}
      {field("pc", spiral ? "SC station" : "PC station")}{field("pt", spiral ? "CS station" : "PT station")}
      {spiral && field("st", "ST station")}
    </>}
    {!tangent && <>
      {!isCaseII && <label className="field"><span>Design speed (mph)</span><select value={settings.speed} onChange={event => update({ speed: event.target.value })}><option value="">Select speed</option>{options(speeds)}</select></label>}
      {select("area", "Design context", { rural: "Rural", urban_freeway: "Urban freeway", urban_high_speed: "Urban high-speed" })}
      {select("max_superelevation", "Maximum superelevation", { "4": "4%", "6": "6%", "8": "8%", "10": "10%", "12": "12%" })}
    </>}
    {isCaseII ? tangent ? <fieldset className="full gore-section"><legend>Initial cross slopes</legend><div className="form-grid gore-fields">{(["left", "right"] as const).map(side => {
      const carriageway = settings.case_ii[side];
      const updateSide = (patch: Dict) => update({ case_ii: { ...settings.case_ii, [side]: { ...carriageway, ...patch } } });
      return <div key={side} className="gore-section"><h4>{side === "left" ? "Left" : "Right"} carriageway</h4>
        <label className="field"><span>Same-direction lanes</span><select value={carriageway.lane_count} onChange={event => updateSide({ lane_count: event.target.value })}>{options(["1", "2", "3", "4", "5", "6", "7"])}</select></label>
        <label className="field"><span>Initial slope with increasing station (%)</span><input type="number" step="any" value={carriageway.initial_slope === "" ? "" : Number(carriageway.initial_slope) * 100} onChange={event => updateSide({ initial_slope: event.target.value === "" ? "" : Number(event.target.value) / 100 })} /><small>Positive drains right, negative drains left.</small></label>
      </div>;
    })}</div></fieldset> : <CaseIIInputs
      settings={road.imported ? { ...settings, radius: preset?.radius_ft, geometry_provenance: { source: "LandXML" } } : settings}
      value={settings.case_ii} speeds={speeds} spiral={spiral && !circular} lengthsOnly={false}
      onSettingsChange={update} onChange={changes => update({ case_ii: Object.fromEntries(Object.entries(settings.case_ii).map(([side, values]) => [side, { ...(values as Dict), ...changes[side] }])) })}
      allowMixedGeometry={circular && spiral}
    /> : <>
      {settings.roadway === "one_way" && <label className="field"><span>Initial shape</span><select value={settings.initial_section} onChange={event => update({ initial_section: event.target.value, ...(event.target.value === "crowned" && Number(settings.lane_count) % 2 ? { lane_count: "2" } : {}) })}><option value="single_slope">Single slope</option><option value="crowned">Centered crown</option></select></label>}
      <label className="field"><span>{settings.roadway === "two_way" ? "Total lanes" : "Same-direction lanes"}</span><select value={settings.lane_count} onChange={event => update({ lane_count: event.target.value })}>{options(settings.initial_section === "crowned" ? ["2", "4", "6"] : ["1", "2", "3", "4", "5", "6", "7"])}</select></label>
      {!tangent && <>{field("lane_width", "Lane width (ft)", true)}{select("rotation_axis", "Rotation axis", { ...(settings.roadway === "two_way" ? { centerline: "Centerline" } : {}), left_edge: "Left pavement edge", right_edge: "Right pavement edge" })}</>}
      {field("normal_percent", settings.initial_section === "crowned" ? "Normal crown (%)" : "Initial cross slope (%)", true)}
      {settings.initial_section === "single_slope" && select("initial_drainage", "Initial drainage with increasing station", { left: "Drains left", right: "Drains right" })}
      {circular && <>{select("circular_placement_basis", "Circular placement basis", { runoff: "Runoff only", runoff_runout: "Runoff + runout" })}{field("runoff_tangent_percent", "Selected length on tangent (%)", true)}</>}
      {spiral && <>{select("runout_placement", "Runout Placement", { in_spiral: "In Spiral", on_tangent: "In Tangent" })}<label className="check full"><input type="checkbox" checked={settings.acknowledge_spiral_override} onChange={event => update({ acknowledge_spiral_override: event.target.checked })} />Acknowledge project-specific spiral placement and drainage review.</label></>}
    </>}
    {!road.imported && <details className="full"><summary>Station equations and limits</summary><div className="form-grid gore-fields">{field("station_equations", "Station equations (Back=Ahead)")}{field("alignment_station_range", "Internal station limits (start, end)")}</div></details>}
  </div>;
}

export default function GoreCrossSlopeCheck({ call, close, ready, projectXml, requestLandxml }: {
  call: (operation: string, payload: Dict) => Promise<any>; close: () => void; ready: boolean;
  projectXml?: XmlSource; requestLandxml: () => boolean;
}) {
  const [drafts, setDrafts] = useState(() => ({ mainline: newRoad(true), ramp: newRoad(false) }));
  const [mode, setMode] = useState("direct");
  const [terminal, setTerminal] = useState("ramp");
  const [branchSide, setBranchSide] = useState("right");
  const [terminalSpeed, setTerminalSpeed] = useState("");
  const [projectLimit, setProjectLimit] = useState("");
  const [result, setResult] = useState<GoreResult | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const [sharedFrame, setSharedFrame] = useState(false);
  const [geometryState, setGeometryState] = useState<{ request: GeometryRequest; plan?: GorePlan; error?: string } | null>(null);
  const [selection, setSelection] = useState<TieSelection | null>(null);
  const [enteredFor, setEnteredFor] = useState<GeometryRequest | null>(null);
  const { imported: mainImport, edge: mainEdge, traffic: mainTraffic } = drafts.mainline;
  const { imported: rampImport, edge: rampEdge, traffic: rampTraffic } = drafts.ramp;
  const geometryRequest = useMemo((): GeometryRequest | null => mode === "geometry" && mainImport && rampImport ? {
    mainline: geometryRoad(mainImport.source, mainEdge, mainTraffic),
    ramp: geometryRoad(rampImport.source, rampEdge, rampTraffic),
    shared_frame: sharedFrame,
  } : null, [mode, mainImport, mainEdge, mainTraffic, rampImport, rampEdge, rampTraffic, sharedFrame]);
  const fileIds = geometryRequest ? [geometryRequest.mainline.landxml, geometryRequest.mainline.edge_source,
    geometryRequest.ramp.landxml, geometryRequest.ramp.edge_source].filter(Boolean).map(source => source?.sha256 ?? source?.content) : [];
  const needsFrameConfirmation = new Set(fileIds).size > 1;
  const currentGeometry = geometryRequest && geometryState?.request === geometryRequest ? geometryState : null;
  const plan = currentGeometry?.plan;
  const currentTie = selection?.request === geometryRequest ? selection : undefined;
  const automaticTie = plan?.automatic && enteredFor !== geometryRequest ? plan.candidates[0] : undefined;
  const displayedTie = currentTie?.tie ?? automaticTie;
  const positionedTie = currentTie?.kind === "Entered stations" ? undefined : displayedTie;

  useEffect(() => {
    if (!ready || !geometryRequest || (needsFrameConfirmation && !geometryRequest.shared_frame)) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void call("gore_geometry", geometryRequest).then(
        (plan: GorePlan) => { if (active) setGeometryState({ request: geometryRequest, plan }); },
        (reason: unknown) => { if (active) setGeometryState({ request: geometryRequest, error: reason instanceof Error ? reason.message : String(reason) }); },
      );
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [call, geometryRequest, needsFrameConfirmation, ready]);
  const label = (key: RoadKey) => terminal === "fork" ? (key === "mainline" ? "Primary branch" : "Diverging branch") : key === "mainline" ? "Mainline" : "Ramp";
  const resetResult = () => { setResult(null); setError(""); };
  const change = (key: RoadKey, values: Partial<RoadDraft>) => {
    resetResult();
    setDrafts(current => ({ ...current, [key]: { ...current[key], ...values } }));
  };
  const enterStation = (key: RoadKey, station: string) => {
    resetResult();
    setEnteredFor(geometryRequest);
    setDrafts(current => ({
      mainline: { ...current.mainline, station: key === "mainline" ? station : positionedTie?.roads.mainline.station ?? current.mainline.station },
      ramp: { ...current.ramp, station: key === "ramp" ? station : positionedTie?.roads.ramp.station ?? current.ramp.station },
    }));
    setSelection(null);
  };
  const applyTie = (tie: GoreTie, kind: TieSelection["kind"]) => {
    if (!geometryRequest) return;
    resetResult();
    setSelection({ request: geometryRequest, tie, kind });
  };
  const run = async (action: string, work: () => Promise<void>) => {
    resetResult();
    setPending(action);
    try { await work(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setPending(""); }
  };
  const loadXml = (key: RoadKey, source: XmlSource | File) => {
    if (!requestLandxml()) return;
    void run(`Reading ${label(key).toLowerCase()} LandXML…`, async () => {
      const payload = source instanceof File
        ? { content: await source.text(), filename: source.name, alignment_index: 0 } : source;
      const imported = await call("parse_landxml", payload);
      change(key, { imported, curve: "", station: "", edge: unsetEdge });
      setSharedFrame(false);
    });
  };
  const loadEdgeFile = (key: RoadKey, file: File) => {
    if (!requestLandxml()) return;
    void run(`Reading ${label(key).toLowerCase()} edge LandXML…`, async () => {
      const fileInfo = await call("gore_edge_alignments", { content: await file.text(), filename: file.name });
      change(key, { edge: { ...drafts[key].edge, file: fileInfo, index: "" } });
      setSharedFrame(false);
    });
  };
  const inspectTie = (target: { point: Point } | { stations: Record<RoadKey, string> }, kind: TieSelection["kind"]) => {
    if (geometryRequest) void run("Locating tie…", async () => applyTie(await call("gore_geometry", { ...geometryRequest, ...target }), kind));
  };
  const calculate = () => void run("Checking cross slopes…", async () => {
    const settings = {
      mode, terminal, branch_side: branchSide, project_limit: projectLimit,
      terminal_speed: terminalSpeed,
    };
    setResult(await call("gore_cross_slope", {
      ...settings, ...Object.fromEntries(roads.map(key => [key, mode === "direct"
        ? { slope: drafts[key].slope, direction: drafts[key].direction } : roadRequest(drafts[key], positionedTie?.roads[key])])),
    }));
  });
  return <section className="panel gore-workspace" aria-labelledby="gore-title">
    <div className="panel-heading"><h2 id="gore-title">Gore Cross-Slope Check</h2><button type="button" onClick={close}>Back to curve inputs</button></div>
    <form onSubmit={event => { event.preventDefault(); if (!pending && ready) calculate(); }}>
      <fieldset className="gore-controls" disabled={!!pending || !ready} aria-label="Gore check inputs">
        <div className="form-grid gore-fields">
          <label className="field"><span>Method</span><select value={mode} onChange={event => { resetResult(); setMode(event.target.value); }}><option value="direct">Enter cross slopes</option><option value="geometry">Calculate from roadway geometry</option></select></label>
          <label className="field"><span>Split type</span><select value={terminal} onChange={event => { resetResult(); setTerminal(event.target.value); }}><option value="ramp">Mainline and ramp terminal</option><option value="fork">Freeway fork</option></select></label>
          {mode === "geometry" && <label className="field"><span>{label("ramp")} side looking with traffic</span><select value={branchSide} onChange={event => { resetResult(); setBranchSide(event.target.value); }}><option value="right">Right</option><option value="left">Left</option></select></label>}
          {terminal === "ramp" && <label className="field"><span>Exit or entrance curve design speed (mph)</span><input type="number" min="0" step="any" value={terminalSpeed} onChange={event => { resetResult(); setTerminalSpeed(event.target.value); }} /><small>{mode === "geometry" ? "Uses the ramp settings when left blank." : "Enter a speed to see Green Book guidance."}</small></label>}
          <label className="field"><span>Project limit (percentage points)</span><input type="number" min="0" step="any" value={projectLimit} onChange={event => { resetResult(); setProjectLimit(event.target.value); }} /><small>Optional</small></label>
        </div>
        <p className="helper">{mode === "direct" ? "Enter both slopes looking ahead with traffic." : "Load both roadways and define their gore-facing lane edges to locate the tie, or enter both stations. LandXML files are processed locally."}</p>
        <div className="gore-roads">
          {roads.map(key => {
            const road = drafts[key];
            const other = drafts[key === "mainline" ? "ramp" : "mainline"].imported?.source;
            const facing = key === "mainline" ? branchSide : branchSide === "right" ? "left" : "right";
            const alignments = road.imported?.alignments || [];
            const presets = road.imported?.curve_presets || [];
            const section = road.settings;
            const laneCount = section.roadway === "divided_case_ii"
              ? Number(section.case_ii[road.traffic === "with_station" ? "right" : "left"].lane_count)
              : Number(section.lane_count) / (section.roadway === "two_way" ? 2 : 1);
            return <fieldset key={key} className="gore-section">
              <legend>{label(key)}</legend>
              {mode === "direct" ? <div className="form-grid gore-fields">
                <label className="field"><span>Cross slope (%)</span><input type="number" min="0" max="100" step="any" disabled={road.direction === "level"} value={road.direction === "level" ? "0" : road.slope} onChange={event => change(key, { slope: event.target.value })} /></label>
                <label className="field"><span>Drainage direction</span><select value={road.direction} onChange={event => change(key, { direction: event.target.value })}><option value="left">Drains left</option><option value="right">Drains right</option><option value="level">Level</option></select></label>
              </div> : <>
                <div className="gore-actions">
                  <label className="button gore-file-button">{road.imported ? "Replace LandXML" : "Open LandXML"}<input type="file" accept=".xml,.landxml" aria-label={`Open ${label(key)} LandXML`} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) loadXml(key, file); }} /></label>
                  {other && <button type="button" onClick={() => loadXml(key, { ...other, alignment_index: 0 })}>Use other roadway’s file</button>}
                  {projectXml && !road.imported && <button type="button" onClick={() => loadXml(key, projectXml)}>Use project LandXML</button>}
                  {road.imported && <button type="button" onClick={() => change(key, { imported: null, curve: "", station: "", edge: unsetEdge })}>Enter geometry</button>}
                </div>
                <div className="form-grid gore-fields">
                  {road.imported && <><label className="field full"><span>Alignment · {road.imported.source.filename}</span><select value={road.imported.source.alignment_index} onChange={event => loadXml(key, { ...road.imported!.source, alignment_index: Number(event.target.value) })}>{alignments.map((item: Dict) => <option key={item.alignment_index} value={item.alignment_index}>{item.alignment_name}</option>)}</select></label>
                    {presets.length > 0 && <label className="field full"><span>Curve profile</span><select value={road.curve} onChange={event => change(key, { curve: event.target.value })}><option value="">Select by tie station</option>{presets.map((item: Dict) => <option key={item.landxml_curve_index} value={item.landxml_curve_index}>{item.curve_name} · R {item.radius_ft} ft · {item.pc_station_label}–{item.pt_station_label}</option>)}</select></label>}
                  </>}
                  {road.imported && <EdgeInputs road={road} label={label(key)} update={edge => change(key, { edge })} loadFile={file => loadEdgeFile(key, file)} />}
                  <label className="field"><span>Tie station</span><input value={positionedTie?.roads[key].station ?? road.station} onChange={event => enterStation(key, event.target.value)} placeholder="105+25" /></label>
                  {key === "ramp" && road.imported && <div className="gore-actions"><button type="button" onClick={() => enterStation(key, road.imported!.summary.start_station_label)}>Use alignment start</button></div>}
                  <label className="field"><span>Traffic direction</span><select value={road.traffic} onChange={event => change(key, { traffic: event.target.value })}><option value="with_station">With increasing station</option><option value="against_station">Against increasing station</option></select></label>
                  <label className="field"><span>Lane from {facing} edge</span><select value={road.lane} onChange={event => change(key, { lane: event.target.value })}><option value="1">1 · Gore-facing lane</option>{options(Array.from({ length: laneCount - 1 }, (_, index) => String(index + 2)))}{Number(road.lane) > laneCount && <option value={road.lane} disabled>{road.lane} · Choose an available lane</option>}</select><small>Count inward from the gore-facing travel lane, looking with traffic.</small></label>
                </div>
                <RoadSettings road={road} update={patch => change(key, { settings: { ...road.settings, ...patch } })} />
              </>}
            </fieldset>;
          })}
        </div>
        {geometryRequest && needsFrameConfirmation && <label className="check gore-frame-check"><input type="checkbox" checked={sharedFrame} onChange={event => { resetResult(); setSharedFrame(event.target.checked); }} />All selected files use the same project grid and foot units.</label>}
        {geometryRequest && ((!needsFrameConfirmation || sharedFrame) && !currentGeometry) && <p className="helper" role="status">Checking LandXML geometry…</p>}
        {currentGeometry?.error && <p className="result-warning" role="alert">{currentGeometry.error} You can enter both tie stations.</p>}
        {plan && <GorePlanView plan={plan} selected={displayedTie} names={{ mainline: label("mainline"), ramp: label("ramp") }}
          status={currentTie?.kind ?? "Detected tie"} pending={!!pending}
          onCandidate={tie => applyTie(tie, "Detected tie")} onPoint={point => inspectTie({ point }, "Picked point")}
          onStations={!positionedTie && drafts.mainline.station && drafts.ramp.station
            ? () => inspectTie({ stations: { mainline: drafts.mainline.station, ramp: drafts.ramp.station } }, "Entered stations") : undefined} />}
      </fieldset>
      <div className="gore-actions"><button className="primary" disabled={!ready || !!pending} type="submit">{pending || "Check cross slopes"}</button></div>
    </form>
    {error && <p className="result-warning" role="alert">{error}</p>}
    {result && <section className="gore-result" aria-live="polite" aria-labelledby="gore-result-title">
      <h3 id="gore-result-title">Algebraic difference</h3>
      <p className="gore-difference"><strong>{display(result.difference_pp)}</strong> percentage points</p>
      <dl className="gore-roads">{roads.map(key => {
        const road = result.roads[key];
        return <div key={key}><dt>{label(key)}</dt><dd>{road.slope_pct === 0 ? "Level · 0%" : `${display(Math.abs(road.slope_pct))}% drains ${road.slope_pct > 0 ? "right" : "left"}`}</dd>
          <dd className="helper">{[road.station, road.lane, road.source].filter(Boolean).join(" · ")}</dd></div>;
      })}</dl>
      {result.table_9_18 && <p><strong>Green Book guidance.</strong> {result.table_9_18.range_pct
        ? `Suggested maximum range at ${display(result.table_9_18.speed_mph)} mph: ${result.table_9_18.range_pct.join("–")} percentage points.`
        : `Table 9-18 gives no value for ${display(result.table_9_18.speed_mph)} mph.`} <small>{result.table_9_18.reference}.</small></p>}
      {result.table_9_18?.range_pct?.[1] === 8 && <p className="helper">The Green Book discusses the upper end of this low-speed range for locations with few trucks.</p>}
      {result.meets_project_limit !== null && <p><strong>{result.meets_project_limit ? "Meets project limit" : "Exceeds project limit"}</strong> · {display(result.project_limit_pp!)} percentage points</p>}
      {mode === "geometry" && <p className="helper">Calculated from independent travel-lane profiles at the paired stations. This check covers the selected lanes at this section.</p>}
      {roads.flatMap(key => result.roads[key].warnings.map(warning => <p key={`${key}-${warning}`} className="helper">{label(key)} · {warning}</p>))}
    </section>}
  </section>;
}
