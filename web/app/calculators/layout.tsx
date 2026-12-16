import type { ReactNode } from "react";
import CalculatorWebWorkspace from "../CalculatorWebWorkspace";
import SuperelevationIntro from "../SuperelevationIntro";

export default function Layout({ children }: { children: ReactNode }) {
  return <><CalculatorWebWorkspace intro={<SuperelevationIntro />} />{children}</>;
}
