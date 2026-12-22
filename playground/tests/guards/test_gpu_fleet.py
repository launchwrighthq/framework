"""The recorded GPU fleet of the showcase holds the settings of ``deploy/fleet.toml``. The example
server runs no control process, so a change of the plan must reach the recorded state by hand."""

import json
from pathlib import Path

from launchwright.gpu import GpuSettings
from launchwright.gpu.placement import file_limits, load_plan, resolve

PLAYGROUND = Path(__file__).parents[2]
FLEET = PLAYGROUND / "examples" / "showcase" / "gpu-fleet.json"


def test_keeps_the_recorded_fleet_equal_to_the_plan() -> None:
    sections = json.loads((PLAYGROUND / "contracts" / "apps.json").read_text("utf-8"))["sections"]
    settings = GpuSettings.model_validate(sections["gpu"])
    recorded = json.loads(FLEET.read_text("utf-8"))["values"]
    resolved = resolve(
        load_plan(PLAYGROUND / "deploy" / "fleet.toml"),
        file_limits(settings.limit, settings.budget.daily),
        {row["key"]: row["value"] for row in recorded if row["source"] == "live" and row["own"]},
        suppliers=("north", "south"),
    )
    names = ("key", "value", "level", "source", "own")
    written = [{name: getattr(row, name) for name in names} for row in resolved.values]
    assert json.loads(json.dumps(written)) == recorded
