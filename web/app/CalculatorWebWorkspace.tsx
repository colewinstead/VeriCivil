"use client";

import { useCallback, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import CalculatorWorkspace from "./CalculatorWorkspace";
import { calculatorAt, calculatorPath } from "./calculator-catalog";
import SiteHeader from "./SiteHeader";
import SiteFooter from "./SiteFooter";

export default function CalculatorWebWorkspace({ intro }: { intro: ReactNode }) {
  const router = useRouter();
  const view = calculatorAt(usePathname());
  const navigate = useCallback((tool: Parameters<typeof calculatorPath>[0], replace?: boolean) => {
    if (tool === view) return;
    if (replace) router.replace(calculatorPath(tool));
    else router.push(calculatorPath(tool));
  }, [router, view]);
  return <>
    {view !== "superelevation" && <SiteHeader compact />}
    <CalculatorWorkspace intro={intro} webView={view} navigate={navigate} />
    {view === "guardrail" && <SiteFooter />}
  </>;
}
