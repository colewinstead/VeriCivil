const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdtemp, readFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, dialog } = require('electron');
const { getEdition } = require('../edition.cjs');

const edition = getEdition();
process.env.VERICIVIL_TEST_HIDDEN = '1';

async function run() {
  const profile = await mkdtemp(path.join(tmpdir(), 'roadway-workspace-smoke-'));
  app.setPath('userData', profile);
  const { start } = require(path.join('..', edition.appDirectory, 'main.cjs'));
  const window = await start();
  const js = source => window.webContents.executeJavaScript(source);
  const wait = async source => {
    for (let attempt = 0; attempt < 300; attempt++) {
      if (await js(`Boolean(${source})`)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail(`${source}\n${await js("document.body.innerText")}`);
  };
  const click = title => js(`[...document.querySelectorAll('button')].find(button =>
    (button.querySelector('strong')?.textContent || button.textContent).trim() === ${JSON.stringify(title)}).click()`);

  assert.equal(window.isVisible(), false);
  await wait("document.querySelector('.calculator-home')");
  assert.equal(await js("document.querySelectorAll('.calculator-home button').length"), 7);
  assert.equal(await js("document.querySelectorAll('.roadway-calculator').length"), 0);
  await click('Guardrail');
  await wait("document.querySelector('[name=adt]')");
  await click('Home');
  await click('SS-2A');
  await wait("document.querySelector('.roadway-calculator:not([hidden]) h1')");
  assert.doesNotMatch(await js("document.querySelector('.roadway-workspace-toolbar').textContent"), /Unsaved changes/);
  await wait("[...document.querySelectorAll('.mdot-actions button')].some(button => button.textContent.trim() === 'Print / Save PDF' && !button.disabled)");
  for (let attempt = 0; attempt < 2; attempt++) {
    await click('Print / Save PDF');
    let preview;
    for (let check = 0; check < 100 && !preview; check++) {
      preview = BrowserWindow.getAllWindows().find(candidate =>
        candidate.getParentWindow() === window && candidate.isVisible() &&
        candidate.webContents.mainFrame.frames.some(frame => frame.url.startsWith('chrome-extension://')));
      if (!preview) await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(preview, `Print preview did not open.\n${await js("document.body.innerText")}`);
    const response = await preview.webContents.session.fetch(preview.webContents.getURL());
    assert.equal(response.headers.get('content-type'), 'application/pdf');
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
    const closed = once(preview, 'closed');
    preview.close();
    await closed;
  }
  assert.doesNotMatch(await js("document.querySelector('.roadway-workspace-toolbar').textContent"), /Unsaved changes/);
  await click('Home');
  await click('Edit project information');
  await js(`(() => {
    const input = document.querySelector('[aria-label="Project information"] [name=number]');
    input.value = '001234/301000';
    input.form.requestSubmit();
  })()`);
  await wait("document.querySelector('.project-header').textContent.includes('001234/301000')");
  const file = path.join(profile, 'smoke.json');
  dialog.showSaveDialog = async () => ({ filePath: file, canceled: false });
  await click('Save roadway project…');
  await wait("document.body.textContent.includes('Project saved.')");
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(saved.project.number, '001234/301000');
  assert.equal(saved.active, 'ss2a');
  assert.equal(saved.version, 9);
  await wait(`[...document.querySelectorAll('.roadway-workspace-toolbar button')].some(button => button.textContent === 'New project' && !button.disabled)`);
  await click('New project');
  await wait("document.querySelector('.project-header').textContent.includes('Untitled Project')");
  await wait(`[...document.querySelectorAll('.roadway-workspace-toolbar button')].some(button => button.textContent === 'Open roadway project…' && !button.disabled)`);
  dialog.showOpenDialog = async () => ({ filePaths: [file], canceled: false });
  await click('Open roadway project…');
  await wait("document.querySelector('.project-header').textContent.includes('001234/301000') && !document.querySelector('.calculator-home')");
  assert.equal(await js("document.querySelectorAll('.roadway-calculator:not([hidden])').length"), 1);
  if (edition.id === 'neutral') {
    assert.doesNotMatch(await js("document.body.innerText"), /VeriCivil/);
    assert.deepEqual(await js("[...document.querySelectorAll('a[href]')].map(link => link.href).filter(url => /vericivil\.com/i.test(url))"), []);
  }
  const { default: checkCalculatorEditing } = await import('../../web/tests/calculator-editing.mjs');
  await checkCalculatorEditing(js);
  await click('Home');
  await click('Guardrail');
  await wait("document.querySelector('.guardrail-installations li')");
  await click('Add guardrail calculation');
  await wait("document.querySelectorAll('.guardrail-installations li').length === 2");
  await js(`(() => {
    const input = document.querySelector('.guardrail-editor [name=adt]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '7000');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await js("document.querySelector('[aria-label=\"Installation name\"]').value"), "Bridge No. ");
  assert.equal(await js("getComputedStyle(document.querySelector('.guardrail-editor > fieldset > legend')).fontSize"),
    await js("getComputedStyle(document.querySelector('.guardrail-inputs h2')).fontSize"));
  await js("document.querySelector('.guardrail-installations li:first-child button').click()");
  assert.equal(await js("document.querySelector('.guardrail-editor [name=adt]').value"), '6000');
  await js("document.querySelector('.guardrail-installations li:nth-child(2) button').click()");
  assert.equal(await js("document.querySelector('.guardrail-editor [name=adt]').value"), '7000');
  await js(`(() => {
    for (const [name, value] of [['project', 'SR 49 Bridge Improvements'], ['job_number', '001234/301001']]) {
      const input = document.querySelector('.guardrail-project [name=' + name + ']');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`);
  await wait("document.querySelector('.project-header').textContent.includes('001234/301001')");
  const installationsFile = file;
  dialog.showSaveDialog = async () => ({ filePath: installationsFile, canceled: false });
  await click('Save roadway project…');
  await wait("document.body.textContent.includes('Project saved.')");
  const savedInstallations = JSON.parse(await readFile(installationsFile, 'utf8'));
  assert.equal(savedInstallations.project.name, 'SR 49 Bridge Improvements');
  assert.equal(savedInstallations.project.number, '001234/301001');
  const guardrail = savedInstallations.calculators.guardrail;
  assert.equal(guardrail.version, 2);
  assert.deepEqual(guardrail.installations.map(item => item.values.adt), ['6000', '7000']);
  dialog.showOpenDialog = async () => ({ filePaths: [installationsFile], canceled: false });
  await click('New project');
  await wait("document.querySelector('.calculator-home')");
  await click('Open roadway project…');
  await wait("document.querySelectorAll('.guardrail-installations li').length === 2");
  assert.equal(await js("document.querySelector('.guardrail-editor [name=adt]').value"), '7000');
  assert.equal(await js("document.querySelector('.guardrail-project [name=job_number]').value"), '001234/301001');
  console.log(`${edition.productName} hidden workspace smoke passed.`);
}

const timer = setTimeout(() => app.exit(1), 90000);
run().then(() => { clearTimeout(timer); app.exit(0); }).catch(error => { console.error(error); clearTimeout(timer); app.exit(1); });
