import type { Tool } from "./workspace-project";
import calculators from "./generated/calculators.json";

export const CALCULATOR_HOME = "/calculators";
const order: Tool[] = ["superelevation", "guardrail", "crushed_stone_base", "ss2a", "ss3", "junction", "excavation"];
export const calculatorCatalog = calculators
  .map(item => ({ ...item, id: item.id as Tool }))
  .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
export function calculatorPath(tool: Tool | null) {
  return calculatorCatalog.find(item => item.id === tool)?.route ?? CALCULATOR_HOME;
}
export function calculatorAt(pathname: string) {
  return calculatorCatalog.find(item => item.route === pathname.replace(/\/$/, ""))?.id ?? null;
}
export function isCalculatorPath(pathname: string) {
  return pathname.replace(/\/$/, "") === CALCULATOR_HOME || calculatorAt(pathname) !== null;
}
