import CalculatorWorkspace from "../../CalculatorWorkspace";
import SiteHeader from "../../SiteHeader";

export const metadata = {
  alternates: { canonical: "https://vericivil.com/calculators/ss-3" },
  title: "Storm Sewer Inlets · SS-3 / SS-4",
  description: "Check inlet heights and schedule concrete, steel, grates and frames.",
};

export default function Page() {
  return <><SiteHeader compact /><CalculatorWorkspace initialTool="ss3" /></>;
}
