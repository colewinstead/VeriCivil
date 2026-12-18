"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import CalculatorApp from "./CalculatorApp";
import GuardrailCalculator from "./GuardrailCalculator";
import CrushedStoneBaseCalculator from "./CrushedStoneBaseCalculator";
import { MAX_WORKSPACE_BYTES, object, readProject, writeProject, type Landxml, type Section, type Sections, type Tool } from "./workspace-project";
import type { DesktopBranding, DesktopHost, DesktopProject } from "../lib/desktop";
import guardrailManifest from "./generated/guardrail.json";
import MdotCalculator from "./mdot/MdotCalculator";
import CalculatorHome from "./CalculatorHome";
import DesktopUpdates from "./DesktopUpdates";
import { calculatorAt, isCalculatorPath } from "./calculator-catalog";
import { EMPTY_PROJECT_INFO, legacyProjectInfo, PROJECT_FIELDS, type ProjectInfo } from "./workspace-project";
import "./workspace.css";

export type ToolWorkspace = {
  initial?: Section;
  publish(section: Section, dirty: boolean): void;
  restoreInitial(): void;
  save(forceSaveAs?: boolean): Promise<void>;
  open(): void;
  reset(): void;
  sharedSource?: Landxml;
  onBusy(busy: boolean): void;
  showUpdates(): void;
  projectInfo: ProjectInfo;
  updateProjectInfo(fields: Partial<ProjectInfo>): void;
};

const labels: Record<Tool, string> = {
  ss2a: "SS-2A",
  ss3: "SS-3 / SS-4",
  junction: "Junction Boxes",
  excavation: "Structure Excavation",
  superelevation: "Superelevation",
  guardrail: "Guardrail",
  crushed_stone_base: "Crushed Stone Base",
};

const fieldLabels = { name: "Project name", number: "Project Number", county: "County" };

export default function CalculatorWorkspace({ webView, navigate, desktop, branding, intro }:
  { webView?: Tool | null; navigate?(tool: Tool | null, replace?: boolean): void; desktop?: DesktopHost; branding?: DesktopBranding; intro?: ReactNode }) {
  const [active, setActive] = useState<Tool>(webView ?? "superelevation");
  const [desktopView, setDesktopView] = useState<Tool | null>(null);
  const view = desktop ? desktopView : webView ?? null;
  const [mounted, setMounted] = useState<Tool[]>(() => view ? [view] : []);
  const [projectInfo, setProjectInfo] = useState(EMPTY_PROJECT_INFO);
  const metadata = useRef(EMPTY_PROJECT_INFO);
  const baseline = useRef({ sections: {} as Sections, project: EMPTY_PROJECT_INFO });
  const installing = useRef(false);
  const recoveryWrite = useRef<Promise<void> | null>(null);
  const lastRecovery = useRef<string | null | undefined>(undefined);
  const clearRecovery = async () => {
    if (!desktop) return;
    const previous = recoveryWrite.current;
    const removal = (async () => {
      await previous?.catch(() => {});
      await desktop.saveRecovery(null);
      lastRecovery.current = null;
    })();
    recoveryWrite.current = removal;
    try { await removal; } finally {
      if (recoveryWrite.current === removal) recoveryWrite.current = null;
    }
  };
  const recoveredWork = useRef(false);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [conflicts, setConflicts] = useState<ReturnType<typeof legacyProjectInfo> | null>(null);
  const resolveConflict = useRef<((project: ProjectInfo | null) => void) | null>(null);
  const migrationDialog = useRef<HTMLDialogElement>(null);
  const editDialog = useRef<HTMLDialogElement>(null);
  const [initial, setInitial] = useState<Sections>({});
  const [live, setLive] = useState<Sections>({});
  const [generation, setGeneration] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [operation, setOperation] = useState(false);
  const [toolBusy, setToolBusy] = useState<Partial<Record<Tool, boolean>>>({});
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [recovery, setRecovery] = useState<DesktopProject | null>(null);
  const [nativeReady, setNativeReady] = useState(!desktop);

  const openInput = useRef<HTMLInputElement>(null);
  const current = useRef<Sections>({});
  const revision = useRef(0);
  const legacy = useRef(false);
  const inOperation = useRef(false);
  const busy = operation || Object.values(toolBusy).some(Boolean);

  const show = (tool: Tool | null, replace?: boolean) => {
    if (desktop) setDesktopView(tool);
    else navigate?.(tool, replace);
  };

  if (view && view !== active) setActive(view);
  if (view && !mounted.includes(view)) setMounted([...mounted, view]);

  useEffect(() => {
    if (conflicts) migrationDialog.current?.showModal();
    else migrationDialog.current?.close();
  }, [conflicts]);

  const finishMigration = (project: ProjectInfo | null) => {
    resolveConflict.current?.(project);
    resolveConflict.current = null;
    setConflicts(null);
  };

  const updateDirty = useCallback(() => {
    setDirty(recoveredWork.current || JSON.stringify(baseline.current) !==
      JSON.stringify({ sections: current.current, project: metadata.current }));
  }, []);

  const publish = useCallback((tool: Tool, section: Section, changed: boolean) => {
    if (!changed && !current.current[tool]) return;
    if (JSON.stringify(current.current[tool]) === JSON.stringify(section)) return;
    revision.current++;
    current.current = { ...current.current, [tool]: section };
    setLive(current.current);
    updateDirty();
  }, [updateDirty]);

  const begin = () => {
    if (inOperation.current) return false;
    inOperation.current = true;
    setOperation(true);
    setProblem("");
    setMessage("");
    return true;
  };
  const end = () => { inOperation.current = false; setOperation(false); };

  const replace = (sections: Sections, tool: Tool, migrated: boolean, recovered = false, project = EMPTY_PROJECT_INFO, home = false) => {
    current.current = sections;
    metadata.current = project;
    baseline.current = { sections, project };
    recoveredWork.current = recovered;
    setProjectInfo(project);
    revision.current++;
    legacy.current = migrated;
    setLive(sections);
    setInitial(sections);
    setActive(tool);
    setMounted(home ? [] : [tool]);
    show(home ? null : tool, true);
    setToolBusy({});
    setGeneration(value => value + 1);
    setDirty(recovered);
  };

  const open = async (project: DesktopProject, recovered = false) => {
    if (!begin()) return false;
    try {
      const loaded = await readProject(project.content, Object.keys(guardrailManifest.defaults));
      if (dirty && !recovered && !window.confirm("Replace the current unsaved roadway project?")) return false;
      let info = loaded.project;
      if (!info) {
        const candidates = legacyProjectInfo(loaded.sections);
        if (PROJECT_FIELDS.some(field => candidates[field].length > 1)) {
          const resolved = await new Promise<ProjectInfo | null>(resolve => {
            resolveConflict.current = resolve;
            setConflicts(candidates);
          });
          if (!resolved) return false;
          info = resolved;
        } else {
          info = { name: candidates.name[0]?.value ?? "", number: candidates.number[0]?.value ?? "", county: candidates.county[0]?.value ?? "" };
        }
      }
      replace(loaded.sections, loaded.active, !loaded.project, recovered, info);
      setMessage(loaded.legacy ? "Opened a legacy project. Save a new workspace copy to migrate it." :
        recovered ? "Recovered the roadway project." : `Opened ${project.name}.`);
      return true;
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The project could not be opened.");
      return false;
    } finally { end(); }
  };

  const requestOpen = () => {
    if (recovery || busy) return;
    if (desktop) void desktop.openProjectDialog().catch(error => setProblem(String(error)));
    else openInput.current?.click();
  };

  const save = async (forceSaveAs = false) => {
    if (recovery || !begin()) return false;
    try {
      const savedRevision = revision.current;
      const saved = { sections: current.current, project: metadata.current };
      const data = writeProject(saved.sections, view ?? active, saved.project);
      const filename = `roadway-project.${desktop ? branding?.projectExtension ?? "vericivil" : "json"}`;
      if (desktop) {
        const outcome = await desktop.saveFile(filename, new TextEncoder().encode(data), forceSaveAs || legacy.current);
        if (outcome === "cancelled") return false;
      } else {
        const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      legacy.current = false;
      baseline.current = saved;
      recoveredWork.current = false;
      updateDirty();
      if (revision.current === savedRevision) await clearRecovery();
      setMessage(desktop ? "Project saved." : "Project download started.");
      return revision.current === savedRevision;
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The project could not be saved.");
      return false;
    } finally { end(); }
  };

  const reset = async () => {
    if (recovery || busy || inOperation.current || (dirty && !window.confirm("Discard this unsaved roadway project?")) || !begin()) return;
    try {
      await recoveryWrite.current?.catch(() => {});
      await desktop?.newProject();
      lastRecovery.current = null;
      replace({}, "superelevation", false, false, EMPTY_PROJECT_INFO, true);
      setMessage("Started a new project.");
      setProblem("");
    } catch (error) { setProblem(String(error)); } finally { end(); }
  };

  useEffect(() => {
    if (!desktop) return;
    let closed = false;
    desktop.ready().then(project => {
      if (!closed) { setRecovery(project); setNativeReady(true); }
    }).catch(() => { if (!closed) setProblem("Could not read desktop recovery."); });
    return () => { closed = true; };
  }, [desktop]);

  useEffect(() => desktop?.onProject(project => {
    void open(project).then(accepted => project.token ? desktop.projectOpened(project.token, accepted) : undefined);
  }));
  useEffect(() => desktop?.onMenu(action => {
    if (action === "new") void reset();
    if (action === "open") requestOpen();
    if (action === "save" || action === "save-as") void save(action === "save-as");
    if (action === "updates") setUpdatesOpen(true);
  }));
  useEffect(() => { void desktop?.workspaceState(dirty, busy).catch(() => {}); },
    [desktop, dirty, busy, nativeReady, recovery]);

  const recoveryState = useRef({ active, dirty, recovery, nativeReady });
  useEffect(() => { recoveryState.current = { active, dirty, recovery, nativeReady }; });
  useEffect(() => {
    if (!desktop) return;

    const timer = setInterval(() => {
      const state = recoveryState.current;
      if (!state.nativeReady || state.recovery || recoveryWrite.current || installing.current || inOperation.current) return;
      try {
        const content = state.dirty ? writeProject(current.current, state.active, metadata.current) : null;
        if (lastRecovery.current === content) return;
        const write = desktop.saveRecovery(content);
        recoveryWrite.current = write;
        void write.then(() => { lastRecovery.current = content; })
          .catch(() => setProblem("Local recovery could not be saved."))
          .finally(() => { if (recoveryWrite.current === write) recoveryWrite.current = null; });
      } catch (error) { setProblem(String(error)); }
    }, 2000);
    return () => clearInterval(timer);
  }, [desktop]);

  useEffect(() => {
    const unload = (event: BeforeUnloadEvent) => { if (!dirty || installing.current) return; event.preventDefault(); event.returnValue = ""; };
    const link = (event: MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[href]");
      if (desktop || !anchor || anchor.target === "_blank" || anchor.hasAttribute("download") ||
          event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const target = new URL(anchor.href, location.href);
      if (target.origin === location.origin && isCalculatorPath(target.pathname) && !target.search && !target.hash) {
        event.preventDefault();
        event.stopPropagation();
        navigate?.(calculatorAt(target.pathname));
        return;
      }
      if (dirty && !window.confirm("Leave this unsaved roadway project?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const navigation = (window as Window & { navigation?: { currentEntry?: { index: number } } }).navigation;
    let previous = navigation?.currentEntry?.index;
    let previousPath = location.pathname;
    let restoring = false;
    const historyChange = (event: PopStateEvent) => {
      const index = navigation?.currentEntry?.index;
      if (restoring) { restoring = false; event.stopImmediatePropagation(); return; }
      if (previous === undefined || index === undefined || previous === index) return;
      if (!dirty || (!desktop && previousPath !== location.pathname && isCalculatorPath(location.pathname)) ||
          window.confirm("Leave this unsaved roadway project?")) {
        previous = index;
        previousPath = location.pathname;
        return;
      }
      event.stopImmediatePropagation();
      restoring = true;
      history.go(previous - index);
    };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("popstate", historyChange, true);
    document.addEventListener("click", link, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("popstate", historyChange, true);
      document.removeEventListener("click", link, true);
    };
  }, [desktop, dirty, navigate, view]);

  const resolveRecovery = async (restore: boolean) => {
    if (!desktop || !recovery) return;
    try {
      if (restore && !await open(recovery, true)) return;
      await desktop.resolveRecovery(restore);
      setRecovery(null);
    } catch { setProblem("Recovery could not finish."); }
  };

  const sharedSource = live.superelevation?.landxml_source;
  const updateProjectInfo = (fields: Partial<ProjectInfo>) => {
    const info = { ...metadata.current, ...fields };
    if (JSON.stringify(info) === JSON.stringify(metadata.current)) return;
    revision.current++;
    metadata.current = info;
    setProjectInfo(info);
    updateDirty();
  };
  const props = (tool: Tool): ToolWorkspace => ({
    initial: initial[tool],
    publish: (section, changed) => publish(tool, section, changed),
    restoreInitial: () => {
      const original = initial[tool];
      if (current.current[tool] === original) return;
      const sections = { ...current.current };
      if (original) sections[tool] = original;
      else delete sections[tool];
      current.current = sections;
      revision.current++;
      setLive(sections);
      updateDirty();
    },
    save: async forceSaveAs => { await save(forceSaveAs); },
    open: requestOpen,
    reset: () => void reset(),
    onBusy: busy => setToolBusy(previous => previous[tool] === busy ? previous : { ...previous, [tool]: busy }),
    sharedSource: object(sharedSource) ? sharedSource as Landxml : undefined,
    showUpdates: () => setUpdatesOpen(true),
    projectInfo,
    updateProjectInfo,
  });

  return <>
    <div className="roadway-workspace-toolbar">
      {view && <button type="button" onClick={() => show(null)}>Home</button>}
      <span className="project-header">{[projectInfo.name || "Untitled Project", projectInfo.number, projectInfo.county].filter(Boolean).join(" · ")}</span>
      <div aria-label="Roadway project">
        <button type="button" onClick={() => { editDialog.current?.querySelector("form")?.reset(); editDialog.current?.showModal(); }} disabled={busy || !!recovery}>Edit project information</button>
        <button type="button" onClick={() => void reset()} disabled={busy || !!recovery}>New project</button>
        <button type="button" onClick={requestOpen} disabled={busy || !!recovery}>Open roadway project…</button>
        {!desktop && <input type="file" ref={openInput} accept=".json,.vericivil,application/json" hidden
          aria-label="Open roadway project file" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            if (file.size > MAX_WORKSPACE_BYTES) { setProblem("Project exceeds 64 MiB."); return; }
            void file.text().then(content => open({ name: file.name, content }))
              .catch(() => setProblem("The project file could not be read."));
          }} />}
        <button type="button" onClick={() => void save()} disabled={busy || !!recovery}>Save roadway project…</button>
        {dirty && <span>Unsaved changes</span>}
      </div>
      {message && <p role="status">{message}</p>}
      {problem && <p role="alert">{problem}</p>}
      {recovery && <div className="desktop-recovery">
        <span>Unsaved work is available.</span>
        <button type="button" disabled={busy} onClick={() => void resolveRecovery(true)}>Restore work</button>
        <button type="button" disabled={busy} onClick={() => void resolveRecovery(false)}>Discard snapshot</button>
      </div>}
    </div>
    <dialog ref={editDialog} aria-label="Project information">
      <form className="project-info-form" key={JSON.stringify(projectInfo)} onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const info = Object.fromEntries(PROJECT_FIELDS.map(field => [field, String(data.get(field) ?? "")])) as ProjectInfo;
        updateProjectInfo(info);
        editDialog.current?.close();
      }}>
        {PROJECT_FIELDS.map(field => <label key={field}>{fieldLabels[field]}<input name={field} defaultValue={projectInfo[field]} /></label>)}
        <button type="submit">Apply</button>
        <button type="button" onClick={() => editDialog.current?.close()}>Cancel</button>
      </form>
    </dialog>
    <dialog ref={migrationDialog} aria-label="Resolve project information" onCancel={() => finishMigration(null)}>
      {conflicts && <form className="project-info-form" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        finishMigration(Object.fromEntries(PROJECT_FIELDS.map(field => [field, String(data.get(field) ?? "")])) as ProjectInfo);
      }}>
        <h2>Resolve project information</h2>
        {PROJECT_FIELDS.map(field => <label key={field}>{fieldLabels[field]}
          <select name={field}>
            {conflicts[field].length ? conflicts[field].map(({ tool, value }) =>
              <option key={tool} value={value}>{value} · {labels[tool]}</option>) : <option value="">Unspecified</option>}
          </select>
        </label>)}
        <button type="submit">Open project</button>
        <button type="button" onClick={() => finishMigration(null)}>Cancel</button>
      </form>}
    </dialog>
    {desktop && <DesktopUpdates host={desktop} open={updatesOpen} onClose={() => setUpdatesOpen(false)}
      dirty={dirty} blocked={recovery ? "Restore or discard your recovery snapshot first." : busy ? "Wait for the current operation to finish." : ""}
      neutral={!branding?.showFooter} onInstallStopped={() => {
        installing.current = false;
        void desktop.workspaceState(dirty, busy);
        lastRecovery.current = undefined;
      }} beforeInstall={async choice => {
        if (recovery || busy) return false;
        if (choice === "save" && !await save()) return false;
        installing.current = true;
        if (choice === "discard" || choice === "save") {
          await clearRecovery();
          await desktop.workspaceState(false, false);
        }
        return true;
      }} />}
    {!view && <CalculatorHome web={!desktop} select={tool => show(tool)} disabled={!!recovery}
      desktopTitle={desktop ? branding?.headerTitle : undefined} />}
    {mounted.map(tool => <div key={`${generation}-${tool}`} hidden={view !== tool} className="roadway-calculator">
      {(tool === "ss2a" || tool === "ss3" || tool === "junction" || tool === "excavation") &&
        <MdotCalculator tool={tool} desktop={desktop} workspace={props(tool)} />}
      {tool === "superelevation" && <CalculatorApp desktop={desktop} desktopBranding={branding}
        intro={intro} workspace={props(tool)} />}
      {tool === "guardrail" && <GuardrailCalculator desktop={desktop} workspace={props(tool)} />}
      {tool === "crushed_stone_base" && <CrushedStoneBaseCalculator desktop={!!desktop} workspace={props(tool)} />}
    </div>)}
  </>;
}
