"use client";

import { useMemo, useState } from "react";
import { usePlanViewport } from "./plan-viewport";
import ControlIcon from "./ControlIcon";

export type RoadKey = "mainline" | "ramp";
export type Point = [number, number];
type StationOffset = { station: string; station_ft: number; xy: Point; offset_ft: number | null };
export type GoreTie = { point: Point | null; roads: Record<RoadKey, StationOffset> };
export type GorePlan = {
  paths: { road: RoadKey; kind: "baseline" | "edge"; name: string; points: Point[] }[];
  candidates: GoreTie[];
  automatic: boolean;
  message: string;
};

function boundsOf(points: Point[], minimum = 0) {
  let min_x = Infinity, max_x = -Infinity, min_y = Infinity, max_y = -Infinity;
  for (const [x, y] of points) {
    min_x = Math.min(min_x, x);
    max_x = Math.max(max_x, x);
    min_y = Math.min(min_y, y);
    max_y = Math.max(max_y, y);
  }
  const padding = Math.max(0, (minimum - Math.max(max_x - min_x, max_y - min_y)) / 2);
  return { min_x: min_x - padding, max_x: max_x + padding, min_y: min_y - padding, max_y: max_y + padding };
}

export default function GorePlanView({ plan, names, selected, status, pending, onCandidate, onPoint, onStations }: {
  plan: GorePlan; names: Record<RoadKey, string>; selected?: GoreTie; status: string; pending: boolean;
  onCandidate: (tie: GoreTie) => void; onPoint: (point: Point) => void; onStations?: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const bounds = useMemo(() => boundsOf(plan.paths.flatMap(path => path.points)), [plan.paths]);
  const { svgRef, viewBox, dragging, zoom, startPan, movePan, endPan, drawingPoint, fit, markerRadius } = usePlanViewport(bounds);
  return <section className="gore-plan" aria-labelledby="gore-plan-title">
    <h3 id="gore-plan-title">Gore plan view</h3>
    <div className="plan-layout">
      <div className="plan-frame">
        <div className="plan-tools">
          <span>{picking ? "Select the check point on the drawing." : "Drag to pan. Scroll to zoom."}</span>
          <button type="button" aria-label="Plan zoom out" onClick={() => zoom(1.28)}><ControlIcon name="minus" /></button>
          <button type="button" aria-label="Plan zoom in" onClick={() => zoom(0.78)}><ControlIcon name="plus" /></button>
          <button type="button" onClick={() => fit()}>Fit</button>
          {selected && <button type="button" onClick={() => {
            const extent = Math.max(bounds.max_x - bounds.min_x, bounds.max_y - bounds.min_y);
            const points = Object.values(selected.roads).map(road => road.xy);
            if (selected.point) points.push(selected.point);
            fit(boundsOf(points, Math.min(extent, 400)));
          }}>Focus tie</button>}
          <button type="button" aria-pressed={picking} disabled={pending} onClick={() => setPicking(value => !value)}>Pick point</button>
          {onStations && <button type="button" disabled={pending} onClick={onStations}>Show entered stations</button>}
        </div>
        <div className={`plan-canvas${dragging ? " dragging" : ""}${picking ? " gore-picking" : ""}`}
          onPointerDown={event => { if (!picking) startPan(event); }} onPointerMove={movePan}
          onPointerUp={event => {
            endPan(event);
            if (!picking || pending || event.button !== 0) return;
            const point = drawingPoint(event.clientX, event.clientY);
            if (point) { onPoint([point.x, -point.y]); setPicking(false); }
          }} onPointerCancel={endPan}>
          <svg ref={svgRef} viewBox={viewBox} role="img" aria-label="Plan view of baselines, travel-lane edges, and gore tie">
            {plan.paths.map(path => <polyline key={`${path.road}-${path.kind}`} className={`gore-trace ${path.road} ${path.kind}`}
              points={path.points.map(([x, y]) => `${x},${-y}`).join(" ")} vectorEffect="non-scaling-stroke" fill="none">
              <title>{names[path.road]} {path.kind} · {path.name}</title>
            </polyline>)}
            {plan.candidates.map((tie, index) => tie.point && <circle key={index} className="gore-candidate"
              cx={tie.point[0]} cy={-tie.point[1]} r={markerRadius * 1.4} vectorEffect="non-scaling-stroke"
              onPointerDown={event => { if (!picking) event.stopPropagation(); }}
              onPointerUp={event => { if (!picking && !pending) { event.stopPropagation(); onCandidate(tie); } }}>
              <title>Candidate {index + 1} · {tie.roads.mainline.station}</title>
            </circle>)}
            {selected && Object.entries(selected.roads).map(([road, station]) => <g key={road} pointerEvents="none">
              {selected.point && <line className="gore-connector" x1={selected.point[0]} y1={-selected.point[1]} x2={station.xy[0]}
                y2={-station.xy[1]} vectorEffect="non-scaling-stroke" />}
              <circle className="gore-station-marker" cx={station.xy[0]} cy={-station.xy[1]} r={markerRadius}
                vectorEffect="non-scaling-stroke"><title>{names[road as RoadKey]} · {station.station}</title></circle>
            </g>)}
            {selected?.point && <circle className="gore-tie-marker" cx={selected.point[0]} cy={-selected.point[1]} r={markerRadius * 1.4}
              pointerEvents="none" vectorEffect="non-scaling-stroke" />}
          </svg>
        </div>
      </div>
      <aside className="plan-inspector" aria-live="polite">
        <p className="gore-plan-legend"><span className="mainline">{names.mainline}</span><span className="ramp">{names.ramp}</span></p>
        <p className="helper">Solid lines show lane edges. Dashed lines show baselines.</p>
        {selected && <><strong>{status}</strong><dl className="cad-properties">
          {(Object.keys(names) as RoadKey[]).map(road => {
            const item = selected.roads[road];
            const offset = item.offset_ft;
            return <div key={road}><dt>{names[road]}</dt><dd>{item.station}
              {offset !== null && <> · {Math.abs(offset) < 0.0005 ? "On baseline" : `${Math.abs(offset).toFixed(3)} ft ${offset > 0 ? "LT" : "RT"}`}</>}</dd></div>;
          })}
        </dl><p className="helper">LT and RT are relative to increasing station.</p></>}
        {plan.message && <p className="helper">{plan.message}</p>}
        {plan.candidates.length > 0 && !selected && <div className="gore-candidate-buttons">
          {plan.candidates.map((tie, index) => <button type="button" key={index} disabled={pending} onClick={() => onCandidate(tie)}>
            {plan.candidates.length === 1 ? "Use detected tie" : `Use candidate ${index + 1}`} · {tie.roads.mainline.station}
          </button>)}
        </div>}
        {plan.candidates.length > 1 && selected && <label className="field"><span>Other detected ties</span><select value="" disabled={pending}
          onChange={event => { if (event.target.value !== "") onCandidate(plan.candidates[Number(event.target.value)]); }}>
          <option value="">Select a candidate</option>{plan.candidates.map((tie, index) => <option key={index} value={index}>
            {index + 1} · {tie.roads.mainline.station} / {tie.roads.ramp.station}
          </option>)}
        </select></label>}
      </aside>
    </div>
  </section>;
}
