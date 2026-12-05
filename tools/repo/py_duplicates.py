"""The Python duplicate scan: a run of WINDOW statement lines that two files share.

It reads the function bodies of ``modules/*/py/src`` under the root: no signature, docstring,
comment or blank line. Each run of WINDOW lines, stripped of indent, is a window. Prints one JSON
object per group of files that share a window: {"places": [[file, line], ...], "first": text}.
    python tools/repo/py_duplicates.py <root> [window]
"""

import ast
import json
import sys
from collections import defaultdict
from pathlib import Path

WINDOW = 8


def body_lines(text: str) -> list[tuple[int, str]]:
    """The non-blank, non-comment lines of each function body, docstrings left out."""
    numbers: set[int] = set()
    for node in ast.walk(ast.parse(text)):
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef):
            stmts = node.body
            first = stmts[0] if stmts else None
            value = first.value if isinstance(first, ast.Expr) else None
            if isinstance(value, ast.Constant) and isinstance(value.value, str):
                stmts = stmts[1:]
            for s in stmts:
                numbers.update(range(s.lineno, (s.end_lineno or s.lineno) + 1))
    src = text.split("\n")
    stripped = ((n, src[n - 1].strip()) for n in sorted(numbers))
    return [(n, s) for n, s in stripped if s and not s.startswith("#")]


def windows(root: Path, window: int) -> dict[str, set[tuple[str, int]]]:
    found: dict[str, set[tuple[str, int]]] = defaultdict(set)
    for path in sorted(root.glob("modules/*/py/src/**/*.py")):
        rel = path.relative_to(root).as_posix()
        lines = body_lines(path.read_text(encoding="utf-8"))
        for k in range(len(lines) - window + 1):
            # A run that spans other code (a class body, a nested def) is no copy.
            if lines[k + window - 1][0] - lines[k][0] > window * 3:
                continue
            found["\n".join(s for _, s in lines[k : k + window])].add((rel, lines[k][0]))
    return found


def main(argv: list[str]) -> int:
    root = Path(argv[0])
    window = int(argv[1]) if len(argv) > 1 else WINDOW
    groups: dict[tuple[str, ...], tuple[list[tuple[str, int]], str]] = {}
    for text, places in sorted(windows(root, window).items(), key=lambda kv: min(kv[1])):
        files = tuple(sorted({f for f, _ in places}))
        if len(files) > 1 and files not in groups:
            groups[files] = (sorted(places), text.split("\n")[0])
    for _files, (places, first) in sorted(groups.items()):
        print(json.dumps({"places": places, "first": first}))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
