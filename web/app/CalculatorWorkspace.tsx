"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import CalculatorApp from "./CalculatorApp";
import GuardrailCalculator from "./GuardrailCalculator";
import CrushedStoneBaseCalculator from "./CrushedStoneBaseCalculator";
import { MAX_WORKSPACE_BYTES, object, readProject, TOOLS, writeProject, type Landxml, type Section, type Sections, type Tool } from "./workspace-project";
import type { DesktopBranding, DesktopHost, DesktopProject } from "../lib/desktop";
import guardrailManifest from "./generated/guardrail.json";
import MdotCalculator from "./mdot/MdotCalculator";
import "./workspace.css";

export type ToolWorkspace = {
  initial?: Section;
  publish(section: Section, dirty: boolean): void;
  save(forceSaveAs?: boolean): Promise<void>;
  open(): void;
  reset(): void;
  sharedSource?: Landxml;
  onBusy(busy: boolean): void;
  updateRequest: number;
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

export default function CalculatorWorkspace({ initialTool = "superelevation", desktop, branding, intro }:
  { initialTool?: Tool; desktop?: DesktopHost; branding?: DesktopBranding; intro?: ReactNode }) {
  const [active, setActive] = useState<Tool>(initialTool);
  const [mounted, setMounted] = useState<Tool[]>([initialTool]);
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
  const [updateRequest, setUpdateRequest] = useState(0);
  const openInput = useRef<HTMLInputElement>(null);
  const current = useRef<Sections>({});
  const revision = useRef(0);
  const legacy = useRef(false);
  const inOperation = useRef(false);
  const busy = operation || Object.values(toolBusy).some(Boolean);

  const switchTool = useCallback((tool: Tool) => {
    setActive(tool);
    setMounted(previous => previous.includes(tool) ? previous : [...previous, tool]);
  }, []);

  const publish = useCallback((tool: Tool, section: Section, changed: boolean) => {
    if (!changed && !current.current[tool]) return;
    if (JSON.stringify(current.current[tool]) === JSON.stringify(section)) return;
    revision.current++;
    current.current = { ...current.current, [tool]: section };
    setLive(current.current);
    if (changed) setDirty(true);
  }, []);

  const begin = () => {
    if (inOperation.current) return false;
    inOperation.current = true;
    setOperation(true);
    setProblem("");
    setMessage("");
    return true;
  };
  const end = () => { inOperation.current = false; setOperation(false); };

  const replace = (sections: Sections, tool: Tool, migrated: boolean, recovered = false) => {
    current.current = sections;
    revision.current++;
    legacy.current = migrated;
    setLive(sections);
    setInitial(sections);
    setActive(tool);
    setMounted([tool]);
    setToolBusy({});
    setGeneration(value => value + 1);
    setDirty(recovered);
  };

  const open = async (project: DesktopProject, recovered = false) => {
    if (!begin()) return false;
    try {
      const loaded = await readProject(project.content, Object.keys(guardrailManifest.defaults));
      if (dirty && !recovered && !window.confirm("Replace the current unsaved roadway project?")) return false;
      replace(loaded.sections, loaded.active, loaded.legacy, recovered);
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
    if (recovery || !begin()) return;
    try {
      const savedRevision = revision.current;
      const data = writeProject(current.current, active);
      const filename = `roadway-project.${desktop ? branding?.projectExtension ?? "vericivil" : "json"}`;
      if (desktop) {
        const outcome = await desktop.saveFile(filename, new TextEncoder().encode(data), forceSaveAs || legacy.current);
        if (outcome === "cancelled") return;
      } else {
        const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      legacy.current = false;
      if (revision.current === savedRevision) setDirty(false);
      setMessage(desktop ? "Project saved." : "Project download started.");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The project could not be saved.");
    } finally { end(); }
  };

  const reset = async () => {
    if (recovery || busy || (dirty && !window.confirm("Discard this unsaved roadway project?"))) return;
    try {
      await desktop?.newProject();
      replace({}, active, false);
      setMessage("Started a new project.");
      setProblem("");
    } catch (error) { setProblem(String(error)); }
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
    if (action === "updates") { switchTool("superelevation"); setUpdateRequest(value => value + 1); }
  }));
  useEffect(() => { void desktop?.workspaceState(dirty, busy || !nativeReady || !!recovery).catch(() => {}); },
    [desktop, dirty, busy, nativeReady, recovery]);

  const recoveryState = useRef({ active, dirty, recovery, nativeReady });
  useEffect(() => { recoveryState.current = { active, dirty, recovery, nativeReady }; });
  useEffect(() => {
    if (!desktop) return;
    let last: string | null | undefined;
    let saving = false;
    const timer = setInterval(() => {
      const state = recoveryState.current;
      if (!state.nativeReady || state.recovery || saving) return;
      try {
        const content = state.dirty ? writeProject(current.current, state.active) : null;
        if (last === content) return;
        saving = true;
        desktop.saveRecovery(content).then(() => { last = content; })
          .catch(() => setProblem("Local recovery could not be saved."))
          .finally(() => { saving = false; });
      } catch (error) { setProblem(String(error)); }
    }, 2000);
    return () => clearInterval(timer);
  }, [desktop]);

  useEffect(() => {
    if (desktop || !dirty) return;
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    const link = (event: MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[href]");
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download") ||
          event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (!window.confirm("Leave this unsaved roadway project?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const navigation = (window as Window & { navigation?: { currentEntry?: { index: number } } }).navigation;
    let previous = navigation?.currentEntry?.index;
    let restoring = false;
    const historyChange = (event: PopStateEvent) => {
      const index = navigation?.currentEntry?.index;
      if (restoring) { restoring = false; event.stopImmediatePropagation(); return; }
      if (previous === undefined || index === undefined || previous === index) return;
      if (window.confirm("Leave this unsaved roadway project?")) { previous = index; return; }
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
  }, [desktop, dirty]);

  const resolveRecovery = async (restore: boolean) => {
    if (!desktop || !recovery) return;
    try {
      if (restore && !await open(recovery, true)) return;
      await desktop.resolveRecovery(restore);
      setRecovery(null);
    } catch { setProblem("Recovery could not finish."); }
  };

  const sharedSource = live.superelevation?.landxml_source;
  const props = (tool: Tool): ToolWorkspace => ({
    initial: initial[tool],
    publish: (section, changed) => publish(tool, section, changed),
    save,
    open: requestOpen,
    reset: () => void reset(),
    onBusy: busy => setToolBusy(previous => previous[tool] === busy ? previous : { ...previous, [tool]: busy }),
    sharedSource: object(sharedSource) ? sharedSource as Landxml : undefined,
    updateRequest,
  });

  return <>
    <div className="roadway-workspace-toolbar">
      <nav aria-label="Project calculators">
        {TOOLS.map(tool => <button key={tool} type="button" disabled={busy} aria-current={active === tool ? "page" : undefined}
          onClick={() => switchTool(tool)}>{labels[tool]}</button>)}
      </nav>
      <div aria-label="Roadway project">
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
    {mounted.map(tool => <div key={`${generation}-${tool}`} hidden={active !== tool} className="roadway-calculator">
      {(tool === "ss2a" || tool === "ss3" || tool === "junction" || tool === "excavation") &&
        <MdotCalculator tool={tool} desktop={desktop} workspace={props(tool)} />}
      {tool === "superelevation" && <CalculatorApp desktop={desktop} desktopBranding={branding}
        intro={intro} workspace={props(tool)} />}
      {tool === "guardrail" && <GuardrailCalculator desktop={desktop} workspace={props(tool)} />}
      {tool === "crushed_stone_base" && <CrushedStoneBaseCalculator desktop={!!desktop} workspace={props(tool)} />}
    </div>)}
  </>;
}
