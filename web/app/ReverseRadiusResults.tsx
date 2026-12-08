"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { CurveTransitionBreakdown } from "./ReverseTangentResults";

type Pair = {
  radii_ft: [number, number];
  status: "fits" | "shortfall" | "overlap";
  available_tangent_ft: number;
  transition_tangent_ft: number;
  reserve_ft: number;
  margin_ft: number;
  governing_carriageway: string;
};

export type RadiusResult = {
  status: "fits" | "no_fit" | "unavailable" | "no_eligible_radius";
  mode: "lock_1" | "lock_2" | "both";
  suggested_pair?: Pair;
  closest_pair?: Pair;
  message?: string;
  selected_radii_ft?: [number, number];
  selected_pair?: Pair | null;
  compatible_ranges?: Record<string, { display_ft: [string, string] }[]>;
  check?: Parameters<typeof CurveTransitionBreakdown>[0]["result"];
};

const feet = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });
const nonzeroFeet = (value: number) => Math.abs(value) > 0 && Math.abs(value) < 0.01
  ? "<0.01" : feet(Math.abs(value));

function PairDetails({ pair }: { pair: Pair }) {
  const overlap = pair.status === "overlap";
  return <div className="lane-tables">
    <div style={{ gridColumn: "1 / -1", overflowX: "auto" }}>
      <table aria-label="Radius pair and tangent fit">
        <thead><tr><th scope="col">Curve 1 radius</th><th scope="col">Curve 2 radius</th><th scope="col">Available tangent</th><th scope="col">Transition demand</th><th scope="col">Extra tangent requested</th><th scope="col">Result</th></tr></thead>
        <tbody><tr><td>{String(pair.radii_ft[0])} ft</td><td>{String(pair.radii_ft[1])} ft</td>
          <td>{nonzeroFeet(pair.available_tangent_ft)} ft{overlap ? " overlap" : ""}</td>
          <td>{feet(pair.transition_tangent_ft)} ft</td><td>{feet(pair.reserve_ft)} ft</td>
          <td>{nonzeroFeet(pair.margin_ft)} ft {pair.margin_ft >= 0 ? "beyond requirement" : "short"}</td>
        </tr></tbody>
      </table>
    </div>
    {pair.governing_carriageway !== "roadway" && <p className="helper full">Controlling carriageway · {pair.governing_carriageway}</p>}
  </div>;
}

export default function ReverseRadiusResults({ result, onSelect }: {
  result: RadiusResult | null;
  onSelect: (radii: [number, number]) => Promise<RadiusResult>;
}) {
  const [checked, setChecked] = useState<RadiusResult | null>(null);
  const [draft, setDraft] = useState<[string, string] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const requestSelection = useEffectEvent(onSelect);
  const active = checked || result;
  const selected = active?.selected_radii_ft;
  const changed = !!draft && !!selected && draft.some((value, index) => Number(value) !== selected[index]);
  const valid = !!draft && draft.every(value => Number(value) > 0 && Number.isFinite(Number(value)));

  useEffect(() => {
    if (!draft || !changed || !valid) return;
    let current = true;
    const timer = window.setTimeout(async () => {
      setPending(true);
      setError("");
      try {
        const next = await requestSelection([Number(draft[0]), Number(draft[1])]);
        if (next.status !== "fits") throw new Error(next.message || "The selected radii could not be checked.");
        if (current) {
          setChecked(next);
          setDraft(null);
        }
      } catch (reason) {
        if (current) setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (current) setPending(false);
      }
    }, 350);
    return () => { current = false; window.clearTimeout(timer); };
  }, [draft, changed, valid]);

  if (!result) return <div className="results-empty">
    <h3>Find radii that fit</h3><p>Choose which curves can change and enter the layout measurements.</p>
  </div>;
  if (result.message) return <p className="result-warning" role="status">{result.message}</p>;
  if (result.closest_pair) return <div aria-live="polite">
    <h3>No pair meets the tangent requirement</h3>
    <p className="helper">This pair has the smallest shortfall within the selected radius criteria and limits.</p>
    <PairDetails pair={result.closest_pair} />
  </div>;
  if (!result.suggested_pair || !active || !selected) return null;

  const suggestion = result.suggested_pair;
  const choices: [string, string] = draft || [String(selected[0]), String(selected[1])];
  const showSelection = selected.some((radius, index) => radius !== suggestion.radii_ft[index]);
  const adjustableCurves = ([0, 1] as const).filter(index => result.mode !== `lock_${index + 1}`);

  return <div className="reverse-radius-results">
    <h3>Suggested radii</h3>
    <PairDetails pair={suggestion} />
    <p className="helper">This check covers space for the superelevation transitions and any extra tangent you specify.</p>
    {result.mode === "both" &&
      <fieldset className="form-grid" disabled={pending}>
        <legend>Explore another pair</legend>
        {([0, 1] as const).map(index => <label className="field" key={index}>
          <span>Selected Curve {index + 1} radius (ft)</span>
          <input type="number" step="any" min="0" required value={choices[index]} onChange={event => {
            const next: [string, string] = [...choices];
            next[index] = event.target.value;
            setDraft(next);
            setError("");
          }} />
        </label>)}
        <div className="compute-bar full">
          <button type="button" disabled={!checked && !draft} onClick={() => { setChecked(null); setDraft(null); setError(""); }}>Use suggested pair</button>
        </div>
      </fieldset>}
    {error && <p className="result-warning" role="alert">{error}</p>}
    <section aria-live="polite" aria-busy={pending}>
      {showSelection && (active.selected_pair
        ? <><h3>Selected pair</h3><PairDetails pair={active.selected_pair} /></>
        : <p className="result-warning">A selected radius falls outside the criteria or project limits.</p>)}
      <h3>Compatible radius ranges</h3>
      {changed && !error && <p className="helper">{valid ? "Updating compatible ranges…" : "Enter a positive radius for each curve to update the ranges."}</p>}
      <dl>
        {adjustableCurves.map(index => {
          const ranges = active.compatible_ranges?.[`curve_${index + 1}`] || [];
          return <div key={index}>
            <dt><strong>Curve {index + 1}</strong> with Curve {2 - index} held at {String(selected[1 - index])} ft</dt>
            <dd>{ranges.length ? ranges.map(({ display_ft: [low, high] }) => low === high ? `${low} ft` : `${low}–${high} ft`).join(", ")
              : "No compatible radius at this setting."}</dd>
          </div>;
        })}
      </dl>
    </section>
    {result.check && <details>
      <summary>Runoff and runout for the suggested pair</summary>
      <CurveTransitionBreakdown result={result.check} />
    </details>}
  </div>;
}
