import { type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

type Bounds = { min_x: number; min_y: number; max_x: number; max_y: number };
type View = { x: number; y: number; width: number; height: number };
type Drag = { start: DOMPoint; view: View; inverse: DOMMatrix };

function fitBounds({ min_x, min_y, max_x, max_y }: Bounds): View {
  const width = Math.max(max_x - min_x, 1);
  const height = Math.max(max_y - min_y, 1);
  const padding = Math.max(width, height) * 0.06;
  return { x: min_x - padding, y: -max_y - padding, width: width + 2 * padding, height: height + 2 * padding };
}

export function usePlanViewport(bounds?: Bounds) {
  const fitted = useMemo(() => fitBounds(bounds ?? { min_x: 0, min_y: 0, max_x: 1, max_y: 1 }), [bounds]);
  const [view, setView] = useState(fitted);
  const [dragging, setDragging] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);

  const drawingPoint = (clientX: number, clientY: number, inverse?: DOMMatrix) => {
    const matrix = inverse ?? svgRef.current?.getScreenCTM()?.inverse();
    return matrix ? new DOMPoint(clientX, clientY).matrixTransform(matrix) : null;
  };

  const zoom = useCallback((factor: number, anchorX = 0.5, anchorY = 0.5) => {
    setView(current => {
      const width = Math.min(fitted.width * 10, Math.max(fitted.width / 300, current.width * factor));
      const height = Math.min(fitted.height * 10, Math.max(fitted.height / 300, current.height * factor));
      return { x: current.x + (current.width - width) * anchorX, y: current.y + (current.height - height) * anchorY, width, height };
    });
  }, [fitted]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const point = drawingPoint(event.clientX, event.clientY);
      if (point) zoom(event.deltaY < 0 ? 0.78 : 1.28,
        Math.max(0, Math.min(1, (point.x - view.x) / view.width)),
        Math.max(0, Math.min(1, (point.y - view.y) / view.height)));
    };
    svg.addEventListener("wheel", wheel, { passive: false });
    return () => svg.removeEventListener("wheel", wheel);
  }, [view, zoom]);

  const startPan = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const inverse = svgRef.current?.getScreenCTM()?.inverse();
    if (!inverse) return;
    const start = drawingPoint(event.clientX, event.clientY, inverse);
    if (!start) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { start, inverse, view };
    setDragging(true);
  };
  const movePan = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active) return;
    const point = drawingPoint(event.clientX, event.clientY, active.inverse);
    if (point) setView({ ...active.view, x: active.view.x + active.start.x - point.x, y: active.view.y + active.start.y - point.y });
  };
  const endPan = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    drag.current = null;
    setDragging(false);
  };
  return {
    svgRef, dragging, zoom, startPan, movePan, endPan, drawingPoint,
    viewBox: `${view.x} ${view.y} ${view.width} ${view.height}`,
    fit: (target?: Bounds) => setView(target ? fitBounds(target) : fitted),
    markerRadius: Math.max(0.001, Math.min(view.width / 180, view.height / 65)),
  };
}
