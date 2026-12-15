"""Compare the production dispatcher against captured MDOT quantities."""

import json
import struct
import unittest
from pathlib import Path

from vericivil_service import dispatch_safe


def compare(case):
    response = dispatch_safe(case["tool"], "calculate", json.dumps({"rows": case["rows"]}))
    if not response["ok"]:
        raise AssertionError(response)
    expected = dict(rows=[dict(value=v) for v in case["values"]], totals=case["totals"])
    unittest.TestCase().assertEqual(response["result"], expected)


class MdotTests(unittest.TestCase):
    def test_ss2a_grid(self):
        cases = json.loads(Path("tests/mdot/SS-2A/evidence/legacy-grid-results.json").read_text())[
            "cases"
        ]
        self.assertEqual(len(cases), 8)
        for sample in cases:
            sample["openings"] = [
                dict(count=n, pipeId=(12 if col else 1) + row) for n, row, col in sample["openings"]
            ]
            result = dispatch_safe("ss2a", "calculate", json.dumps({"rows": [sample]}))["result"][
                "rows"
            ][0]["value"]
            for field in ("concrete", "steel"):
                data = bytes.fromhex(sample["observed"]["rawHex"][field])
                self.assertEqual(
                    result[field], struct.unpack_from("<f", data, 4 * sample["resultIndex"])[0]
                )

    def test_invalid_records_block_totals(self):
        for tool, row in [
            ("ss2a", dict(width=1, height=0.5, length=5, pavement=False, openings=[])),
            ("ss3", dict(type="SS-4", height=1, pipeId=1)),
            ("junction", dict(type="JB-2", pipes=[])),
            ("excavation", dict(id="1", size="18", length="", depth=2, fes=1)),
        ]:
            result = dispatch_safe(tool, "calculate", json.dumps({"rows": [row]}))["result"]
            self.assertIsNone(result["totals"])
            self.assertIn("error", result["rows"][0])


if __name__ == "__main__":
    import sys

    for case in json.load(sys.stdin):
        compare(case)
