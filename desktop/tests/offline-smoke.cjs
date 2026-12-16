const { app, dialog, nativeImage, nativeTheme } = require('electron');
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

app.setPath('userData', process.env.VERICIVIL_TEST_PROFILE);
console.log('Starting actual Electron app and offline worker');
const root = path.resolve(__dirname, '../..');
const timer = setTimeout(() => { console.error('Desktop smoke timed out'); app.exit(1); }, 180000);
const { getEdition } = require('../edition.cjs');
const edition = getEdition();
const appDirectory = path.join(root, 'desktop', edition.appDirectory);
const original = require(path.join(appDirectory, 'main.cjs'));
original.start().then(async (window) => {
  const icon = nativeImage.createFromPath(path.join(appDirectory, 'icon.png'));
  assert.deepEqual(icon.getSize(), { width: 512, height: 512 });
  assert.equal(readFileSync(path.join(appDirectory, 'icon.png')).equals(readFileSync(path.join(root, edition.id === 'vericivil' ? 'web/public/brand/vericivil-icon.png' : 'desktop/icons/superelevation.png'))), true);
  assert.equal(app.getName(), edition.productName);
  assert.equal(await window.webContents.executeJavaScript('document.title'), edition.windowTitle);
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.calculator-home')"), true);
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await window.webContents.executeJavaScript("!!document.querySelector('.desktop-recovery button:not(:disabled)')")) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.desktop-recovery')"), true);
  await window.webContents.executeJavaScript("document.querySelector('.desktop-recovery button').click()");
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await window.webContents.executeJavaScript("document.querySelector('.project-header')?.textContent.includes('Recovery acceptance') && !!document.querySelector('.desktop-runtime.ready')")) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(await window.webContents.executeJavaScript("document.querySelector('.project-header')?.textContent.includes('Recovery acceptance') && !!document.querySelector('.desktop-runtime.ready')"), true);
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.desktop-recovery')"), false);
  console.log('PASS: startup recovery restores a saved workspace through the shared project loader.');
  assert.equal(await window.webContents.executeJavaScript("document.querySelector('.desktop-toolbar h1').textContent"), edition.headerTitle);
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.desktop-preview-label')"), !!edition.desktopLabel);
  assert.equal(await window.webContents.executeJavaScript('!!document.querySelector("footer")'), edition.showFooter);
  if (edition.id === 'neutral') assert.doesNotMatch(await window.webContents.executeJavaScript('document.body.innerText'), /VeriCivil|CW Aerial/);
  window.webContents.setBackgroundThrottling(false);
  window.webContents.on('console-message', (event) => console.log('Renderer:', event.message));
  const inputs = { pc: '10+00', pt: '12+00', speed: '45', radius: '1200', facility: 'centerline', area: 'rural', lane_width: '12', lanes_rotated: '2', normal_crown: '0.02', curve_direction: 'right' };
  const xml = readFileSync(path.join(root, 'tests/fixtures/compound_synthetic.xml'), 'utf8');
  const result = await window.webContents.executeJavaScript(`(async () => {
    const worker = new Worker('/pyodide-worker.js');
    const pending = new Map(); let sequence = 0;
    const ready = new Promise((resolve,reject) => {
      worker.onmessage = ({data}) => {
        if(data.type==='fatal')reject(new Error(data.message));
        if(data.type==='ready')resolve(data.manifest);
        if(data.type==='response'){
          const request=pending.get(data.id);pending.delete(data.id);
          if(data.ok)request.resolve(data.result);else request.reject(new Error(data.error.message));
        }
      };
    });
    worker.postMessage({operation:'initialize'});
    const manifest=await ready;
    const call=(operation,payload)=>new Promise((resolve,reject)=>{
      const id=++sequence;pending.set(id,{resolve,reject});
      worker.postMessage({id,operation,payload:{...payload,entitlement:{plan:'pro',status:'active'}}});
    });
    const inputs=${JSON.stringify(inputs)};
    const calculation=await call('calculate',{inputs});
    const manualCurves=[{results:calculation.results,meta:{curve_direction:'right'},notes:''}];
    const csv=await call('export_ord_csv',{curves:manualCurves});
    const pdf=await call('export_pdf',{curves:manualCurves});
    const xml=${JSON.stringify(xml)};
    const parsed=await call('parse_landxml',{content:xml,filename:'compound_synthetic.xml'});
    const curves=await call('build_all_landxml_curves',{content:xml,filename:'compound_synthetic.xml',shared_inputs:{...inputs,e_manual:'0.05',Lr_manual:'200',Lt_manual:'100'}});
    const dxf=await call('export_overlay_dxf',{curves,landxml_source:parsed.source});
    const saved=await call('project_save',{project:{version:5,vars:inputs,curves:manualCurves,last_results:calculation.results,last_meta:{curve_direction:'right'}}});
    const loaded=await call('project_load',{content:saved});
    const caseIIInputs={criteria_profile:'aashto-green-book-2018-2019-10',roadway:'divided_case_ii',
      curve_direction:'left',pc:'100+00',pt:'110+00',max_superelevation:'8',
      case_ii:Object.fromEntries(['left','right'].map(side=>[side,{speed:'65',radius:'4000',lane_count:4,lane_width:'12',
        initial_slope:side==='left'?'-0.02':'0.02',pivot_offset:side==='left'?'-12':'12',
        runoff_tangent_percent:'50',circular_placement_basis:'runoff_runout'}]))};
    const caseIICalculation=await call('calculate',{inputs:caseIIInputs});
    const caseIICurves=[{results:caseIICalculation.results,meta:{curve_direction:'left'}}];
    const caseIISaved=await call('project_save',{project:{version:6,vars:caseIIInputs,curves:caseIICurves}});
    const caseIILoaded=await call('project_load',{content:caseIISaved});
    const caseIIPdf=await call('export_pdf',{curves:caseIILoaded.project.curves});
    const caseIIDxf=await call('export_detail_dxf',{curves:caseIILoaded.project.curves});
    const sharedInputs={...caseIIInputs,radius:4000,case_ii_geometry_mode:'shared_corridor',case_ii_placement_mode:'coordinated',
      runoff_tangent_percent:50,circular_placement_basis:'runoff_runout'};
    const sharedCalculation=await call('calculate',{inputs:sharedInputs});
    const sharedSaved=await call('project_save',{project:{version:7,vars:sharedInputs,last_results:sharedCalculation.results}});
    const sharedLoaded=await call('project_load',{content:sharedSaved});
    const sharedCurves=[{results:sharedLoaded.project.last_results,meta:{curve_direction:'left'}}];
    const sharedPdf=await call('export_pdf',{curves:sharedCurves});
    const sharedDxf=await call('export_detail_dxf',{curves:sharedCurves});
    const sharedLookup=await call('diagram_lookup',{results:sharedLoaded.project.last_results,station:10192,direction:'left'});
    const adjustedRamp=await call('calculate',{inputs:{...inputs,criteria_profile:'aashto-green-book-2018-2019-10',
      roadway:'one_way',initial_section:'single_slope',initial_slope:.02,rotation_axis:'left_edge',lane_widths:'12,12',
      speed:65,radius:3000,e_manual:.06,pc:1000,pt:3000,curve_direction:'left',runoff_tangent_percent:70}});
    worker.terminate();
    let remoteBlocked=false;try{await fetch('https://vericivil.com/')}catch{remoteBlocked=true}
    return {manifest,calculation,csv:csv.content,pdf:pdf.content.slice(0,4),dxf:Array.from(dxf.content).slice(0,200),loaded,remoteBlocked,
      caseII:caseIICalculation.results.carriageways,caseIIPdf:caseIIPdf.content.slice(0,4),caseIIDxf:Array.from(caseIIDxf.content).slice(0,200),
      shared:sharedLoaded.project,sharedPdf:sharedPdf.content.slice(0,4),sharedDxf:Array.from(sharedDxf.content).slice(0,200),
      sharedLookup,adjustedRamp:adjustedRamp.results,
      rendererSecurity:{require:typeof window.require,node:typeof window.process},
      ui:document.querySelector('main')?.className};
  })()`);
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const expected = JSON.parse(execFileSync(python, ['-c', 'import sys,json,super_service; print(json.dumps(super_service.dispatch("calculate",sys.stdin.read())))'], { cwd:root, input: JSON.stringify({inputs,entitlement:{plan:'pro',status:'active'}}), encoding:'utf8' }));
  assert.deepEqual(result.calculation, expected);
  assert.match(result.csv,/SuperelevationLane,Station,CrossSlope/);
  assert.equal(String.fromCharCode(...result.pdf),'%PDF');
  assert.match(Buffer.from(result.dxf).toString(),/SECTION/);
  assert.equal(result.caseII.left.friction,null);
  assert.equal(result.caseII.left.Lr,144);
  assert.equal(result.caseII.left.Lt,0);
  assert.equal(result.caseII.right.Lr,264);
  assert.equal(result.caseII.right.Lt,120);
  assert.equal(String.fromCharCode(...result.caseIIPdf),'%PDF');
  assert.match(Buffer.from(result.caseIIDxf).toString(),/SECTION/);
  assert.equal(result.shared.version,7);
  assert.equal(result.shared.vars.case_ii_geometry_mode,'shared_corridor');
  for (const [side,radius,rate,runoff] of [['left',3940,.046,156],['right',4012,.044,264]]) {
    const child=result.shared.last_results.carriageways[side];
    assert.equal(child.radius_provenance.design_radius_ft,radius);
    assert.ok(Math.abs(child.e-rate)<1e-12);
    assert.ok(Math.abs(child.Lr-runoff)<1e-9);
    assert.equal(child.full_super_ft,10192);
    assert.equal(child.full_super_out_ft,10808);
  }
  assert.equal(result.sharedLookup.cross_section.pivots.length,2);
  assert.equal(String.fromCharCode(...result.sharedPdf),'%PDF');
  assert.match(Buffer.from(result.sharedDxf).toString(),/SECTION/);
  assert.equal(result.adjustedRamp.bw,.75);
  assert.ok(Math.abs(result.adjustedRamp.Lr-216)<1e-9);
  assert.ok(Math.abs(result.adjustedRamp.Lt-72)<1e-9);
  assert.deepEqual(JSON.parse(JSON.stringify(result.loaded.project.last_results)), JSON.parse(JSON.stringify(result.calculation.results)));
  assert.equal(result.remoteBlocked,true);
  assert.deepEqual(result.rendererSecurity,{require:'undefined',node:'undefined'});
  assert.match(result.ui,/desktop-workspace/);
  const folder = await mkdtemp(path.join(tmpdir(), 'vericivil-native-dialog-'));
  const originalDialog = dialog.showSaveDialog;
  try {
    dialog.showSaveDialog = async () => ({ canceled: true });
    assert.equal(await window.webContents.executeJavaScript("window.vericivilDesktop.saveFile('project.json',new TextEncoder().encode(JSON.stringify({version:5,vars:{native_test:true}})))"), 'cancelled');
    assert.deepEqual(await readdir(folder), []);
    const destination = path.join(folder, 'project.json');
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
    assert.equal(await window.webContents.executeJavaScript("window.vericivilDesktop.saveFile('project.json',new TextEncoder().encode(JSON.stringify({version:5,vars:{native_test:true}})))"), 'saved');
    assert.deepEqual(JSON.parse(await readFile(destination,'utf8')), {version:5,vars:{native_test:true}});
    assert.equal(await window.webContents.executeJavaScript("window.vericivilDesktop.access"), 'free');
    assert.equal((await window.webContents.executeJavaScript("window.vericivilDesktop.updateState()")).status, 'disabled');
    await window.webContents.executeJavaScript("window.vericivilDesktop.saveRecovery(JSON.stringify({version:5,vars:{recovery_test:true}}))");
    const recovered = JSON.parse(await readFile(path.join(app.getPath('userData'), 'recovery.json'), 'utf8'));
    assert.equal(recovered.vars.recovery_test, true);
    await window.webContents.executeJavaScript("window.vericivilDesktop.saveRecovery(null)");
    await window.webContents.executeJavaScript("window.vericivilDesktop.newProject()");
    let suggestedProject;
    dialog.showSaveDialog = async (_window, options) => { suggestedProject = options.defaultPath; return { canceled: true }; };
    await window.webContents.executeJavaScript("Array.from(document.querySelectorAll('.desktop-toolbar button')).find(button => button.textContent === 'Save project').click()");
    for (let attempt = 0; attempt < 100 && !suggestedProject; attempt++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(suggestedProject?.endsWith('.' + edition.projectExtension));
  } finally { dialog.showSaveDialog = originalDialog; await rm(folder,{recursive:true,force:true}); }
  const geometry = [];
  const js = script => window.webContents.executeJavaScript(script);
  const divider = "document.querySelector('[role=separator][aria-orientation=vertical][tabindex=\"0\"]')";
  assert.equal(await js("!!" + divider), true, 'the desktop divider is keyboard accessible');
  for (const [width,height] of [[1040,760],[1440,960]]) {
    const contentWidth = width - (window.getSize()[0] - window.getContentSize()[0]);
    window.setSize(width,height,false);
    for (let attempt=0; attempt<200; attempt++) {
      const renderedWidth = await window.webContents.executeJavaScript('innerWidth');
      if (renderedWidth === contentWidth) break;
      await new Promise(resolve => setTimeout(resolve,50));
    }
    assert.equal(window.getSize()[0],width,'requested window width');
    const layout = await window.webContents.executeJavaScript(`(() => {
      const input=document.querySelector('.inputs-panel').getBoundingClientRect();
      const result=document.querySelector('.results-panel').getBoundingClientRect();
      const exports=document.querySelector('.exports').getBoundingClientRect();
      return {width:innerWidth,height:innerHeight,inputRight:input.right,resultLeft:result.left,resultWidth:result.width,exportsBottom:exports.bottom,documentWidth:document.documentElement.scrollWidth};
    })()`);
    assert.equal(layout.width,contentWidth,'renderer matches native content width');
    assert.ok(layout.resultLeft >= layout.inputRight);
    assert.ok(layout.resultWidth >= 500, `desktop results have at least 500px: ${JSON.stringify(layout)}`);
    assert.ok(layout.exportsBottom <= layout.height);
    assert.ok(layout.documentWidth <= layout.width);
    const actions = await window.webContents.executeJavaScript(`(() => {
      const bar = document.querySelector('.compute-bar');
      const button = bar.querySelector('.primary');
      const original = button.textContent;
      try {
        return ['Compute now', 'Recompute now', 'Check lengths', 'Calculate selected curves'].map(label => {
          button.textContent = label;
          const action = button.getBoundingClientRect();
          const container = bar.getBoundingClientRect();
          return { label, left: action.left, right: action.right, containerLeft: container.left, containerRight: container.right };
        });
      } finally { button.textContent = original; }
    })()`);
    for (const action of actions) {
      assert.ok(action.left >= action.containerLeft && action.right <= action.containerRight + 1, `Calculation action clipped at ${layout.width}px: ${JSON.stringify(action)}`);
    }
    geometry.push(layout);
  }
  const waitForLayout = async (expression, description) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await js(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(description);
  };
  const project = "document.querySelector('.project-panel')";
  const curve = "document.querySelector('.inputs-panel')";
  const results = "document.querySelector('.results-panel')";
  const projectName = project + ".querySelector('.field input')";
  const inputWidth = curve + ".parentElement.offsetWidth";
  const press = async keyCode => {
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
  };

  window.focus();
  await js(divider + '.focus()');
  await press('Home');
  await waitForLayout(inputWidth + ' === 320', 'Home selects the minimum input width');
  await press('Right');
  await waitForLayout(inputWidth + ' === 344', 'Right grows the input pane');
  await press('Left');
  await waitForLayout(inputWidth + ' === 320', 'Left shrinks the input pane');
  assert.equal(await js(project + ".inert && getComputedStyle(" + project + ").visibility === 'hidden'"), true);
  await js(curve + '.scrollTop = 100');
  const { x, y } = await js('(() => { const r = ' + divider + '.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()');
  window.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  window.webContents.sendInputEvent({ type: 'mouseMove', x: x + 351, y, modifiers: ['leftbuttondown'] });
  await waitForLayout(inputWidth + ' === 671 && ' + project + '.inert', '671px remains tabbed');
  window.webContents.sendInputEvent({ type: 'mouseMove', x: x + 352, y, modifiers: ['leftbuttondown'] });
  window.webContents.sendInputEvent({ type: 'mouseUp', x: x + 352, y, button: 'left', clickCount: 1 });
  await waitForLayout(inputWidth + ' === 672 && !' + project + '.inert', 'dragging to 672px shows both sections');
  assert.equal(await js(project + '.getBoundingClientRect().right < ' + curve + '.getBoundingClientRect().left'), true);
  assert.equal(await js(curve + '.scrollTop'), 100, 'widening keeps the curve inputs scroll position');
  await press('End');
  await waitForLayout(results + '.offsetWidth === 500', 'End preserves the minimum results width');

  await js(projectName + '.focus(); ' + projectName + '.select()');
  await window.webContents.insertText('Divider acceptance');
  window.setSize(1040, 760, false);
  await waitForLayout(curve + '.inert && !' + project + '.inert', 'narrowing keeps the focused project tab visible');
  assert.equal(await js('document.activeElement === ' + projectName), true, 'narrowing preserves focus');
  assert.equal(await js(projectName + ".value"), 'Divider acceptance', 'narrowing preserves the edited value');
  assert.ok(await js(inputWidth + ' >= 320 && ' + results + '.offsetWidth >= 500'), 'both panes remain usable at minimum native width');

  await js(divider + '.focus()');
  const unzoomedWidth = await js('innerWidth');
  for (const zoom of [1.25, 1.5]) {
    window.webContents.setZoomFactor(zoom);
    await waitForLayout(`Math.abs(innerWidth - ${unzoomedWidth / zoom}) <= 2`, `renderer reaches ${zoom * 100}% zoom`);
    await waitForLayout('!' + divider + ' && ' + results + '.offsetTop > ' + curve + '.offsetTop', 'high zoom stacks the inputs above the results');
    assert.ok(await js("document.querySelector('.desktop-workspace').scrollHeight > innerHeight"), 'the stacked workspace can scroll to the results and exports');
  }
  assert.equal(await js("document.activeElement === document.querySelector('button[aria-controls=desktop-project-inputs]')"), true, 'stacking transfers focus from the divider to the selected input tab');
  window.webContents.setZoomFactor(1);
  window.setSize(1440, 960, false);
  await waitForLayout('!' + curve + '.inert && !' + project + '.inert', 'widening restores the preferred split');
  assert.equal(await js(projectName + '.value'), 'Divider acceptance');
  assert.equal(await js(curve + '.scrollTop'), 100, 'returning to the combined view restores curve scroll');
  console.log('PASS: mouse and keyboard resize, 672px combined inputs, pane minimums, focus, values, scroll and 125%/150% zoom.');

  for (const theme of ['light','dark']) {
    nativeTheme.themeSource=theme;
    const expectedPaper=theme==='dark'?'#0e1714':'#eef3f1';
    let paper;
    for (let attempt=0; attempt<40; attempt++) {
      paper=await window.webContents.executeJavaScript("getComputedStyle(document.documentElement).getPropertyValue('--paper').trim()");
      if(paper===expectedPaper)break;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.equal(paper,expectedPaper,`${theme} system appearance`);
    if (process.env.VERICIVIL_CAPTURE_DIR) {
      const { mkdir, writeFile } = require('node:fs/promises');
      await mkdir(process.env.VERICIVIL_CAPTURE_DIR, { recursive: true });
      await new Promise(resolve => setTimeout(resolve, 250));
      await writeFile(path.join(process.env.VERICIVIL_CAPTURE_DIR, `desktop-${theme}.png`), (await window.capturePage()).toPNG());
      const scrollTop = await window.webContents.executeJavaScript("document.querySelector('.inputs-panel').scrollTop");
      await window.webContents.executeJavaScript("document.querySelector('.compute-bar').scrollIntoView({ block: 'nearest', behavior: 'instant' })");
      await writeFile(path.join(process.env.VERICIVIL_CAPTURE_DIR, `desktop-compute-${theme}.png`), (await window.capturePage()).toPNG());
      await window.webContents.executeJavaScript(`document.querySelector('.inputs-panel').scrollTop = ${scrollTop}`);
    }
  }
  nativeTheme.themeSource='system';
  await window.webContents.executeJavaScript("Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Updates').click()");
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await window.webContents.executeJavaScript("!!document.querySelector('.desktop-update-dialog[open]')")) break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.desktop-update-dialog[open]')"), true);
  assert.match(await window.webContents.executeJavaScript("document.querySelector('.desktop-update-dialog').textContent"), /manual updates/);
  for (const [notes, expected] of [
    ['<h2>Download the desktop app</h2><p>Choose one installer.</p><table><tr><th>Computer</th><th>VeriCivil edition</th></tr><tr><td>Windows x64</td><td>Windows installer</td></tr></table><p>Read the download guide and full asset breakdown.</p><h2>What\'s Changed</h2><ul><li>Clarify release downloads by @colewinstead in #113</li></ul><p><strong>Full Changelog</strong>: <a href="https://github.com/colewinstead/VeriCivil/compare/v1.9.2...v1.9.3">v1.9.2...v1.9.3</a></p>', 'What\'s Changed\n• Clarify release downloads by @colewinstead in #113'],
    ['<p>Code signing policy: <a href="https://vericivil.com/code-signing" rel="nofollow">Signing policy</a>.</p><h2>What\'s Changed</h2><ul><li>Add AASHTO Case II by <a class="user-mention" data-hovercard-url="/users/colewinstead/hovercard" href="https://github.com/colewinstead">@colewinstead</a> in <a href="https://github.com/colewinstead/VeriCivil/pull/85">#85</a></li></ul><p><strong>Full Changelog</strong>: v1.7.4…v1.7.5</p>', 'What\'s Changed\n• Add AASHTO Case II by @colewinstead in #85'],
    ['<p>Fixes &amp; improvements<br>Station &lt; 1000 &mdash; ready &#x2713;</p><ul><li>Save projects</li><li>Export reports</li></ul>', 'Fixes & improvements\nStation < 1000 — ready ✓\n• Save projects\n• Export reports'],
    ['Plain release notes\nSecond line: 1 < 2 & 3 > 2.', 'Plain release notes\nSecond line: 1 < 2 & 3 > 2.'],
    ['<h2>Fixed project saving</h2><ul><li>First fix<li>Second fix</ul>', 'Fixed project saving\n• First fix\n• Second fix'],
    ['<div><section><h2>Download guide</h2><p>Choose an installer.</p></section><section><h2>What’s Changed</h2><ul><li>Fix updater</li></ul><p><strong>Full Changelog</strong>: previous...current</p></section></div>', 'What’s Changed\n• Fix updater'],
    ['<style>body{display:none}</style><script>window.updateNotesExecuted=true</script><p onclick="window.updateNotesExecuted=true">Safe <a href="javascript:window.updateNotesExecuted=true">description</a><img src="https://example.invalid/tracker" onerror="window.updateNotesExecuted=true"></p>', 'Safe description'],
    ['', null],
    ['<script>window.updateNotesExecuted=true</script>', null],
  ]) {
    const expectedNotes = edition.id === "neutral" ? null : expected;
    window.webContents.send('desktop:update', { status: 'available', version: '1.7.5', nextVersion: '1.7.6', notes });
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await window.webContents.executeJavaScript(`(document.querySelector('.update-notes')?.textContent ?? null) === ${JSON.stringify(expectedNotes)}`)) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(await window.webContents.executeJavaScript("document.querySelector('.update-notes')?.textContent ?? null"), expectedNotes);
    assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.update-notes a, .update-notes img, .update-notes script, .update-notes style') || !!window.updateNotesExecuted"), false);
    assert.equal(await window.webContents.executeJavaScript("Array.from(document.querySelectorAll('.desktop-update-dialog button')).some(button => button.textContent === 'Download update')"), true);
    if (expectedNotes && notes.startsWith('<h2>Download the desktop app</h2>') && process.env.VERICIVIL_CAPTURE_DIR) {
      const { mkdir, writeFile } = require('node:fs/promises');
      await mkdir(process.env.VERICIVIL_CAPTURE_DIR, { recursive: true });
      await window.webContents.executeJavaScript("document.querySelector('.desktop-update-dialog details').open = true");
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        await new Promise(resolve => setTimeout(resolve, 250));
        await writeFile(path.join(process.env.VERICIVIL_CAPTURE_DIR, `desktop-update-${theme}.png`), (await window.capturePage()).toPNG());
      }
      nativeTheme.themeSource = 'system';
    }
  }
  console.log('PASS: update descriptions show readable text, decoded entities and separate list items without inserting remote HTML.');
  await window.webContents.executeJavaScript("Array.from(document.querySelectorAll('.desktop-update-dialog button')).find(button => ['Close', 'Update Later'].includes(button.textContent)).click()");
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.desktop-update-dialog[open]')"), false);
  for (const status of ['current', 'available', 'manual', 'downloaded', 'disabled']) {
    const visible = ['available', 'manual', 'downloaded'].includes(status);
    window.webContents.send('desktop:update', { status, version: '1.9.0', nextVersion: visible ? '1.9.1' : '' });
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await window.webContents.executeJavaScript(`!!document.querySelector('.desktop-update-notice') === ${visible}`)) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.desktop-update-notice')"), visible, status);
    assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.desktop-toolbar .desktop-update-highlight')"), visible, status);
    assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.desktop-update-dialog[open]')"), false, 'Update notice does not interrupt work');
    if (!visible) continue;
    assert.match(await window.webContents.executeJavaScript("document.querySelector('.desktop-update-notice [role=status]').textContent"), /1\.9\.1/);
    if (status === 'available' && process.env.VERICIVIL_CAPTURE_DIR) {
      const { mkdir, writeFile } = require('node:fs/promises');
      await mkdir(process.env.VERICIVIL_CAPTURE_DIR, { recursive: true });
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        await new Promise(resolve => setTimeout(resolve, 250));
        await writeFile(path.join(process.env.VERICIVIL_CAPTURE_DIR, `desktop-update-notice-${theme}.png`), (await window.capturePage()).toPNG());
      }
      nativeTheme.themeSource = 'system';
    }
    await window.webContents.executeJavaScript("document.querySelector('.desktop-update-notice button').click()");
    assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.desktop-update-dialog[open]')"), true, 'Review update opens existing dialog');
    await window.webContents.executeJavaScript("Array.from(document.querySelectorAll('.desktop-update-dialog button')).find(button => ['Close', 'Update Later'].includes(button.textContent)).click()");
  }
  console.log('PASS: desktop update notice and toolbar highlight persist for available/manual/downloaded updates; review opens the dialog without forcing it.');
  await window.webContents.executeJavaScript(`window.setReverseField = (name, value) => {
    const label = Array.from(document.querySelectorAll('.inputs-panel label')).find(label => label.querySelector('span')?.textContent.replaceAll('*','').trim() === name);
    const field = document.querySelector('[aria-label="' + name + '"]') || label?.querySelector('input,select');
    if (!field) throw new Error('Missing reverse field: ' + name);
    const prototype = field.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype,'value').set.call(field,value);
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input',{bubbles:true}));
  }; undefined`);
  const setReverseField = (name, value) => window.webContents.executeJavaScript(`window.setReverseField(${JSON.stringify(name)},${JSON.stringify(value)})`);
  const circularPlacement = () => window.webContents.executeJavaScript(
    "Array.from(document.querySelectorAll('.inputs-panel label')).find(label => label.querySelector('span')?.textContent === 'Circular placement basis')?.querySelector('input, select')?.value");
  const lockValue = label => window.webContents.executeJavaScript(
    "Array.from(document.querySelectorAll('.inputs-panel label')).find(label => label.querySelector('span')?.textContent === "
      + JSON.stringify(label) + ")?.querySelector('input[readonly]')?.value");
  const waitReverse = async () => {
    for (let attempt=0; attempt<200; attempt++) {
      const state = await window.webContents.executeJavaScript(`({value:document.querySelector('.results-panel .metric-grid strong')?.textContent,error:document.querySelector('.notice.error')?.textContent})`);
      if (state.value?.endsWith(' ft')) return Number.parseFloat(state.value);
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw new Error('Reverse tangent result did not appear: ' + await window.webContents.executeJavaScript("document.querySelector('.inputs-panel').innerText"));
  };
  await setReverseField('Manual calculation','reverse');
  for (const profile of ['mdot','tdot','aashto']) {
    const profileId = await window.webContents.executeJavaScript(`Array.from(document.querySelectorAll('option')).find(option=>option.value.startsWith(${JSON.stringify(profile)}))?.value`);
    await setReverseField('Governing standard',profileId);
    await setReverseField('Design speed','65');
    await setReverseField('Curve 1 radius (ft)','4000');
    await setReverseField('Curve 2 radius (ft)','3000');
    if (profile.startsWith('aashto')) {
      await setReverseField('Circular placement basis','runoff_runout');
      await setReverseField('Total transition on tangent (%)','50');
    }
    if (profile === 'aashto') {
      assert.equal(await circularPlacement(), 'runoff_runout');
    } else {
      assert.equal(await lockValue('Circular placement basis'), profile === 'mdot' ? 'Runoff only (Lr)' : 'Runoff + runout (Lr + Lt)');
      assert.equal(await lockValue(profile === 'mdot' ? 'Runoff on tangent (%)' : 'Total transition on tangent (%)'),
        profile === 'mdot' ? '70' : '50');
    }
    const demand = await waitReverse();
    const expected = JSON.parse(execFileSync(python,['-c','import json,super_reverse,sys; print(json.dumps(super_reverse.required_reverse_tangent({"criteria_profile":sys.argv[1],"speed":65,"runoff_tangent_percent":50,"circular_placement_basis":"runoff_runout"},4000,3000)))',profileId],{cwd:root,encoding:'utf8'}));
    assert.equal(demand,Number(expected.independent_tangent_ft.toFixed(2)));
    assert.equal(await window.webContents.executeJavaScript("Array.from(document.querySelectorAll('.inputs-panel label span')).some(span=>['PC station','PT station','Manual e'].includes(span.textContent.trim()))"),false);
  }
  await setReverseField('Curve 2 radius (ft)','3500');
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.results-panel .metric-grid strong')"),false,'changed radius hides stale advice');
  await waitReverse();
  await setReverseField('Roadway','divided_case_ii');
  await setReverseField('left carriageway Pivot baseline offset (ft)','-12');
  await setReverseField('right carriageway Pivot baseline offset (ft)','12');
  await waitReverse();
  assert.equal(await window.webContents.executeJavaScript("document.querySelectorAll('.results-panel tbody tr').length"),4);
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('[aria-label=\"Case II geometry\"]')"),false);
  if (process.env.VERICIVIL_CAPTURE_DIR) {
    await writeFile(path.join(process.env.VERICIVIL_CAPTURE_DIR,'reverse-tangent-case-ii.png'),(await window.capturePage()).toPNG());
  }
  await setReverseField('Roadway','one_way');
  await setReverseField('Rotation axis','left_edge');
  await waitReverse();
  assert.equal(await window.webContents.executeJavaScript("document.querySelectorAll('.results-panel tbody tr').length"),2);
  if (process.env.VERICIVIL_CAPTURE_DIR) {
    await writeFile(path.join(process.env.VERICIVIL_CAPTURE_DIR,'reverse-tangent-ramp.png'),(await window.capturePage()).toPNG());
  }
  console.log('PASS: station-free reverse tangent UI covers MDOT, TDOT, AASHTO, Case II and ramps; stale advice clears and station fields stay hidden.');
  await setReverseField('Roadway','two_way');
  await setReverseField('Radius task','both');
  await setReverseField('PI to PI along the common tangent (ft)','1000');
  await setReverseField('Curve 1 deflection angle (degrees)','10');
  await setReverseField('Curve 2 deflection angle (degrees)', "10°35'43.7\"");
  const radiusResult = async (words) => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const body = await window.webContents.executeJavaScript("document.querySelector('.results-panel').innerText");
      if (body.toLowerCase().includes(words.toLowerCase())) return body;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('Missing result: ' + words + '\n' + await window.webContents.executeJavaScript(
      "document.querySelector('.results-panel').innerText + '\\n' + (document.querySelector('.notice.error')?.innerText ?? '')"));
  };
  assert.match(await radiusResult('Compatible radius ranges'), /Curve 1 with Curve 2 held at/);
  assert.equal(await window.webContents.executeJavaScript("!!Array.from(document.querySelectorAll('.inputs-panel label span')).find(span => span.textContent.trim() === 'Curve 2 radius (ft) *')"), false);
  await window.webContents.executeJavaScript(`(() => {
    const field = Array.from(document.querySelectorAll('.results-panel label')).find(label => label.textContent.includes('Selected Curve 1'));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field.querySelector('input'), '3500');
    field.querySelector('input').dispatchEvent(new Event('input', {bubbles:true}));
  })()`);
  await radiusResult('Curve 2 with Curve 1 held at 3500 ft');
  await setReverseField('Radius task','lock_2');
  await setReverseField('Curve 1 PI to Curve 2 PC (ft)','700');
  assert.match(await radiusResult('Compatible radius ranges'), /Curve 1 with Curve 2 held at 3500 ft/);
  await setReverseField('Radius task','check');
  console.log('PASS: reverse-radius search displays partner-specific ranges in Electron.');
  const profileOption = prefix => window.webContents.executeJavaScript(
    `Array.from(document.querySelectorAll('option')).find(option=>option.value.startsWith(${JSON.stringify(prefix)}))?.value`);
  await window.webContents.executeJavaScript(
    "Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'Clear curve').click()");
  await setReverseField('Manual calculation', 'lengths');
  assert.equal(await window.webContents.executeJavaScript(
    "document.querySelector('.inputs-panel select option[value=lengths]').textContent"), 'Transition Lengths');
  assert.equal(await window.webContents.executeJavaScript(
    "document.querySelector('.results-panel h2').textContent"), 'Transition Lengths');
  assert.equal(await lockValue('Runoff on tangent (%)'), '70');
  await setReverseField('Design speed', '65');
  await setReverseField('Curve radius (ft)', '4000');
  assert.match(await radiusResult('After PT (ft)'), /Normal crown\s+149\.80\s+149\.80/);
  await setReverseField('Curve radius (ft)', '3000');
  assert.match(await radiusResult('172.90'), /Normal crown\s+172\.90\s+172\.90/);
  await setReverseField('Design speed', '50');
  await setReverseField('Curve radius (ft)', '1500');
  await setReverseField('Total roadway lanes (both directions)', '4');
  assert.match(await radiusResult('252.00'), /2 lanes rotated.*Runoff column B/s);
  await setReverseField('Facility / rotation', 'outside edge');
  await setReverseField('Lane widths from rotation axis to pavement edge', '2');
  console.log('PASS: MDOT circular lengths use the published value and label the lane count for each rotation axis.');
  await setReverseField('Governing standard', await profileOption('tdot'));
  await setReverseField('Manual calculation', 'lengths');
  assert.equal(await lockValue('Total transition on tangent (%)'), '50');
  await setReverseField('Design speed', '60');
  await setReverseField('Curve radius (ft)', '5420');
  await setReverseField('Total roadway lanes (both directions)', '2');
  await window.webContents.executeJavaScript(
    "Array.from(document.querySelectorAll('.inputs-panel label')).find(label => label.textContent.trim() === 'Use spirals').querySelector('input').click()");
  assert.match(await radiusResult('Spiral per end (ft)'), /Normal crown\s+0\.00\s+0\.00\s+120\.00/);
  await setReverseField('Manual calculation', 'transitions');
  await setReverseField('TS station', '0');
  await setReverseField('SC station', '120');
  await setReverseField('CS station', '500');
  await setReverseField('ST station', '620');
  assert.match(await radiusResult('After ST (ft)'), /Normal crown\s+0\.00\s+0\.00/);
  await setReverseField('Governing standard', await profileOption('aashto'));
  console.log('PASS: TDOT RD18 spiral and tangent lengths appear in both Electron workflows.');
  const goreXml = execFileSync(python, ['-c', [
    'from test_super_gore_geometry import alignment, document, line, synthetic_alignment',
    'spiral = synthetic_alignment(200,300,"right")[0].split("<Alignments>")[1].split("</Alignments>")[0]',
    'print(document(alignment("Mainline",line(0,-12,1800,-12),10000),spiral))',
  ].join('; ')], { cwd: root, encoding: 'utf8' });
  const goreEval = program => window.webContents.executeJavaScript(program);
  const waitGore = async program => {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (await goreEval('Boolean(' + program + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('Gore state missing: ' + program + '\n' + await goreEval('document.querySelector(".gore-workspace")?.innerText'));
  };
  await setReverseField('Manual calculation', 'gore');
  await waitGore('document.querySelector(".gore-workspace")');
  await goreEval(`window.goreField = (title, value, parent = '.gore-workspace') => {
    const label = Array.from(document.querySelector(parent).querySelectorAll('label')).find(item => item.querySelector('span')?.textContent.startsWith(title));
    const field = label?.querySelector('input,select');
    if (!field) throw new Error('Missing gore field: ' + title);
    const proto = field.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, value);
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  }; window.goreClick = text => [...document.querySelectorAll('.gore-workspace button')].find(button => button.textContent.trim() === text).click(); undefined`);
  const goreField = (...args) => goreEval('goreField(...' + JSON.stringify(args) + '); undefined');
  const goreClick = label => goreEval('goreClick(' + JSON.stringify(label) + '); undefined');
  const mainlineRoad = '.gore-roads > fieldset:nth-child(1)';
  const rampRoad = '.gore-roads > fieldset:nth-child(2)';
  await goreField('Method', 'geometry');
  await goreEval(`(() => {
    const data = new DataTransfer();
    data.items.add(new File([${JSON.stringify(goreXml)}], 'gore.xml', { type: 'application/xml' }));
    const field = document.querySelector('input[aria-label="Open Mainline LandXML"]');
    field.files = data.files;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitGore('[...document.querySelectorAll("button")].some(button => button.textContent === "Use other roadway’s file")');
  await goreClick('Use other roadway’s file');
  await waitGore('[...document.querySelectorAll(".gore-roads label span")].filter(span => span.textContent.startsWith("Alignment ·")).length === 2');
  await goreField('Alignment ·', '1', rampRoad);
  await waitGore(`document.querySelector('${rampRoad} label:last-child') && [...document.querySelectorAll('${rampRoad} label span')].some(span => span.textContent === 'Runout Placement')`);
  assert.deepEqual(await goreEval(`(() => {
    const label = [...document.querySelectorAll('${rampRoad} label')].find(label => label.querySelector('span')?.textContent === 'Runout Placement');
    return [...label.querySelector('select').options].map(option => [option.text, option.value]);
  })()`),
    [['In Spiral', 'in_spiral'], ['In Tangent', 'on_tangent']]);
  await goreField('Gore-facing lane edge', 'offset', mainlineRoad);
  await goreField('Baseline to lane edge', '12', mainlineRoad);
  await goreField('Gore-facing lane edge', 'offset', rampRoad);
  await goreField('Baseline to lane edge', '0', rampRoad);
  await waitGore('document.querySelector(".gore-tie-marker") && document.querySelector(".gore-plan").innerText.includes("105+00.000")');
  assert.match(await goreEval('document.querySelector(".gore-plan").innerText'), /12\.000 ft LT/);
  assert.equal(await goreEval(`document.querySelector('${rampRoad} input[placeholder="105+25"]').value`), '5+00.000');
  await goreField('Design speed', '45', rampRoad);
  await goreClick('Check cross slopes');
  await waitGore('document.querySelector(".gore-difference")');
  const goreViewBox = 'document.querySelector(".gore-plan .plan-canvas svg").getAttribute("viewBox")';
  const oldGoreView = await goreEval(goreViewBox);
  await goreClick('Focus tie');
  await waitGore(goreViewBox + ' !== ' + JSON.stringify(oldGoreView));
  if (process.env.VERICIVIL_CAPTURE_DIR) {
    await goreEval('document.querySelector(".gore-plan").scrollIntoView({block:"start",behavior:"instant"});undefined');
    await writeFile(path.join(process.env.VERICIVIL_CAPTURE_DIR, 'gore-plan-view.png'), (await window.capturePage()).toPNG());
  }
  await goreClick('Pick point');
  await goreEval(`(() => {
    const view = document.querySelector('.gore-plan .plan-canvas svg');
    const selected = new DOMPoint(480, 0).matrixTransform(view.getScreenCTM());
    view.dispatchEvent(new PointerEvent('pointerup', { bubbles:true, button:0, clientX:selected.x, clientY:selected.y }));
  })()`);
  await waitGore('document.querySelector(".gore-plan").innerText.includes("Picked point")');
  const pickedStation = await goreEval(`document.querySelector('${mainlineRoad} input[placeholder="105+25"]').value`);
  assert.ok(Math.abs(Number(pickedStation.replace('+', '')) - 10480) < 0.5, pickedStation);
  await goreField('Tie station', '105+05', mainlineRoad);
  assert.equal(await goreEval('!!document.querySelector(".gore-difference")'), false);
  await goreClick('Show entered stations');
  await waitGore('document.querySelector(".gore-plan").innerText.includes("Entered stations")');
  await goreClick('Back to curve inputs');
  console.log('PASS: offline gore viewer detects a tangent-mainline split, fills both stations, and supports picked and entered ties.');
  await window.webContents.executeJavaScript(`(() => {
    window.confirm = () => true;
    const original = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function(...args) { window.testWorker = this; return original.apply(this, args); };
    window.restoreWorkerPrototype = () => { Worker.prototype.postMessage = original; };
    Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Load synthetic sample').click();
  })()`);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await window.webContents.executeJavaScript('!!window.testWorker')) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(await window.webContents.executeJavaScript('!!window.testWorker'), true);
  await window.webContents.executeJavaScript("window.restoreWorkerPrototype(); window.testWorker.dispatchEvent(new ErrorEvent('error', {message:'Synthetic worker failure'}))");
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await window.webContents.executeJavaScript("!!document.querySelector('.runtime-gate button')")) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(await window.webContents.executeJavaScript("Array.from(document.querySelectorAll('.desktop-workspace input')).some(input => input.value === 'Training example')"), true);
  await window.webContents.executeJavaScript("document.querySelector('.runtime-gate button').click()");
  for (let attempt = 0; attempt < 600; attempt++) {
    if (await window.webContents.executeJavaScript("!!document.querySelector('.desktop-runtime.ready')")) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.desktop-runtime.ready')"), true);
  assert.equal(await window.webContents.executeJavaScript("Array.from(document.querySelectorAll('.desktop-workspace input')).some(input => input.value === 'Training example')"), true);
  console.log('PASS: worker failure offers retry and retains the project inputs.');
  const selectCalculator = async label => {
    await window.webContents.executeJavaScript("Array.from(document.querySelectorAll('.roadway-workspace-toolbar button')).find(button => button.textContent === 'Home')?.click()");
    await window.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.calculator-home button')).find(button => button.querySelector('strong').textContent === ${JSON.stringify(label)}).click()`);
  };
  await selectCalculator('Guardrail');
  for (let attempt = 0; attempt < 600; attempt++) {
    if (await window.webContents.executeJavaScript("!!document.querySelector('.guardrail-results')")) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.guardrail-results')"), true);
  const guardrailReview = await window.webContents.executeJavaScript(`(() => {
    const review = document.querySelector('.guardrail-results');
    return {
      projectDetailsOpen: document.querySelector('.guardrail-project').open,
      highlights: [...review.querySelectorAll('.guardrail-length-emphasis th')].map(cell => cell.textContent),
      cellBackgrounds: [...new Set([...review.querySelectorAll('th, td')].map(cell => getComputedStyle(cell).backgroundColor))],
    };
  })()`);
  assert.deepEqual(guardrailReview, {
    projectDetailsOpen: true,
    highlights: ['Rounded rail, B / D', 'Overall, A / C'],
    cellBackgrounds: ['rgba(0, 0, 0, 0)'],
  });
  const drawingOptions = await window.webContents.executeJavaScript(`(() => {
    const disclosure = document.querySelector('.guardrail-drawing');
    disclosure.querySelector('summary').click();
    const placement = disclosure.querySelector('select');
    const colors = getComputedStyle(placement.options[1]);
    placement.value = 'landxml';
    placement.dispatchEvent(new Event('change', { bubbles: true }));
    return { open: disclosure.open, optionReadable: colors.color !== colors.backgroundColor };
  })()`);
  assert.deepEqual(drawingOptions, { open: true, optionReadable: true });
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.guardrail-drawing input[type=file]')"), true);
  const guardrailResult = await window.webContents.executeJavaScript(`(async () => {
    const worker = new Worker('/pyodide-worker.js');
    const call = (operation, payload = {}) => new Promise((resolve, reject) => {
      worker.onmessage = ({data}) => {
        if (data.type === 'response') data.ok ? resolve(data.result) : reject(new Error(data.error.message));
      };
      worker.postMessage({calculator:'guardrail',operation,payload,id:1});
    });
    try {
      const manifest = await call('manifest');
      const values = {...manifest.defaults, offset_source:'direct', LA:'110'};
      const pdf = await call('export_pdf', {values});
      const dxf = await call('export_dxf', {values, drawing:{}, entitlement:{plan:'pro'}});
      return [Array.from(pdf.content.slice(0,4)), new TextDecoder().decode(dxf.content.slice(0,100))];
    } finally { worker.terminate(); }
  })()`);
  assert.equal(Buffer.from(guardrailResult[0]).toString(), '%PDF');
  assert.match(guardrailResult[1], /SECTION/);
  await selectCalculator('Crushed Stone Base');
  for (let attempt = 0; attempt < 600; attempt++) {
    if (await window.webContents.executeJavaScript("!!document.querySelector('.stone-runtime.ready')")) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('.stone-runtime.ready')"), true);
  assert.equal(await window.webContents.executeJavaScript(`(() => {
    const fields = [...document.querySelectorAll('.stone-segment input[type=number]')];
    const errors = fields.some(field => field.getAttribute('aria-invalid') === 'true');
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    fields.forEach((field, index) => {
      setValue.call(field, ['100', '24', '6', '4', '4', '6'][index]);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return errors;
  })()`), false);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await window.webContents.executeJavaScript("!!document.querySelector('.stone-order dd')")) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(await window.webContents.executeJavaScript("document.querySelector('.stone-order dd')?.textContent"), '119.94 US short tons');
  for (const tool of ['SS-2A','SS-3 / SS-4','Junction Boxes','Structure Excavation']) {
    await selectCalculator(tool);
    const visible = '.roadway-calculator:not([hidden]) .mdot';
    const waitForMdot = async selector => {
      for (let attempt = 0; attempt < 400; attempt++) {
        if (await js(`!!document.querySelector('${visible} ${selector}')`)) return;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.fail(tool + ' failed to display ' + selector + ': ' + await js(`document.querySelector('${visible}')?.innerText`));
    };
    await waitForMdot('.calculator-runtime.ready');
    if (tool === 'Structure Excavation') {
      await js(`document.querySelector('${visible} .mdot-actions button').click()`);
      await waitForMdot('.mdot-inputs > .calculator-fields input');
      for (const index of [2, 3]) {
        await js(`(() => {
          const field = document.querySelectorAll('${visible} .mdot-inputs > .calculator-fields input')[${index}];
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '10');
          field.dispatchEvent(new Event('input', { bubbles:true }));
        })()`);
      }
    }
    await waitForMdot('tfoot');
    assert.equal(await js(`document.querySelector('${visible} .calculator-review .mdot-actions button').disabled`), false);
    if (tool === 'Junction Boxes' || tool === 'Structure Excavation') {
      const destination = path.join(process.env.VERICIVIL_TEST_PROFILE, tool + '.xlsx');
      let extension;
      try {
        dialog.showSaveDialog = async (_window, options) => {
          extension = options.filters[0].extensions[0];
          return { canceled: false, filePath: destination };
        };
        await js(`document.querySelector('${visible} .calculator-review .mdot-actions button:last-child').click()`);
        await waitForMdot('.calculator-review [role="status"]');
        assert.equal(extension, 'xlsx');
        assert.equal((await readFile(destination)).subarray(0,2).toString(), 'PK');
      } finally {
        dialog.showSaveDialog = originalDialog;
      }
    }
  }
  await selectCalculator('Superelevation');
  assert.equal(await window.webContents.executeJavaScript("Array.from(document.querySelectorAll('.desktop-workspace input')).some(input => input.value === 'Training example')"), true);
  console.log('PASS: all seven tools open offline, Guardrail exports PDF and DXF, and switching tools preserves inputs.');
  console.log('PASS: native save bridge writes and cancels correctly; laptop/wide layout:',JSON.stringify(geometry));
  console.log('PASS: actual offline Electron worker matches native Python; LandXML, project roundtrip, PDF, ORD CSV and overlay DXF passed; remote requests blocked and renderer isolated.');
  clearTimeout(timer);app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timer);app.exit(1); });
