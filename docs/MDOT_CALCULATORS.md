# MDOT quantities in the roadway workspace

The four tools are free on the web and in both Windows editions. No account or LandXML is required. Use **Open roadway project** to open one of the earlier JSON files. Keep the original and use **Save roadway project** to create a portable workspace copy. Opening a file replaces the current workspace after an unsaved-work prompt. Switch tools inside the workspace to add other schedules.

| Tool | Browser route | Earlier JSON | Outputs |
| --- | --- | --- | --- |
| SS-2A | /calculators/ss-2a | ss2a-project-v1 | Inlet deductions, pavement steel, schedule and print/PDF |
| SS-3 and SS-4 | /calculators/ss-3 | ss3-project-v1 | Height adjustments, concrete, steel, grate and frame schedule and print/PDF |
| Junction Boxes | /calculators/junction-boxes | jb1-project-v1, jb-project-v1 | JB-1 and JB-2, plan schematic, bar lists, print/PDF and Excel |
| Structure Excavation | /calculators/structure-excavation | StrExc version 1 | Trench and flared-end CY, print/PDF and Excel |

Select a record in the schedule to edit it. Stations, IDs and work sheet numbers remain text. Blank pipe lengths and depths can be saved as drafts. Complete the schedule before exporting. Excel formulas cover bar lengths, steel and totals for junction boxes, and trench, flared-end and project quantities for excavation. Change pipe selections and box standards in the calculator and regenerate the workbook.

## Engineering and comparison evidence

The calculation sources and test cases come from [MDOT-RWD-Apps at 877705d](https://github.com/colewinstead/MDOT-RWD-Apps/tree/877705d8854bb7380faed6795e9a6285ebf48a5d/Updated%20Source%20Code). Structure Excavation follows the modernized StrExc application. Direct comparison against the old excavation executable remains unavailable.

- The production Python modules and the separate per-tool tables live in `calculators/mdot`. Preserve the single-precision stores, addition order and pipe IDs. SS-2A and SS-3/4 use different totals conventions. JB-1 retains bar-only steel. Mixed jobs use the JB-2 totals convention.
- The original JavaScript engines, workbook writers and reference tests in `tests/mdot` are test fixtures. Only the instruction lines used by the two inlet constant checks are included. Complete disassembly remains in the referenced source. Neither binaries nor test fixtures ship in the application.
- Run `python -m unittest -v` and the checks in `.github/workflows/web.yml`. From web, `npm test` runs the production build and compares the original JavaScript, native Python and Pyodide results, then compares both workbook packages byte for byte. The original excavation workbook inspection also needs openpyxl. Run `python tests/mdot/StrExc/xlsx.test.py` for the two- and 500-pipe examples.
- Inspect the selected drawings, contract quantities, units, skew and opening conflicts. Numerical comparisons establish reproduction of the source behavior, not project approval.

## Bridge End Pavement review

[The isolated draft](../drafts/mdot/BridgeEndPave/README.md) comes from [PR 1 at 5df55ee](https://github.com/colewinstead/MDOT-RWD-Apps/tree/5df55eec17e5bb63e5c4a57a13fafbf6430a70e4/Updated%20Source%20Code/BridgeEndPave). Only its own folder was transferred. The later excavation sources remain authoritative.

The review harness retains v1 and v2 imports, detail-specific v3 records, print and text exports and twelve drawing sheets. Keep it outside the runtime and catalog until the controlling revisions, preliminary sheets, project-specific rail pairings and quantities are reviewed. In particular, BER-2 and SDBER-2 use different widths despite sharing a height. Resolve the conflicting SDBE-1 labels against project-approved sheets. A future production integration needs a Python comparison suite and shared project section. Do not distribute a new standalone HTML build.
