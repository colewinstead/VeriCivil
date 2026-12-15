# Moving from Guardrail Calculator

Guardrail is maintained in [VeriCivil](https://github.com/colewinstead/VeriCivil). Use [Guardrail in your browser](https://vericivil.com/calculators/guardrail) or open the Guardrail tab in either [Windows edition](https://github.com/colewinstead/VeriCivil/releases/latest).

## Choose a Windows download

Both editions include offline calculations, PDF reports, DXF and LandXML. The Windows x64 installers are unsigned. The old standalone Guardrail executable does not upgrade itself into either application.

- For VeriCivil, choose the installer starting with `VeriCivil-Superelevation-`.
- For Roadway Design Calculator, choose the installer starting with `Superelevation-Calculator-`. Existing Superelevation Calculator installations retain their installation identity and update channel.
- Installed editions prompt before updates. Replace portable ZIP builds manually.

In the browser, calculations, projects and PDF reports remain free. DXF and LandXML require Pro.

## Move a project safely

1. Keep the original inputs, project files, LandXML, PDFs and drawings together. Record unsaved desktop inputs before closing the standalone program.
2. Use **Open roadway project** for an existing VeriCivil Guardrail JSON project. For a standalone calculation without a project file, enter the original inputs in the Guardrail tab.
3. Compare the facility, clear-zone criteria, crossing distance, terminal, near and opposing lengths, rounding and report appendices. Check drawing units, alignment, layout and both bridge stations. Review affected placement again if the source XML changes.
4. Use **Save roadway project** to make a separate copy. Reopen it and verify the recalculated values. Keep original files for rollback. The former executable cannot open a unified workspace.

For historical work, retain [v9.0.4](https://github.com/colewinstead/Guardrail-Calculator/releases/tag/v9.0.4) and its [source](https://github.com/colewinstead/Guardrail-Calculator/tree/bab5f558c475c8579ca0af53bb6665d36131e7a4). The SHA-256 of `guardrail-v9.0.4.exe` is `e7ed2c32e4cdc35e8c3053dc07df03b19b5d756c7cbf0478f2a8e7ea0363d92c`. Use the original inputs to reproduce prior results. Report differences in [VeriCivil Issues](https://github.com/colewinstead/VeriCivil/issues).

## Release evidence

- [v1.14.0](https://github.com/colewinstead/VeriCivil/releases/tag/v1.14.0) shipped the shared workspace. The published browser runtime passed the Guardrail Pyodide suite including 2,592 baseline cases. The original 108 tests passed against the maintained modules.
- Both released Windows application bundles passed the offline worker tests including project recovery, Guardrail PDF and DXF output and tool switching.
- [Windows upgrade acceptance](https://github.com/colewinstead/VeriCivil/actions/runs/49464373799) exercised both published v1.13.6 installers through v1.14.0, including the neutral rename, coexistence, restart, saved files, recovery and uninstall.
- The standalone installer proposal was [superseded by consolidation](https://github.com/colewinstead/VeriCivil/issues/161). See the [maintenance guide](GUARDRAIL_BROWSER.md) for regression checks and engineering limitations.
- The live browser passed calculation, legacy and shared project, 3R validation, PDF appendix, unsaved navigation, layout and console checks with the updated smoke selector. The site uses the verified Linux-built browser archive because Windows Vinext emitted local font paths.
- [Migration instructions](https://github.com/colewinstead/Guardrail-Calculator/issues/22) are pinned in the read-only repository. A second download after archival matched the v9.0.4 SHA-256 above.
