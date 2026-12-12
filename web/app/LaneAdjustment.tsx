type Adjustment = {
  widths_rotated: number;
  runoff_column?: string | null;
  runoff_multiplier?: number;
  runoff_factor?: number | null;
  runout_column?: string | null;
  runout_factor?: number | null;
};

export default function LaneAdjustment({ adjustment }: { adjustment?: Adjustment }) {
  if (!adjustment) return null;
  const { widths_rotated: width, runoff_column: column, runoff_multiplier: multiplier, runoff_factor: factor } = adjustment;
  return <small className="helper">
    {width} {width === 1 ? "lane" : "lanes"} rotated
    {column && <> · Runoff column {column}{multiplier !== undefined && multiplier !== 1 && <> × {multiplier}</>}</>}
    {factor != null && <> · Runoff factor {factor}</>}
    {adjustment.runout_column && !column && <> · Runout column {adjustment.runout_column}
      {multiplier !== undefined && multiplier !== 1 && <> × {multiplier}</>}</>}
    {adjustment.runout_factor != null && adjustment.runout_factor !== factor && <> · Runout factor {adjustment.runout_factor}</>}
  </small>;
}
