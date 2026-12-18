"""Adapter parity with the upstream corrected baseline, not engineering approval."""

import hashlib
from io import BytesIO, TextIOWrapper
import itertools
import json
from pathlib import Path
import unittest

from calculators.guardrail import service
from guardrail_design import DEFAULT_L1_FT
from pypdf import PdfReader
import vericivil_service
import ezdxf

FIXTURE = json.loads((service.UPSTREAM / "test_fixtures/phase3_baseline.json").read_text())


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def request(operation, values=None, **payload):
    return service.dispatch(operation, json.dumps({"values": values or service.DEFAULTS.copy(), **payload}))


class GuardrailBrowserTests(unittest.TestCase):
    def test_full_2592_case_boundary_matches_upstream_digest(self):
        outputs = []
        for speed, adt, (LA, L2, L2_opp), L1, terminal, flare in itertools.product(
            (30, 35, 40, 45, 50, 55, 60, 65, 70), (0, 749, 750, 1000, 1500, 5000, 6000, 10000),
            ((30, 10, 22), (28, 10, 22), (5, 10, 22)), (0, DEFAULT_L1_FT), (0, 25), (0, 13, 30),
        ):
            values = {**service.DEFAULTS, "offset_source": "direct", "LA": str(LA), "L2": str(L2),
                      "lane_width": str(L2_opp - L2), "L1_mode": "custom", "L1": str(L1),
                      "terminal_mode": "custom", "terminal": str(terminal), "flare_rate": str(flare),
                      "speed": str(speed), "adt": str(adt)}
            outputs.append(request("calculate", values)["results"])
        self.assertEqual(len(outputs), 2592)
        self.assertEqual(digest(outputs), FIXTURE["engineering"])

    def test_project_pdf_includes_only_current_valid_installations(self):
        values = {**service.DEFAULTS, "include_appendices": "no", "pdf_style": "1"}
        rows = [
            {"name": "Mainline west", "station": "12+00", "side": "Both sides", "status": "Calculated", "values": values},
            {"name": "Ramp connection", "status": "Awaiting calculation", "values": values},
            {"name": "Invalid median", "status": "Calculated", "values": {**values, "speed": ""}},
        ]
        combined = request("export_project_pdf", installations=rows)
        pdf = PdfReader(BytesIO(combined["content"]))
        summary = " ".join(pdf.pages[0].extract_text().split())
        self.assertIn("Mainline west", summary)
        self.assertIn("12+00", summary)
        self.assertIn("Final design outputs by installation", summary)
        for label in ("A - Near Side", "B - Near Rail", "C - Opposing Side", "D - Opposing Rail"):
            self.assertIn(label, summary)
        for length in ("130.6458", "87.5000", "55.6458", "12.5000"):
            self.assertIn(length, summary)
        self.assertNotIn("84.8693", summary)
        self.assertNotIn("Both sides", summary)
        self.assertIn("Awaiting calculation", summary)
        self.assertIn("Needs review", summary)
        sheets = " ".join(page.extract_text() for page in pdf.pages[1:])
        self.assertIn("Mainline west", sheets)
        self.assertNotIn("Both sides", sheets)
        self.assertNotIn("Ramp connection", sheets)
        self.assertNotIn("Invalid median", sheets)
        named = request("export_pdf", values, installation_name="Mainline west")
        self.assertEqual(named["filename"], "guardrail-calculations-Mainline-west.pdf")
        self.assertEqual(len(pdf.pages), 1 + len(PdfReader(BytesIO(named["content"])).pages))
        with self.assertRaisesRegex(ValueError, "at least one valid"):
            request("export_project_pdf", installations=rows[1:])

    def test_combined_pdf_puts_distinct_references_after_all_sheets(self):
        values = {**service.DEFAULTS, "pdf_style": "1", "include_appendices": "yes"}
        rows = [
            {"name": "Bridge No. 101", "status": "Calculated", "values": values},
            {"name": "Bridge No. 102", "status": "Calculated", "values": values},
            {"name": "Bridge No. 103", "status": "Calculated", "values": {
                **values, "facility": "divided_highway", "opposing_distance_mode": "calculated",
            }},
        ]
        result = request("export_project_pdf", installations=rows, project="SR 49 Widening",
                         project_number="12345", county="Rankin")
        pages = [" ".join(page.extract_text().split()) for page in PdfReader(BytesIO(result["content"])).pages]
        for page in pages[:4]:
            self.assertIn("SR 49 Widening", page)
            self.assertIn("12345", page)
        metadata_styles = []
        def visit(text, _cm, _tm, font, size):
            if text.strip() == "SR 49 Widening" and font:
                metadata_styles.append((font.get("/BaseFont"), size))

        PdfReader(BytesIO(result["content"])).pages[1].extract_text(visitor_text=visit)
        self.assertIn(("/Helvetica-Bold", 10), metadata_styles)
        self.assertIn("Bridge No. 103", pages[3])
        self.assertIn("APPENDIX A MDOT Roadway Design Manual Reference", pages[4])
        for title in ("MDOT Roadway Design Manual Reference", "MDOT Standard Plan GR-4a", "MDOT Standard Plan GR-4"):
            self.assertEqual(sum(page.startswith("APPENDIX ") and f" {title} " in page for page in pages), 1)

    def test_appendix_highlights_selected_runout_cells(self):
        values = {**service.DEFAULTS, "pdf_style": "1", "speed": "60", "adt": "5000"}
        other = {**values, "speed": "45", "adt": "1000", "include_appendices": "no"}
        excluded = {**values, "speed": "70", "adt": "10000"}
        rows = [
            {"name": "First", "status": "Calculated", "values": values},
            {"name": "Same cell", "status": "Calculated", "values": values},
            {"name": "Second cell", "status": "Calculated", "values": other},
            {"name": "Pending", "status": "Awaiting calculation", "values": excluded},
        ]

        def highlighted_cells(report):
            pages = [page for page in PdfReader(BytesIO(report["content"])).pages
                     if "Highlighted cells show the runout lengths" in page.extract_text()]
            self.assertEqual(len(pages), 1)
            self.assertIn("Table 9-6-A", pages[0].extract_text())
            operations = pages[0].get_contents().operations
            return {tuple(round(float(value), 2) for value in args)
                    for (args, operator), (_, following) in zip(operations, operations[1:])
                    if operator == b"re" and following == b"B*"}

        cell_250 = (176.48, 549.88, 50.91, 15.48)
        cell_135 = (230.39, 494.41, 48.36, 15.48)
        self.assertEqual(highlighted_cells(request("export_pdf", values)), {cell_250})
        self.assertEqual(highlighted_cells(request("export_project_pdf", installations=rows)), {cell_250, cell_135})

    def test_clearzone_and_divided_linked_manual_modes(self):
        from guardrail_engine import resolve_clear_zone
        for criteria, slope, selection, adt in itertools.product(("new_construction", "3r"), ("6:1_or_flatter", "5:1_to_4:1"),
                ("min", "mid", "max", "custom"), (749, 750, 1500, 1501, 6000, 6001)):
            values = {**service.DEFAULTS, "slope": slope, "clear_zone_selection": selection,
                      "clear_zone_criteria": criteria, "custom_clear_zone": "90", "adt": str(adt)}
            self.assertEqual(request("calculate", values)["LA"], resolve_clear_zone(60, adt, slope, selection, 90, criteria=criteria))
        divided = {**service.DEFAULTS, "facility": "divided_highway", "opposing_distance_mode": "calculated"}
        self.assertEqual(request("calculate", divided)["roadway"]["L2_opp"], 98)
        divided["lane_width"] = "11.12345678"
        self.assertEqual(request("calculate", divided)["roadway"]["L2_opp"], 10 + 4 * 11.12345678 + 40)
        divided.update(opposing_distance_mode="manual", added_distance="17.25")
        self.assertEqual(request("calculate", divided)["roadway"]["L2_opp"], 27.25)

    def test_strict_numeric_and_selection_validation(self):
        for field, value in (("adt", "6,00"), ("adt", "NaN"), ("adt", "1e999"), ("adt", ""),
                             ("L2", "10 ft"), ("speed", "60.5"), ("flare_rate", "99"),
                             ("facility", "unknown"), ("clear_zone_criteria", "unknown"), ("pdf_style", "4"), ("calculation_date", "2026-02-30"),
                             ("calculation_date", "20261108"), ("calculation_date", "2026-W45-7")):
            response = service.dispatch_safe("calculate", json.dumps({"values": {**service.DEFAULTS, field: value}}))
            self.assertFalse(response["ok"], (field, value))
        self.assertEqual(request("calculate", {**service.DEFAULTS, "adt": "6,000"}), request("calculate"))
        with self.assertRaisesRegex(ValueError, "whole number"):
            request("calculate", {**service.DEFAULTS, "facility": "divided_highway", "lanes_this": "1.5"})

    def test_project_round_trip_recalculates_and_preserves_modes(self):
        values = {**service.DEFAULTS, "facility": "divided_highway", "added_distance": "13",
                  "L1_mode": "custom", "L1": "0", "terminal_mode": "custom", "terminal": "0",
                  "offset_source": "clearzone", "clear_zone_selection": "custom", "custom_clear_zone": "9",
                  "project": "A <b>B</b> & C", "include_appendices": "no", "pdf_style": "2"}
        saved = request("project_save", values)
        document = json.loads(saved["content"])
        self.assertNotIn("results", document)
        document["results"] = {"A": 9999999}
        loaded = request("project_load", content=json.dumps(document))
        self.assertEqual(loaded["values"], values)
        self.assertEqual(loaded["calculation"], request("calculate", values))
        self.assertFalse(loaded["engine_changed"])
        document["source_commit"] = "older-revision"
        self.assertTrue(request("project_load", content=json.dumps(document))["engine_changed"])

    def test_clear_zone_criteria_projects_validation_and_pdf(self):
        values = {**service.DEFAULTS, "clear_zone_criteria": "3r", "include_appendices": "no"}
        saved = request("project_save", values)
        loaded = request("project_load", content=saved["content"])
        self.assertEqual(loaded["values"]["clear_zone_criteria"], "3r")
        self.assertEqual(loaded["calculation"]["LA"], 14)
        pdf = PdfReader(BytesIO(request("export_pdf", {**values, "job_number": "001234/301000"}, county="Rankin")["content"]))
        text = " ".join(" ".join(page.extract_text() for page in pdf.pages).split())
        self.assertIn("Table 12-2-B - 3R Rural Non-Freeway", text)
        self.assertIn("Recoverable fill slopes, non-curbed facilities only", text)
        self.assertIn("Project Number 001234/301000", text)
        self.assertIn("County Rankin", text)
        invalid = service.dispatch_safe("calculate", json.dumps({"values": {**values, "speed": "70"}}))
        self.assertFalse(invalid["ok"])
        self.assertIn("3R clear-zone lookup", invalid["error"]["message"])

    def test_legacy_project_defaults_to_new_construction(self):
        legacy = json.loads(request("project_save")["content"])
        legacy["values"].pop("clear_zone_criteria", None)
        legacy["source_commit"] = "c5df84ad9376442e6ba0cac1d37611a3cd34df2b"
        loaded = request("project_load", content=json.dumps(legacy))
        self.assertEqual(loaded["values"]["clear_zone_criteria"], "new_construction")
        self.assertEqual(loaded["calculation"]["LA"], 28)
        self.assertTrue(loaded["engine_changed"])

    def test_project_rejects_invalid_or_future_content(self):
        good = json.loads(request("project_save")["content"])
        invalid = ["", "[]", "null", "{", "x" * (service.MAX_PROJECT_BYTES + 1)]
        for changes in ({"version": 2}, {"version": True}, {"format": "other"}, {"values": {}},
                        {"values": {**service.DEFAULTS, "adt": "bad"}},
                        {"values": {**service.DEFAULTS, "project": "x" * 1001}},
                        {"values": {**service.DEFAULTS, "L2": True}}):
            invalid.append(json.dumps({**good, **changes}))
        for content in invalid:
            self.assertFalse(service.dispatch_safe("project_load", json.dumps({"content": content}))["ok"])

    def test_pdf_styles_and_both_facility_appendices(self):
        for facility in ("two_lane_two_way", "divided_highway"):
            for style in ("1", "2", "3"):
                values = {**service.DEFAULTS, "facility": facility, "opposing_distance_mode": "calculated",
                          "pdf_style": style, "project": "Synthetic browser parity case", "include_appendices": "no"}
                sheet = PdfReader(BytesIO(request("export_pdf", values)["content"]))
                self.assertEqual(len(sheet.pages), int(style))
                self.assertIn("Synthetic browser parity case", sheet.pages[0].extract_text())
                text = " ".join(page.extract_text() for page in sheet.pages)
                results = request("calculate", values)["results"]
                for key in ("A", "B", "C", "D"):
                    self.assertIn(f"{results[key]:.4f}", text)
            values["include_appendices"] = "yes"
            package = PdfReader(BytesIO(request("export_pdf", values)["content"]))
            self.assertEqual(len(package.pages), 8)
            self.assertIn("Divided Highways" if facility == "divided_highway" else "Two-Lane, Two-Way", str(package.outline))

    def test_dispatch_is_free_and_unknown_operations_fail(self):
        response = vericivil_service.dispatch_safe("guardrail", "calculate", json.dumps({"values": service.DEFAULTS}))
        self.assertTrue(response["ok"])
        self.assertFalse(service.dispatch_safe("unknown_operation", json.dumps({"values": service.DEFAULTS}))["ok"])

    def test_drawing_operations_require_access(self):
        for operation in ("inspect_landxml", "export_dxf"):
            for entitlement in (None, {"plan": "free"}, {"plan": "pro", "status": "unavailable"}):
                response = vericivil_service.dispatch_safe(
                    "guardrail", operation, json.dumps({"entitlement": entitlement})
                )
                self.assertFalse(response["ok"])
                self.assertEqual(response["error"]["type"], "EntitlementRequiredError")

    def test_standalone_dxf_matches_upstream_geometry_and_metadata(self):
        from guardrail_design import ENGINEERING_FONT_FILE, ENGINEERING_TEXT_STYLE, DividedLayout
        from guardrail_drawing import build_drawing, drawing_inputs, standalone_placement
        from guardrail_models import DrawingExportConfiguration

        values = {**service.DEFAULTS, "facility": "divided_highway", "opposing_distance_mode": "calculated",
                  "offset_source": "direct", "LA": "110"}
        for layout in DividedLayout:
            exported = request("export_dxf", values, entitlement={"plan": "pro"},
                               drawing={"divided_layout": layout.value})
            doc = ezdxf.read(TextIOWrapper(BytesIO(exported["content"]), encoding="cp1252"))
            snapshot = service.snapshot(values)
            config = DrawingExportConfiguration(standalone_placement(snapshot, 100), layout)
            expected = build_drawing(drawing_inputs(snapshot, config)).records
            entities = list(doc.modelspace())
            self.assertEqual(len(entities), len(expected))
            self.assertEqual(doc.dxfversion, "AC1015")
            self.assertEqual(doc.header["$INSUNITS"], 2)
            self.assertEqual(doc.styles.get(ENGINEERING_TEXT_STYLE).dxf.font, ENGINEERING_FONT_FILE)
            for entity, record in zip(entities, expected, strict=True):
                self.assertEqual(entity.dxftype(), record[0])
                if record[0] == "LINE":
                    self.assertEqual((*tuple(entity.dxf.start)[:2], *tuple(entity.dxf.end)[:2], entity.dxf.layer), record[1:])
                else:
                    self.assertEqual((entity.dxf.text, entity.dxf.height, entity.dxf.layer), record[3:6])

    def test_landxml_selection_is_bound_to_source_and_preserves_survey_units(self):
        xml = """<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2">
          <Units><Imperial linearUnit="US survey foot"/></Units><Alignments>
            <Alignment name="Twin"><CoordGeom><Spiral/></CoordGeom></Alignment>
            <Alignment name="Twin" staStart="100"><CoordGeom>
              <Line length="5000"><Start>10000 20000</Start><End>10000 25000</End></Line>
            </CoordGeom></Alignment>
            <Alignment name="Twin" staStart="100"><CoordGeom>
              <Line length="5000"><Start>30000 40000</Start><End>30000 45000</End></Line>
            </CoordGeom></Alignment>
          </Alignments></LandXML>"""
        pro = {"plan": "pro"}
        inspected = request("inspect_landxml", entitlement=pro, content=xml)
        self.assertEqual([entry["index"] for entry in inspected["alignments"]], [0, 1])
        self.assertIn("Spiral", inspected["rejected_alignments"][0])
        config = {"mode": "landxml", "content": xml, "sha256": inspected["sha256"],
                  "alignment_index": 1, "bridge_start": "20+00", "bridge_end": "21+00"}
        values = {**service.DEFAULTS, "offset_source": "direct", "LA": "110"}
        data = request("export_dxf", values, entitlement=pro, drawing=config)["content"]
        doc = ezdxf.read(TextIOWrapper(BytesIO(data), encoding="cp1252"))
        self.assertEqual(doc.header["$INSUNITS"], 21)
        self.assertTrue(all(line.dxf.start.x >= 40000 for line in doc.modelspace().query("LINE")))
        for changes, message in (
            ({"content": xml + "\n"}, "LandXML changed"),
            ({"alignment_index": True}, "valid Guardrail LandXML alignment"),
            ({"bridge_end": "19+00"}, "greater than"),
            ({"bridge_start": "1+00"}, "before bridge start"),
        ):
            with self.assertRaisesRegex(ValueError, message):
                request("export_dxf", values, entitlement=pro, drawing={**config, **changes})
        with self.assertRaisesRegex(ValueError, "document type"):
            request("inspect_landxml", entitlement=pro, content="<!DOCTYPE LandXML>" + xml)


if __name__ == "__main__":
    unittest.main()
