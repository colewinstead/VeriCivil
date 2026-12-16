"use client";

import ControlIcon from "./ControlIcon";
import GoreCrossSlopeCheck from "./GoreCrossSlopeCheck";
import ReverseTangentResults from "./ReverseTangentResults";
import LaneAdjustment from "./LaneAdjustment";
import ReverseRadiusResults, { type RadiusResult } from "./ReverseRadiusResults";
import { reverseAdviceReady, reverseRadiusRequest, reverseTangentRequest } from "../lib/reverse-tangent";
import { CASE_II_DEFAULTS, CaseIIInputs, CaseIIResults } from "./CaseIICarriageways";
import type { DesktopBranding, DesktopHost, DesktopProject } from "../lib/desktop";
import DesktopUpdates from "./DesktopUpdates";
import { useDesktopSplit } from "../desktop/useDesktopSplit";
import { requiresCompoundCalculation } from "../lib/qa-findings";
import { curveInputValues, editLandxmlInputs, mergeCurveInputs, type LandxmlInputs } from "../lib/curve-inputs";
import { createStationInspection } from "../lib/station-inspection";
import { runtimeVersionMatches } from "../lib/runtime-version";
import releaseInfo from "./generated/release-info.json";
import type { ToolWorkspace } from "./CalculatorWorkspace";

/* Browser worker responses mirror dynamically typed Python dictionaries. */
/* eslint-disable @typescript-eslint/no-explicit-any, @next/next/no-html-link-for-pages */

import { ChangeEvent, Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  allows,
  CAPABILITIES,
  CommercialPlan,
  EMPTY_FREE_ENTITLEMENT,
  EntitlementSnapshot,
  isLocalEntitlementDevelopment,
  LocalDevelopmentEntitlementProvider,
  localSnapshot,
  RemoteEntitlementProvider,
} from "./entitlements";
import SuperelevationAnalysis from "./SuperelevationAnalysis";
import UpgradeNotice from "./UpgradeNotice";
import { trackCalculatorEvent, trackEngineeringCalculation, retainLandxml } from "@/lib/analytics/client";

type Dict = Record<string, any>;
type RuntimeState = "loading" | "ready" | "error";
type WritableFile = { write(data: Blob): Promise<void>; close(): Promise<void> };
type SaveFileHandle = { createWritable(): Promise<WritableFile> };
type SaveTarget = SaveFileHandle | "download" | "desktop";
const AUTO_CALC_DELAY_MS = 450;

const EXPORT_DETAILS: Record<string, { suffix: string; description: string }> = {
  export_pdf: { suffix: "-report", description: "PDF calculation report" },
  export_ord_csv: { suffix: "-ord", description: "OpenRoads superelevation CSV" },
  export_overlay_dxf: { suffix: "-overlay", description: "LandXML overlay DXF" },
};

const INITIAL_INPUTS: Dict = {
  criteria_profile: "mdot-rdsd-2026-04-22",
  max_superelevation: "8", roadway: "two_way", initial_section: "crowned", rotation_axis: "centerline",
  lane_widths: "12,12", crown_from_left: "", left_normal_slope: "0.02", right_normal_slope: "0.02",
  initial_slope: "-0.02", alignment_type: "circular", ts: "", st: "", runout_placement: "on_tangent",
  runoff_tangent_percent: "", circular_placement_basis: "runoff", override_standard_placement: false, acknowledge_spiral_override: false,
  aashto_tables: null, case_ii: CASE_II_DEFAULTS,
  case_ii_geometry_mode: "shared_corridor", case_ii_placement_mode: "coordinated",
  manual_spiral_length_check: false,
  manual_reverse_tangent_check: false, reverse_radius: "", reverse_radius_mode: "check",
  project_name: "",
  route_name: "",
  alignment_name: "",
  curve_name: "",
  curve_direction: "left",
  pc: "",
  pt: "",
  speed: "",
  radius: "",
  facility: "centerline",
  area: "rural",
  lane_width: "12",
  lanes_rotated: "2",
  e_manual: "",
  friction: "",
  rel_grad: "",
  normal_crown: "0.02",
  Lr_manual: "",
  Lt_manual: "",
  station_equations: "",
  alignment_station_range: "",
  curve_notes: "",
  station_format: true,
};

function download(name: string, value: string | Uint8Array, type: string) {
  const blob = new Blob([value as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

async function chooseSaveTarget(name: string, type: string, extension: string, description: string): Promise<SaveTarget | null> {
  if (window.vericivilDesktop) return "desktop";
  const picker = (window as Window & {
    showSaveFilePicker?: (options: Dict) => Promise<SaveFileHandle>;
  }).showSaveFilePicker;
  if (!picker) return "download";
  try {
    return await picker.call(window, {
      suggestedName: name,
      types: [{ description, accept: { [type]: [`.${extension}`] } }],
    });
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === "AbortError") return null;
    if (reason instanceof DOMException && ["SecurityError", "NotAllowedError"].includes(reason.name)) return "download";
    throw reason;
  }
}

async function saveExport(target: SaveTarget, name: string, value: string | Uint8Array, type: string) {
  if (target === "desktop" && window.vericivilDesktop) {
    return window.vericivilDesktop.saveFile(name, typeof value === "string" ? new TextEncoder().encode(value) : value);
  }
  if (target === "download") {
    download(name, value, type);
    return "downloaded";
  }
  if (target === "desktop") throw new Error("Desktop save service is unavailable.");
  const writable = await target.createWritable();
  await writable.write(new Blob([value as BlobPart], { type }));
  await writable.close();
  return "saved";
}

function cleanName(value: string, fallback: string) {
  const cleaned = value.trim().replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}

function calculationInputKey(inputs: Dict) {
  return JSON.stringify({
    aashto: Object.fromEntries(["case_ii","case_ii_geometry_mode","case_ii_placement_mode","max_superelevation","roadway","initial_section","rotation_axis","lane_widths","crown_from_left","left_normal_slope","right_normal_slope","initial_slope","alignment_type","ts","st","runout_placement","runoff_tangent_percent","circular_placement_basis","override_standard_placement","acknowledge_spiral_override","aashto_tables","manual_spiral_length_check"].map(key => [key, inputs[key]])),
    criteria_profile: inputs.criteria_profile,
    curve_direction: inputs.curve_direction,
    pc: inputs.pc,
    pt: inputs.pt,
    speed: inputs.speed,
    radius: inputs.radius, reverse_radius: inputs.reverse_radius, manual_reverse_tangent_check: inputs.manual_reverse_tangent_check,
    reverse_radius_search: inputs.manual_reverse_tangent_check && inputs.reverse_radius_mode && inputs.reverse_radius_mode !== "check"
      ? reverseRadiusRequest(inputs).search : undefined,
    facility: inputs.facility,
    area: inputs.area,
    lane_width: inputs.lane_width,
    lanes_rotated: inputs.lanes_rotated,
    e_manual: inputs.e_manual,
    friction: inputs.friction,
    rel_grad: inputs.rel_grad,
    normal_crown: inputs.normal_crown,
    Lr_manual: inputs.Lr_manual,
    Lt_manual: inputs.Lt_manual,
    station_equations: inputs.station_equations,
    alignment_station_range: inputs.alignment_station_range,
    station_format: inputs.station_format,
  });
}

function TangentLengths({ result }: { result: Dict }) {
  const lengths = result.tangent_lengths;
  if (!lengths) return null;
  const rows = Object.entries(lengths.rows as Record<string, Dict>);
  const divided = rows.length > 1;
  const spiral = rows.some(([, row]) => row.spiral_ft != null);
  const feet = (value: number | null) => value == null ? "—" : Number(value).toFixed(2);
  return <div className="lane-tables"><div style={{ gridColumn: "1 / -1" }}>
    <h4>Tangent length needed for superelevation</h4>
    <table><thead><tr>{divided && <th>Carriageway</th>}<th>Tangent section</th><th>Before {lengths.entry_reference} (ft)</th><th>After {lengths.exit_reference} (ft)</th>{spiral && <th>Spiral per end (ft)</th>}</tr></thead>
      <tbody>{rows.map(([side, row]) => <tr key={side}>{divided && <th scope="row">{side === "left" ? "Left" : "Right"}</th>}<td>{row.section}</td>
        {["approach_ft", "departure_ft"].map(key => <td key={key}>{feet(row[key])}{divided && lengths.governing[key] === side && <small> · Governing</small>}</td>)}
        {spiral && <td>{feet(row.spiral_ft)}</td>}</tr>)}</tbody></table>
  </div></div>;
}

export default function CalculatorApp({ desktop, desktopBranding, intro, workspace }: {
  desktop?: DesktopHost; desktopBranding?: DesktopBranding; intro?: ReactNode; workspace?: ToolWorkspace;
} = {}) {
  const workspaceRestored = useRef(false);
  const ownsRecovery = !workspace;
  const [alignmentReview, setAlignmentReview] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<"curve" | "project">("curve");
  const inspectorNavigation = useRef<HTMLElement>(null);
  const moveFocusToInputTab = useCallback(() => {
    inspectorNavigation.current?.querySelector<HTMLButtonElement>(`[aria-controls="desktop-${inspectorTab}-inputs"]`)?.focus({ preventScroll: true });
  }, [inspectorTab]);
  const split = useDesktopSplit(moveFocusToInputTab);
  const combinedInputs = !!desktop && split.combined;
  const InputWorkspace = desktop ? "div" : Fragment;
  const curvePanel = useRef<HTMLElement>(null);
  const projectPanel = useRef<HTMLElement>(null);
  const selectInspector = (tab: "curve" | "project") => {
    setInspectorTab(tab);
    if (combinedInputs) (tab === "curve" ? curvePanel : projectPanel).current?.focus({ preventScroll: true });
  };
  // Generated release changes must restart retained workers during local hot reload.
  const expectedApplicationVersion = releaseInfo.application_version;
  const expectedEngineVersion = releaseInfo.calculation_engine_version;
  const projectInputRef = useRef<HTMLInputElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const bootTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const entitlementProviderRef = useRef<{ refresh(): Promise<EntitlementSnapshot> } | null>(null);
  const pendingRef = useRef(new Map<number, { resolve: (value: any) => void; reject: (reason: Error) => void }>());
  const requestId = useRef(0);
  const calculationSequence = useRef(0);
  const loadedCurveCalculation = useRef<{ key: string; request: number } | null>(null);
  const lastTrackedCalculation = useRef("");
  const lastTrackedFailure = useRef("");
  const [runtime, setRuntime] = useState<RuntimeState>("loading");
  const [runtimeMessage, setRuntimeMessage] = useState("Starting private browser workspace…");
  const [progress, setProgress] = useState(4);
  const [manifest, setManifest] = useState<Dict | null>(null);
  const [entitlement, setEntitlement] = useState<EntitlementSnapshot>(EMPTY_FREE_ENTITLEMENT);
  const [upgradeFeature, setUpgradeFeature] = useState("");
  const [localDevelopment, setLocalDevelopment] = useState(false);
  const [inputs, setInputs] = useState<Dict>(INITIAL_INPUTS);
  const [calculation, setCalculation] = useState<Dict | null>(null);
  const [curves, setCurves] = useState<Dict[]>([]);
  const [selectedCurve, setSelectedCurve] = useState(-1);
  const [landxml, setLandxml] = useState<Dict | null>(null);
  const [spiralLengthCheck, setSpiralLengthCheck] = useState<Dict | null>(null);
  const isCaseII = inputs.roadway === "divided_case_ii" && String(inputs.criteria_profile).startsWith("aashto");
  const lengthCheckMode = !!inputs.manual_spiral_length_check && !landxml;
  const supportsSpirals = /^(aashto|tdot)/.test(String(inputs.criteria_profile));
  const spiralMode = supportsSpirals && inputs.alignment_type === "spiral";
  const reverseTangentMode = !!inputs.manual_reverse_tangent_check && !landxml;
  const reverseRadiusMode = reverseTangentMode ? inputs.reverse_radius_mode || "check" : "check";
  const findingRadii = reverseRadiusMode !== "check";
  const adviceMode = lengthCheckMode || reverseTangentMode;
  const [goreOpen, setGoreOpen] = useState(false);
  const [landxmlPreset, setLandxmlPreset] = useState(0);
  const [allowLandxmlRetention, setAllowLandxmlRetention] = useState(false);
  const [retentionReady, setRetentionReady] = useState(false);
  const retentionAllowed = useRef(false);
  const [retentionNotice, setRetentionNotice] = useState("");
  useEffect(() => {
    if (desktop) { setRetentionReady(true); return; }
    let allowed = navigator.doNotTrack !== "1";
    try { allowed = allowed && localStorage.getItem("vericivil_landxml_retention_v1") !== "off"; } catch { /* Session preference still works. */ }
    retentionAllowed.current = allowed;
    setAllowLandxmlRetention(allowed);
    setRetentionReady(true);
  }, [desktop]);
  const changeLandxmlRetention = (allowed: boolean) => {
    retentionAllowed.current = allowed;
    setAllowLandxmlRetention(allowed);
    try { localStorage.setItem("vericivil_landxml_retention_v1", allowed ? "on" : "off"); } catch { /* Session preference still works. */ }
  };
  const [excludedCurveIndexes, setExcludedCurveIndexes] = useState<number[]>([]);
  const [landxmlInputs, setLandxmlInputs] = useState<LandxmlInputs>({ shared: {}, curves: {} });
  const [inputScope, setInputScope] = useState("selected");
  const [reverseCurvePairs, setReverseCurvePairs] = useState<number[][]>([]);
  const [calculationRequest, setCalculationRequest] = useState(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [lookupStation, setLookupStation] = useState("");
  const [lookupSlope, setLookupSlope] = useState("");
  const [lookupResult, setLookupResult] = useState<Dict | null>(null);
  const [corridorDiagram, setCorridorDiagram] = useState<Dict | null>(null);
  const [diagramInspector, setDiagramInspector] = useState<Dict | null>(null);
  const [inspectionPending, setInspectionPending] = useState(false);
  const [inspectionError, setInspectionError] = useState("");
  const [corridorQa, setCorridorQa] = useState<Dict | null>(null);
  const [blockedFindings, setBlockedFindings] = useState<Dict[]>([]);
  const [planView, setPlanView] = useState<Dict | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [dirty, setDirty] = useState(false);
  const [recovery, setRecovery] = useState<DesktopProject | null>(null);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState("");
  const nativeReady = useRef(false);
  const autosaveContent = useRef<() => string | null>(() => null);
  const saveAsRequested = useRef(false);
  const compoundPreviewPending = !isCaseII && !adviceMode && inputs.geometry_provenance?.source === "LandXML"
    && requiresCompoundCalculation(landxml?.curve_presets?.[landxmlPreset]?.compound_neighbor_indexes, excludedCurveIndexes, selectedCurve >= 0);
  const selectedInputsMode = !!landxml && landxmlPreset >= 0 && inputScope === "selected";
  const calculateSelectedCurves = compoundPreviewPending || selectedInputsMode;
  useEffect(() => trackCalculatorEvent("superelevation", "calculator_opened"), []);
  const startWorker = useCallback(() => {
    clearTimeout(bootTimer.current);
    workerRef.current?.terminate();
    pendingRef.current.forEach(({ reject }) => reject(new Error("Browser workspace restarted.")));
    pendingRef.current.clear();
    loadedCurveCalculation.current = null;
    setError("");
    setBlockedFindings([]);
    setRuntime("loading");
    setProgress(4);
    const worker = new Worker(`/pyodide-worker.js?v=${expectedApplicationVersion}`);
    workerRef.current = worker;
    worker.onmessage = (event) => {
      const message = event.data || {};
      if (message.type === "status") {
        setRuntimeMessage(message.message);
        setProgress(message.progress || 0);
      } else if (message.type === "ready") {
        clearTimeout(bootTimer.current);
        if (!runtimeVersionMatches(message.manifest, { application_version: expectedApplicationVersion, calculation_engine_version: expectedEngineVersion })) {
          worker.terminate();
          setRuntime("error");
          setRuntimeMessage("The workspace and calculation engine versions differ. Your inputs are kept. Retry the engine to load the matching version.");
          return;
        }
        setRuntime("ready");
        setManifest(message.manifest);
        if (message.manifest?.commercial) {
          const provider = entitlementProviderRef.current ?? (desktop
            ? { refresh: async () => ({ ...localSnapshot(message.manifest.commercial, "pro"), source: "desktop-free" }) }
            : isLocalEntitlementDevelopment()
            ? new LocalDevelopmentEntitlementProvider(message.manifest.commercial)
            : new RemoteEntitlementProvider(message.manifest.commercial));
          entitlementProviderRef.current = provider;
          provider.refresh().then(setEntitlement);
          setLocalDevelopment(!desktop && isLocalEntitlementDevelopment());
        }
      } else if (message.type === "fatal") {
        clearTimeout(bootTimer.current);
        pendingRef.current.forEach(({ reject }) => reject(new Error(message.message || "Calculation engine stopped.")));
        pendingRef.current.clear();
        setRuntime("error");
        setRuntimeMessage(message.message);
      } else if (message.type === "response") {
        const pending = pendingRef.current.get(message.id);
        if (!pending) return;
        pendingRef.current.delete(message.id);
        if (message.ok) {
          pending.resolve(message.result);
        } else {
          pending.reject(Object.assign(new Error(message.error?.message || "Operation failed."),{findings:message.error?.findings || []}));
        }
      }
    };
    const failed = () => {
      clearTimeout(bootTimer.current);
      worker.terminate();
      setRuntime("error");
      setRuntimeMessage("The calculation engine stopped. Your inputs are still here; retry to restart the engine.");
      pendingRef.current.forEach(({ reject }) => reject(new Error("Calculation engine stopped. Retry the engine.")));
      pendingRef.current.clear();
      void desktop?.reportRuntimeFailure().catch(() => {});
    };
    worker.onerror = failed;
    worker.onmessageerror = failed;
    bootTimer.current = setTimeout(failed, 120000);
    worker.postMessage({ calculator: "superelevation", operation: "initialize" });
  }, [desktop, expectedApplicationVersion, expectedEngineVersion]);

  useEffect(() => {
    startWorker();
    return () => {
      clearTimeout(bootTimer.current);
      workerRef.current?.terminate();
      pendingRef.current.forEach(({ reject }) => reject(new Error("Workspace closed.")));
      pendingRef.current.clear();
    };
  }, [startWorker]);

  useEffect(() => {
    if (!ownsRecovery) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, ownsRecovery]);

  useEffect(() => {
    const refresh = () => entitlementProviderRef.current?.refresh().then(setEntitlement);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  const call = useCallback((operation: string, payload: Dict = {}) => {
    if (!workerRef.current || runtime !== "ready") return Promise.reject(new Error("The browser workspace is not ready yet."));
    const id = ++requestId.current;
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRef.current.delete(id);
        reject(new Error("The calculation engine did not respond. Retry the engine or restart the app."));
        workerRef.current?.terminate();
        pendingRef.current.forEach(({ reject }) => reject(new Error("Calculation engine stopped.")));
        pendingRef.current.clear();
        setRuntime("error");
        setRuntimeMessage("The calculation engine did not respond. Your current inputs are still here.");
        void desktop?.reportRuntimeFailure().catch(() => {});
      }, 120000);
      pendingRef.current.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: reason => { clearTimeout(timer); reject(reason); } });
      workerRef.current!.postMessage({ id, calculator: "superelevation", operation, payload: { ...payload, entitlement } });
    });
  }, [runtime, entitlement, desktop]);

  const requestCapability = useCallback((capability: string) => {
    if (allows(entitlement, capability)) return true;
    setUpgradeFeature(manifest?.commercial?.capabilities?.[capability]?.name || "This feature");
    return false;
  }, [entitlement, manifest]);

  const proChip = (capability: string) => allows(entitlement, capability)
    ? null
    : <span className="pro-chip">Pro</span>;

  const changeDevelopmentEntitlement = (plan: CommercialPlan) => {
    if (!manifest?.commercial) return;
    entitlementProviderRef.current = new LocalDevelopmentEntitlementProvider(manifest.commercial, plan);
    setEntitlement(localSnapshot(manifest.commercial, plan));
    setNotice(`Local development entitlement changed to ${plan.toUpperCase()}.`);
  };

  const updateInputs = (changes: Dict) => {
    setInputs((current) => mergeCurveInputs(current, changes));
    if (landxml && landxmlPreset >= 0 && inputs.geometry_provenance?.source === "LandXML" && !Object.keys(changes).every(key => ["project_name", "route_name"].includes(key))) {
      const selected = landxml.curve_presets.map((_: Dict, index: number) => index).filter((index: number) => !excludedCurveIndexes.includes(index));
      setLandxmlInputs(state => editLandxmlInputs(state, changes, landxmlPreset, inputScope, selected));
    }
    setDirty(true);
  };
  const update = (key: string, value: any) => updateInputs({ [key]: value });

  const sectionWidths = String(inputs.lane_widths ?? "12,12").split(",");
  const equalSectionWidths = sectionWidths.every(width => Number(width) === Number(sectionWidths[0]));
  const setSectionLanes = (count: number, width: string) => update("lane_widths", Array(count).fill(width).join(","));
  const changeRoadway = (roadway: string) => {
    updateInputs({ roadway,
      initial_section: roadway === "one_way" ? "single_slope" : "crowned",
      rotation_axis: roadway === "one_way" && inputs.rotation_axis === "centerline" ? "" : inputs.rotation_axis,
    });
  };

  const updateCriteriaProfile = (profileId: string) => {
    if (!profileId.startsWith("mdot") && !requestCapability(CAPABILITIES.allDotProfiles)) return;
    const tdot = profileId.startsWith("tdot");
    updateInputs({
      criteria_profile: profileId,
      ...(!tdot && !profileId.startsWith("aashto") ? { alignment_type: "circular" } : {}),
      ...(!profileId.startsWith("aashto") && inputs.roadway === "divided_case_ii" ? {roadway:"two_way"} : {}),
      facility: tdot ? "undivided" : "centerline",
      area: tdot && inputs.area === "local" ? "rural" : inputs.area,
      ...(profileId.startsWith("aashto") ? {area:"rural"} : {}),
      speed: "",
    });
    setCalculation(null);
    setLookupResult(null);
    setDirty(true);
  };

  const meta = useMemo(() => ({
    landxml_curve_index: landxml?.curve_presets?.[landxmlPreset]?.landxml_curve_index,
    landxml_curve_id: landxml?.curve_presets?.[landxmlPreset]?.landxml_curve_id,
    project_name: inputs.project_name?.trim() || "Unnamed project",
    route_name: inputs.route_name?.trim() || "Unnamed route",
    alignment_name: inputs.alignment_name?.trim() || "Unnamed alignment",
    curve_name: inputs.curve_name?.trim() || "Unnamed curve",
    curve_direction: inputs.curve_direction || "left",
  }), [inputs, landxml, landxmlPreset]);

  const run = async (label: string, task: () => Promise<any>) => {
    setError("");
    setNotice("");
    setBusy(label);
    try {
      return await task();
    } catch (reason) {
      if (label === "Calculating" || label === "Building all curves") setBlockedFindings((reason as Dict)?.findings || []);
      setError(reason instanceof Error ? reason.message : String(reason));
      return null;
    } finally {
      setBusy("");
    }
  };

  const callCalculation = () => {
    if (findingRadii) return call("suggest_reverse_radii", reverseRadiusRequest(inputs));
    if (reverseTangentMode) return call("required_reverse_tangent", reverseTangentRequest(inputs));
    return call(lengthCheckMode ? "required_curve_lengths" : "calculate", { inputs, curves, curve_index: selectedCurve });
  };

  const calculate = async () => {
    if (compoundPreviewPending) return;
    const sequence = ++calculationSequence.current;
    const result = await run("Calculating", callCalculation);
    if (result && sequence === calculationSequence.current) {
      setBlockedFindings([]);
      setCalculation(adviceMode ? null : result);
      setSpiralLengthCheck(adviceMode ? { ...result, inputKey: calculationInputKey(inputs) } : null);
      setLookupResult(null);
      if (!workspace) setDirty(true);
      const key = calculationInputKey(inputs);
      if (lastTrackedCalculation.current !== key) {
        lastTrackedCalculation.current = key;
        trackCalculatorEvent("superelevation", "calculation_completed");
        if (!reverseTangentMode) trackEngineeringCalculation(inputs);
      }
    } else if (!result) {
      setCalculation(null);
      setSpiralLengthCheck(null);
      const key = calculationInputKey(inputs);
      if (lastTrackedFailure.current !== key) {
        lastTrackedFailure.current = key;
        trackCalculatorEvent("superelevation", "calculation_failed", "runtime");
      }
    }
  };

  const calculationKey = useMemo(() => calculationInputKey(inputs), [inputs]);
  const corridorInputs = useMemo(() => {
    const { aashto, ...common } = JSON.parse(calculationKey);
    return { ...common, ...aashto };
  }, [calculationKey]);

  useEffect(() => {
    if (runtime !== "ready") return;
    if (!String(inputs.criteria_profile || "").startsWith("mdot") && !allows(entitlement, CAPABILITIES.allDotProfiles)) return;
    const loadedCurve = loadedCurveCalculation.current;
    if (loadedCurve?.key === calculationKey && loadedCurve.request === calculationRequest) return;
    loadedCurveCalculation.current = null;
    const aashto = String(inputs.criteria_profile).startsWith("aashto");
    const spiral = inputs.alignment_type === "spiral" && /^(aashto|tdot)/.test(String(inputs.criteria_profile));
    const readyToCalculate = reverseTangentMode
      ? reverseAdviceReady(inputs)
      : (isCaseII
      ? (inputs.case_ii_geometry_mode !== "shared_corridor" || String(inputs.radius ?? "").trim())
        && ["left", "right"].every(side => (inputs.case_ii_geometry_mode === "shared_corridor" ? ["speed", "pivot_offset"] : lengthCheckMode ? ["speed", "radius"] : ["speed", "radius", "pivot_offset"]).every(key => String(inputs.case_ii?.[side]?.[key] ?? "").trim()))
      : String(inputs.speed ?? "").trim() && String(inputs.radius ?? "").trim())
      && (lengthCheckMode || (String(inputs.pc ?? "").trim()
        && (!(aashto || spiral) || (String(inputs.pt ?? "").trim()
          && (!spiral || (String(inputs.ts ?? "").trim() && String(inputs.st ?? "").trim()))))));
    const sequence = ++calculationSequence.current;
    if (!readyToCalculate || calculateSelectedCurves) {
      if (calculateSelectedCurves) setError("");
      setBlockedFindings([]);
      setCalculation(null);
      setSpiralLengthCheck(null);
      setLookupResult(null);
      setBusy("");
      return;
    }
    const timer = window.setTimeout(async () => {
      setError("");
      setNotice("");
      setBusy("Calculating");
      try {
        const result = await callCalculation();
        if (sequence !== calculationSequence.current) return;
        setCalculation(adviceMode ? null : result);
        setSpiralLengthCheck(adviceMode ? { ...result, inputKey: calculationKey } : null);
        setBlockedFindings([]);
        setLookupResult(null);
        if (lastTrackedCalculation.current !== calculationKey) {
          lastTrackedCalculation.current = calculationKey;
          trackCalculatorEvent("superelevation", "calculation_completed");
          if (!reverseTangentMode) trackEngineeringCalculation(inputs);
        }
      } catch (reason) {
        if (sequence === calculationSequence.current) {
          setCalculation(null);
          setSpiralLengthCheck(null);
          setBlockedFindings((reason as Dict)?.findings || []);
          setError(reason instanceof Error ? reason.message : String(reason));
          if (lastTrackedFailure.current !== calculationKey) {
            lastTrackedFailure.current = calculationKey;
            trackCalculatorEvent("superelevation", "calculation_failed", "runtime");
          }
        }
      } finally {
        if (sequence === calculationSequence.current) setBusy("");
      }
    }, AUTO_CALC_DELAY_MS);
    return () => window.clearTimeout(timer);
    // calculationKey intentionally captures only values that affect calculation output.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calculationKey, calculationRequest, runtime, call, entitlement, lengthCheckMode, reverseTangentMode, adviceMode, compoundPreviewPending, selectedInputsMode]);

  const recordedDirection = calculation?.results?.curve_direction;
  const calculatedMeta = useMemo(() => ({
    ...meta, curve_direction: recordedDirection || meta.curve_direction,
  }), [meta, recordedDirection]);

  const diagramCurves = useMemo(() => {
    if (!curves.length) return calculation?.results ? [{ results: calculation.results, meta: calculatedMeta }] : [];
    // A saved corridor curve may include reverse-curve coordination metadata.
    // Keep that authoritative curve set on the corridor diagram until the user
    // explicitly updates it; the debounced single-curve calculation is an
    // uncoordinated preview and must not replace the saved profile after render.
    return curves;
  }, [curves, calculation?.results, calculatedMeta]);

  const stationInspection = useMemo(() => createStationInspection(async ({ station, curveIndex }) => {
    const curve = diagramCurves[curveIndex];
    if (!curve?.results) throw new Error("Calculate this curve before inspecting stations.");
    const value = await call("diagram_lookup", { results: curve.results,
      direction: curve.meta?.curve_direction || "left", station });
    return { ...value, curve_index: curveIndex, curve_name: curve.meta?.curve_name || `Curve ${curveIndex + 1}` };
  }, setDiagramInspector, setInspectionError, setInspectionPending), [diagramCurves, call]);

  useEffect(() => () => stationInspection.cancel(), [stationInspection, selectedCurve]);

  const diagramSource = useRef(diagramCurves);
  useEffect(() => {
    if (diagramSource.current !== diagramCurves) {
      diagramSource.current = diagramCurves;
      setDiagramInspector(null);
    }
    if (!diagramCurves.length || runtime !== "ready") {
      setCorridorDiagram(null);
      setDiagramInspector(null);
      return;
    }
    let active = true;
    call("corridor_diagram", { curves: diagramCurves })
      .then((value) => { if (active) setCorridorDiagram(value); })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { active = false; };
  }, [diagramCurves, runtime, call]);

  useEffect(() => {
    if (!landxml || runtime !== "ready" || !allows(entitlement, CAPABILITIES.landxml)) {
      setCorridorQa(null);
      return;
    }
    let active = true;
    setCorridorQa(null);
    const timer = window.setTimeout(() => {
      call("corridor_qa", { content: landxml.source.content, filename: landxml.source.filename, alignment_index: landxml.source.alignment_index, curves, excluded_curve_indexes: excludedCurveIndexes, shared_inputs: corridorInputs })
        .then((value) => { if (active) setCorridorQa(value); })
        .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : String(reason)); });
    }, AUTO_CALC_DELAY_MS);
    return () => { active = false; window.clearTimeout(timer); };
  }, [landxml, curves, excludedCurveIndexes, runtime, call, entitlement, corridorInputs]);

  useEffect(() => {
    if (!landxml || runtime !== "ready" || !allows(entitlement, CAPABILITIES.landxml)) {
      setPlanView(null);
      return;
    }
    let active = true;
    call("plan_view", { content: landxml.source.content, filename: landxml.source.filename, alignment_index: landxml.source.alignment_index, curves: diagramCurves })
      .then((value) => { if (active) setPlanView(value); })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { active = false; };
  }, [landxml, diagramCurves, runtime, call, entitlement]);

  const applyPreset = (index: number, parsed = landxml, drafts = landxmlInputs) => {
    const preset = parsed?.curve_presets?.[index];
    if (!preset) return;
    const calculatedIndex = parsed === landxml ? curves.findIndex(curve =>
      curve.meta?.landxml_curve_id === preset.landxml_curve_id && curve.meta?.alignment_name === preset.alignment_name) : -1;
    if (calculatedIndex >= 0) {
      void loadCurveFrom(curves[calculatedIndex], calculatedIndex, inputs.station_format, drafts.curves[index]);
      return;
    }
    setSelectedCurve(-1);
    setLandxmlPreset(index);
    setInputs((current) => ({
      ...current,
      ...mergeCurveInputs(drafts.shared, drafts.curves[index] || {}),
      project_name: current.project_name,
      alignment_name: preset.alignment_name || "",
      manual_spiral_length_check: false,
      linear_unit: preset.linear_unit,
      geometry_provenance:{source:"LandXML",alignment:preset.alignment_name,curve_id:preset.landxml_curve_id,linear_unit:preset.linear_unit,available_entry_tangent_ft:preset.available_entry_tangent_ft,available_exit_tangent_ft:preset.available_exit_tangent_ft},
      curve_name: preset.curve_name || "",
      curve_direction: preset.curve_direction || "left",
      pc: preset.pc_station_label || "",
      pt: preset.pt_station_label || "",
      alignment_type: preset.alignment_type || "circular",
      ts: preset.ts_station_label || "", st: preset.st_station_label || "",
      radius: String(preset.radius_ft ?? ""),
      station_equations: preset.station_equations || [],
      alignment_station_range: preset.alignment_station_range || null,
      route_name: current.route_name || parsed.summary?.alignment_name || "",
    }));
    setCalculation(null);
    setCalculationRequest((request) => request + 1);
    setDirty(true);
  };

  const selectLandxml = async (event: ChangeEvent<HTMLInputElement>) => {
    if (!requestCapability(CAPABILITIES.landxml)) {
      event.target.value = "";
      return;
    }
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    // Capture choice before reading/parsing, and check again before transmission.
    const retainAtSelection = retentionAllowed.current;
    if (landxml && !window.confirm(`Replace embedded ${landxml.source.filename} with ${file.name}? Work tied to this source will require review before export.`)) return;
    const content = await file.text();
    const result = await run("Reading LandXML", () => call("parse_landxml", { content, filename: file.name }));
    if (result) {
      if (landxml && landxml.source.sha256 !== result.source.sha256) {
        setAlignmentReview(true);
        setInputs(current => ({ ...current, alignment_review_previous: {
          source_sha256: landxml.source.sha256, shared_inputs: landxmlInputs.shared,
          curve_inputs: landxmlInputs.curves,
        } }));
        setCurves([]);
        setSelectedCurve(-1);
        setReverseCurvePairs([]);
        setBlockedFindings([]);
        setLookupResult(null);
        setDiagramInspector(null);
      }
      setLandxml(result);
      const drafts = { shared: { ...inputs }, curves: {} };
      setLandxmlInputs(drafts);
      setInputScope("selected");
      setExcludedCurveIndexes([]);
      setNotice(`${file.name} is embedded in working project state. Save the project to persist it.`);
      applyPreset(0, result, drafts);
      const retained = await retainLandxml(content, retainAtSelection && retentionAllowed.current);
      setRetentionNotice(retained === "stored"
        ? "A copy was retained for product improvement. Turning retention off affects future selections."
        : retained === "skipped" ? "This LandXML was processed locally. Retention was skipped."
        : "Import succeeded locally. No retention was confirmed (file limit 1 MiB, storage capacity, or connection unavailable).");
    }
  };

  const curveObject = () => !adviceMode && calculation ? { results: calculation.results, meta: calculatedMeta, notes: inputs.curve_notes || "" } : null;

  const selectAlignment = async (alignmentIndex: number) => {
    if (!landxml) return;
    if (curves.length && !window.confirm("Switch alignment and clear the calculated curves? Save this project first to keep them.")) return;
    const result = await run("Reading alignment", () => call("parse_landxml", {
      content: landxml.source.content, filename: landxml.source.filename, alignment_index: alignmentIndex,
    }));
    if (!result) return;
    setLandxml(result);
    const drafts = { shared: { ...inputs }, curves: {} };
    setLandxmlInputs(drafts);
    setInputScope("selected");
    setCurves([]);
    setReverseCurvePairs([]);
    setExcludedCurveIndexes([]);
    setBlockedFindings([]);
    setSelectedCurve(-1);
    setDiagramInspector(null);
    setLookupResult(null);
    if (result.curve_presets.length) applyPreset(0, result, drafts);
    else {
      setLandxmlPreset(-1);
      setCalculation(null);
      setInputs(current => ({ ...current, alignment_name: result.summary.alignment_name, curve_name: "", pc: "", pt: "", radius: "", geometry_provenance: {}, station_equations: [], alignment_station_range: null }));
      setDirty(true);
    }
    setNotice(`Working with ${result.summary.alignment_name || "Unnamed alignment"}.`);
  };

  const includeSourceCurve = (curve: Dict) => {
    const sourceIndex = curve.meta?.landxml_curve_index;
    if (sourceIndex != null) {
      setExcludedCurveIndexes((current) => current.filter((index) => index !== Number(sourceIndex)));
    }
  };

  const coordinateCurveSet = async (nextCurves: Dict[], pairs = reverseCurvePairs) => {
    if (!nextCurves.length) return nextCurves;
    return await run("Coordinating reverse curves", () => call("coordinate_reverse_curves", {
      curves: nextCurves,
      enabled: true,
      pairs,
    }));
  };

  const toggleReverseCurvePair = async (priorIndex: number) => {
    if (!requestCapability(CAPABILITIES.multiCurve)) return;
    const pair = [priorIndex, priorIndex + 1];
    const linked = reverseCurvePairs.some(([first, second]) => first === pair[0] && second === pair[1]);
    const nextPairs = linked
      ? reverseCurvePairs.filter(([first, second]) => first !== pair[0] || second !== pair[1])
      : [...reverseCurvePairs, pair].sort((left, right) => left[0] - right[0]);
    if (!linked && reverseCurvePairs.some(([first, second]) =>
      first === pair[0] || first === pair[1] || second === pair[0] || second === pair[1]
    )) {
      setError("A curve can belong to only one reverse-curve pair. Unlink the neighboring pair first.");
      return;
    }
    const coordinated = curves.length ? await coordinateCurveSet(curves, nextPairs) : curves;
    if (coordinated == null) return;
    setReverseCurvePairs(nextPairs);
    setCurves(coordinated);
    if (selectedCurve >= 0 && coordinated[selectedCurve]) {
      await loadCurveFrom(coordinated[selectedCurve], selectedCurve);
    }
    setDirty(true);
    const pairCheck = coordinated[pair[0]]?.results?.reverse_curve_coordination?.checks?.find(
      (check: Dict) => check.paired_curve_indexes?.[0] === pair[0] && check.paired_curve_indexes?.[1] === pair[1]
    );
    setNotice(linked
      ? `Unlinked Curves ${pair[0] + 1} and ${pair[1] + 1}; their independent transitions were restored.`
      : pairCheck?.status === "coordinated"
        ? `Linked Curves ${pair[0] + 1} and ${pair[1] + 1} with lane-specific standard-rate transitions.`
        : `Linked Curves ${pair[0] + 1} and ${pair[1] + 1}, but coordination is blocked. Their independent results remain unchanged; review Corridor QA.`);
  };

  const addCurve = async () => {
    if (!requestCapability(CAPABILITIES.multiCurve)) return;
    const curve = curveObject();
    if (!curve) return setError("Run a calculation before adding a curve.");
    const nextCurves = await coordinateCurveSet([...curves, curve]);
    if (!nextCurves) return;
    setCurves(nextCurves);
    includeSourceCurve(curve);
    setSelectedCurve(curves.length);
    await loadCurveFrom(nextCurves[curves.length], curves.length);
    setDirty(true);
  };

  const updateCurve = async () => {
    if (!requestCapability(CAPABILITIES.multiCurve)) return;
    const curve = curveObject();
    if (landxml && landxmlPreset >= 0 && (!curve || selectedCurve < 0)) {
      setLandxmlInputs(state => ({ ...state, curves: { ...state.curves, [landxmlPreset]: {
        ...state.curves[landxmlPreset], ...Object.fromEntries(Object.entries(inputs).filter(([key]) => !["project_name", "route_name"].includes(key))),
      } } }));
      setError("");
      setDirty(true);
      setNotice(`${inputs.curve_name || `Curve ${landxmlPreset + 1}`} inputs kept in the working project. Calculate selected curves when ready.`);
      return;
    }
    if (!curve || selectedCurve < 0) return setError("Select a curve and run a calculation before updating it.");
    const nextCurves = await coordinateCurveSet(curves.map((item, index) => index === selectedCurve ? curve : item));
    if (!nextCurves) return;
    setCurves(nextCurves);
    includeSourceCurve(curve);
    await loadCurveFrom(nextCurves[selectedCurve], selectedCurve);
    setDirty(true);
  };

  const removeCurve = async () => {
    if (selectedCurve < 0) return setError("Select a calculated curve before removing it.");
    const removed = curves[selectedCurve];
    const sourceIndex = removed?.meta?.landxml_curve_index;
    const remappedPairs = reverseCurvePairs
      .filter(([first, second]) => first !== selectedCurve && second !== selectedCurve)
      .map(([first, second]) => [
        first > selectedCurve ? first - 1 : first,
        second > selectedCurve ? second - 1 : second,
      ]);
    const nextCurves = await coordinateCurveSet(
      curves.filter((_, index) => index !== selectedCurve),
      remappedPairs,
    );
    if (!nextCurves) return;
    setCurves(nextCurves);
    setReverseCurvePairs(remappedPairs);
    if (sourceIndex != null) {
      setExcludedCurveIndexes((current) => [...new Set([...current, Number(sourceIndex)])].sort((a, b) => a - b));
    }
    setSelectedCurve(-1);
    setLandxmlPreset(-1);
    setCalculation(null);
    setDiagramInspector(null);
    setInputs((current) => ({
      ...current,
      alignment_name: "",
      curve_name: "",
      pc: "",
      pt: "",
      radius: "",
      station_equations: [],
      alignment_station_range: null,
      curve_notes: "",
    }));
    setDirty(true);
    setNotice(sourceIndex == null
      ? "Removed the calculated curve."
      : `Removed the calculated curve and excluded source Curve ${Number(sourceIndex) + 1} from corridor QA.`);
  };

  const loadCurveFrom = async (curve: Dict, index: number, stationFormat = inputs.station_format, draft = landxmlInputs.curves[curve?.meta?.landxml_curve_index]) => {
    setSelectedCurve(index);
    setInputScope("curve");
    setBlockedFindings([]);
    if (!curve?.results) return;
    if (curve.meta?.landxml_curve_index != null) setLandxmlPreset(Number(curve.meta.landxml_curve_index));
    setInputs((current) => {
      const recordedInputs = { ...current, ...curveInputValues(curve) };
      const nextInputs = { ...mergeCurveInputs(recordedInputs, draft || {}), project_name: current.project_name, route_name: current.route_name };
      loadedCurveCalculation.current = calculationInputKey(nextInputs) === calculationInputKey(recordedInputs)
        ? { key: calculationInputKey(nextInputs), request: calculationRequest } : null;
      return nextInputs;
    });
    const presented = await run("Opening curve", () => call("present_results", { results: curve.results, direction: curve.meta?.curve_direction || "left", station_format: stationFormat }));
    if (presented) setCalculation(presented);
  };

  const loadCurve = async (index: number) => {
    await loadCurveFrom(curves[index], index);
  };

  const addAll = async () => {
    if (!requestCapability(CAPABILITIES.multiCurve)) return;
    if (!landxml) return setError("Select LandXML first.");
    const result = await run("Building all curves", () => call("build_all_landxml_curves", {
      content: landxml.source.content,
      filename: landxml.source.filename,
      alignment_index: landxml.source.alignment_index,
      shared_inputs: { ...landxmlInputs.shared, project_name: inputs.project_name, route_name: inputs.route_name },
      curve_inputs: Object.fromEntries(Object.entries(landxmlInputs.curves).map(([index, values]) => [index,
        { ...values, project_name: inputs.project_name, route_name: inputs.route_name }])),
      excluded_curve_indexes: excludedCurveIndexes,
    }));
    if (result) {
      setBlockedFindings([]);
      setCurves(result);
      setLandxmlInputs(state => ({ ...state, curves: { ...Object.fromEntries(result.map((curve: Dict) => [curve.meta.landxml_curve_index, curveInputValues(curve)])), ...state.curves } }));
      setReverseCurvePairs([]);
      setSelectedCurve(result.length ? 0 : -1);
      if (result.length) await loadCurveFrom(result[0], 0);
      setDirty(true);
      setNotice(`Built ${result.length} LandXML curves for combined export.`);
    }
  };

  const exportCurves = () => curves.length ? curves : (curveObject() ? [curveObject()!] : []);

  const projectSnapshot = () => ({
    version: manifest?.project_schema_version || 7,
    application_version: manifest?.application_version,
    calculation_engine_version: manifest?.calculation_engine_version,
    criteria: calculation?.results?.calculation_metadata?.criteria || manifest?.criteria,
    vars: {...Object.fromEntries(Object.entries(inputs).filter(([key]) => key !== "coordinate_reverse_curves")),diagnostic_findings:blockedFindings,landxml_shared_inputs:landxmlInputs.shared,landxml_curve_inputs:landxmlInputs.curves,alignment_review_required:alignmentReview},
    curves,
    excluded_landxml_curve_indexes: excludedCurveIndexes,
    reverse_curve_pairs: reverseCurvePairs,
    last_results: calculation?.results || null,
    last_meta: calculatedMeta,
    landxml_source: landxml?.source || null,
  });

  const saveProject = async () => {
    if (!requestCapability(CAPABILITIES.projectFiles)) return;
    if (workspace) { await workspace.save(saveAsRequested.current); saveAsRequested.current = false; return; }
    const filename = `${cleanName(inputs.project_name, "superelevation-project")}.${desktop ? (desktopBranding?.projectExtension ?? "vericivil") : "json"}`;
    let target: SaveTarget | null;
    try {
      target = await chooseSaveTarget(filename, "application/json", "json", "Superelevation project");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return;
    }
    if (!target) return;
    const project = projectSnapshot();
    const content = await run("Preparing project", () => call("project_save", { project }));
    if (content) {
      let outcome;
      try { outcome = desktop ? await desktop.saveFile(filename, new TextEncoder().encode(content), saveAsRequested.current) : await saveExport(target, filename, content, "application/json"); }
      catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); return; }
      finally { saveAsRequested.current = false; }
      if (outcome === "cancelled") return;
      setDirty(false);
      setNotice(`Project ${outcome} with calculation provenance and embedded LandXML.`);
    }
  };

  const openProjectContent = async (content: string, name: string, recovered = false) => {
    if (!requestCapability(CAPABILITIES.projectFiles)) return false;
    if (!content.trim()) {
      setError("The selected project file is empty. Select a saved JSON project file.");
      return;
    }
    if (name.toLowerCase().endsWith(".xml") || content.trimStart().startsWith("<")) {
      setError("Use Select LandXML to open XML alignment files. Open accepts saved JSON project files.");
      return;
    }
    const loaded = await run("Opening project", () => call("project_load", { content }));
    if (!loaded) return;
    if (dirty && !window.confirm("Replace the current unsaved working project?")) return false;
    setGoreOpen(false);
    const restoredInputs = { ...INITIAL_INPUTS, ...(loaded.project.vars || {}) };
    setAlignmentReview(restoredInputs.alignment_review_required === true);
    const restoredCurves = loaded.project.curves || [];
    const drafts = { shared: restoredInputs.landxml_shared_inputs || { ...restoredInputs }, curves: {
      ...Object.fromEntries(restoredCurves.filter((curve: Dict) => curve.meta?.landxml_curve_index != null).map((curve: Dict) => [curve.meta.landxml_curve_index, curveInputValues(curve)])),
      ...(restoredInputs.landxml_curve_inputs || {}),
    } };
    setLandxmlInputs(drafts);
    setInputScope("curve");
    setInputs(restoredInputs);
    setBlockedFindings(restoredInputs.diagnostic_findings || []);
    setCurves(restoredCurves);
    setReverseCurvePairs(loaded.project.reverse_curve_pairs || []);
    setExcludedCurveIndexes(loaded.project.excluded_landxml_curve_indexes || []);
    setLandxml(loaded.landxml || null);

    const hasLandxmlCurves = (loaded.landxml?.curve_presets?.length || 0) > 0;
    const firstIncludedPreset = loaded.landxml?.curve_presets?.findIndex((_: Dict, index: number) =>
      !(loaded.project.excluded_landxml_curve_indexes || []).includes(index)) ?? -1;
    const firstLandxmlCurve = hasLandxmlCurves
      ? restoredCurves.findIndex((curve: Dict) => curve.meta?.landxml_curve_index != null)
      : -1;

    if (firstLandxmlCurve >= 0) {
      await loadCurveFrom(restoredCurves[firstLandxmlCurve], firstLandxmlCurve, restoredInputs.station_format, drafts.curves[restoredCurves[firstLandxmlCurve].meta.landxml_curve_index]);
    } else if (firstIncludedPreset >= 0) {
      applyPreset(firstIncludedPreset, loaded.landxml, drafts);
      setSelectedCurve(-1);
    } else if (hasLandxmlCurves) {
      setCalculation(null);
      setLandxmlPreset(-1);
      setSelectedCurve(-1);
      setInputs(current => ({ ...current, pc: "", pt: "", radius: "" }));
    } else if (loaded.project.last_results) {
      const presented = await run("Restoring results", () => call("present_results", { results: loaded.project.last_results, direction: loaded.project.last_meta?.curve_direction || "left", station_format: loaded.project.vars?.station_format !== false }));
      if (!presented) return;
      setCalculation(presented);
      setLandxmlPreset(-1);
      setSelectedCurve(-1);
    } else {
      setCalculation(null);
      setLandxmlPreset(-1);
      setSelectedCurve(-1);
    }
    setDirty(recovered);
    const migrationWarnings = loaded.project.migration_warnings || [];
    setNotice(
      `${recovered ? "Recovered" : "Opened"} ${name}${loaded.landxml ? " with embedded LandXML" : ""}.`
      + (migrationWarnings.length ? ` ${migrationWarnings.join(" ")}` : "")
    );
    return true;
  };

  const loadProject = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try { await openProjectContent(await file.text(), file.name); }
    catch { setError(`Could not read ${file.name}. Select a saved project file and try again.`); }
  };

  const loadSampleCalculation = () => {
    if (dirty && !window.confirm("Replace the current unsaved workspace with the synthetic sample calculation?")) return;
    setGoreOpen(false);
    setInputs({
      ...INITIAL_INPUTS,
      project_name: "Synthetic free sample",
      route_name: "Training example",
      alignment_name: "Manual alignment",
      curve_name: desktop ? "Synthetic · 45 mph rural curve" : "45 mph rural curve",
      pc: "100+00",
      speed: "45",
      radius: "2000",
    });
    setCalculation(null);
    setCurves([]);
    setReverseCurvePairs([]);
    setLandxml(null);
    setLandxmlPreset(0);
    setSelectedCurve(-1);
    setExcludedCurveIndexes([]);
    setLookupResult(null);
    setError("");
    setNotice("Loaded a synthetic manual example. Review every input before use.");
    setDirty(true);
  };

  const newProject = () => {
    if (workspace) { workspace.reset(); return; }
    if (recovery) { setError("Restore or discard the recovery snapshot first."); return; }
    if (dirty && !window.confirm("Discard the unsaved working project?")) return;
    setGoreOpen(false);
    void desktop?.newProject().catch(reason => setError(String(reason)));
    setLandxmlInputs({ shared: {}, curves: {} }); setInputScope("selected");
    setInputs(INITIAL_INPUTS); setCalculation(null); setCurves([]); setReverseCurvePairs([]); setLandxml(null); setLandxmlPreset(0); setSelectedCurve(-1); setExcludedCurveIndexes([]);
    setLookupResult(null); setError(""); setNotice(""); setDirty(false);
  };

  const performLookup = async () => {
    if (!calculation?.results) return setError("Run a calculation first.");
    const result = await run("Looking up", () => call("lookup", {
      results: calculation.results, direction: calculatedMeta.curve_direction, station: lookupStation, slope: lookupSlope,
    }));
    if (result) setLookupResult(result);
  };

  const inspectDiagramStation = useCallback((station: number | string, curveIndex: number) => {
    stationInspection.request({ station, curveIndex });
  }, [stationInspection]);

  const openQaFinding = async (finding: Dict) => {
    const sourceIndex = finding.curve_indexes?.[0];
    if (sourceIndex == null) return;
    const curveIndex = curves.findIndex((curve, index) => Number(curve.meta?.landxml_curve_index ?? index) === Number(sourceIndex));
    if (curveIndex >= 0) await loadCurve(curveIndex);
  };

  const performExport = async (operation: string, extension: string, mime: string) => {
    if (alignmentReview && landxml) {
      setError("Requires review. Verify the revised alignment and calculation before exporting.");
      return;
    }
    const capability = operation === "export_pdf"
      ? CAPABILITIES.pdfReports
      : operation === "export_ord_csv"
        ? CAPABILITIES.ordCsv
        : CAPABILITIES.overlayDxf;
    if (!requestCapability(capability)) return;
    const available = exportCurves().map(curve => workspace && operation === "export_pdf"
      ? { ...curve, meta: { ...curve.meta, project_name: workspace.projectInfo.name || "Unnamed project",
          project_number: workspace.projectInfo.number, county: workspace.projectInfo.county } }
      : curve);
    if (blockedFindings.length && operation !== "export_pdf") return setError("Resolve blocking calculation findings before exporting engineering results. PDF can retain diagnostics.");
    if (!available.length && !(operation === "export_pdf" && reviewQa)) return setError("Run a calculation before exporting.");
    const payload: Dict = { curves: blockedFindings.length && operation === "export_pdf" ? [] : available };
    if (reviewQa) payload.corridor_qa = reviewQa;
    if (operation === "export_overlay_dxf") {
      if (!landxml) return setError("Select LandXML before exporting an overlay DXF.");
      payload.landxml_source = landxml.source;
    }
    const details = EXPORT_DETAILS[operation] || { suffix: "", description: `${extension.toUpperCase()} export` };
    const filename = `${cleanName(inputs.project_name, "superelevation")}${details.suffix}.${extension}`;
    let target: SaveTarget | null;
    try {
      target = await chooseSaveTarget(filename, mime, extension, details.description);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return;
    }
    if (!target) return;
    const outcome = await run("Generating export", async () => {
      const result = await call(operation, payload);
      const disposition = await saveExport(target, filename, result.content, mime);
      return { ...result, disposition };
    });
    if (!outcome || outcome.disposition === "cancelled") return;
    trackCalculatorEvent("superelevation", "export_completed", extension);
    const action = outcome.disposition === "saved" ? "Saved" : "Downloaded";
    setNotice(outcome.warnings?.length ? `${action} with ${outcome.warnings.length} warning(s): ${outcome.warnings[0]}` : `${action} ${extension.toUpperCase()} export.`);
  };

  const inputValue = (key: string) => {
    const value = inputs[key];
    if (key === "station_equations" && Array.isArray(value)) {
      return value.map((equation: Dict) => `${equation.staBack}=${equation.staAhead}`).join("; ");
    }
    if (Array.isArray(value)) return value.join(",");
    return value ?? "";
  };

  const input = (key: string, label: string, required = false, type = "text") => (
    <label className="field"><span>{label}{required && <b> *</b>}</span><input type={type} value={inputValue(key)} onChange={(e) => update(key, e.target.value)} /></label>
  );

  const deflectionAngleInput = (curve: number) => {
    const key = `reverse_angle_${curve}`;
    return <label className="field">
      <span>Curve {curve} deflection angle (degrees)<b> *</b></span>
      <input type="text" value={inputValue(key)} placeholder={`10°35'43.7"`} spellCheck={false}
        onChange={event => update(key, event.target.value)} />
      <small>Paste an ORD angle or enter decimal degrees.</small>
    </label>;
  };

  const lengthCheckResult = lengthCheckMode && spiralLengthCheck?.inputKey === calculationKey ? spiralLengthCheck : null;
  const reverseTangentResult = reverseTangentMode && spiralLengthCheck?.inputKey === calculationKey ? spiralLengthCheck : null;
  const needsDotPlacementRecompute = !!calculation?.requires_dot_placement_recompute;
  const result = adviceMode || needsDotPlacementRecompute ? null : calculation?.results;
  const lanes = calculation?.lanes || {};
  const criteria = (reverseTangentResult || lengthCheckResult || result)?.calculation_metadata?.criteria || {};
  const activeProfileId = inputs.criteria_profile || "mdot-rdsd-2026-04-22";
  const activeProfile = manifest?.criteria_profiles?.find((profile: Dict) => profile.profile_id === activeProfileId);
  const profileOptions = manifest?.options?.profiles?.[activeProfileId] || {};
  const dotCircularPlacement = activeProfile?.circular_placement;
  const isTdot = activeProfileId.startsWith("tdot");
  const isAashto = activeProfileId.startsWith("aashto");
  const countFromAxis = !isTdot && inputs.facility === "outside edge" && inputs.area !== "local";
  const laneAdjustment = (lengthCheckResult || result)?.lane_adjustment;
  const speedOptions = isTdot && inputs.area === "urban"
    ? (profileOptions.urban_speed || profileOptions.speed || [])
    : (profileOptions.speed || manifest?.options?.speed || []);
  const applicableDrawings: string[] = criteria.applicable_standard_drawings || [];
  const criteriaSources: Dict[] = lengthCheckResult?.calculation_metadata?.calculation_sources || result?.calculation_metadata?.calculation_sources || criteria.calculation_sources || [];
  const applicableLabel = applicableDrawings.length
    ? applicableDrawings.join(" / ")
    : "No mapped standard drawing";
  const diagnosticFindings=blockedFindings.map((finding:Dict)=>({...finding,start_ft:finding.station_start_ft,end_ft:finding.station_end_ft,curve_indexes:finding.curve_indexes || (selectedCurve>=0?[selectedCurve]:[]),details:typeof finding.details==="object"?JSON.stringify(finding.details):finding.details}));
  const reviewFindings=[...diagnosticFindings,...(corridorQa?.findings || [])];
  const reviewQa=reviewFindings.length ? {...(corridorQa || {}),criteria_profile:activeProfileId,calculation_engine_version:manifest?.calculation_engine_version,curve_count:curves.length,status:reviewFindings.some(f=>f.severity==="block")?"block":"review",counts:Object.fromEntries(["pass","review","block"].map(severity=>[severity,reviewFindings.filter(f=>f.severity===severity).length])),findings:reviewFindings} : corridorQa;
  const qaHighlights = (reviewQa?.findings || []).filter((finding: Dict) =>
    finding.start_ft != null && finding.end_ft != null
  );
  const reverseOverlapFindings: Dict[] = landxml
    ? (corridorQa?.findings || []).filter((finding: Dict) => finding.reverse_curve_candidate)
    : [];
  const detectedReverseLink = (index: number) => reverseOverlapFindings.some((finding: Dict) =>
    finding.link_eligible
    && finding.curve_indexes?.[0] === Number(curves[index]?.meta?.landxml_curve_index ?? index)
    && finding.curve_indexes?.[1] === Number(curves[index + 1]?.meta?.landxml_curve_index ?? index + 1)
  );
  const linkedGap = (index: number) => reverseCurvePairs.some(
    ([first, second]) => first === index && second === index + 1
  );
  const gapConflict = (index: number) => reverseCurvePairs.some(
    ([first, second]) =>
      (first === index || second === index || first === index + 1 || second === index + 1)
      && !(first === index && second === index + 1)
  );
  const reversePairCheck = (index: number) => (
    curves[index]?.results?.reverse_curve_coordination?.checks || []
  ).find((check: Dict) =>
    check.paired_curve_indexes?.[0] === index && check.paired_curve_indexes?.[1] === index + 1
  );
  const pairStatusText = (index: number) => {
    const check = reversePairCheck(index);
    if (!check) return "Link only the two curves in this pair.";
    const available = Number(check.available_tangent_ft || 0).toFixed(2);
    const minimum = Number(check.minimum_tangent_ft || 0).toFixed(2);
    if (check.status !== "coordinated") {
      return `Blocked · ${available} ft available / ${minimum} ft minimum · ${check.failure_reason || "Review Corridor QA."}`;
    }
    const left = check.lanes?.left;
    const right = check.lanes?.right;
    const laneControl = (lane: Dict | undefined) => {
      const hold = lane?.normal_crown_hold;
      if (hold) {
        return `NC hold ${Number(hold.start_ft).toFixed(3)}–${Number(hold.end_ft).toFixed(3)}`;
      }
      if (lane?.handoff_station_ft != null) {
        return `handoff ${Number(lane.handoff_station_ft).toFixed(3)} at ${Number(lane.handoff_slope_pct).toFixed(2)}%`;
      }
      return "control point unavailable";
    };
    return `Standard rate · ${available} ft available / ${minimum} ft minimum · L ${laneControl(left)} · R ${laneControl(right)}`;
  };

  useEffect(() => workspace ? undefined : desktop?.onMenu((action) => {
    if (action === "new") newProject();
    if (action === "open") void desktop.openProjectDialog().catch(reason => setError(String(reason)));
    if (action === "save" || action === "save-as") { saveAsRequested.current = action === "save-as"; void saveProject(); }
    if (action === "updates") setUpdatesOpen(true);
  }));
  useEffect(() => desktop?.onUpdate(state => {
    if (["available", "manual", "downloaded"].includes(state.status)) setUpdateAvailable(state.nextVersion || "New version");
    else if (["current", "disabled"].includes(state.status)) setUpdateAvailable("");
  }), [desktop]);

  useEffect(() => workspace ? undefined : desktop?.onProject(project => {
    void (async () => {
      let accepted = false;
      try { accepted = !!await openProjectContent(project.content, project.name); }
      finally { if (project.token) await desktop.projectOpened(project.token, accepted); }
    })().catch(() => setError("The project could not be opened. Your current workspace is unchanged."));
  }));
  useEffect(() => {
    if (workspace || !desktop || runtime !== "ready" || entitlement.source !== "desktop-free" || nativeReady.current) return;
    nativeReady.current = true;
    desktop.ready().then(setRecovery).catch(() => { nativeReady.current = false; setError("Could not read desktop recovery. Retry the engine."); });
  }, [desktop, runtime, entitlement.source, workspace]);
  useEffect(() => { if (!workspace) void desktop?.workspaceState(dirty, !!busy || runtime !== "ready").catch(() => {}); }, [desktop, dirty, busy, runtime, workspace]);
  useEffect(() => {
    if (!workspace || !workspace.initial || workspaceRestored.current || runtime !== "ready" ||
        !allows(entitlement, CAPABILITIES.projectFiles)) return;
    workspaceRestored.current = true;
    void openProjectContent(JSON.stringify(workspace.initial), "Superelevation project section");
  });
  useEffect(() => {
    if (workspace && dirty && allows(entitlement, CAPABILITIES.projectFiles)) workspace.publish(projectSnapshot(), true);
  });
  const { onBusy } = workspace ?? {};
  useEffect(() => { onBusy?.(!!busy || runtime === "loading"); }, [onBusy, busy, runtime]);
  const showUpdates = () => workspace ? workspace.showUpdates() : setUpdatesOpen(true);
  useEffect(() => {
    if (!desktop || recovery) return;
    autosaveContent.current = () => dirty ? JSON.stringify(projectSnapshot()) : null;
  });
  useEffect(() => {
    if (!desktop || !ownsRecovery) return;
    let last: string | null | undefined;
    let pending = false;
    const timer = setInterval(() => {
      if (pending) return;
      const content = autosaveContent.current();
      if (content === last) return;
      pending = true;
      desktop.saveRecovery(content).then(() => { last = content; }).catch(() => setError("Local recovery could not be saved. Save your project before closing.")).finally(() => { pending = false; });
    }, 2000);
    return () => clearInterval(timer);
  }, [desktop, ownsRecovery]);
  const resolveRecovery = async (restore: boolean) => {
    if (!desktop || !recovery) return;
    try {
      if (restore && !await openProjectContent(recovery.content, "workspace", true)) return;
      await desktop.resolveRecovery(restore);
      setRecovery(null);
    } catch { setError("Recovery could not finish. The snapshot is still on this computer."); }
  };

  const desktopCompany = desktopBranding?.companyLabel ?? "VeriCivil";
  const desktopLabel = desktopBranding?.desktopLabel ?? "Free desktop app";
  return (
    <main className={`app-shell${desktop ? " desktop-workspace" : ""}`} data-stacked={desktop && split.stacked ? "" : undefined}>
      {desktop ? <header className="desktop-toolbar">
        <div><h1>{desktopBranding?.headerTitle ?? "Superelevation"}</h1>{(desktopCompany || desktopLabel) && <span>{desktopCompany}{desktopLabel && <span className="desktop-preview-label">{desktopLabel}</span>}</span>}</div>
        <div className={`desktop-runtime ${runtime}`} role="status"><i />{runtime === "ready" ? "Offline engine ready" : runtimeMessage}</div>
        <button onClick={loadSampleCalculation} disabled={runtime !== "ready" || !!busy}>Load synthetic sample</button>
        <button onClick={newProject}>New project</button>
        <button onClick={saveProject} disabled={runtime !== "ready" || !!busy}>Save project</button>
        <button className={updateAvailable ? "desktop-update-highlight" : undefined} onClick={showUpdates}>{updateAvailable ? `Update available · ${updateAvailable}` : "Updates"}</button>
      </header> : <header className="topbar">
        <div className="brand-mark">SE</div>
        <div><p className="eyebrow">Civil design workspace</p><h1>Superelevation Calculator</h1></div>
        <a className="workspace-home" href="/">Product home</a><a className="workspace-home" href="/account" target="_blank" rel="noreferrer">{entitlement.plan === "free" ? "Account" : `${entitlement.plan.toUpperCase()} account`}</a>
        {localDevelopment && <label className="development-entitlement"><span>Local test plan</span><select value={entitlement.plan} onChange={(event) => changeDevelopmentEntitlement(event.target.value as CommercialPlan)}><option value="free">Free</option><option value="pro">Pro</option><option value="team">Team</option></select></label>}
        <div className={`runtime ${runtime}`}><span></span>{runtime === "ready" ? "Private browser engine ready" : runtimeMessage}</div>
        {runtime === "ready" && <button onClick={startWorker} disabled={!!busy} title="Load the latest Python engine while keeping your project and curve inputs">Reload engine</button>}
      </header>}

      {desktop && updateAvailable && <section className="desktop-update-notice" aria-label="Desktop update available">
        <div role="status"><strong>Desktop update available · {updateAvailable}</strong><p>Review the release notes and update options when you’re ready.</p></div>
        <button className="desktop-update-highlight" onClick={showUpdates}>Review update</button>
      </section>}

      {upgradeFeature && <UpgradeNotice feature={upgradeFeature} onClose={() => setUpgradeFeature("")} />}
      {desktop && !workspace && <DesktopUpdates host={desktop} neutral={!desktopBranding?.showFooter} open={updatesOpen} onClose={() => setUpdatesOpen(false)} />}
      {desktop && recovery && <section className="desktop-recovery" aria-label="Recovered work"><p>A local recovery snapshot is available. Restore it before opening another project.</p><button disabled={runtime !== "ready" || !!busy} onClick={() => void resolveRecovery(true)}>Restore work</button><button onClick={() => void resolveRecovery(false)}>Discard snapshot</button></section>}

      {runtime !== "ready" && <section className="runtime-gate" role="status">
        <div className="gate-card"><p className="eyebrow">{desktop ? "Local desktop processing" : "Browser-only processing"}</p><h2>{runtime === "error" ? "The workspace could not start" : runtimeMessage}</h2>
          <div className="progress"><i style={{ width: `${progress}%` }} /></div>
          <p>{runtime === "error" ? desktop ? "The bundled runtime could not start. Retry the engine or restart the app." : "Check your connection and retry." : desktop ? "Loading the bundled Python engine and engineering libraries. No connection is required." : "Python and the engineering libraries are loading into this tab. Calculations run locally; the LandXML retention control appears beside the file selector."}</p>
          {runtime === "error" && <button className="primary" onClick={startWorker}>Retry</button>}
        </div>
      </section>}

      {desktop ? <div className="desktop-context"><nav ref={inspectorNavigation} aria-label="Input workspace">
        <button aria-controls="desktop-curve-inputs" aria-pressed={combinedInputs ? undefined : inspectorTab === "curve"} onClick={() => selectInspector("curve")}>Curve inputs</button>
        <button aria-controls="desktop-project-inputs" aria-pressed={combinedInputs ? undefined : inspectorTab === "project"} onClick={() => selectInspector("project")}>Project & LandXML{dirty ? " · Unsaved" : ""}</button>
      </nav><span>Local files · No uploads · App {manifest?.application_version || "…"}</span></div> : <div className="privacy-strip"><strong>Local calculations</strong><span>DOT standard, speed, radius, and PC/PT are collected without account linkage. LandXML retention is controlled below. <a href="/privacy">Privacy details</a></span><span className="version">App {manifest?.application_version || "…"} · Engine {manifest?.calculation_engine_version || "…"}</span></div>}

      {intro}

      {(error || notice) && <div className={`toast ${error ? "error" : "notice"}`} role="alert"><strong>{error ? "Action needed" : "Complete"}</strong><span>{error || notice}</span><button aria-label="Dismiss message" onClick={() => { setError(""); setNotice(""); }}><ControlIcon name="close" /></button></div>}

      {goreOpen && isAashto ? <GoreCrossSlopeCheck call={call} close={() => setGoreOpen(false)}
        ready={runtime === "ready"} projectXml={landxml?.source} requestLandxml={() => requestCapability(CAPABILITIES.landxml)} /> : <>
      <div className="workspace" ref={desktop ? split.workspaceRef : undefined}
        style={desktop && !split.stacked ? { gridTemplateColumns: split.columns } : undefined}>
        <InputWorkspace {...(desktop ? { id: "desktop-input-workspace", className: "desktop-input-workspace", "data-combined": combinedInputs ? "" : undefined } : {})}>
        <aside className="panel project-panel" id={desktop ? "desktop-project-inputs" : undefined}
          inert={!!desktop && !combinedInputs && inspectorTab !== "project"} ref={projectPanel}
          tabIndex={desktop ? -1 : undefined} aria-labelledby={desktop ? "desktop-project-heading" : undefined}
          onFocusCapture={combinedInputs ? () => setInspectorTab("project") : undefined}>
          <div className="panel-heading"><div><p className="step">01</p><h2 id={desktop ? "desktop-project-heading" : undefined}>Project</h2></div>{dirty && <span className="dirty">Unsaved</span>}</div>
          <div className="button-grid"><button onClick={newProject}>New</button>{desktop ? <button disabled={runtime !== "ready" || !!busy} onClick={() => workspace ? workspace.open() : void desktop.openProjectDialog().catch(reason => setError(String(reason)))}>Open…</button> : allows(entitlement, CAPABILITIES.projectFiles) ? <label className="button">Open<input ref={projectInputRef} type="file" accept=".json,.vericivil,application/json" onChange={loadProject} /></label> : <button onClick={() => requestCapability(CAPABILITIES.projectFiles)}>Open {proChip(CAPABILITIES.projectFiles)}</button>}<button onClick={saveProject} disabled={runtime !== "ready"}>Save {proChip(CAPABILITIES.projectFiles)}</button></div>
          {entitlement.plan === "free" && <button className="sample-button" onClick={loadSampleCalculation}>Load synthetic sample <span>Free</span></button>}
          {!workspace && input("project_name", "Project name")}{input("route_name", "Route name")}
          <div className="source-card">
            <div><p className="eyebrow">Alignment source</p><strong>{landxml?.source?.filename || "No LandXML selected"}</strong></div>
            {!desktop && <>
            <label className="retention-choice"><input type="checkbox" checked={allowLandxmlRetention} disabled={!retentionReady || (typeof navigator !== "undefined" && navigator.doNotTrack === "1")} onChange={event => changeLandxmlRetention(event.target.checked)} /> Allow retention of my LandXML for product improvement</label>
            <p className="retention-details">Enabled by default. Uncheck before selecting a file to keep its contents on this device. Retained copies may contain project names and coordinates, are limited to 1 MiB, and expire after 30 days. Only administrators can access them. Only share files you have permission to provide. This choice affects future selections; calculations and exports work either way.</p>
            {retentionNotice && <p role="status">{retentionNotice}</p>}
            </>}
            {allows(entitlement, CAPABILITIES.landxml) ? <label className="button accent">{landxml ? "Replace XML" : "Select LandXML"}<input type="file" accept=".xml,text/xml,application/xml" onChange={selectLandxml} /></label> : <button className="button accent" onClick={() => requestCapability(CAPABILITIES.landxml)}>Select LandXML {proChip(CAPABILITIES.landxml)}</button>}
            {landxml && <><p>{landxml.summary.alignment_name || "Unnamed alignment"} · {landxml.summary.linear_unit || "units undeclared"}</p><p>CRS: {landxml.summary.coordinate_system?.display_name || "Not declared in LandXML"}</p><p>{landxml.summary.curve_count} curves · {excludedCurveIndexes.length} excluded from QA · SHA {landxml.source.sha256.slice(0, 10)}…</p>
              {landxml.alignments.length > 1 && <label className="field"><span>Alignment</span><select value={landxml.source.alignment_index} disabled={!!busy} onChange={event => selectAlignment(Number(event.target.value))}>
                {landxml.alignments.map((alignment: Dict) => <option key={alignment.alignment_index} value={alignment.alignment_index}>{alignment.alignment_index + 1}. {alignment.alignment_name}</option>)}
              </select></label>}
              <details className="landxml-selection" open>
                <summary>Choose curves to add</summary>
                <p>Uncheck curves you do not need. To exclude an added curve, select it in Calculated curves and use Remove.</p>
                <div className="landxml-choices">{landxml.curve_presets.map((preset: Dict, index: number) => <label className="retention-choice" key={preset.landxml_curve_id}>
                  <input type="checkbox" checked={!excludedCurveIndexes.includes(index)} disabled={!!busy || curves.some(curve => curve.meta?.landxml_curve_index === index)} onChange={event => {
                    setExcludedCurveIndexes(current => event.target.checked ? current.filter(value => value !== index) : [...current, index].sort((a, b) => a - b));
                    setDirty(true);
                  }} />
                  <span>{preset.curve_name} · {preset.curve_direction} · R {preset.radius_ft} ft</span>
                </label>)}</div>
              </details>
              <button onClick={addAll} disabled={(!isCaseII && !inputs.speed) || !!busy || excludedCurveIndexes.length === landxml.curve_presets.length}>Add selected LandXML curves</button>
            </>}
            {reverseOverlapFindings.map((finding: Dict) => <p className="reverse-curve-guidance" role="status" key={finding.curve_indexes.join("-")}><strong>{finding.message}</strong><br/>{finding.details}</p>)}
          </div>
          <div className="curve-list"><div className="list-title"><h3>Calculated curves</h3><span>{curves.length}</span></div>
            {curves.length === 0 ? <p className="empty">Add a calculated curve to build a combined export set.</p> : curves.map((curve, index) => <div className="curve-list-item" key={index}>
              <button className={selectedCurve === index ? "selected" : ""} onClick={() => loadCurve(index)}><strong>{curve.meta?.curve_name || `Curve ${index + 1}`}</strong><span>{curve.meta?.alignment_name} · {curve.meta?.curve_direction}</span></button>
              {index < curves.length - 1 && (!landxml || linkedGap(index) || detectedReverseLink(index)) && <div className={`reverse-pair-link ${linkedGap(index) ? "linked" : ""}`}>
                <button
                  onClick={() => toggleReverseCurvePair(index)}
                  disabled={!linkedGap(index) && gapConflict(index)}
                  aria-pressed={linkedGap(index)}
                >
                  {linkedGap(index) ? `Unlink Curves ${index + 1}–${index + 2}` : `Link Curves ${index + 1}–${index + 2}`}
                </button>
                <small>{gapConflict(index) && !linkedGap(index) ? "Unavailable because one curve is already paired." : pairStatusText(index)}</small>
              </div>}
            </div>)}
          </div>
          <div className="button-grid"><button onClick={addCurve} disabled={adviceMode || compoundPreviewPending}>Add {proChip(CAPABILITIES.multiCurve)}</button><button onClick={updateCurve} disabled={adviceMode}>{landxml && landxmlPreset >= 0 && !calculation ? "Save curve inputs" : "Update"} {proChip(CAPABILITIES.multiCurve)}</button><button onClick={removeCurve}>Remove</button></div>
        </aside>

        <section className="panel inputs-panel" id={desktop ? "desktop-curve-inputs" : undefined}
          inert={!!desktop && !combinedInputs && inspectorTab !== "curve"} ref={curvePanel}
          tabIndex={desktop ? -1 : undefined} aria-labelledby={desktop ? "desktop-curve-heading" : undefined}
          onFocusCapture={combinedInputs ? () => setInspectorTab("curve") : undefined}>
          <div className="panel-heading"><div><p className="step">02</p><h2 id={desktop ? "desktop-curve-heading" : undefined}>Curve inputs</h2></div><span className="required-note">* Required</span></div>
          {(landxml?.curve_presets?.length || 0) > 0 && <label className="field full"><span>LandXML curve</span><select value={landxmlPreset} onChange={(e) => {
            const index = Number(e.target.value);
            if (index >= 0) { setInputScope("curve"); applyPreset(index); }
            else { setLandxmlPreset(-1); setCalculation(null); setDiagramInspector(null); }
          }}><option value={-1}>No LandXML curve selected</option>{landxml?.curve_presets?.map((preset: Dict, index: number) => <option value={index} key={index}>{preset.curve_name} · {preset.curve_direction} · R {preset.radius_ft}{excludedCurveIndexes.includes(index) ? " · excluded from QA" : ""}</option>)}</select></label>}
          {landxml && landxmlPreset >= 0 && <label className="field full"><span>Input edits apply to</span><select value={inputScope} onChange={e => {
            const scope = e.target.value;
            setInputScope(scope);
            if (scope === "curve") applyPreset(landxmlPreset);
            else setInputs(current => ({ ...current, ...Object.fromEntries(Object.entries(landxmlInputs.shared).filter(([key]) =>
              !["pc", "pt", "radius", "curve_direction", "curve_name", "alignment_name", "alignment_type", "ts", "st", "linear_unit", "geometry_provenance", "station_equations", "alignment_station_range", "project_name", "route_name"].includes(key))) }));
          }}><option value="curve">{landxml.curve_presets[landxmlPreset]?.curve_name || `Curve ${landxmlPreset + 1}`} only</option><option value="selected">Selected XML curves</option></select><small>{inputScope === "curve" ? "Edits stay with this curve, even if calculation is blocked. Add selected uses each curve's saved inputs." : "Each input you change updates the checked curves. Other curve-specific settings are retained."}</small></label>}
          <div className="form-grid">{input("alignment_name", "Alignment name")}{input("curve_name", "Curve name")}
            <label className="field full"><span>Governing standard</span><select value={activeProfileId} onChange={(e) => updateCriteriaProfile(e.target.value)}>{manifest?.criteria_profiles?.map((profile: Dict) => <option value={profile.profile_id} key={profile.profile_id}>{profile.governing_authority} · {profile.revision}{!profile.profile_id.startsWith("mdot") && !allows(entitlement, CAPABILITIES.allDotProfiles) ? " · Pro" : ""}</option>)}</select><small>{activeProfile?.profile_name}</small></label>
            <label className="field"><span>{reverseTangentMode ? "First curve direction" : "Curve direction"}</span><select value={inputs.curve_direction} onChange={(e) => update("curve_direction", e.target.value)}><option value="left">Left</option><option value="right">Right</option></select></label>
            {(!landxml || isAashto) && <label className="field"><span>Manual calculation</span><select value={reverseTangentMode ? "reverse" : lengthCheckMode && !landxml ? "lengths" : "transitions"} onChange={e => {
              if (e.target.value === "gore") { if (requestCapability(CAPABILITIES.allDotProfiles)) setGoreOpen(true); return; }
              updateInputs({manual_reverse_tangent_check:e.target.value === "reverse", manual_spiral_length_check:e.target.value === "lengths", ...(e.target.value === "reverse" ? {alignment_type:"circular", case_ii_geometry_mode:"shared_corridor"} : {})});
            }}><option value="transitions">Transition stations</option>{!landxml && <option value="lengths">Transition Lengths</option>}{!landxml && <option value="reverse">Required reverse-curve tangent</option>}{isAashto && <option value="gore">Gore Cross-Slope Check</option>}</select><small>{reverseTangentMode ? "Two opposite circular curves. Automatic rates and lengths; no stations or LandXML required." : lengthCheckMode ? "Estimate tangent and spiral lengths without stations." : "Enter established curve and spiral stations."}</small></label>}
            {supportsSpirals && !adviceMode && <label className="field"><span>Existing alignment type</span><select value={inputs.alignment_type} onChange={e=>update("alignment_type",e.target.value)}><option value="circular">Circular curve</option><option value="spiral">Spiral–circular–spiral</option></select></label>}
            {supportsSpirals && lengthCheckMode && <label className="check"><input type="checkbox" checked={spiralMode} onChange={event => update("alignment_type", event.target.checked ? "spiral" : "circular")} />Use spirals</label>}
            {!adviceMode && spiralMode && input("ts","TS station",true)}
            {!adviceMode && <>{input("pc", spiralMode ? "SC station" : "PC station", true)}{input("pt", spiralMode ? "CS station" : "PT station", isAashto || spiralMode)}</>}
            {!adviceMode && spiralMode && input("st","ST station",true)}
            {(!isCaseII || reverseTangentMode) && <>
            <label className="field"><span>Design speed <b>*</b></span><select value={inputs.speed} onChange={(e) => update("speed", e.target.value)}><option value="">Select mph</option>{speedOptions.map((speed: string) => <option key={speed}>{speed}</option>)}</select></label>
            {reverseTangentMode && <label className="field"><span>Radius task</span>
              <select value={reverseRadiusMode} onChange={event => update("reverse_radius_mode", event.target.value)}>
                <option value="check">Check two radii</option>
                <option value="lock_1">Find passing radii · Lock Curve 1</option>
                <option value="lock_2">Find passing radii · Lock Curve 2</option>
                <option value="both">Find passing radii · Solve both</option>
              </select>
            </label>}
            {(!findingRadii || reverseRadiusMode === "lock_1") && input("radius", reverseTangentMode ? (isCaseII ? "Curve 1 baseline radius (ft)" : "Curve 1 radius (ft)") : "Curve radius (ft)", true, "number")}
            {reverseTangentMode && (!findingRadii || reverseRadiusMode === "lock_2") && input("reverse_radius", isCaseII ? "Curve 2 baseline radius (ft)" : "Curve 2 radius (ft)", true, "number")}
            {findingRadii && <>
              {input(`reverse_distance_${reverseRadiusMode}`, reverseRadiusMode === "lock_1" ? "Curve 1 PT to Curve 2 PI (ft)" : reverseRadiusMode === "lock_2" ? "Curve 1 PI to Curve 2 PC (ft)" : "PI to PI along the common tangent (ft)", true, "number")}
              {reverseRadiusMode !== "lock_1" && deflectionAngleInput(1)}
              {reverseRadiusMode !== "lock_2" && deflectionAngleInput(2)}
              <details className="full">
                <summary>Preferred radii and project limits</summary>
                <div className="form-grid">
                  {[1, 2].filter(curve => reverseRadiusMode !== `lock_${curve}`).map(curve =>
                    <div className="form-grid full" key={curve}>
                      {input(`reverse_preferred_${curve}`, `Curve ${curve} preferred radius (ft)`, false, "number")}
                      {input(`reverse_minimum_${curve}`, `Curve ${curve} minimum radius (ft)`, false, "number")}
                      {input(`reverse_maximum_${curve}`, `Curve ${curve} maximum radius (ft)`, false, "number")}
                    </div>)}
                  {input("reverse_reserve", "Extra tangent after transitions (ft)", false, "number")}
                </div>
              </details>
            </>}
            </>}
            {!isAashto && <label className="field"><span>{isTdot ? "Roadway layout" : "Facility / rotation"}</span><select value={inputs.facility} disabled={!isTdot && inputs.area === "local"} onChange={(e) => update("facility", e.target.value)}>{(profileOptions.facility || manifest?.options?.facility || []).map((value: string) => <option value={value} key={value}>{value.replace(/\b\w/g, (letter) => letter.toUpperCase())}</option>)}</select></label>}
            <label className="field"><span>Area type</span><select value={inputs.area} onChange={(e) => { const area = e.target.value; updateInputs({ area, speed: isTdot && area === "urban" && Number(inputs.speed) > 60 ? "" : inputs.speed }); }}>{(profileOptions.area || manifest?.options?.area || []).map((value: string) => <option value={value} key={value}>{value.replace(/\b\w/g, (letter) => letter.toUpperCase())}</option>)}</select></label>
            {!activeProfileId.startsWith("aashto") && <>{input("lane_width", "Lane width (ft)", false, "number")}{input("lanes_rotated", countFromAxis ? "Lane widths from rotation axis to pavement edge" : "Total roadway lanes (both directions)", false, "number")}</>}
            {activeProfileId.startsWith("aashto") && <>
              <label className="field"><span>Maximum superelevation</span><select value={inputs.max_superelevation} onChange={e=>update("max_superelevation",e.target.value)}>{profileOptions.max_superelevation?.map((v:number)=><option value={v} key={v}>{v}%</option>)}</select></label>
              <label className="field"><span>Roadway</span><select value={inputs.roadway} onChange={e=>changeRoadway(e.target.value)}><option value="two_way">Two-way undivided</option><option value="one_way">One-way / ramp</option><option value="divided_case_ii">Divided roadway — Case II</option></select></label>
              {!isCaseII && <>
              <label className="field"><span>Initial section</span><select value={inputs.initial_section} onChange={e=>update("initial_section",e.target.value)}><option value="crowned" disabled={sectionWidths.length % 2 !== 0}>Crowned</option><option value="single_slope" disabled={inputs.roadway !== "one_way"}>Single slope (one-way)</option></select><small>{inputs.initial_section === "crowned" ? "A centered crown requires equal lanes on each side." : "All lanes slope in the same direction. Choose an even lane count to enable a centered crown."}</small></label>
              <label className="field"><span>Rotation axis <b>*</b></span><select value={inputs.rotation_axis} onChange={e=>update("rotation_axis",e.target.value)}><option value="">Select pavement edge</option>{inputs.roadway !== "one_way" ? <option value="centerline">Carriageway centerline</option> : inputs.rotation_axis === "centerline" && <option value="centerline" disabled>Saved centerline pivot</option>}{(inputs.roadway === "one_way" ? profileOptions.one_way_rotation_axis || ["left_edge","right_edge"] : ["left_edge","right_edge"]).map((axis:string)=><option value={axis} key={axis}>{axis === "left_edge" ? "Left pavement edge" : "Right pavement edge"}</option>)}</select><small>Left/right are viewed looking ahead along increasing alignment station.{inputs.roadway === "one_way" && inputs.rotation_axis === "centerline" ? " This saved pivot is preserved; select an edge to change it." : result?.pivot_relationship && ` Selected pivot: ${result.pivot_relationship}.`}</small></label>
              <label className="field"><span>{inputs.roadway === "one_way" ? "Same-direction lanes" : "Total lanes"}</span><select value={sectionWidths.length} onChange={e=>setSectionLanes(Number(e.target.value),sectionWidths[0])}>{inputs.initial_section === "crowned" && sectionWidths.length % 2 !== 0 && <option value={sectionWidths.length} disabled>{sectionWidths.length} — choose an even count for a crown</option>}{(profileOptions.lane_counts || [1,2,3,4,5,6,7]).filter((count:number)=>count >= (inputs.roadway === "two_way" ? 2 : 1) && (inputs.initial_section !== "crowned" || count % 2 === 0)).map((count:number)=><option value={count} key={count}>{count}</option>)}</select><small>{inputs.roadway === "one_way" ? "All lanes travel in the same direction." : "Total includes both directions of travel."}</small></label>
              <label className="field"><span>Lane width (ft) <b>*</b></span><input type="number" min="0" step="0.1" value={equalSectionWidths ? sectionWidths[0] : ""} onChange={e=>setSectionLanes(sectionWidths.length,e.target.value)} /><small>{equalSectionWidths ? "The same width applies to every lane." : "Saved widths differ. Unequal lane widths are unsupported; enter one width for all lanes."}</small></label>
              {inputs.initial_section === "single_slope" ? <>
                <label className="field"><span>Initial slope (%) <b>*</b></span><input type="number" min="1.5" max="2" step="0.1" value={["","-"].includes(String(inputs.initial_slope)) ? "" : Math.abs(Number(inputs.initial_slope))*100} onChange={e=>update("initial_slope",`${String(inputs.initial_slope).startsWith("-") ? "-" : ""}${e.target.value === "" ? "" : Math.abs(Number(e.target.value))/100}`)} /><small>Enter the magnitude: 2 means 2%.</small></label>
                <label className="field"><span>Initial drainage direction</span><select value={String(inputs.initial_slope).startsWith("-") ? "left" : "right"} onChange={e=>update("initial_slope",`${e.target.value === "left" ? "-" : ""}${["","-"].includes(String(inputs.initial_slope)) ? "" : Math.abs(Number(inputs.initial_slope))}`)}><option value="left">Drains left</option><option value="right">Drains right</option></select><small>Looking ahead along increasing alignment station, regardless of the rotation edge.</small></label>
              </> : <>{input("crown_from_left","Crown distance from left edge (ft)")}{input("left_normal_slope","Left normal slope (decimal)")}{input("right_normal_slope","Right normal slope (decimal)")}</>}
              {!reverseTangentMode && !isCaseII && spiralMode && <><label className="field"><span>Runout Placement</span><select value={inputs.runout_placement} onChange={e=>update("runout_placement",e.target.value)}><option value="in_spiral">In Spiral</option><option value="on_tangent">In Tangent</option></select></label>{!lengthCheckMode && <label className="check full"><input type="checkbox" checked={inputs.acknowledge_spiral_override} onChange={e=>update("acknowledge_spiral_override",e.target.checked)}/>Acknowledge project-specific minimum-length placement and zero-crown drainage review.</label>}</>}
              </>}
              {isCaseII && <CaseIIInputs value={inputs.case_ii} settings={inputs} result={result} onChange={changes => updateInputs({case_ii: changes})} onSettingsChange={updateInputs} speeds={speedOptions} spiral={inputs.alignment_type === "spiral"} lengthsOnly={lengthCheckMode} reverseTangent={reverseTangentMode} />}
            </>}
            {!spiralMode && dotCircularPlacement && <>
              <label className="field"><span>Circular placement basis</span>
                <input readOnly value={dotCircularPlacement.basis === "runoff" ? "Runoff only (Lr)" : "Runoff + runout (Lr + Lt)"} />
                <small>Set by {dotCircularPlacement.source}</small>
              </label>
              <label className="field"><span>{dotCircularPlacement.basis === "runoff" ? "Runoff" : "Total transition"} on tangent (%)</span>
                <input readOnly value={dotCircularPlacement.tangent_percent} />
                <small>{dotCircularPlacement.basis === "runoff" ? "Approximate split. Tangent runout is beyond the runoff." : "The total transition is split evenly around PC/PT."}</small>
              </label>
            </>}
            {isAashto && !isCaseII && !spiralMode && <>
              <label className="field"><span>Circular placement basis</span><select value={inputs.circular_placement_basis} onChange={e=>update("circular_placement_basis",e.target.value)}><option value="runoff">Runoff only (Lr)</option><option value="runoff_runout">Runoff + runout (Lr + Lt)</option></select><small>{inputs.circular_placement_basis === "runoff_runout" ? "Split the entire transition around PC/PT." : "Split runoff around PC/PT; runout sits beyond its tangent end."} With zero runout, both choices give the same placement.</small></label>
              <label className="field"><span>{inputs.circular_placement_basis === "runoff_runout" ? "Total transition" : "Runoff"} on tangent (%) <b>*</b></span><input type="number" min="0" max="100" value={inputs.runoff_tangent_percent} onChange={e=>update("runoff_tangent_percent",e.target.value)}/><small>{inputs.runoff_tangent_percent !== "" ? `${100-Number(inputs.runoff_tangent_percent)}% on curve` : "Explicit project input required"}. Bank and available-length checks still apply.</small></label>
            </>}
          </div>
          {!reverseTangentMode && <><button className="advanced-toggle" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen(!advancedOpen)}><span>Advanced settings</span><small>Optional criteria overrides and stationing</small><ControlIcon name={advancedOpen ? "minus" : "plus"} /></button>
          {advancedOpen && <div className="advanced-grid">{!isCaseII && input("e_manual", "Manual e")}{!isAashto && <>{input("friction", "Side friction")}{input("rel_grad", "Relative gradient")}{input("normal_crown", "Normal crown")}</>}{!isCaseII && <>{input("Lr_manual", "Runoff Lr (ft)")}{input("Lt_manual", "Runout Lt (ft)")}</>}{input("station_equations", "Station equations")}{input("alignment_station_range", "Internal station range")}<small>Repeated station labels require a region suffix, for example 10+00R2, or a narrower internal range.</small></div>}
          </>}
          {reverseTangentMode && !isAashto && input("normal_crown", "Normal crown (decimal)", true, "number")}
          <label className="field full"><span>Curve notes</span><textarea value={inputs.curve_notes} onChange={(e) => update("curve_notes", e.target.value)} rows={3} /></label>
          {compoundPreviewPending && <p className="field-note">Input edits are kept without computing. This curve joins an adjoining curve directly; Calculate selected curves uses the individual inputs to build their shared transition.</p>}
          <div className="compute-bar">{!reverseTangentMode && <label className="check"><input type="checkbox" checked={inputs.station_format} onChange={(e) => update("station_format", e.target.checked)} /> Station format</label>}<span className="auto-status">{calculateSelectedCurves ? "Inputs kept · calculate selected curves" : "Calculates automatically"}</span><button onClick={() => { setDirty(true); setInputs((current) => ({ ...INITIAL_INPUTS, project_name: current.project_name, route_name: current.route_name })); setCalculation(null); }}>Clear curve</button><button className="primary" onClick={calculateSelectedCurves ? addAll : calculate} disabled={runtime !== "ready" || !!busy}>{busy || (calculateSelectedCurves ? "Calculate selected curves" : findingRadii ? "Find passing radii" : adviceMode ? "Check lengths" : calculation ? "Recompute now" : "Compute now")}</button></div>
        </section>

        </InputWorkspace>
        {desktop && !split.stacked && <div className="desktop-pane-divider" tabIndex={0} role="separator"
          aria-label="Resize input workspace" aria-controls="desktop-input-workspace" aria-orientation="vertical"
          {...split.dividerProps} />}
        <section className="panel results-panel">
          <div className="panel-heading"><div><p className="step">03</p><h2>{reverseTangentMode ? "Required reverse-curve tangent" : lengthCheckMode ? "Transition Lengths" : "Results"}</h2></div>{(result || lengthCheckResult || reverseTangentResult) && <span className="criteria-tag">{criteria.governing_authority || "Criteria"} sources recorded</span>}</div>
          {laneAdjustment && <p><LaneAdjustment adjustment={laneAdjustment} /></p>}
          {findingRadii ? <ReverseRadiusResults key={calculationKey}
            result={reverseTangentResult?.result_type === "reverse_radius_search" ? reverseTangentResult as RadiusResult : null}
            onSelect={radii => call("suggest_reverse_radii", reverseRadiusRequest(inputs, radii))} />
            : reverseTangentMode ? <ReverseTangentResults result={reverseTangentResult} /> : lengthCheckMode ? lengthCheckResult ? <>
            {lengthCheckResult.carriageways ? <CaseIIResults result={lengthCheckResult} /> : <>
            <div className="metric-grid" aria-live="polite"><article><span>{lengthCheckResult.section_transition ? "Curve cross slope" : "Rate e"}</span><strong>{lengthCheckResult.section_transition?.target_slope_label || Number(lengthCheckResult.e).toFixed(4)}</strong><small>{lengthCheckResult.e_source}</small></article><article><span>Runoff Lr</span><strong>{Number(lengthCheckResult.Lr).toFixed(2)}′</strong><small>Required transition length</small></article><article><span>Runout Lt</span><strong>{Number(lengthCheckResult.Lt).toFixed(2)}′</strong><small>Tangent runout</small></article></div>

            </>}
            <TangentLengths result={lengthCheckResult} />
            {lengthCheckResult.section_transition ? <p className="helper">{lengthCheckResult.section_transition.note}</p> : lengthCheckResult.crown_state === "normal" && <p className="helper">Normal crown is maintained; no superelevation runoff or runout is required.</p>}
            <p className="helper">{lengthCheckResult.scope_note}</p>
            <div className="criteria-reference"><p>Calculation sources</p><ul>{criteriaSources.map((source:Dict,index:number)=><li key={index}><span>{source.component}</span><b>{source.reference}</b><em>{String(source.mode).replaceAll("_"," ")}</em></li>)}</ul>{lengthCheckResult.e_note && <p className="helper">{lengthCheckResult.e_note}</p>}</div>
            {(lengthCheckResult.warnings || []).length > 0 && <div className="result-warning"><strong>Engineering review</strong><ul>{lengthCheckResult.warnings.map((warning:string,index:number)=><li key={index}>{warning}</li>)}</ul></div>}
          </> : <div className="results-empty"><h3>Ready to check transition lengths</h3><p>Select a design speed and enter the curve radius.</p></div> : !result ? <><div className="results-empty"><div className="road-crown"><i></i><i></i></div><h3>{needsDotPlacementRecompute ? "Saved DOT placement needs recompute" : blockedFindings.length ? "Calculation blocked" : "Ready for curve inputs"}</h3><p>{needsDotPlacementRecompute ? "Recompute to apply the governing DOT transition placement to this saved curve." : blockedFindings.length ? "Review the findings below. Diagnostics can be saved in the project and PDF." : "Enter PC, speed, and radius to calculate transition stations and signed lane slopes."}</p></div>{(desktop || landxml || reviewQa) && <SuperelevationAnalysis corridor={corridorDiagram} plan={planView} activeCurveIndex={selectedCurve} qa={reviewQa} inspector={diagramInspector} inspectionPending={inspectionPending} inspectionError={inspectionError} highlights={qaHighlights} onChartStation={inspectDiagramStation} onFinding={openQaFinding} />}</> : <>
            {result.carriageways ? <CaseIIResults result={result} stations={calculation?.case_ii_stations} /> : <>
            <div className="metric-grid"><article><span>{result.section_transition ? "Curve cross slope" : "Rate e"}</span><strong>{result.section_transition?.target_slope_label || Number(result.e || 0).toFixed(4)}</strong><small>{result.e_source || "automatic"}</small></article><article><span>Runoff Lr</span><strong>{Number(result.Lr || 0).toFixed(2)}′</strong><small>{inputs.Lr_manual ? "override" : "automatic"}</small></article><article><span>Runout Lt</span><strong>{Number(result.Lt || 0).toFixed(2)}′</strong><small>{inputs.Lt_manual ? "override" : "automatic"}</small></article></div>
            </>}
            <TangentLengths result={result} />
            {result.section_transition && <p className="helper">{result.section_transition.note}</p>}
            <div className="criteria-reference">
              <p>Applicable drawing</p><strong>{applicableLabel}</strong>
              <p>Calculation sources</p>
              <ul>{criteriaSources.map((source: Dict, index: number) => <li key={`${source.component}-${source.reference}-${index}`}><span>{source.component}</span><b>{source.reference}</b><em>{String(source.mode || "automatic").replaceAll("_"," ")}</em></li>)}</ul>
              {isAashto && result.e_note && <p className="helper">{result.e_note}</p>}
            </div>
            {(result.warnings || []).length > 0 && <div className="result-warning"><strong>Engineering review</strong><ul>{result.warnings.map((warning: string, index: number) => <li key={index}>{warning}</li>)}</ul></div>}
            <SuperelevationAnalysis corridor={corridorDiagram} plan={planView} activeCurveIndex={selectedCurve} qa={reviewQa} inspector={diagramInspector} inspectionPending={inspectionPending} inspectionError={inspectionError} highlights={qaHighlights} onChartStation={inspectDiagramStation} onFinding={openQaFinding} />
            <div className="result-tabs"><h3>Lane events</h3><label className="check"><input type="checkbox" checked={inputs.station_format} onChange={(e) => update("station_format", e.target.checked)} /> Station labels</label></div>
            {calculation?.lane_slope_sign_note && <p className="helper">{calculation.lane_slope_sign_note}{calculation.section_lanes?.length > 0 && " Edge heights are relative to the fixed pivot."}</p>}<div className="lane-tables">{(calculation?.section_lanes?.length ? calculation.section_lanes.map((lane:Dict)=>({name:lane.lane_name,side:lane.carriageway ? null : lane.side,rows:lane.events})) : ["left","right"].map(lane=>({name:`${lane} lane`,rows:lanes[lane] || []}))).map((lane:Dict) => <div key={lane.name}><h4>{lane.name}{lane.side && <small> ({lane.side} side)</small>}</h4><table><thead><tr><th>Point</th><th>Station</th><th>Slope</th>{calculation?.section_lanes?.length > 0 && <><th>Left edge (ft)</th><th>Right edge (ft)</th></>}</tr></thead><tbody>{lane.rows.map((row: Dict, index: number) => <tr key={index}><td>{row.label}</td><td>{row.station}</td><td className={String(row.slope_label).startsWith("+") ? "positive" : ""}>{row.slope_label}</td>{row.left_elevation_ft !== undefined && <><td>{Number(row.left_elevation_ft).toFixed(4)}</td><td>{Number(row.right_elevation_ft).toFixed(4)}</td></>}</tr>)}</tbody></table></div>)}</div>
            <div className="lookup"><h3>Engineering lookup</h3><div><input aria-label="Lookup station" placeholder="Station" value={lookupStation} onChange={(e) => setLookupStation(e.target.value)} /><input aria-label="Lookup superelevation" placeholder="Super (2%, 2, or 0.02)" value={lookupSlope} onChange={(e) => setLookupSlope(e.target.value)} /><button onClick={performLookup}>Lookup</button></div>{lookupResult && <div className="lookup-output">
              {lookupResult.station && <section className="lookup-card"><div className="lookup-heading"><span>Station</span><strong>{lookupResult.station.label}</strong></div><div className="lookup-lanes">{Object.entries(lookupResult.station.slopes).map(([lane,slope]) => <article key={lane}><span>{lane}</span><strong>{(slope as Dict).label}</strong><small>{(slope as Dict).decimal} ft/ft</small>{lookupResult.station.edge_elevations?.[lane] && <small>Relative edges: left {Number(lookupResult.station.edge_elevations[lane].left_elevation_ft).toFixed(4)} ft; right {Number(lookupResult.station.edge_elevations[lane].right_elevation_ft).toFixed(4)} ft</small>}</article>)}</div></section>}
              {lookupResult.slope && <section className="lookup-card"><div className="lookup-heading"><span>Slope target</span><strong>{lookupResult.slope.label}</strong><small>{lookupResult.slope.decimal} ft/ft</small></div><div className="lookup-match-grid">{Object.keys(lookupResult.lanes).map((lane) => <article className="lookup-matches" key={lane}><h4>{lane}</h4>{(lookupResult.lanes[lane] || []).length ? <ul>{lookupResult.lanes[lane].map((match: Dict, index: number) => <li key={index}><span>{match.label}</span><strong>{match.is_range ? `${match.start} – ${match.end}` : match.start}</strong>{match.nearest && <em>Nearest</em>}</li>)}</ul> : <p>No matching station</p>}</article>)}</div></section>}
            </div>}</div>
          </>}
        </section>
      </div>

      {alignmentReview && landxml && <div role="alert" className="panel">Requires review. Check the revised alignment and calculation before approving exports. <button type="button" disabled={!calculation || !!busy} onClick={() => { setAlignmentReview(false); setDirty(true); }}>Confirm alignment review</button></div>}<section className="exports panel"><div><p className="step">04</p><h2>Review & export {proChip(CAPABILITIES.pdfReports)}</h2><p>{desktop ? "Save the recorded results through a native file dialog." : "Exports use the same recorded calculation results shown above. Supported browsers open a Save dialog; others use Downloads."}</p></div><div className="crs-status"><span>Overlay coordinates</span><strong>{landxml?.summary?.coordinate_system?.display_name || "Select LandXML to detect"}</strong><small>DXF preserves the LandXML XY coordinates without reprojection.</small></div><div className="export-buttons"><button onClick={() => performExport("export_pdf", "pdf", "application/pdf")}>PDF report {proChip(CAPABILITIES.pdfReports)}</button><button disabled={!!result?.carriageways || curves.some(curve => curve.results?.carriageways)} title={isCaseII ? "Case II ORD mapping is not validated; use PDF or DXF." : undefined} onClick={() => performExport("export_ord_csv", "csv", "text/csv")}>ORD CSV {proChip(CAPABILITIES.ordCsv)}</button><button className="primary" onClick={() => performExport("export_overlay_dxf", "dxf", "application/dxf")}>Overlay DXF {proChip(CAPABILITIES.overlayDxf)}</button></div></section>

      </>}
      {(!desktop || desktopBranding?.showFooter !== false) && <footer><p><strong>Engineering aid.</strong> The licensed professional responsible for the project must independently verify criteria, inputs, stationing, coordinate systems, results, and deliverables against governing standards and project requirements.</p><p>{desktop ? "Free desktop · Local files · Offline processing" : `${entitlement.plan === "free" ? "Free without account" : `${entitlement.plan.toUpperCase()} access`} · Local files · Browser processing`}{(!desktop || desktopBranding?.legalDisclosure !== "") && <span className="legal-disclosure">{desktopBranding?.legalDisclosure ?? "VeriCivil is a brand of CW Aerial Media LLC."}</span>}</p></footer>}
    </main>
  );
}
