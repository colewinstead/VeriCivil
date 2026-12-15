import { useEffect, useRef } from "react";
import type { Row } from "./schedules";

// Original JB plan projection. Only numeric inputs and calculated dimensions enter the SVG.
export default function BoxPlan({
  row,
  widthsFeet,
  wallThicknessInches,
}: {
  row: Row;
  widthsFeet: number[];
  wallThicknessInches?: number;
}) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = ref.current;
    if (!svg || !row.pipes) return;
    const fmt = (n: number) => n.toFixed(3);
    const r = { widthsFeet, wallThicknessInches };
    const pipesIn = row.pipes.map((p) => ({
      span: Number(p.span),
      skew: Number(p.skew),
      thickness: Number(p.thickness),
    }));
    const w = r.widthsFeet[0] * 12;
    const h = r.widthsFeet[1] * 12;
    const scale = Math.min(290 / w, 190 / h);
    const dw = w * scale,
      dh = h * scale;
    const x = 360 - dw / 2,
      y = 190 - dh / 2;
    const wall = (r.wallThicknessInches || 6) * scale;
    let shapes = `<title >Junction box plan</title><desc >W1–3 ${fmt(r.widthsFeet[0])} feet; W2–4 ${fmt(r.widthsFeet[1])} feet. Side 1 is outflow. Openings are shown centered for illustration. Positive skew turns clockwise from each wall's outward direction. ${pipesIn.map((pipe, i) => (pipe.span ? `Side ${i + 1}: ${pipe.skew} degrees skew.` : `Side ${i + 1}: no pipe.`)).join(" ")}</desc><rect class="box-wall" x="${x}" y="${y}" width="${dw}" height="${dh}"/><rect class="box-interior" x="${x + wall}" y="${y + wall}" width="${Math.max(0, dw - 2 * wall)}" height="${Math.max(0, dh - 2 * wall)}"/>`;
    pipesIn.forEach((pipe, i) => {
      const horizontal = i === 1 || i === 3;
      const connectionWidth = horizontal ? dh : dw;
      const radians = (pipe.skew * Math.PI) / 180;
      const cosine = Math.cos(radians),
        sine = Math.sin(radians);
      const size = pipe.span
        ? Math.min(((pipe.span + 2 * pipe.thickness) / cosine) * scale, connectionWidth - 2 * wall)
        : 0;
      const cx = i === 1 ? x : i === 3 ? x + dw : 360;
      const cy = i === 0 ? y + dh : i === 2 ? y : 190;
      if (pipe.span) {
        const half = (size * cosine) / 2;
        const inside = wall / cosine,
          cut = half * Math.tan(radians);
        const length = 45 + (size * Math.abs(sine)) / 2;
        // Cut the inner end along the wall; rotate the actual pipe width, not its projected opening.
        shapes += `<g class="pipe-connection" data-side="${i + 1}" transform="translate(${cx} ${cy}) rotate(${i * 90 + pipe.skew})"><polygon class="pipe" points="${-half},${-inside + cut} ${half},${-inside - cut} ${half},${length} ${-half},${length}"/><path class="pipe-axis" d="M0,${-inside}V${length + 3}"/>${i === 0 ? `<path class="flow-line" d="M0,${length + 33}v20 m-5,-6 l5,6 5,-6"/>` : ""}</g>`;
        if (i === 0)
          shapes += `<text class="flow-label" x="${cx - (length + 53) * sine + (sine < 0 ? -18 : 18)}" y="${cy + (length + 53) * cosine - 2}" text-anchor="${sine < 0 ? "end" : "start"}">OUTFLOW</text>`;
      }
      const labelX = i === 1 ? cx - 65 : i === 3 ? cx + 24 : i === 2 ? cx + size / 2 + 14 : 360;
      const labelY = i === 0 ? cy + 65 : i === 2 ? cy - 22 : i === 3 ? cy - size / 2 - 14 : 194;
      shapes += `<text class="diagram-side" x="${labelX}" y="${labelY}" text-anchor="${i === 2 || i === 3 ? "start" : "middle"}">${i + 1}</text>`;
    });
    svg.innerHTML = shapes;
    const pipes = svg.getBBox();
    const dimY = Math.min(y - 42, pipes.y - 22),
      dimX = Math.max(x + dw + 80, pipes.x + pipes.width + 30);
    svg.insertAdjacentHTML(
      "beforeend",
      `<path class="dim-line" d="M${x},${y - 20}V${dimY - 8} M${x + dw},${y - 20}V${dimY - 8} M${x},${dimY}h${dw} M${x - 4},${dimY - 4}l8,8 M${x + dw - 4},${dimY - 4}l8,8"/><text class="diagram-dim" x="360" y="${dimY - 21}" text-anchor="middle">W1–3 · ${fmt(r.widthsFeet[0])} ft</text><path class="dim-line" d="M${x + dw + 20},${y}H${dimX + 9} M${x + dw + 20},${y + dh}H${dimX + 9} M${dimX},${y}v${dh} M${dimX - 4},${y - 4}l8,8 M${dimX - 4},${y + dh - 4}l8,8"/><text class="diagram-dim" transform="translate(${dimX + 25},190) rotate(90)" text-anchor="middle">W2–4 · ${fmt(r.widthsFeet[1])} ft</text>`,
    );
    const bounds = svg.getBBox();
    const left = Math.min(100, bounds.x - 16),
      top = Math.min(0, bounds.y - 16);
    svg.setAttribute(
      "viewBox",
      `${left} ${top} ${Math.max(640, bounds.x + bounds.width + 16) - left} ${Math.max(390, bounds.y + bounds.height + 16) - top}`,
    );
  }, [row, widthsFeet, wallThicknessInches]);
  return (
    <figure className="mdot-plan">
      <svg ref={ref} role="img" aria-label="Junction box plan with centered openings" />
      <figcaption>
        Illustrative centered openings. Positive skew rotates clockwise from the outward direction.
      </figcaption>
    </figure>
  );
}
