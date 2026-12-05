"""The generated tables of the Python app match the schema snapshot. The project has
domain modules, so the tables are split into ``tables/<schema file>.py``. The check reads the
source text of the split files, so it is a guard."""

import re
from pathlib import Path

from launchwright.db import read_snapshot, render_tables_py

PLAYGROUND = Path(__file__).parents[2]
SPLIT = PLAYGROUND / "apps" / "ai" / "src" / "playground_ai" / "tables"
BLOCK = re.compile(r"^(\w+) = sa\.Table\(\n.*?^\)$", re.MULTILINE | re.DOTALL)


def _blocks(text: str) -> dict[str, str]:
    """Each ``<name> = sa.Table(...)`` block of a rendered file, by table name."""
    return {m.group(1): m.group(0) for m in BLOCK.finditer(text)}


def test_splits_the_generated_tables_by_schema_file() -> None:
    snapshot = read_snapshot(PLAYGROUND / "contracts" / "db" / "snapshot.json")
    owner: dict[str, str] = {}
    written: dict[str, str] = {}
    for file in sorted(SPLIT.glob("*.py")):
        for name, block in _blocks(file.read_text("utf-8")).items():
            owner[name] = file.stem
            written[name] = block
    assert written == _blocks(render_tables_py(snapshot))
    assert owner["app_notes"] == "notes"
