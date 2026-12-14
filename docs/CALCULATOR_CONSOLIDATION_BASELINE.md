# Calculator consolidation baseline

Phase 1 records the source revisions, test evidence and acceptance checks for the shared VeriCivil workspace. The migration preserves the engineering behavior of these revisions. The [consolidation issue](https://github.com/colewinstead/VeriCivil/issues/155) tracks this baseline.

## Source revisions

| Source | Revision | Role |
| --- | --- | --- |
| VeriCivil | [v1.13.6](https://github.com/colewinstead/VeriCivil/tree/2819f1c9399c49b142beb1cde15bad62e670ce6f) | Superelevation, Crushed Stone Base and existing browser Guardrail workflows |
| Guardrail Calculator | [v9.0.4](https://github.com/colewinstead/Guardrail-Calculator/tree/bab5f558c475c8579ca0af53bb6665d36131e7a4) | Standalone calculations, PDF reports, DXF modes and LandXML placement |
| MDOT-RWD-Apps | [877705d](https://github.com/colewinstead/MDOT-RWD-Apps/tree/877705d8854bb7380faed6795e9a6285ebf48a5d) | JB-1/JB-2, SS-2A, SS-3/SS-4 and Structure Excavation |
| Bridge End Pavement | [5df55ee](https://github.com/colewinstead/MDOT-RWD-Apps/tree/5df55eec17e5bb63e5c4a57a13fafbf6430a70e4) | Draft baseline from [PR #1](https://github.com/colewinstead/MDOT-RWD-Apps/pull/1). Reconcile separately with the later Structure Excavation work. |

The Guardrail checkout used for testing had Git tree `e91600c38a7c16591ca3713bf43a4367f7628084`, which matches the v9.0.4 release tree. VeriCivil's existing import remains v9.0.2. The [release comparison](https://github.com/colewinstead/Guardrail-Calculator/compare/v9.0.2...v9.0.4) shows version, documentation and icon changes. The MDOT Structure Excavation baseline is the existing [StrExc.html](https://github.com/colewinstead/MDOT-RWD-Apps/blob/877705d8854bb7380faed6795e9a6285ebf48a5d/StrExc.html) and its editable sources.

## Test results

Runs used Windows x64, Python 3.14.9 and Node 24.15.0. Both Python suites used VeriCivil's `requirements-lock.txt` in an isolated environment with `PYTHONUTF8=1`. Browser checks for the MDOT tools used Chrome and temporary source archives.

| Check | Result |
| --- | --- |
| VeriCivil `python -m unittest -v` | 368 tests, 365 passed and 3 skipped. The skips require a private ORD file, restricted source PDF or local source workbook. |
| VeriCivil `npm exec tsc -- --noEmit` | Passed. |
| VeriCivil `npm run lint` | Passed with one existing React Hooks warning in `CalculatorApp.tsx`. |
| VeriCivil `npm test` | Passed. Includes the production build, 69 Node tests and Superelevation, Crushed Stone Base and Guardrail Pyodide parity. |
| VeriCivil `npm run test:guardrail:browser` | Failed the renderer-console assertion on Windows in both development and production preview. Chromium rejected `file://` font URLs emitted by Vinext. The test reached the final console check after exercising the calculator, JSON and PDF workflows. |
| VeriCivil `npm run desktop:test` | 15 passed. |
| VeriCivil `npm run desktop:build` and `npm run desktop:test:offline` | Passed for both existing Windows editions. Verified recovery, LandXML, project round trips, PDF, ORD CSV and overlay DXF with network access blocked. |
| Guardrail `python -m unittest -v` | 108 passed, including the unchanged numerical, report and drawing fingerprints. |
| MDOT `node --test` across the five calculation test files on main | 31 passed. |
| MDOT `xlsx.test.py` for JB and StrExc | Passed. JB ran 3 tests. StrExc checked workbooks for 2 and 500 pipes. |
| MDOT `browser.test.cjs` for each tool on main | All four passed in Chrome from isolated HTML files. |
| Bridge End Pavement calculation and browser checks | 16 calculation tests passed. Standalone Chrome smoke passed, including v1/v2 projects and 12 embedded sheets. |

## Acceptance cases for later phases

- **Superelevation.** Use `tests/fixtures/`, `test_super_exports.py`, `test_super_pdf.py`, `test_web_service.py` and `test_landxml_coordinate_system.py` for stationing, legacy projects, ORD CSV, PDF, DXF and coordinate transforms. Preserve the existing cases for restricted local source materials.
- **Guardrail.** Retain `test_fixtures/phase3_baseline.json` and upstream `test_guardrail_architecture.py` for 2,592 numerical values, 12 PDF cases and 12 drawing fingerprints. Use `test_guardrail_dxf.py` and `test_guardrail_landxml.py` for drawing entities, units, unsupported geometry and station equations. Compare native and Pyodide report contents and layouts because renderer versions differ.
- **JB-1 and JB-2.** Preserve the 88 legacy comparison values plus the separate bar-only steel rule, the 18 JB-2 pipe choices, mixed jobs and formula-based Excel output.
- **SS-2A and SS-3/SS-4.** Preserve the recorded float32 comparisons and each tool's own pipe IDs, tables, totals and report scope. SS-2A has eight recorded input cases and 16 compared quantities. SS-3/SS-4 have 46 cases and 168 compared quantities.
- **Structure Excavation.** Use the modernized app and its 20 pipe sizes, 540 calculation combinations and sample and large workbook checks. Preserve unfinished JSON rows and workbook formulas. Live comparison with the original executable remains unverified.
- **Bridge End Pavement.** Retain draft fixtures, both project formats, drawing families, printed reports and text export. The draft tests establish a comparison baseline. Verify the selected drawing revisions before release.

Keep software regression results with their source revisions. Existing comparisons do not replace project-specific engineering review.
