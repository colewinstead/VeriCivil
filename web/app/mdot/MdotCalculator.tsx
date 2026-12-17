"use client";

import { useEffect, useState } from "react";
import type { DesktopHost } from "../../lib/desktop";
import type { ToolWorkspace } from "../CalculatorWorkspace";
import type { MdotTool } from "../workspace-project";
import {
  createProject,
  empty,
  fresh,
  inputs,
  quantities,
  scheduleInputKey,
  schedules,
  type Project,
  type Result,
  type Row,
  type Schedule,
  type Tables,
} from "./schedules";
import BoxPlan from "./BoxPlan";
import { createWorkbook as junctionWorkbook } from "./JB-1.mjs";
import { createWorkbook as excavationWorkbook } from "./StrExc.mjs";
import "../calculator-form.css";
import "./mdot.css";

type Props = { tool: MdotTool; workspace: ToolWorkspace; desktop?: DesktopHost };
const fmt = (n: number) => n.toFixed(3);
const side = (r: Row) => (r.side === "L" ? "LT" : r.side === "R" ? "RT" : "");
const label = (r: Row) => [r.type, r.number ?? r.id, r.station, side(r)].filter(Boolean).join(" · ");

function Details({ row, result: r }: { row: Row; result: Result }) {
  return (
    <section className="mdot-detail">
      <h3>{label(row)}</h3>
      {r.openingDetails && (
        <>
          <p>
            {row.length} × {row.width} × {row.height} ft ·{" "}
            {row.pavement ? "Concrete pavement" : "No concrete pavement"} · Calculation height{" "}
            {fmt(r.calculationHeight)} ft
          </p>
          {r.openingDetails.map((o, i) => (
            <p key={i}>
              {o.count} × {o.label} · {o.deductionEach.toFixed(4)} CY each
            </p>
          ))}
          <p>
            Concrete {fmt(r.grossConcrete)} − {fmt(r.concreteDeduction)} = {fmt(r.concrete)} CY
          </p>
          <p>
            Steel {fmt(r.grossSteel)} + {r.pavementSteel} = {fmt(r.steel)} lb
          </p>
        </>
      )}
      {r.pipeLabel && (
        <>
          <p>
            {r.pipeLabel} · Height {fmt(r.height)} ft · Minimum {r.minHeight} ft · Extra {fmt(r.extraHeight)} ft
          </p>
          <p>
            Concrete {fmt(r.baseConcrete)} + {fmt(r.extraConcrete)} = {fmt(r.concrete)} CY
          </p>
          <p>
            Steel {r.baseSteel} + {fmt(r.extraSteel)} = {fmt(r.steel)} lb · Grate {r.grate} lb · Frame {r.frame} lb
          </p>
        </>
      )}
      {r.widthsFeet && (
        <>
          <BoxPlan row={row} widthsFeet={r.widthsFeet} wallThicknessInches={r.wallThicknessInches} />
          <p>
            Work sheet {row.worksheetNumber || "—"} · W1–3 {fmt(r.widthsFeet[0])} ft · W2–4 {fmt(r.widthsFeet[1])}{" "}
            ft
          </p>
          <p>
            Height {fmt(r.heightFeet)} ft · Minimum {fmt(r.minimumHeightFeet)} ft · {r.wallThicknessInches || 6}{" "}
            in. walls
          </p>
          <p>
            Concrete {fmt(r.grossConcreteCubicYards)} − {fmt(r.openingDeductionCubicYards)} ={" "}
            {fmt(r.concreteCubicYards)} CY · Steel {fmt(r.steelPounds)} lb
          </p>
          {row.pipes?.map((p, i) => (
            <p key={i}>
              Side {i + 1} ·{" "}
              {Number(p.span)
                ? p.span + " × " + p.rise + " in. · " + p.thickness + " in. wall · " + p.skew + "°"
                : "Solid"}
            </p>
          ))}
          <table>
            <thead>
              <tr>
                <th>Mark</th>
                <th>Size</th>
                <th>Count</th>
                <th>Length (in.)</th>
              </tr>
            </thead>
            <tbody>
              {r.bars?.map((b) => (
                <tr key={b.mark}>
                  <td>{b.mark}</td>
                  <td>#{b.size ?? 4}</td>
                  <td>{b.count}</td>
                  <td>{fmt(b.lengthInches)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.warnings?.map((w) => <p key={w}>{w}</p>)}
        </>
      )}
      {row.size && (
        <p>
          {row.size} in. · {fmt(r.width)} ft trench width × {row.length} ft long × {row.depth} ft deep · {row.fes}{" "}
          flared ends at {r.factor} CY/ft each
        </p>
      )}
    </section>
  );
}

function Editor({
  tool,
  row,
  tables,
  change,
}: {
  tool: MdotTool;
  row: Row;
  tables: Tables;
  change(patch: Partial<Row>): void;
}) {
  function field(key: keyof Row, title: string) {
    return (
      <label className="calculator-field">
        <span>{title}</span>
        <input value={String(row[key] ?? "")} maxLength={80} onChange={(e) => change({ [key]: e.target.value })} />
      </label>
    );
  }
  const type = row.type === "SS-4" ? "SS-4" : "SS-3";
  const pipes = row.pipes ?? [];
  const openings = row.openings ?? [];
  return (
    <>
      <div className="calculator-fields">
        {tool === "junction"
          ? field("number", "Box ID")
          : field("id", tool === "excavation" ? "Pipe ID" : "Inlet ID")}
        {field("station", "Station")}
        {row.side && (
          <label className="calculator-field">
            <span>Roadway side</span>
            <select value={row.side} onChange={(e) => change({ side: e.target.value })}>
              <option value="L">Left</option>
              <option value="R">Right</option>
            </select>
          </label>
        )}
        {tool === "ss2a" && (
          <>
            <label className="calculator-field">
              <span>Length (ft)</span>
              <select value={row.length} onChange={(e) => change({ length: Number(e.target.value) })}>
                {[5, 10, 15].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            {field("width", "Width (ft)")}
            {field("height", "Height (ft)")}
            <label>
              <input
                type="checkbox"
                checked={row.pavement}
                onChange={(e) => change({ pavement: e.target.checked })}
              />{" "}
              Concrete pavement
            </label>
          </>
        )}
        {tool === "ss3" && (
          <>
            <label className="calculator-field">
              <span>Inlet type</span>
              <select
                value={type}
                onChange={(e) => {
                  const type = e.target.value === "SS-4" ? "SS-4" : "SS-3";
                  change({ type, pipeId: 1, height: tables[type][0].minHeight });
                }}
              >
                <option>SS-3</option>
                <option>SS-4</option>
              </select>
            </label>
            <label className="calculator-field">
              <span>Pipe size</span>
              <select
                value={row.pipeId}
                onChange={(e) => {
                  const pipeId = Number(e.target.value);
                  change({ pipeId, height: tables[type][pipeId - 1].minHeight });
                }}
              >
                {tables[type].map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            {field("height", "Height (ft)")}
            <button onClick={() => change({ height: tables[type].find((p) => p.id === row.pipeId)?.minHeight })}>
              Use minimum height
            </button>
          </>
        )}
        {tool === "excavation" && (
          <>
            <label className="calculator-field">
              <span>Pipe size (in.)</span>
              <select value={row.size} onChange={(e) => change({ size: e.target.value })}>
                {tables.excavation.map((p) => (
                  <option key={p.size} value={p.size}>
                    {p.size} · {p.type}
                  </option>
                ))}
              </select>
            </label>
            {field("length", "Length (ft)")}
            {field("depth", "Average depth (ft)")}
            <label className="calculator-field">
              <span>Flared ends</span>
              <select value={row.fes} onChange={(e) => change({ fes: Number(e.target.value) })}>
                {[0, 1, 2].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          </>
        )}
        {tool === "junction" && (
          <>
            {field("worksheetNumber", "Work sheet number")}
            <label className="calculator-field">
              <span>Standard</span>
              <select value={row.type} onChange={(e) => change({ type: e.target.value })}>
                <option>JB-1</option>
                <option>JB-2</option>
              </select>
            </label>
            <label className="calculator-field">
              <span>Height (ft)</span>
              <input
                placeholder="Use minimum"
                maxLength={80}
                value={row.height ?? ""}
                onChange={(e) => change({ height: e.target.value || null })}
              />
            </label>
          </>
        )}
      </div>
      {tool === "ss2a" && (
        <section>
          <h3>Pipe openings</h3>
          {openings.map((o, i) => (
            <div className="mdot-opening" key={i}>
              <select
                aria-label={"Opening " + (i + 1)}
                value={o.pipeId}
                onChange={(e) =>
                  change({
                    openings: openings.map((p, j) => (j === i ? { ...p, pipeId: Number(e.target.value) } : p)),
                  })
                }
              >
                {tables.ss2a.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <input
                aria-label={"Count " + (i + 1)}
                type="number"
                min={1}
                max={50}
                value={o.count}
                onChange={(e) =>
                  change({
                    openings: openings.map((p, j) =>
                      j === i ? { ...p, count: e.target.value === "" ? "" : Number(e.target.value) } : p,
                    ),
                  })
                }
              />
              <button onClick={() => change({ openings: openings.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          ))}
          <button
            disabled={openings.length >= 50}
            onClick={() => change({ openings: [...openings, { pipeId: 1, count: 1 }] })}
          >
            Add opening
          </button>
        </section>
      )}
      {pipes.map((p, i) => {
        const update = (patch: Partial<typeof p>) =>
          change({ pipes: pipes.map((v, j) => (i === j ? { ...v, ...patch } : v)) });
        const size = tables.junction.find(
          (s) => Number(p.span) === s.span && Number(p.rise) === s.rise && Number(p.thickness) === s.thickness,
        );
        const none = [p.span, p.rise, p.thickness, p.skew].every((v) => v !== "" && Number(v) === 0);
        return (
          <section key={i}>
            <h3>
              Side {i + 1}
              {i === 0 ? " · Outflow" : ""}
            </h3>
            <div className="calculator-fields">
              <label className="calculator-field">
                <span>Pipe size</span>
                <select
                  value={none ? "none" : (size?.id ?? "custom")}
                  onChange={(e) => {
                    const option = tables.junction.find((s) => s.id === e.target.value);
                    if (option) update({ span: option.span, rise: option.rise, thickness: option.thickness });
                    else if (e.target.value === "none") update(empty);
                    else update({ span: "", rise: "", thickness: "" });
                  }}
                >
                  {i > 0 && <option value="none">Solid wall</option>}
                  {tables.junction.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                  {(row.type === "JB-1" || (!size && !none)) && <option value="custom">Custom · JB-1 only</option>}
                </select>
              </label>
              {!none &&
                (["skew", "span", "rise", "thickness"] as const).map((key) => (
                  <label className="calculator-field" key={key}>
                    <span>
                      {key[0].toUpperCase() + key.slice(1)} {key === "skew" ? "(°)" : "(in.)"}
                    </span>
                    <input
                      value={p[key]}
                      maxLength={80}
                      readOnly={key !== "skew" && row.type === "JB-2"}
                      onChange={(e) => update({ [key]: e.target.value })}
                    />
                  </label>
                ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

export default function MdotCalculator({ tool, workspace, desktop }: Props) {
  const config = schedules[tool];
  const [project, setProject] = useState(() => (workspace.initial as Project | undefined) ?? createProject(tool));
  const [selected, select] = useState(0);
  const [tables, setTables] = useState<Tables>();
  const [worker, setWorker] = useState<Worker>();
  const [answer, setAnswer] = useState<{ key: string; data?: Schedule; error?: string }>();
  const [fatal, setFatal] = useState("");
  const [notice, setNotice] = useState("");
  const reportProject: Project = { ...project, county: workspace.projectInfo.county,
    ...(tool === "excavation" ? { name: workspace.projectInfo.name } : { projectNumber: workspace.projectInfo.number }) };
  const rows = project[config.key] as Row[];
  const current = rows[selected];
  const inputKey = scheduleInputKey(tool, rows);
  const output = answer?.key === inputKey ? answer : undefined;
  const schedule = !fatal && answer?.data?.rows.length === rows.length ? answer.data : undefined;
  const totals = schedule?.totals;
  const canExport = !!totals && !!output;
  const error = output?.error || output?.data?.rows[selected]?.error;
  const updating = !!worker && rows.length > 0 && !output && !fatal;
  const columns = quantities(tool, {});
  const result = schedule?.rows[selected]?.value;
  const detailRow = updating && result && answer
    ? { ...current, ...JSON.parse(answer.key)[selected], id: current.id }
    : current;
  const fields =
    tool === "excavation"
      ? ["name", "county", "date"]
      : tool === "junction"
        ? ["projectNumber", "county", "date"]
        : ["projectNumber", "county", "preparedBy", "date"];
  const labels: Record<string, string> = {
    name: "Project",
    projectNumber: "Project number",
    county: "County",
    preparedBy: "Prepared by",
    date: "Date",
  };

  useEffect(() => {
    const engine = new Worker("/pyodide-worker.js");
    engine.onerror = () => setFatal("Could not load the quantity engine. Reload to retry.");
    engine.onmessage = ({ data }) => {
      if (data.type === "ready") {
        setTables(data.manifest.tables);
        setWorker(engine);
      }
      if (data.type === "fatal") setFatal(data.message);
    };
    engine.postMessage({ calculator: tool, operation: "initialize" });
    return () => engine.terminate();
  }, [tool]);

  useEffect(() => {
    if (!worker || inputKey === "[]") return;
    const id = crypto.randomUUID();
    const receive = ({ data }: MessageEvent) => {
      if (data.id === id) setAnswer({ key: inputKey, data: data.result, error: data.error?.message });
    };
    worker.addEventListener("message", receive);
    const timer = setTimeout(
      () =>
        worker.postMessage({ calculator: tool, operation: "calculate", id, payload: { rows: JSON.parse(inputKey) } }),
      100,
    );
    return () => {
      clearTimeout(timer);
      worker.removeEventListener("message", receive);
    };
  }, [worker, inputKey, tool]);

  function change(patch: Partial<Project>) {
    const next = { ...project, ...patch };
    setProject(next);
    setNotice("");
    workspace.publish(next, true);
  }
  function add() {
    const prefix = tool === "excavation" ? "P-" : "";
    let next = rows.length + 1;
    while (rows.some((r) => (r.number ?? r.id) === prefix + next)) next++;
    change({ [config.key]: [...rows, fresh(tool, prefix + next, current)] });
    select(rows.length);
  }
  function remove() {
    if (!confirm("Remove " + label(current) + " from this schedule?")) return;
    change({ [config.key]: rows.filter((_, i) => i !== selected) });
    select(Math.max(0, selected - 1));
  }
  async function printReport() {
    if (!canExport) return;
    if (!desktop) {
      window.print();
      return;
    }
    setNotice("");
    try {
      await desktop.printPreview();
    } catch {
      setNotice("Could not open the print preview. Try again.");
    }
  }
  async function excel() {
    if (!canExport || !schedule || !totals) return;
    workspace.onBusy(true);
    try {
      const values = schedule.rows.map((r) => r.value!);
      const bytes =
        tool === "junction"
          ? junctionWorkbook({ ...reportProject, boxes: rows.map(inputs) }, values)
          : excavationWorkbook(reportProject, values, totals);
      const name = tool === "junction" ? "JB-quantities.xlsx" : "Structure-excavation.xlsx";
      if (desktop) {
        if ((await desktop.saveFile(name, bytes)) === "cancelled") return;
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(
          new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
        );
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }
      setNotice("Excel schedule exported. Save the roadway project to reopen your inputs.");
    } catch (e) {
      setNotice(String(e));
    } finally {
      workspace.onBusy(false);
    }
  }
  return (
    <main className="calculator-shell mdot">
      <header className="calculator-header">
        <div>
          <h1>{config.title}</h1>
          <p>
            MDOT drainage quantities · {rows.length} of {config.limit} records
          </p>
        </div>
        <p className={"calculator-runtime " + (fatal ? "error" : tables ? "ready" : "loading")}>
          {fatal || (tables ? "Local calculations · Free" : "Loading quantity engine…")}
        </p>
      </header>
      <div className="calculator-workspace">
        <div className="mdot-inputs">
          <details open>
            <summary>Project details</summary>
            <div className="calculator-fields">
              {fields.filter(k => !["name", "projectNumber", "county"].includes(k)).map((k) => (
                <label key={k} className="calculator-field">
                  <span>{labels[k]}</span>
                  <input
                    type={k === "date" ? "date" : "text"}
                    value={String(project[k] ?? "")}
                    maxLength={tool === "ss2a" || tool === "ss3" ? 160 : 120}
                    onChange={(e) => change({ [k]: e.target.value })}
                  />
                </label>
              ))}
            </div>
          </details>
          <div className="mdot-actions">
            {current && (
              <select aria-label="Edit record" value={selected} onChange={(e) => select(Number(e.target.value))}>
                {rows.map((r, i) => (
                  <option key={i} value={i}>
                    {label(r) || i + 1}
                  </option>
                ))}
              </select>
            )}
            <button disabled={rows.length >= config.limit} onClick={add}>
              Add {config.unit}
            </button>
            {current && (
              <button disabled={tool !== "excavation" && rows.length === 1} onClick={remove}>
                Remove {config.unit}
              </button>
            )}
          </div>
          {current && tables && (
            <Editor
              row={current}
              tool={tool}
              tables={tables}
              change={(patch) =>
                change({ [config.key]: rows.map((r, i) => (i === selected ? { ...r, ...patch } : r)) })
              }
            />
          )}
        </div>
        <aside className="calculator-review" data-incomplete={!canExport || undefined}>
          <h2>Project quantities</h2>
          <p className="mdot-print">{fields.map((k) => labels[k] + " · " + (reportProject[k] || "—")).join(" / ")}</p>
          <p className="calculator-help" role="status" id="mdot-result-status">
            {fatal ? "Reload to restart the engine." : !rows.length ? "Add a pipe to start the schedule."
              : updating ? (schedule ? "Updating… Showing previous quantities." : "Calculating quantities…")
              : !worker ? "Preparing local calculations…" : canExport ? "Quantities are current." : "Review the incomplete records."}
          </p>
          <div className="mdot-scroll">
            <table aria-describedby="mdot-result-status">
              <thead>
                <tr>
                  <th scope="col">ID / station</th>
                  {columns.map(([key]) => <th scope="col" key={key}>{key}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => {
                  const record = schedule?.rows[i];
                  const rowLabel = label(row) || String(i + 1);
                  return (
                    <tr key={i} aria-current={i === selected}>
                      <td><button title={rowLabel} onClick={() => select(i)}>{rowLabel}</button></td>
                      {quantities(tool, record?.value ?? {}).map(([key, value], column) => (
                        <td key={key} title={record?.error}>
                          {record?.value ? fmt(value)
                            : column === 0 && record?.error ? "Invalid" : "—"}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  {quantities(tool, totals ?? {}).map(([key, value]) => <td key={key}>{totals ? fmt(value) : "—"}</td>)}
                </tr>
              </tfoot>
            </table>
          </div>
          {error && <p role="alert">{error}</p>}
          {result && (
            <div className="mdot-screen">
              <Details row={detailRow} result={result} />
            </div>
          )}
          {canExport && schedule && (
            <div className="mdot-print">
              {rows.map((row, i) => <Details row={row} result={schedule.rows[i].value!} key={i} />)}
            </div>
          )}
          <p className="calculator-help">
            {!totals
              ? "Complete every record before exporting."
              : {
                  ss2a: "Totals use the original single-precision accumulation. Openings deduct concrete only.",
                  ss3: "Grate and frame totals include SS-3 only. Minimum heights follow the selected pipe.",
                  junction:
                    "JB-1 steel uses bar lengths only. Check pipe conflicts and drawing requirements before use.",
                  excavation:
                    "Trench and flared-end quantities use the recovered Structure Excavation v1.1 allowance table.",
                }[tool]}
          </p>
          <div className="mdot-actions">
            <button disabled={!canExport} onClick={printReport}>
              Print / Save PDF
            </button>
            {(tool === "junction" || tool === "excavation") && (
              <button disabled={!canExport} onClick={excel}>
                Export Excel
              </button>
            )}
          </div>
          {notice && <p role="status">{notice}</p>}
        </aside>
      </div>
    </main>
  );
}
