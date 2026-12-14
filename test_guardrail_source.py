"""Ensure the maintained Guardrail runtime retains reference assets and provenance."""

import hashlib
import json
import unittest

from calculators.catalog import browser_runtime_manifest
from calculators.guardrail.service import UPSTREAM


class GuardrailSourceTests(unittest.TestCase):
    def test_reference_assets_match_the_recorded_release(self):
        provenance = json.loads((UPSTREAM / "source.json").read_text(encoding="utf-8"))
        self.assertEqual(provenance["commit"], "bab5f558c475c8579ca0af53bb6665d36131e7a4")
        for name in ("LICENSE", "GR-4.pdf", "GR-4a.pdf", "gr manual.pdf", "test_fixtures/phase3_baseline.json"):
            self.assertEqual(hashlib.sha256((UPSTREAM / name).read_bytes()).hexdigest(), provenance["sha256"][name])

    def test_runtime_stages_the_maintained_drawing_and_report_modules(self):
        bundle = browser_runtime_manifest()["calculators"]["guardrail"]
        for name in ("guardrail_pdf_math", "guardrail_alignment", "guardrail_landxml", "guardrail_drawing", "guardrail_dxf"):
            self.assertIn(f"calculators/guardrail/upstream/{name}.py", bundle["modules"])
        self.assertIn("matplotlib", bundle["pyodide_packages"])
        self.assertIn("ezdxf==1.4.4", bundle["micropip_packages"])
