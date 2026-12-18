import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

export default async function checkCalculatorEditing(execute) {
  const js = source => execute(source).catch(error => { throw new Error(source, { cause: error }); });
  const active = ".roadway-calculator:not([hidden])";
  const wait = async expression => {
    for (let attempt = 0; attempt < 600; attempt++) {
      if (await js(`Boolean(${expression})`)) return;
      await delay(50);
    }
    assert.fail(`${expression}\n${await js("document.body.innerText")}`);
  };
  const button = (title, scope = "") => `[...document.querySelectorAll(${JSON.stringify(scope + " button")})].find(b => (b.querySelector("strong")?.textContent || b.textContent).trim() === ${JSON.stringify(title)})`;
  const open = async title => {
    if (await js("!document.querySelector('.calculator-home')")) {
      await js(`${button("Home")}.click()`);
    }
    await wait("document.querySelector('.calculator-home')");
    await js(`[...document.querySelectorAll(".calculator-home :is(button,a)")].find(el => el.querySelector("strong")?.textContent === ${JSON.stringify(title)}).click()`);
    await wait(`document.querySelector("${active}")`);
  };
  const change = async (selector, value) => {
    await wait(`document.querySelector(${JSON.stringify(selector)})`);
    await js(`(() => {
      const field = document.querySelector(${JSON.stringify(selector)});
      const prototype = field.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    })()`);
  };
  const field = title => `${active} label:has(> span[data-test-field="${title}"]) input`;
  const identifyFields = () => js(`document.querySelectorAll("${active} label > span").forEach(label => {
    label.dataset.testField = label.firstChild?.textContent.trim();
  })`);
  await wait(`Object.keys(${button("Edit project information")} ?? {}).some(key => key.startsWith("__reactProps$"))`);
  await js(`(() => {
    window.calculations = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function(message) {
      if (message.operation !== "calculate") return post.call(this, message);
      const tracked = { tool: message.calculator || "superelevation", done: false };
      window.calculations.push(tracked);
      const receive = ({ data }) => {
        if (data.id !== message.id) return;
        tracked.done = true;
        this.removeEventListener("message", receive);
      };
      this.addEventListener("message", receive);
      if (window.holdNextCalculation) {
        window.holdNextCalculation = false;
        window.releaseCalculation = () => { post.call(this, message); return undefined; };
        return;
      }
      post.call(this, message);
    };
  })()`);
  const count = tool => js(`calculations.filter(item => item.tool === ${JSON.stringify(tool)}).length`);
  const track = async selector => {
    await wait(`document.querySelector(${JSON.stringify(selector)})`);
    return js(`(() => {
      window.resultNode = document.querySelector(${JSON.stringify(selector)});
      window.resultSelector = ${JSON.stringify(selector)};
      return resultNode.getBoundingClientRect().height;
    })()`);
  };
  const stable = async (height, tool) => {
    assert.equal(await js("resultNode === document.querySelector(resultSelector)"), true, tool + " result node");
    assert.equal(await js("resultNode.getBoundingClientRect().height"), height, tool + " result height");
  };
  const state = text => `[...document.querySelectorAll("${active} [role=status]")].some(node => node.textContent.includes(${JSON.stringify(text)}))`;
  const projectName = async title => {
    await js(`${button("Edit project information")}.click()`);
    await js(`(() => {
      const name = document.querySelector('.project-info-form [name=name]');
      name.value = ${JSON.stringify(title)};
      name.form.requestSubmit();
    })()`);
  };
  async function verifyAsync(tool, table, edits, invalid, valid, exportLabel) {
    await wait(state("are current"));
    const height = await track(table);
    const exportButton = button(exportLabel, active);
    const before = await count(tool);
    await edits();
    await delay(500);
    assert.equal(await count(tool), before, tool + " metadata recalculated");
    assert.equal(await js(`${exportButton}.disabled`), false);
    await stable(height, tool);
    const original = await js("resultNode.textContent");

    await js("void (window.holdNextCalculation = true)");
    await invalid();
    await wait("window.releaseCalculation");
    assert.equal(await js(state("Showing previous")), true, tool + " stale status");
    assert.equal(await js(`${exportButton}.disabled`), true);
    await stable(height, tool);
    await valid();
    await wait(state("are current"));
    const latest = await js("resultNode.textContent");
    assert.notEqual(latest, original, tool + " updated output");
    await js("window.releaseCalculation(); window.releaseCalculation = undefined;");
    await wait("calculations.every(item => item.done)");
    assert.equal(await js("resultNode.textContent"), latest, tool + " late invalid response");
    assert.equal(await js(`${exportButton}.disabled`), false);

    await invalid();
    await wait(`document.querySelector("${active} .calculator-review [role=alert]")`);
    assert.equal(await js(`${exportButton}.disabled`), true);
    await stable(height, tool);
    await valid();
    await wait(state("are current"));
    await stable(height, tool);
  }

  await open("Guardrail");
  await verifyAsync("guardrail", `${active} .guardrail-results`, async () => {
    await projectName("Guardrail editor test");
    await change(`${active} [name=prepared_by]`, "Engineer");
    await change(`${active} [name=pdf_style]`, "2");
  }, () => change(`${active} [name=L2]`, ""), () => change(`${active} [name=L2]`, "11"),
  await js(`Boolean(${button("Save calculation PDF…", active)})`) ? "Save calculation PDF…" : "Download calculation PDF");

  for (const [tool, title, input, bad, good] of [
    ["ss2a", "SS-2A", "Height (ft)", "", "8"],
    ["ss3", "SS-3 / SS-4", "Height (ft)", "", "8"],
    ["junction", "Junction Boxes", "Height (ft)", "bad", "10"],
    ["excavation", "Structure Excavation", "Average depth (ft)", "", "5"],
  ]) {
    await open(title);
    if (tool === "excavation") {
      await wait(`${button("Add pipe", active)}`);
      await js(`${button("Add pipe", active)}.click()`);
    }
    await wait(`document.querySelector("${active} .mdot-runtime.ready, ${active} .mdot .calculator-runtime.ready")`);
    await identifyFields();
    if (tool === "excavation") {
      await change(field("Length (ft)"), "100");
      await change(field("Average depth (ft)"), "4");
    }
    await verifyAsync(tool, `${active} .mdot-scroll > table`, async () => {
      await projectName(title + " editor test");
      await change(field("Station"), "100+25");
      await change(field("Date"), "2026-11-17");
      if (tool === "excavation") await change(field("Pipe ID"), "P-20");
    }, () => change(field(input), bad), () => change(field(input), good), "Print / Save PDF");
    if (tool === "excavation") {
      await change(field("Pipe ID"), "");
      await wait(`document.querySelector("${active} .calculator-review [role=alert]")?.textContent.includes("Enter a pipe ID")`);
    }
  }

  await open("Crushed Stone Base");
  for (const [i, value] of ["120", "24", "4", "4", "4", "6"].entries()) {
    await change(`${active} .stone-segment .calculator-field:nth-of-type(${i + 2}) input`, value);
  }
  await wait(state("Quantities are current"));
  const stoneHeight = await track(`${active} .stone-quantities`);
  const stoneRequests = await count("crushed_stone_base");
  await change(`${active} .stone-segment-name input`, "Segment A");
  await wait(`document.querySelector("${active} .stone-breakdown strong")?.textContent === "Segment A"`);
  await delay(500);
  assert.equal(await count("crushed_stone_base"), stoneRequests);
  await change(`${active} .stone-segment .calculator-field:nth-of-type(2) input`, "150");
  await stable(stoneHeight, "Crushed Stone Base");
  await wait(state("Quantities are current"));

  await open("Superelevation");
  const sample = `[...document.querySelectorAll("${active} button")].find(b => b.textContent.startsWith("Load synthetic sample") && !b.disabled)`;
  await wait(sample);
  await js(`${sample}.click()`);
  const superHeight = await track(`${active} .lane-tables table`);
  const superRequests = await count("superelevation");
  await projectName("Superelevation editor test");
  await delay(500);
  assert.equal(await count("superelevation"), superRequests);
  await stable(superHeight, "Superelevation");
  console.log("Calculator editing passed for all seven tools.");
};
