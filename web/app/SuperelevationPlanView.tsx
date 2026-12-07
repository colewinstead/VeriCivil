"use client";

import ControlIcon from "./ControlIcon";

/* Pyodide service responses are JSON dictionaries. */
/* eslint-disable @typescript-eslint/no-explicit-any */

import { PointerEvent, useState } from "react";
import { usePlanViewport } from "./plan-viewport";

type Dict = Record<string, any>;
function cadColor(aci: number) {
  return ({ 7: "#f2f2f2", 8: "#808080", 10: "#ff0000" } as Record<number, string>)[aci] || "#d8d8d8";
}

function cadLineweight(lineweight: number) {
  if (!Number.isFinite(lineweight) || lineweight <= 0) return 1;
  return Math.max(0.75, Math.min(3, lineweight / 20));
}

function cadFontFamily(textStyle: string) {
  const normalized = String(textStyle || "").trim().replace(/\s+/g, " ").toUpperCase();
  if (["ENGINEERING REGULAR", "ENGINEERING"].includes(normalized)) {
    return '"Arial Narrow", "Liberation Sans Narrow", Arial, sans-serif';
  }
  return 'Arial, "Liberation Sans", sans-serif';
}

function PlanCanvas({ plan }: { plan: Dict }) {
  const { svgRef, viewBox, dragging, zoom, startPan, movePan, endPan, fit } = usePlanViewport(plan.bounds);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);

  const selected = (plan.entities || []).find(
    (entity: Dict) => entity.preview?.group_id === selectedGroup,
  )?.preview || null;
  const selectEntity = (entity: Dict) => {
    if (entity.preview?.group_id) setSelectedGroup(entity.preview.group_id);
  };
  const layerStyle = (entity: Dict) => plan.layers?.[entity.layer] || {};

  return <div className="plan-layout">
    <div className="plan-frame">
      <div className="plan-tools"><span>{plan.alignment_name} · {(plan.entities || []).length} CAD entities</span><button title="Zoom out" aria-label="Plan zoom out" onClick={() => zoom(1.28)}><ControlIcon name="minus" /></button><button title="Zoom in" aria-label="Plan zoom in" onClick={() => zoom(0.78)}><ControlIcon name="plus" /></button><button title="Fit drawing" onClick={() => fit()}>Fit</button></div>
      <div className={`plan-canvas${dragging ? " dragging" : ""}`} onPointerDown={event => { if (event.button === 0) setSelectedGroup(null); startPan(event); }} onPointerMove={movePan} onPointerUp={endPan} onPointerCancel={endPan}>
        <svg ref={svgRef} viewBox={viewBox} role="img" aria-label="CAD model-space preview of the overlay DXF">
          {(plan.entities || []).map((entity: Dict) => {
            const style = layerStyle(entity);
            const isSelected = Boolean(selectedGroup && entity.preview?.group_id === selectedGroup);
            const selectable = Boolean(entity.preview?.group_id);
            const onEntityPointerDown = (event: PointerEvent<SVGElement>) => {
              if (selectable) event.stopPropagation();
            };
            if (entity.type === "LINE") {
              return <g key={entity.id}>
                <line
                  className="cad-line"
                  data-selected={isSelected || undefined}
                  x1={entity.x1}
                  y1={-entity.y1}
                  x2={entity.x2}
                  y2={-entity.y2}
                  stroke={isSelected ? "#00e5ff" : cadColor(Number(style.color))}
                  strokeWidth={cadLineweight(Number(style.lineweight))}
                  vectorEffect="non-scaling-stroke"
                  strokeLinecap="square"
                />
                {selectable && <line
                  className="cad-hit-target"
                  x1={entity.x1}
                  y1={-entity.y1}
                  x2={entity.x2}
                  y2={-entity.y2}
                  stroke="transparent"
                  strokeWidth={12}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="stroke"
                  onPointerDown={onEntityPointerDown}
                  onClick={() => selectEntity(entity)}
                />}
              </g>;
            }
            if (entity.type === "TEXT") {
              return <text
                key={entity.id}
                className={`cad-text${selectable ? " selectable" : ""}`}
                data-selected={isSelected || undefined}
                x={entity.x}
                y={-entity.y}
                fill={isSelected ? "#00e5ff" : cadColor(Number(style.color))}
                fontSize={entity.height}
                style={{ fontFamily: cadFontFamily(entity.text_style) }}
                textAnchor={entity.alignment === "RIGHT" ? "end" : "start"}
                transform={`rotate(${-Number(entity.rotation || 0)} ${entity.x} ${-entity.y})`}
                onPointerDown={onEntityPointerDown}
                onClick={() => selectEntity(entity)}
              >{entity.text}</text>;
            }
            return null;
          })}
        </svg>
      </div>
    </div>
    <aside className="plan-inspector">
      <div className="inspector-heading"><span>{selected?.station ? "DXF callout" : "Plan view"}</span><strong>{selected?.curve_name || plan.alignment_name}</strong><small>{selected?.station || plan.coordinate_system?.display_name || "Coordinate system not declared"}</small></div>
      {selected?.station ? <dl className="cad-properties"><div><dt>Curve</dt><dd>{selected.curve_name}</dd></div><div><dt>Station</dt><dd>{selected.station}</dd></div><div><dt>Side</dt><dd>{selected.side || "Not provided"}</dd></div><div><dt>Slope</dt><dd>{selected.slope || "Not provided"}</dd></div><div><dt>Event</dt><dd>{selected.event_type || "Not provided"}</dd></div></dl> : selected ? <p className="inspector-empty">Curve title group selected.</p> : <p className="inspector-empty">Select a CAD callout or curve title to inspect its shared DXF metadata.</p>}
      {((plan.errors || []).length > 0 || (plan.warnings || []).length > 0) && <div className="plan-diagnostics" aria-label="Plan View diagnostics">
        {(plan.errors || []).length > 0 && <section className="plan-issues error"><strong>DXF blocked</strong><ul>{plan.errors.map((message: string, index: number) => <li key={`error-${index}`}>{message}</li>)}</ul></section>}
        {(plan.warnings || []).length > 0 && <section className="plan-issues warning"><strong>Engineering warnings</strong><ul>{plan.warnings.map((message: string, index: number) => <li key={`warning-${index}`}>{message}</li>)}</ul></section>}
      </div>}
    </aside>
  </div>;
}

export default function SuperelevationPlanView({ plan }: { plan: Dict }) {
  const payloadKey = JSON.stringify([
    plan.bounds,
    plan.entities,
    plan.errors,
    plan.warnings,
  ]);
  return <PlanCanvas key={payloadKey} plan={plan} />;
}
