"""Classify changed paths for release and continuous integration workflows."""

from __future__ import annotations

import argparse
import subprocess
from pathlib import PurePosixPath


def is_documentation(path: str) -> bool:
    return PurePosixPath(path).suffix.lower() in {".md", ".rst"} or path in {"LICENSE", "LICENSE.txt"}


def documentation_only(paths: list[str]) -> bool:
    """An empty comparison does not establish that documentation changed."""
    return bool(paths) and all(is_documentation(path) for path in paths)


def requires_release(paths: list[str]) -> bool:
    """Unknown files require a release; documentation and agent tooling are exempt."""
    return any(
        not is_documentation(path) and not path.startswith((".codex/", ".agents/skills/"))
        for path in paths
    )


def changed_paths(base: str, head: str, *, merge_base: bool = False, cwd: str | None = None) -> list[str]:
    # Initial branch pushes have no parent to compare, so classify all files.
    if not base or set(base) == {"0"}:
        command = ["git", "ls-tree", "-r", "--name-only", "-z", head]
    else:
        command = ["git", "diff", "--name-only", "--no-renames", "-z"]
        if merge_base:
            command.append("--merge-base")
        command.extend([base, head, "--"])
    output = subprocess.check_output(command, cwd=cwd)
    return [path.decode("utf-8", errors="surrogateescape") for path in output.split(b"\0") if path]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True)
    parser.add_argument("--head", required=True)
    parser.add_argument("--merge-base", action="store_true")
    parser.add_argument("--documentation-only", action="store_true",
                        help="Report whether all changed paths are documentation.")
    args = parser.parse_args()
    paths = changed_paths(args.base, args.head, merge_base=args.merge_base)
    result = documentation_only(paths) if args.documentation_only else requires_release(paths)
    print("true" if result else "false")


if __name__ == "__main__":
    main()
