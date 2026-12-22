"""``lw-fleet``: the commands as functions and the console script."""

from __future__ import annotations

import argparse
import io
import os
import signal
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from dishka import AsyncContainer
from launchwright.gpu import Fleet, GpuSettings, Machine, PlacementRunner
from launchwright.gpu.commands.fleet_command import build_container, main, pass_lines, run
from launchwright.gpu.placement import MemoryLeases
from launchwright.gpu.services.control import ControlPass
from launchwright.kernel import LaunchwrightError

from ...support.fleet import Clock, plan
from ...support.fleet import fleet as fleet_on_memory

CONFIG = """
[queue]
default = "fake"

[storage]
default = "fake"

[gpu]
store = "memory"

[gpu.fleet]
default = "fake"
brokerUrl = "https://broker.example.test"

[gpu.fleet.drivers.fake]

[gpu.budget.daily]
USD = 5000

[gpu.plan.shapes.a100]
vramGb = 80
maxPriceMinor = 250
image = "ghcr.io/example/gpu@sha256:cccc"

[gpu.plan.pools.speech]
shape = "a100"
services = ["speech.transcribe"]
max = 2
"""


def config(tmp_path: Path) -> Path:
    path = tmp_path / "lw.toml"
    path.write_text(CONFIG, encoding="utf-8")
    return path


def args(*argv: str) -> argparse.Namespace:
    from launchwright.gpu.commands.fleet_command import _parser

    return _parser().parse_args(list(argv))


async def test_rent_status_release_down_in_one_container(tmp_path: Path) -> None:
    import tomllib

    container = build_container(tomllib.loads(CONFIG))
    out = io.StringIO()
    assert await run(args("rent", "speech", "--count", "2"), container, out) == 0
    host_id = out.getvalue().split()[0]
    out = io.StringIO()
    assert await run(args("status"), container, out) == 0
    assert out.getvalue().count("speech") == 2
    assert "budget: USD 0 of 5000" in out.getvalue()
    out = io.StringIO()
    assert await run(args("release", host_id), container, out) == 0
    assert "released" in out.getvalue()
    out = io.StringIO()
    assert await run(args("down"), container, out) == 0
    assert out.getvalue() == "1 hosts released\n"
    out = io.StringIO()
    assert await run(args("up"), container, out) == 0
    await container.close()


async def test_status_shows_the_base_code_and_release_of_each_host() -> None:
    import tomllib

    container = build_container(tomllib.loads(CONFIG))
    fleet = await container.get(Fleet)
    reported, silent = await fleet.rent("speech", count=2)
    base, code, release = "0123456789ab", "ba9876543210", "1842-a1b2c3d"
    await fleet.store.update_host(reported.id, base=base, code=code, release=release)
    out = io.StringIO()
    assert await run(args("status"), container, out) == 0
    lines = {line.split()[0]: line for line in out.getvalue().splitlines()}
    assert lines[reported.id].endswith(f"base {base}  code {code}  release {release}")
    assert lines[silent.id].endswith("base -  code -  release -")
    await container.close()


async def test_status_json_gives_each_host_and_the_budget_line() -> None:
    import json
    import tomllib

    container = build_container(tomllib.loads(CONFIG))
    fleet = await container.get(Fleet)
    reported, silent = await fleet.rent("speech", count=2)
    await fleet.store.update_host(reported.id, code="ba9876543210")
    out = io.StringIO()
    assert await run(args("status", "--json"), container, out) == 0
    data = json.loads(out.getvalue())
    hosts = {h["id"]: h for h in data["hosts"]}
    assert set(hosts) == {reported.id, silent.id}
    assert hosts[reported.id]["pool"] == "speech"
    assert hosts[reported.id]["provider"] == "fake"
    assert hosts[reported.id]["code"] == "ba9876543210"
    assert hosts[silent.id]["code"] is None
    assert "token" not in out.getvalue()
    assert data["budget"].startswith("USD 0 of 5000")
    await container.close()


def test_shapes_with_quotes(tmp_path: Path) -> None:
    out, err = io.StringIO(), io.StringIO()
    assert main(["--config", str(config(tmp_path)), "shapes", "--quote"], out, err) == 0
    assert out.getvalue() == "a100             fake               90/USD/h (2 offers)\n"


def test_a_bad_pool_exits_1_and_a_bad_config_exits_2(tmp_path: Path) -> None:
    out, err = io.StringIO(), io.StringIO()
    assert main(["--config", str(config(tmp_path)), "rent", "nope"], out, err) == 1
    assert "gpu.plan.pool" in err.getvalue()
    assert main(["--config", str(tmp_path / "missing.toml"), "status"], out, err) == 2


async def test_up_says_that_another_runner_holds_the_placement_lease() -> None:
    import tomllib

    container = build_container(tomllib.loads(CONFIG))
    runner = await container.get(PlacementRunner)
    leases = MemoryLeases()
    assert await leases.lease("other replica").acquire()
    runner.lease = leases.lease("this replica")
    out = io.StringIO()
    assert await run(args("up"), container, out) == 0
    assert out.getvalue() == "another placement runner holds the lease: this pass did nothing\n"
    await container.close()


def test_reads_a_json_config_with_the_config_sections(tmp_path: Path) -> None:
    import json
    import tomllib

    path = tmp_path / "lw-config.json"
    path.write_text(json.dumps(tomllib.loads(CONFIG)), encoding="utf-8")
    out, err = io.StringIO(), io.StringIO()
    assert main(["--config", str(path), "shapes", "--quote"], out, err) == 0
    assert out.getvalue() == "a100             fake               90/USD/h (2 offers)\n"


def test_a_json_config_that_is_no_table_exits_2(tmp_path: Path) -> None:
    path = tmp_path / "lw-config.json"
    path.write_text("[1, 2]", encoding="utf-8")
    out, err = io.StringIO(), io.StringIO()
    assert main(["--config", str(path), "status"], out, err) == 2
    assert "is not a table" in err.getvalue()


#: Two offers of the fake driver, each on a machine of its own, the cheaper one first.
MACHINES = [
    {"priceMinor": 90, "machine": "m-1", "owner": "o-1"},
    {"priceMinor": 150, "machine": "m-2"},
]


def machines_container() -> AsyncContainer:
    import tomllib

    data: dict[str, Any] = tomllib.loads(CONFIG)
    data["gpu"]["fleet"]["drivers"]["fake"] = {"offers": MACHINES}
    return build_container(data)


async def output(container: AsyncContainer, *argv: str) -> str:
    out = io.StringIO()
    assert await run(args(*argv), container, out) == 0
    return out.getvalue()


async def test_status_shows_the_machine_of_each_host() -> None:
    import json

    container = machines_container()
    fleet = await container.get(Fleet)
    (host,) = await fleet.rent("speech")
    lines = {line.split()[0]: line for line in (await output(container, "status")).splitlines()}
    assert "  machine m-1  " in lines[host.id]
    (row,) = json.loads(await output(container, "status", "--json"))["hosts"]
    assert (row["providerMachine"], row["providerOwner"]) == ("m-1", "o-1")
    await container.close()


async def test_quarantine_lists_a_machine_that_add_wrote() -> None:
    import json
    from datetime import datetime, timedelta

    container = machines_container()
    fleet = await container.get(Fleet)
    steps = (await container.get(GpuSettings)).placement.quarantine.steps
    assert await output(container, "quarantine") == ""
    added = await output(container, "quarantine", "add", "fake", "m-1", "--note", "bad disk")
    (strike,) = await fleet.store.strikes(fleet.clock() - timedelta(seconds=60))
    assert strike.id.startswith("operator-")
    assert (strike.reason, strike.note, strike.owner) == ("operator", "bad disk", None)
    until = strike.at + timedelta(seconds=steps[-1])
    end = until.isoformat(timespec="seconds")
    assert added == f"fake m-1 in quarantine until {end}\n"
    (line,) = (await output(container, "quarantine")).splitlines()
    assert line.split() == f"fake m-1 owner - 1 strikes operator until {end}".split()
    (row,) = json.loads(await output(container, "quarantine", "--json"))["machines"]
    assert datetime.fromisoformat(row.pop("until")) == until.replace(microsecond=0)
    assert row == {
        "provider": "fake",
        "machine": "m-1",
        "owner": None,
        "strikes": 1,
        "reason": "operator",
    }
    await container.close()


async def test_quarantine_clear_empties_the_list_and_prints_the_count() -> None:
    container = machines_container()
    await output(container, "quarantine", "add", "fake", "m-1")
    await output(container, "quarantine", "add", "fake", "m-1")
    await output(container, "quarantine", "add", "fake", "m-2")
    assert await output(container, "quarantine", "clear", "fake", "m-1") == "2 strikes cleared\n"
    (line,) = (await output(container, "quarantine")).splitlines()
    assert line.split()[:2] == ["fake", "m-2"]
    await container.close()


async def test_quarantine_clear_prints_0_for_a_machine_with_no_open_strike() -> None:
    container = machines_container()
    assert await output(container, "quarantine", "clear", "fake", "m-1") == "0 strikes cleared\n"
    await container.close()


def test_quarantine_add_and_clear_refuse_a_provider_that_the_plan_does_not_name(
    tmp_path: Path,
) -> None:
    for action in ("add", "clear"):
        out, err = io.StringIO(), io.StringIO()
        argv = ["--config", str(config(tmp_path)), "quarantine", action, "vast", "12"]
        assert main(argv, out, err) == 1
        assert "gpu.quarantine.provider" in err.getvalue()
        assert out.getvalue() == ""


async def test_rents_a_machine_again_after_quarantine_clear() -> None:
    container = machines_container()
    fleet = await container.get(Fleet)
    await output(container, "quarantine", "add", "fake", "m-1")
    (other,) = await fleet.rent("speech")
    assert other.provider_machine == "m-2"
    await output(container, "quarantine", "clear", "fake", "m-1")
    (cleared,) = await fleet.rent("speech")
    assert cleared.provider_machine == "m-1"
    await container.close()


class TermAfterPasses(io.StringIO):
    """Output that sends SIGTERM to this process after ``passes`` pass lines, and keeps what
    ``probe`` gives at each pass line."""

    def __init__(self, passes: int, probe: Callable[[], object] = lambda: None) -> None:
        super().__init__()
        self.passes = passes
        self.probe = probe
        self.seen: list[object] = []

    def write(self, text: str) -> int:
        written = super().write(text)
        for line in text.splitlines():
            if line.startswith("pass: "):
                self.seen.append(self.probe())
                if len(self.seen) == self.passes:
                    os.kill(os.getpid(), signal.SIGTERM)
        return written


def test_control_runs_until_sigterm_and_exits_0(tmp_path: Path) -> None:
    out, err = TermAfterPasses(1), io.StringIO()
    assert main(["--config", str(config(tmp_path)), "control"], out, err, env={}) == 0
    assert out.getvalue() == "pass: 0 actions, 0 reaped, 0 silent, 0 slow, renting no\n"
    assert err.getvalue() == ""


def test_control_writes_the_rent_mark_that_lw_rent_mark_names(tmp_path: Path) -> None:
    path = tmp_path / "lw.toml"
    path.write_text(CONFIG + "min = 1\n", encoding="utf-8")
    mark = tmp_path / "marks" / "gpu.control.renting"
    out, err = TermAfterPasses(1, mark.exists), io.StringIO()
    env = {"LW_RENT_MARK": str(mark)}
    assert main(["--config", str(path), "control"], out, err, env=env) == 0
    assert out.seen == [True]
    assert out.getvalue().startswith("Rent ")
    assert out.getvalue().endswith("pass: 1 actions, 0 reaped, 0 silent, 0 slow, renting yes\n")
    assert not mark.exists()


async def test_a_control_pass_prints_each_slow_host_and_counts_them() -> None:
    fleet = fleet_on_memory(plan(), Clock())
    [host] = await fleet.rent("speech")
    lines = pass_lines(ControlPass(slow=[host]))
    assert lines == [
        f"released slow host {host.id} {host.label}",
        "pass: 0 actions, 0 reaped, 0 silent, 1 slow, renting no",
    ]


def test_hold_stop_and_resume_need_a_reason() -> None:
    for command in ("hold", "stop", "resume"):
        with pytest.raises(SystemExit) as ended:
            args(command, "--group", "video")
        assert ended.value.code == 2


def test_a_mode_takes_one_filter() -> None:
    with pytest.raises(SystemExit) as ended:
        args("stop", "--group", "video", "--card", "small", "--reason", "test")
    assert ended.value.code == 2


def test_a_mode_fails_in_a_fleet_with_no_live_settings(tmp_path: Path) -> None:
    out, err = io.StringIO(), io.StringIO()
    argv = ["--config", str(config(tmp_path)), "hold", "--reason", "test"]
    assert main(argv, out, err) == 1
    assert "gpu.live.off" in err.getvalue()
    assert out.getvalue() == ""


async def test_status_goes_on_with_the_file_when_a_source_of_values_fails() -> None:
    import json
    import tomllib

    container = build_container(tomllib.loads(CONFIG))
    fleet = await container.get(Fleet)
    [host] = await fleet.rent("speech")

    async def fail() -> None:
        raise LaunchwrightError("config.load", "no table")

    fleet.refresh = fail  # type: ignore[method-assign,assignment]
    text = await output(container, "status")
    assert text.startswith(host.id)
    assert "the live settings are not read, config.load: no table\n" in text
    assert json.loads(await output(container, "status", "--json"))["valuesError"] == (
        "config.load: no table"
    )
    await container.close()


async def test_status_goes_on_when_a_supplier_account_does_not_answer() -> None:
    import tomllib

    container = build_container(tomllib.loads(CONFIG))
    fleet = await container.get(Fleet)
    provider = fleet.manager.driver("fake")

    def fail(_prefix: str) -> list[Machine]:
        raise LaunchwrightError("gpu.provider.unreachable", "no answer")

    provider.list = fail  # type: ignore[method-assign]
    text = await output(container, "status")
    assert "the supplier accounts are not read, gpu.provider.unreachable: no answer\n" in text
    await container.close()
