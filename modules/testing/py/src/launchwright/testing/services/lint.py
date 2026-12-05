"""The Python AST check of `lw test lint`.

Ruff has no plugin API, so the rules it cannot express live here: `asyncio.sleep` with an
argument above 0, `mock.patch` of Launchwright code, the 12-row parametrize limit, a test
docstring that restates the test name, and the direct-time baseline.
"""

from __future__ import annotations

import ast
import json
import re
import sys
import traceback
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path

TIERS = ("unit", "contract", "integration", "guards", "e2e", "live")
CLOCK_IMPLEMENTATION = "modules/kernel/py/src/launchwright/kernel/clock.py"
MAX_PARAMETRIZE_ROWS = 12

DIRECT_TIME_CALLS = {
    "time.time": "time.time()",
    "time.sleep": "time.sleep()",
    "time.monotonic": "time.monotonic()",
    "time.perf_counter": "time.perf_counter()",
    "datetime.datetime.now": "datetime.now()",
    "datetime.datetime.utcnow": "datetime.utcnow()",
}

#: Words that a restated docstring may add without adding a fact.
FILLER_WORDS = frozenset({"test", "tests", "it", "should", "a", "an", "the"})

RESTATED_FIX = (
    "the docstring repeats the test name: delete the docstring, or say what the name cannot,"
    " such as a reason, a unit or a source (spec 2.14)"
)

SLEEP_FIX = (
    "replace the wait with await clock.advance(seconds) from the clock fixture, or in sync code"
    " pass clock.step as the sleep function (rule T7)"
)


@dataclass(frozen=True)
class Finding:
    path: str
    line: int
    code: str
    message: str


@dataclass
class Baseline:
    """`tests-baseline.json` of the repository at `root`."""

    root: Path
    direct_time: set[str] = field(default_factory=set)

    @classmethod
    def load(cls, root: Path) -> Baseline:
        file = root / "tests-baseline.json"
        if not file.exists():
            return cls(root)
        raw = json.loads(file.read_text())
        return cls(root, set(raw.get("directTime", [])))


def _relative(path: Path, root: Path) -> str:
    return path.resolve().relative_to(root.resolve()).as_posix()


def _is_module_source(rel: str) -> bool:
    parts = rel.split("/")
    return len(parts) > 3 and parts[0] == "modules" and parts[2] == "py" and parts[3] == "src"


def _is_tier_test(rel: str) -> bool:
    parts = rel.split("/")
    for at in range(len(parts) - 1, 0, -1):
        if parts[at - 1] == "tests":
            return parts[at] in TIERS
    return False


def _aliases(tree: ast.AST) -> dict[str, str]:
    """Map each imported local name to its qualified name."""
    names: dict[str, str] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for item in node.names:
                names[item.asname or item.name.split(".")[0]] = (
                    item.name if item.asname else item.name.split(".")[0]
                )
        elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            for item in node.names:
                names[item.asname or item.name] = f"{node.module}.{item.name}"
    return names


def _qualified(node: ast.expr, aliases: dict[str, str]) -> str | None:
    parts: list[str] = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if not isinstance(node, ast.Name):
        return None
    parts.append(aliases.get(node.id, node.id))
    return ".".join(reversed(parts))


def _is_zero(node: ast.expr) -> bool:
    return (
        isinstance(node, ast.Constant) and isinstance(node.value, int | float) and node.value == 0
    )


def _calls(tree: ast.AST, aliases: dict[str, str]) -> Iterator[tuple[ast.Call, str]]:
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            name = _qualified(node.func, aliases)
            if name is not None:
                yield node, name


def _check_source(rel: str, tree: ast.AST) -> list[Finding]:
    found: list[Finding] = []
    for call, name in _calls(tree, _aliases(tree)):
        what = DIRECT_TIME_CALLS.get(name)
        if name == "asyncio.sleep" and not (call.args and _is_zero(call.args[0])):
            what = "asyncio.sleep(n)"
        if what is not None:
            found.append(
                Finding(
                    rel,
                    call.lineno,
                    "lw/no-direct-time",
                    f"read time through the Clock of launchwright.kernel: call clock.now(), "
                    f"clock.timestamp() or await clock.sleep(seconds) "
                    f"instead of {what} (spec 2.9.4)",
                )
            )
    return found


def _module_lists(tree: ast.AST) -> dict[str, ast.expr]:
    """The module-level names bound to a list or tuple literal: ``ROWS = [...]``."""
    names: dict[str, ast.expr] = {}
    for node in tree.body if isinstance(tree, ast.Module) else []:
        if isinstance(node, ast.Assign) and len(node.targets) == 1:
            target, value = node.targets[0], node.value
        elif isinstance(node, ast.AnnAssign) and node.value is not None:
            target, value = node.target, node.value
        else:
            continue
        if isinstance(target, ast.Name) and isinstance(value, ast.List | ast.Tuple):
            names[target.id] = value
    return names


def _table_rows(table: ast.expr, lists: dict[str, ast.expr]) -> int | None:
    """The rows of a literal table, or of a module-level name bound to one. None when unknown."""
    if isinstance(table, ast.Name):
        table = lists.get(table.id, table)
    if not isinstance(table, ast.List | ast.Tuple):
        return None
    if any(isinstance(e, ast.Starred) for e in table.elts):
        return None
    return len(table.elts)


def _words(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", text.lower())) - FILLER_WORDS


def restates(text: str, name: str) -> bool:
    """True when every word of ``text`` is a word of ``name``.

    Both sides are lowercased and split on every character but a letter or a digit, and the
    words of ``FILLER_WORDS`` are dropped first.
    """
    return _words(text) <= _words(name)


def _restated_docstrings(rel: str, tree: ast.AST) -> Iterator[Finding]:
    for node in ast.walk(tree):
        if not isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef):
            continue
        doc = ast.get_docstring(node, clean=False)
        if node.name.startswith("test") and doc is not None and restates(doc, node.name):
            yield Finding(rel, node.body[0].lineno, "lw-test/no-restated-name", RESTATED_FIX)


def _check_test(rel: str, tree: ast.AST) -> list[Finding]:
    found: list[Finding] = list(_restated_docstrings(rel, tree))
    lists = _module_lists(tree)
    for call, name in _calls(tree, _aliases(tree)):
        if name == "time.sleep" or (
            name == "asyncio.sleep" and not (call.args and _is_zero(call.args[0]))
        ):
            found.append(Finding(rel, call.lineno, "lw-test/no-real-sleep", SLEEP_FIX))
        elif name == "pytest.importorskip":
            found.append(
                Finding(
                    rel,
                    call.lineno,
                    "lw-test/no-skip",
                    "install the dependency in the module's dev group, move the test to the live "
                    "tier, or use pytest.mark.xfail(strict=True, reason='SPEC-ID: text') "
                    "(spec 2.13)",
                )
            )
        elif _unseeded_random(call, name):
            found.append(
                Finding(
                    rel,
                    call.lineno,
                    "lw-test/no-random",
                    f"replace {name}() with seeded_random() from launchwright.testing, or pass a "
                    "seed such as random.Random(seed) with the seed fixture; "
                    "the seed is the run seed (spec 2.9.5)",
                )
            )
        elif name.rsplit(".", 1)[-1] == "patch" and _patches_launchwright(call):
            found.append(
                Finding(
                    rel,
                    call.lineno,
                    "lw-test/no-patch-launchwright",
                    "replace the patch with a container binding: bind a fake in the app scope "
                    "or pass an option to the driver (spec 2.14)",
                )
            )
        elif name.rsplit(".", 1)[-1] == "parametrize" and len(call.args) >= 2:
            rows = _table_rows(call.args[1], lists)
            if rows is not None and rows > MAX_PARAMETRIZE_ROWS:
                found.append(
                    Finding(
                        rel,
                        call.lineno,
                        "lw-test/max-parametrize-rows",
                        f"use sweep(cases, fn) from launchwright.testing for a table of more than "
                        f"{MAX_PARAMETRIZE_ROWS} rows; "
                        f"this table has {rows} (spec 2.14)",
                    )
                )
    return found


def _unseeded_random(call: ast.Call, name: str) -> bool:
    """A call that draws values a run cannot repeat.

    That is any function of the ``random`` module, ``random.Random()`` without a seed,
    ``random.SystemRandom``, and any ``numpy.random`` function but ``default_rng(<seed>)``.
    """
    seeded = bool(call.args or call.keywords)
    if name == "random.Random" or name == "numpy.random.default_rng":
        return not seeded
    return name.startswith("numpy.random.") or (
        name.startswith("random.") and name.count(".") == 1
    )


def _patches_launchwright(call: ast.Call) -> bool:
    if not call.args:
        return False
    target = call.args[0]
    return (
        isinstance(target, ast.Constant)
        and isinstance(target.value, str)
        and target.value.split(".")[0] == "launchwright"
    )


def check_files(paths: list[Path], baseline: Baseline) -> list[Finding]:
    """Check Python files. A path outside module source and the tier folders is ignored."""
    found: list[Finding] = []
    for path in paths:
        rel = _relative(path, baseline.root)
        is_source = (
            _is_module_source(rel)
            and rel != CLOCK_IMPLEMENTATION
            and rel not in baseline.direct_time
        )
        is_test = _is_tier_test(rel)
        if not (is_source or is_test):
            continue
        tree = ast.parse(path.read_text(), filename=str(path))
        found.extend(_check_source(rel, tree) if is_source else _check_test(rel, tree))
    return sorted(found, key=lambda f: (f.path, f.line))


def direct_time_files(root: Path) -> list[str]:
    """Module source files that read time directly today, ignoring the baseline."""
    paths = sorted(root.glob("modules/*/py/src/**/*.py"))
    empty = Baseline(root)
    return sorted({f.path for f in check_files(paths, empty) if f.code == "lw/no-direct-time"})


def all_python_files(root: Path) -> list[Path]:
    return sorted(root.glob("modules/*/py/src/**/*.py")) + sorted(
        root.glob("modules/*/py/tests/**/*.py")
    )


def main(argv: list[str]) -> int:
    """`python -m launchwright.testing.services.lint --root R [--direct-time | --all | FILE ...]`.

    Exit 0: no finding. Exit 1: findings on stdout. Exit 2: the check stopped, and stderr says why,
    for example a file that does not parse.
    """
    args = list(argv)
    if "--root" not in args:
        sys.stderr.write("lint: pass --root <repository root>\n")
        return 2
    at = args.index("--root")
    root = Path(args[at + 1]).resolve()
    del args[at : at + 2]
    if args == ["--direct-time"]:
        sys.stdout.write(json.dumps(direct_time_files(root)) + "\n")
        return 0
    paths = all_python_files(root) if args == ["--all"] else [Path(a).resolve() for a in args]
    try:
        findings = check_files(paths, Baseline.load(root))
    except (SyntaxError, OSError, UnicodeDecodeError, ValueError) as error:
        traceback.print_exception(error, limit=0)
        sys.stderr.write("lint: the check stopped before it read every file\n")
        return 2
    for f in findings:
        sys.stdout.write(f"{f.path}:{f.line}: {f.code}: {f.message}\n")
    return 1 if findings else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
