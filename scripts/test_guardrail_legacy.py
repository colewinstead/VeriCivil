"""Run the archived Guardrail suite against VeriCivil's maintained engine."""

from pathlib import Path
from shutil import copy2, copytree
import subprocess
import sys
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parents[1]
TESTS = ROOT / "tests" / "guardrail_legacy"
ENGINE = ROOT / "calculators" / "guardrail" / "upstream"


def main() -> int:
    with TemporaryDirectory(prefix="vericivil-guardrail-tests-") as folder:
        checkout = Path(folder)
        copytree(TESTS, checkout, dirs_exist_ok=True)
        for pattern in ("guardrail_*.py", "*.pdf"):
            for path in ENGINE.glob(pattern):
                copy2(path, checkout / path.name)
        copytree(ENGINE / "test_fixtures", checkout / "test_fixtures", dirs_exist_ok=True)
        return subprocess.call([sys.executable, "-m", "unittest", "-v"], cwd=checkout)


if __name__ == "__main__":
    raise SystemExit(main())
