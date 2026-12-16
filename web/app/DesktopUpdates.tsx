"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { DesktopHost, DesktopUpdate } from "../lib/desktop";

function releaseNotesText(notes: string) {
  // Template contents stay inert; only text reaches React, never remote HTML.
  const template = document.createElement("template");
  template.innerHTML = notes;
  template.content.querySelectorAll("script, style, template, noscript, iframe, object").forEach(element => element.remove());
  const changes = Array.from(template.content.querySelectorAll("h1, h2, h3, h4, h5, h6")).find(element => /^what['’]s changed$/i.test(element.textContent?.trim() || ""));
  if (changes) {
    const range = document.createRange();
    range.selectNodeContents(template.content);
    range.setStartBefore(changes);
    template.content.replaceChildren(range.cloneContents());
    template.content.querySelectorAll("p").forEach(element => {
      if (/^Full Changelog\s*:/i.test(element.textContent?.trim() || "")) element.remove();
    });
  }
  template.content.querySelectorAll("br").forEach(element => element.replaceWith("\n"));
  template.content.querySelectorAll("p, div, h1, h2, h3, h4, h5, h6, li, blockquote, pre, tr").forEach(element => {
    if (element.tagName === "LI") element.prepend("• ");
    element.append("\n");
  });
  return (template.content.textContent || "").replace(/[ \t]*\n\s*/g, "\n").trim();
}

export default function DesktopUpdates({ host, open, onClose, dirty = false, blocked = "", neutral = false, beforeInstall, onInstallStopped }: {
  host: DesktopHost; open: boolean; onClose(): void;
  dirty?: boolean; blocked?: string; neutral?: boolean;
  beforeInstall?(choice: "save" | "discard" | "clean"): Promise<boolean>;
  onInstallStopped?(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<DesktopUpdate>({ status: "idle", version: "" });
  const [error, setError] = useState("");
  const [acting, setActing] = useState(false);
  const notes = useMemo(() => state.notes ? releaseNotesText(state.notes) : "", [state.notes]);
  useEffect(() => {
    const stop = host.onUpdate(setState);
    host.updateState().then(setState).catch(() => setError("Could not read update status. Try again from Help."));
    return stop;
  }, [host]);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);
  const action = async (value: "check" | "download" | "install") => {
    setError("");
    try { setState(await host.updateAction(value)); }
    catch { setError("The update service could not respond. Your current app is unchanged."); }
  };
  const install = async (choice: "clean" | "save" | "discard") => {
    setError("");
    setActing(true);
    try {
      if (beforeInstall && !await beforeInstall(choice)) return;
      const next = await host.updateAction("install");
      setState(next);
      if (next.status !== "installing") onInstallStopped?.();
    } catch {
      onInstallStopped?.();
      setError("The update could not finish. Your project is still open.");
    } finally { setActing(false); }
  };
  const descriptions: Record<string, string> = {
    idle: "Check for a newer version.", checking: "Checking for updates…", current: "You have the latest version.",
    available: `Version ${state.nextVersion} is available.`, downloading: "Downloading update…", downloaded: `Version ${state.nextVersion} is ready to install.`, installing: "Restarting to install…",
  };
  return <dialog className="desktop-update-dialog" ref={dialog} aria-labelledby="desktop-update-title" onCancel={event => { if (acting) event.preventDefault(); else onClose(); }}>
    <h2 id="desktop-update-title">Software updates</h2>
    <p>Installed version {state.version || "…"}</p>
    <p role="status">{state.message || descriptions[state.status]}</p>
    {state.status === "downloading" && <><progress value={state.percent || 0} max="100" aria-label="Update download" /><p>{Math.round(state.percent || 0)}%</p></>}
    {notes && !neutral && <details><summary>Release notes</summary><p className="update-notes">{notes}</p></details>}
    {error && <p role="alert">{error}</p>}
    <div className="desktop-update-actions">
      {["idle", "current", "error"].includes(state.status) && <button onClick={() => void action("check")}>Check for updates</button>}
      {state.status === "available" && <button onClick={() => void action("download")}>Download update</button>}
      {state.status === "downloaded" && <>
        {blocked && <p role="status">{blocked}</p>}
        {dirty && !blocked ? <>
          <button disabled={acting} onClick={() => void install("save")}>Save and Update</button>
          <button disabled={acting} onClick={() => {
            if (window.confirm("Discard unsaved project changes and restart to install the update?")) void install("discard");
          }}>Discard and Update</button>
        </> : <button disabled={acting || !!blocked} onClick={() => void install("clean")}>Restart and install</button>}
      </>}
      {["disabled", "manual"].includes(state.status) && <><button onClick={() => void action("check")}>Check for updates</button>{!neutral && <button onClick={() => void host.openDownloads().catch(() => setError("Could not open the download page."))}>Get latest download</button>}</>}
      <button autoFocus disabled={acting} onClick={onClose}>{state.status === "downloaded" ? "Update Later" : "Close"}</button>
    </div>
  </dialog>;
}
