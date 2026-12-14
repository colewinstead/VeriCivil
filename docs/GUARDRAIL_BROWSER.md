# Guardrail calculator integration

VeriCivil maintains the Guardrail Python engine, PDF reports, LandXML reader and DXF writer. The code in `calculators/guardrail/upstream/` came from [Guardrail Calculator v9.0.4](https://github.com/colewinstead/Guardrail-Calculator/tree/bab5f558c475c8579ca0af53bb6665d36131e7a4). Its `source.json` records the original revision and file hashes for provenance. The original MIT license and MDOT reference PDFs are retained. The MIT license covers the Guardrail software. Agency PDFs retain their own status.

## Use Guardrail in the roadway workspace

Open the Guardrail tab on the web or in either Windows edition. The workspace saves Guardrail inputs, drawing settings and any selected LandXML alongside other calculator sections. It opens the older Guardrail JSON format and saves a new workspace copy. Calculations run again from the inputs when a project is reopened.

Calculations, PDF reports and project files are free on the web. DXF and LandXML require Pro on the web. Both Windows editions offer them offline. Opening a mixed project on the free web tier preserves sections and sources that require Pro.

Choose **DXF drawing (Beta)** and select standalone or LandXML placement. Standalone uses a 100-foot bridge length by default. For an overlay, select a file or choose **Use project LandXML**. Select a supported alignment and enter both bridge stations. If the project's shared source changes, inspect the new source and confirm the alignment and stations before exporting again. Guardrail validates line and circular arc placement in feet or US survey feet and reports rejected alignments. LandXML supplies drawing placement. The length calculations and PDF are independent of drawing geometry.

## Maintain and verify

- Keep the shared calculation and drawing modules in Python. Keep browser and desktop presentation and transport in VeriCivil's adapters.
- Preserve original comparison fixtures, reference material, engineering limitations and PDF styles. Update the Guardrail engine version when its engineering behavior changes.
- Run `python -m unittest -v` and `python scripts/test_guardrail_legacy.py` from the repository root on Windows. The second command stages the original test-only GUI harness alongside the maintained engine in a temporary directory. It uses no separate Git checkout.
- From `web`, run `npm exec tsc -- --noEmit`, `npm run lint` and `npm test`. The Pyodide suite checks the 2,592 numerical cases, report layouts and optional appendices, supported alignment selection, and DXF entities and unit codes.
- Run the standalone render check with the development or preview server running. Set `GUARDRAIL_TEST_URL` to the Guardrail route when it uses a port other than 3001. The check is `npm run test:guardrail:browser`.

The tested cases establish software regression evidence. Review the governing criteria, clear-zone choices, terminal and opposing geometry, drawing units and coordinates for each engineering project.
