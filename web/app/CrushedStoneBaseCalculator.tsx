"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { trackCalculatorEvent } from "@/lib/analytics/client";
import "./calculator-form.css";
import "./stone-base.css";

type SegmentInput = {
  id: number;
  name: string;
  length_ft: string;
  pavement_width_ft: string;
  shoulder_width_ft: string;
  shoulder_slope_percent: string;
  side_slope_h_to_v: string;
  thickness_in: string;
};

type SegmentResult = {
  length_ft: number;
  pavement_width_ft: number;
  shoulder_width_ft: number;
  shoulder_slope_percent: number;
  side_slope_h_to_v: number;
  thickness_in: number;
  keyout_run_per_side_ft: number;
  triangle_area_per_side_sq_ft: number;
  equivalent_width_per_side_ft: number;
  equivalent_width_both_sides_ft: number;
  effective_base_width_ft: number;
  cross_section_area_sq_ft: number;
  cubic_feet: number;
  cubic_yards: number;
  base_tons: number;
};

type CalculationResult = {
  segments: SegmentResult[];
  totals: {
    cubic_feet: number;
    cubic_yards: number;
    base_tons: number;
    waste_tons: number;
    order_tons: number;
  };
  assumptions: { tons_per_cubic_yard: number; waste_percent: number; thickness_basis: string; shoulder_count: number; keyout_basis: string; units: string };
  engine_version: string;
};

type RuntimeState = "loading" | "ready" | "error";
type Errors = Record<string, string>;

const DEFAULT_DENSITY = "1.6875";
const DEFAULT_WASTE = "0";
const AUTO_CALC_DELAY_MS = 350;

function blankSegment(id: number): SegmentInput {
  return { id, name: "", length_ft: "", pavement_width_ft: "", shoulder_width_ft: "", shoulder_slope_percent: "", side_slope_h_to_v: "", thickness_in: "" };
}

function positiveNumber(value: string, label: string) {
  if (!value.trim()) return `Enter ${label.toLowerCase()}.`;
  const number = Number(value);
  if (!Number.isFinite(number)) return `${label} must be a finite number.`;
  if (number <= 0) return `${label} must be greater than zero.`;
  return "";
}

function nonnegativeNumber(value: string, label: string) {
  if (!value.trim()) return `Enter ${label.toLowerCase()}.`;
  const number = Number(value);
  if (!Number.isFinite(number)) return `${label} must be a finite number.`;
  if (number < 0) return `${label} must be zero or greater.`;
  return "";
}

function validate(segments: SegmentInput[], density: string, waste: string): Errors {
  const errors: Errors = {};
  const densityError = positiveNumber(density, "Tons per cubic yard");
  if (densityError) errors.density = densityError;
  if (!waste.trim()) {
    errors.waste = "Enter a waste percentage, using 0 when no allowance is needed.";
  } else {
    const wasteNumber = Number(waste);
    if (!Number.isFinite(wasteNumber) || wasteNumber < 0 || wasteNumber > 100) {
      errors.waste = "Waste percentage must be between 0 and 100.";
    }
  }
  segments.forEach((segment) => {
    const fields: Array<[keyof SegmentInput, string]> = [
      ["length_ft", "Length"],
      ["pavement_width_ft", "Pavement width"],
      ["side_slope_h_to_v", "Side slope"],
      ["thickness_in", "Compacted thickness"],
    ];
    fields.forEach(([field, label]) => {
      const message = positiveNumber(String(segment[field]), label);
      if (message) errors[`${segment.id}.${field}`] = message;
    });
    const shoulderWidthError = nonnegativeNumber(segment.shoulder_width_ft, "Shoulder width");
    if (shoulderWidthError) errors[`${segment.id}.shoulder_width_ft`] = shoulderWidthError;
    const shoulderSlopeError = nonnegativeNumber(segment.shoulder_slope_percent, "Shoulder slope");
    if (shoulderSlopeError) errors[`${segment.id}.shoulder_slope_percent`] = shoulderSlopeError;
    if (!shoulderSlopeError && !errors[`${segment.id}.side_slope_h_to_v`]) {
      const shoulderSlope = Number(segment.shoulder_slope_percent) / 100;
      const sideSlope = 1 / Number(segment.side_slope_h_to_v);
      if (sideSlope <= shoulderSlope) {
        errors[`${segment.id}.side_slope_h_to_v`] = "Side slope must be steeper than the shoulder slope so the keyout closes.";
      }
    }
  });
  return errors;
}

function format(value: number) {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function CrushedStoneBaseCalculator({ desktop = false, workspace }: {
  desktop?: boolean; workspace?: import("./CalculatorWorkspace").ToolWorkspace;
} = {}) {
  const [segments, setSegments] = useState<SegmentInput[]>(() => workspace?.initial?.segments as SegmentInput[] ?? [blankSegment(1)]);
  const [density, setDensity] = useState(() => workspace?.initial?.density as string ?? DEFAULT_DENSITY);
  const [waste, setWaste] = useState(() => workspace?.initial?.waste as string ?? DEFAULT_WASTE);
  const [changed, setChanged] = useState(false);
  const [visitedFields, setVisitedFields] = useState<Set<string>>(() => new Set());
  const [runtime, setRuntime] = useState<RuntimeState>("loading");
  const [runtimeMessage, setRuntimeMessage] = useState("Loading private calculation engine…");
  const [answer, setAnswer] = useState<{ signature: string; result: CalculationResult }>();
  const result = answer?.result;
  const [serviceError, setServiceError] = useState("");
  const nextSegmentId = useRef(1 + Math.max(...segments.map(row => row.id)));
  const workerRef = useRef<Worker | null>(null);
  const requestId = useRef(1);
  const pending = useRef(new Map<number, { resolve(value: CalculationResult): void; reject(reason: Error): void }>());
  const lastTrackedCalculation = useRef("");
  const lastTrackedFailure = useRef("");
  const errors = useMemo(() => validate(segments, density, waste), [segments, density, waste]);
  const isValid = Object.keys(errors).length === 0;
  const calculationSignature = JSON.stringify({
    segments: segments.map(segment => ({
      length_ft: Number(segment.length_ft),
      pavement_width_ft: Number(segment.pavement_width_ft),
      shoulder_width_ft: Number(segment.shoulder_width_ft),
      shoulder_slope_percent: Number(segment.shoulder_slope_percent),
      side_slope_h_to_v: Number(segment.side_slope_h_to_v),
      thickness_in: Number(segment.thickness_in),
    })),
    tons_per_cubic_yard: Number(density),
    waste_percent: Number(waste),
  });

  useEffect(() => { if (!desktop) trackCalculatorEvent("crushed_stone_base", "calculator_opened"); }, [desktop]);
  useEffect(() => {
    if (changed) workspace?.publish({ version: 1, segments, density, waste }, true);
  }, [workspace, changed, segments, density, waste]);

  useEffect(() => {
    const worker = new Worker("/pyodide-worker.js");
    const pendingRequests = pending.current;
    workerRef.current = worker;
    worker.onmessage = (event) => {
      const message = event.data || {};
      if (message.type === "status") setRuntimeMessage(message.message);
      if (message.type === "ready") {
        setRuntime("ready");
        setRuntimeMessage("Private Python engine ready");
      }
      if (message.type === "fatal") {
        setRuntime("error");
        setRuntimeMessage(message.message || "The calculation engine could not start.");
      }
      if (message.type === "response") {
        const request = pending.current.get(message.id);
        if (!request) return;
        pending.current.delete(message.id);
        if (message.ok) request.resolve(message.result);
        else request.reject(new Error(message.error?.message || "Calculation failed."));
      }
    };
    worker.postMessage({ calculator: "crushed_stone_base", operation: "initialize" });
    return () => {
      pendingRequests.forEach(({ reject }) => reject(new Error("Calculator closed.")));
      pendingRequests.clear();
      worker.terminate();
    };
  }, []);

  const calculate = useCallback(() => {
    if (!workerRef.current || runtime !== "ready") return Promise.reject(new Error("Calculation engine is not ready."));
    const id = requestId.current++;
    return new Promise<CalculationResult>((resolve, reject) => {
      pending.current.set(id, { resolve, reject });
      workerRef.current!.postMessage({ id, calculator: "crushed_stone_base", operation: "calculate", payload: JSON.parse(calculationSignature) });
    });
  }, [calculationSignature, runtime]);

  useEffect(() => {
    if (!isValid || runtime !== "ready") {
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      setServiceError("");
      calculate()
        .then((next) => {
          if (!active) return;
          setAnswer({ signature: calculationSignature, result: next });
          if (!desktop && lastTrackedCalculation.current !== calculationSignature) {
            lastTrackedCalculation.current = calculationSignature;
            trackCalculatorEvent("crushed_stone_base", "calculation_completed");
          }
        })
        .catch((reason) => {
          if (!active) return;
          setAnswer(undefined);
          setServiceError(reason instanceof Error ? reason.message : "Calculation failed.");
          if (!desktop && lastTrackedFailure.current !== calculationSignature) {
            lastTrackedFailure.current = calculationSignature;
            trackCalculatorEvent("crushed_stone_base", "calculation_failed", "runtime");
          }
        });
    }, AUTO_CALC_DELAY_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [calculate, calculationSignature, isValid, runtime, desktop]);

  const updateSegment = (id: number, field: keyof SegmentInput, value: string) => {
    setChanged(true);
    setServiceError("");
    setSegments((current) => current.map((segment) => segment.id === id ? { ...segment, [field]: value } : segment));
  };

  const addSegment = () => {
    setChanged(true);
    setServiceError("");
    const id = nextSegmentId.current++;
    setSegments((current) => [...current, blankSegment(id)]);
  };

  const removeSegment = (id: number) => {
    setChanged(true);
    setServiceError("");
    setVisitedFields(current => new Set([...current].filter(key => !key.startsWith(`${id}.`))));
    setSegments((current) => current.length === 1 ? [blankSegment(current[0].id)] : current.filter((segment) => segment.id !== id));
  };

  return (
    <main className="calculator-shell">
      <header className="calculator-header">
        <div>
          <h1>Crushed Stone Base <span>Tonnage Calculator</span></h1>
          <p>Estimate compacted base volume and order tonnage by roadway segment, including both shoulders and the outside keyout triangles. {desktop ? "Calculations stay on this computer." : "Calculations stay in this browser."}</p>
        </div>
        <p className={`calculator-runtime stone-runtime ${runtime}`} role="status">{runtimeMessage}</p>
      </header>

      <div className="calculator-workspace stone-workspace">
        <section aria-labelledby="quantity-inputs">
          <div className="stone-section-heading"><h2 id="quantity-inputs">Roadway segments</h2><button type="button" onClick={addSegment}>Add segment</button></div>
          <div className="stone-segments">
            {segments.map((segment, index) => (
              <fieldset className="calculator-fields stone-segment" key={segment.id}>
                <legend>Segment {index + 1}</legend>
                <label className="calculator-field stone-segment-name"><span>Name <small>Optional</small></span><input value={segment.name} onChange={(event) => updateSegment(segment.id, "name", event.target.value)} placeholder={`Roadway segment ${index + 1}`} /></label>
                {([
                  ["length_ft", "Length", "ft"],
                  ["pavement_width_ft", "Pavement width (EOP to EOP)", "ft"],
                  ["shoulder_width_ft", "Shoulder width (each side)", "ft"],
                  ["shoulder_slope_percent", "Shoulder slope (down)", "%"],
                  ["side_slope_h_to_v", "Side slope", "H:1V"],
                  ["thickness_in", "Compacted thickness", "in"],
                ] as const).map(([field, label, unit]) => {
                  const key = `${segment.id}.${field}`;
                  const error = segment[field] || visitedFields.has(key) ? errors[key] : undefined;
                  return <label className="calculator-field" key={field}>
                    <span>{label}<small>{unit}</small></span>
                    <input type="number" required min="0" step="any" inputMode="decimal" value={segment[field]}
                      onChange={event => updateSegment(segment.id, field, event.target.value)}
                      onBlur={() => setVisitedFields(current => current.has(key) ? current : new Set(current).add(key))}
                      aria-invalid={Boolean(error)} aria-describedby={error ? `${key}-error` : undefined} />
                    {error && <small className="field-error" id={`${key}-error`}>{error}</small>}
                  </label>;
                })}
                <button className="stone-remove" type="button" onClick={() => removeSegment(segment.id)} aria-label={`${segments.length === 1 ? "Clear" : "Remove"} segment ${index + 1}`}>{segments.length === 1 ? "Clear segment" : "Remove segment"}</button>
              </fieldset>
            ))}
          </div>

          <section className="stone-section">
            <h2>Material factors</h2>
            <div className="calculator-fields">
              <label className="calculator-field"><span>Tons per cubic yard</span><input type="number" min="0" step="any" inputMode="decimal" value={density} onChange={event => { setChanged(true); setDensity(event.target.value); }} aria-invalid={Boolean(errors.density)} aria-describedby="density-guidance" /><small id="density-guidance" className={errors.density ? "field-error" : ""}>{errors.density || "Editable project-wide conversion factor."}</small></label>
              <label className="calculator-field"><span>Waste / overrun <small>%</small></span><input type="number" min="0" max="100" step="any" inputMode="decimal" value={waste} onChange={event => { setChanged(true); setWaste(event.target.value); }} aria-invalid={Boolean(errors.waste)} aria-describedby="waste-guidance" /><small id="waste-guidance" className={errors.waste ? "field-error" : ""}>{errors.waste || "Applied after all segment quantities are totaled."}</small></label>
            </div>
            <p className="calculator-help"><strong>Confirm before ordering.</strong> Verify the conversion factor and waste allowance with the material supplier and project requirements. The default conversion factor is for estimating only.</p>
          </section>
        </section>

        <section className="calculator-review" aria-labelledby="quantity-results">
          <div className="stone-section-heading">
            <h2 id="quantity-results">Quantity review</h2>
            <small>US customary</small>
          </div>
          <p className="calculator-help" role="status">
            {isValid && result && (answer.signature === calculationSignature
              ? "Quantities are current." : "Updating… Showing previous quantities.")}
          </p>
          <div aria-live="polite">
            {serviceError && <div className="stone-error" role="alert">{serviceError}</div>}
            {!isValid || !result ? (
              <div className="stone-empty"><h3>{runtime === "error" ? "Engine unavailable" : "Complete the segment inputs"}</h3><p className="calculator-help">{runtime === "error" ? "Reload to restart the engine." : "Quantities update when all segment and material inputs are valid."}</p></div>
            ) : (
              <>
                <dl className="stone-quantities">
                  <div className="stone-order"><dt>Order quantity</dt><dd>{format(result.totals.order_tons)} <span>US short tons</span></dd></div>
                  <div><dt>Total volume</dt><dd>{format(result.totals.cubic_feet)} <span>ft³</span></dd></div>
                  <div><dt>Total volume</dt><dd>{format(result.totals.cubic_yards)} <span>yd³</span></dd></div>
                  <div><dt>Base quantity before waste</dt><dd>{format(result.totals.base_tons)} <span>tons</span></dd></div>
                  <div><dt>Waste allowance ({format(result.assumptions.waste_percent)}%)</dt><dd>{format(result.totals.waste_tons)} <span>tons</span></dd></div>
                </dl>
                <div className="stone-breakdown"><h3>Segment breakdown</h3>{result.segments.map((segment, index) => <article key={index}><div><strong>{segments[index]?.name?.trim() || `Segment ${index + 1}`}</strong><span>{format(segment.length_ft)} ft long · {format(segment.pavement_width_ft)} ft pavement · 2 × {format(segment.shoulder_width_ft)} ft shoulders</span><span>Triangle each side: {format(segment.keyout_run_per_side_ft)} ft run · {format(segment.triangle_area_per_side_sq_ft)} SF</span><span className="stone-keyout-value"><b>Equivalent keyout width</b>{format(segment.equivalent_width_per_side_ft)} ft per side · {format(segment.equivalent_width_both_sides_ft)} ft total for both sides</span><span>Effective base width: {format(segment.effective_base_width_ft)} ft</span></div><div><strong>{format(segment.base_tons)} tons</strong><span>{format(segment.cubic_yards)} CY</span></div></article>)}</div>
                <p className="calculator-help">Engine v{result.engine_version} · {format(result.assumptions.tons_per_cubic_yard)} tons/CY · {result.assumptions.thickness_basis}</p>
              </>
            )}
          </div>
          <details className="stone-section stone-method">
            <summary>Calculation method and assumptions</summary>
            <p className="calculator-help">The base bottom follows the pavement and shoulder surfaces. Beyond each shoulder, the base tapers to the side slope as an equal triangle.</p>
            <ol>
              <li><strong>Keyout run per side.</strong> Thickness in feet ÷ (1 ÷ side slope H:V − shoulder slope)</li>
              <li><strong>Equivalent width per side.</strong> Triangle area ÷ thickness = keyout run ÷ 2</li>
              <li><strong>Effective base width.</strong> Pavement width + 2 × shoulder width + 2 × equivalent keyout width</li>
              <li><strong>Order tons.</strong> Length × effective width × thickness ÷ 27 × tons/CY × (1 + waste %)</li>
            </ol>
          </details>
          <p className="calculator-help">The responsible project professional must verify dimensions, material properties, construction allowances, quantities, and purchasing requirements.</p>
        </section>
      </div>
    </main>
  );
}
