import { createRoot } from "react-dom/client";
import type { DesktopBranding } from "../lib/desktop";
import CalculatorWorkspace from "../app/CalculatorWorkspace";
import "../app/globals.css";
import "./desktop.css";

declare const __DESKTOP_BRANDING__: DesktopBranding;

createRoot(document.getElementById("root")!).render(<CalculatorWorkspace desktop={window.vericivilDesktop} branding={__DESKTOP_BRANDING__} />);
