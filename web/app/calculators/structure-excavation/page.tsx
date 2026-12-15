import CalculatorWorkspace from "../../CalculatorWorkspace";
import SiteHeader from "../../SiteHeader";

export const metadata = {
  alternates: { canonical: "https://vericivil.com/calculators/structure-excavation" },
  title: "Structure Excavation",
  description: "Estimate trench and flared-end quantities and export an Excel schedule.",
};

export default function Page() {
  return <><SiteHeader compact /><CalculatorWorkspace initialTool="excavation" /></>;
}
