"""Free MDOT schedules. Only complete schedules can be printed or exported."""

import json

from . import engine, junction

TOOLS = {
    "ss2a": (engine.ss2a, 50),
    "ss3": (engine.ss3, 200),
    "junction": (junction.calculate, 50),
    "excavation": (engine.excavation, 500),
}


def application_manifest():
    return {"tables": engine.TABLES}


def dispatch_safe(tool, operation, payload_json):
    if operation != "calculate":
        raise ValueError("Unsupported MDOT operation.")
    rows = json.loads(payload_json)["rows"]
    calculate, limit = TOOLS[tool]
    if not isinstance(rows, list) or not 1 <= len(rows) <= limit:
        raise ValueError(f"Enter between 1 and {limit} records.")
    results = []
    for row in rows:
        try:
            if tool == "excavation" and (not isinstance(row.get("id"), str) or not row["id"].strip()):
                raise ValueError("Enter a pipe ID.")
            results.append({"value": calculate(row)})
        except (KeyError, TypeError, AttributeError):
            results.append({"error": "Incomplete record. Check the required fields."})
        except (ValueError, OverflowError) as error:
            results.append({"error": str(error)})
    totals = None
    if all("value" in r for r in results):
        totals = engine.totals(tool, [r["value"] for r in results])
    return {"ok": True, "result": {"rows": results, "totals": totals}}
