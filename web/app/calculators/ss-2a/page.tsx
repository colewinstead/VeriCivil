import CalculatorWorkspace from "../../CalculatorWorkspace";
import SiteHeader from "../../SiteHeader";

export const metadata = {
  alternates: { canonical: "https://vericivil.com/calculators/ss-2a" },
  title: "Storm Sewer Inlets · SS-2A",
  description: "Calculate concrete and steel with pipe deductions and concrete pavement adjustments.",
};

export default function Page() {
  return <><SiteHeader compact /><CalculatorWorkspace initialTool="ss2a" /></>;
}
