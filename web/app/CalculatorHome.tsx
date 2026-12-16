import { calculatorCatalog } from "./calculator-catalog";
import type { Tool } from "./workspace-project";

export default function CalculatorHome({ select, desktopTitle, disabled, web }: {
  select(tool: Tool): void;
  desktopTitle?: string;
  disabled: boolean;
  web: boolean;
}) {
  const render = (quantity: boolean) => calculatorCatalog
    .filter(item => (item.id !== "superelevation" && item.id !== "guardrail") === quantity)
    .map(item => {
      const summary = <><strong>{item.short_title}</strong><span>{item.description}</span></>;
      return <li key={item.id}>
        {web ? <a href={item.route} onClick={event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          select(item.id);
        }}>{summary}</a> :
          <button type="button" disabled={disabled} onClick={() => select(item.id)}>{summary}</button>}
      </li>;
    });
  return <main className="calculator-home">
    {desktopTitle && <p>{desktopTitle}</p>}
    <h1>Calculators</h1>
    <ul aria-label="Roadway design">{render(false)}</ul>
    <h2>Quantities</h2>
    <ul aria-label="Quantities">{render(true)}</ul>
  </main>;
}
