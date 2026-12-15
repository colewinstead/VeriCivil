import CalculatorWorkspace from "../../CalculatorWorkspace";
import SiteHeader from "../../SiteHeader";

export const metadata = {
  alternates: { canonical: "https://vericivil.com/calculators/junction-boxes" },
  title: "Junction Boxes · JB-1 / JB-2",
  description: "Review concrete, reinforcing steel and bar schedules for mixed box types.",
};

export default function Page() {
  return <><SiteHeader compact /><CalculatorWorkspace initialTool="junction" /></>;
}
