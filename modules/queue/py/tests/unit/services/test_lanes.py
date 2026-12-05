"""Lanes: kind patterns, the longest match, the default lane and the worker selection."""

import json
from pathlib import Path

import pytest
from launchwright.kernel import BootError, LaunchwrightError
from launchwright.queue import (
    JobContext,
    Lanes,
    QueueManager,
    SyncJobContext,
    job,
    lanes_flag,
    process_lanes,
)

LANES = {
    "task": ["tenant.*"],
    "task-api": ["tenant.api.*"],
    "operator": ["op.*"],
    "maintenance": ["queue.*", "prune.*"],
}


@pytest.mark.parametrize(
    ("kind", "lane"),
    [
        ("tenant.sync", "task"),
        ("tenant.api.fetch", "task-api"),
        ("op.restart", "operator"),
        ("prune.logs", "maintenance"),
        ("mail.send", "default"),
    ],
)
def test_maps_each_kind_to_the_lane_of_its_longest_pattern(kind: str, lane: str) -> None:
    assert Lanes(LANES).lane_of(kind) == lane


def test_refuses_a_kind_that_two_patterns_of_equal_length_match() -> None:
    lanes = Lanes({"a": ["mail.*"], "b": ["*.send"]})
    with pytest.raises(LaunchwrightError) as caught:
        lanes.lane_of("mail.send")
    assert caught.value.code == "queue.lane.ambiguous"


def test_selects_only_the_kinds_of_the_given_lanes() -> None:
    kinds = ["tenant.sync", "tenant.api.fetch", "mail.send"]
    lanes = Lanes(LANES)
    assert lanes.select(kinds, ["task", "default"]) == ["tenant.sync", "mail.send"]
    assert lanes.select(kinds, None) == kinds
    with pytest.raises(LaunchwrightError) as caught:
        lanes.select(kinds, ["nope"])
    assert caught.value.code == "queue.lane.unknown"


def test_gives_a_worker_only_the_jobs_of_its_lanes() -> None:
    @job("tenant.sync")
    async def renew(p: dict[str, str], ctx: JobContext) -> None:
        return None

    @job("tenant.api.fetch")
    async def fetch(p: dict[str, str], ctx: JobContext) -> None:
        return None

    manager = QueueManager({"default": "fake", "lanes": LANES})
    assert list(manager.worker([renew, fetch], lanes=["task-api"]).jobs) == ["tenant.api.fetch"]


def test_fails_the_job_check_on_an_ambiguous_lane() -> None:
    @job("mail.send")
    async def send(p: dict[str, str], ctx: JobContext) -> None:
        return None

    manager = QueueManager({"default": "fake", "lanes": {"a": ["mail.*"], "b": ["*.send"]}})
    with pytest.raises(BootError) as caught:
        manager.check_jobs([send])
    assert (caught.value.code, caught.value.key) == ("queue.lane.ambiguous", "queue.lanes")


def test_reads_the_lanes_of_a_process_from_the_apps_contract(tmp_path: Path) -> None:
    processes = {
        "worker": {"command": "python -m worker", "lanes": ["task", "task-api"]},
        "all": {"command": "python -m worker"},
    }
    reports = {"runtime": "python", "path": "apps/a", "processes": processes}
    (tmp_path / "contracts").mkdir()
    contract = json.dumps({"apps": {"reports": reports}})
    (tmp_path / "contracts" / "apps.json").write_text(contract)
    assert process_lanes(tmp_path, "reports.worker") == ["task", "task-api"]
    assert process_lanes(tmp_path, "reports.all") is None
    with pytest.raises(LaunchwrightError) as caught:
        process_lanes(tmp_path, "reports")
    assert caught.value.code == "queue.lane.process"


@pytest.mark.parametrize(
    ("argv", "lanes"),
    [
        (["--lanes", "task, task-api"], ["task", "task-api"]),
        (["serve", "--lanes=operator"], ["operator"]),
        (["--lanes"], []),
        (["serve"], None),
    ],
)
def test_reads_the_lanes_flag_as_ts_does(argv: list[str], lanes: list[str] | None) -> None:
    assert lanes_flag(argv) == lanes


def test_takes_the_lanes_of_settings_worker_lanes_when_no_argument_names_them() -> None:
    @job("tenant.sync")
    async def renew(p: dict[str, str], ctx: JobContext) -> None:
        return None

    @job("op.restart")
    def restart(p: dict[str, str], ctx: SyncJobContext) -> None:
        return None

    @job("op.stop")
    def stop(p: dict[str, str], ctx: SyncJobContext) -> None:
        return None

    config = {"default": "fake", "lanes": LANES, "worker": {"lanes": ["operator"]}}
    manager = QueueManager(config)
    assert list(manager.worker([renew]).jobs) == []
    assert list(manager.worker([renew], lanes=["task"]).jobs) == ["tenant.sync"]
    sync = manager.sync_worker([restart, stop])
    assert (sorted(sync.jobs), sync.lanes) == (["op.restart", "op.stop"], ["operator"])
    sync.close()


PAYLOAD_LANES = {"task": ["tenant.*"], "task-api": ["tenant.*[binding=api]"]}


@pytest.mark.parametrize(
    ("payload", "lane"),
    [({"binding": "api"}, "task-api"), ({"binding": "web"}, "task"), ({}, "task"), (None, "task")],
)
def test_maps_a_job_to_the_lane_of_its_payload_rule(
    payload: dict[str, str] | None, lane: str
) -> None:
    assert Lanes(PAYLOAD_LANES).lane_of("tenant.run", payload) == lane


def test_gives_each_worker_the_claim_filter_of_its_payload_rules() -> None:
    lanes = Lanes(PAYLOAD_LANES)
    api = lanes.routes(["tenant.run"], ["task-api"])
    web = lanes.routes(["tenant.run"], ["task"])
    assert (lanes.select(["tenant.run"], ["task-api"]), api is not None, web is not None) == (
        ["tenant.run"],
        True,
        True,
    )
    found = [
        (r.takes("tenant.run", {"binding": "api"}), r.takes("tenant.run", {"binding": 1}))
        for r in (api, web)
        if r is not None
    ]
    assert found == [(True, False), (False, True)]
    assert lanes.routes(["tenant.run"], ["task", "task-api"]) is None


def test_refuses_two_payload_rules_of_equal_length_that_one_payload_matches() -> None:
    lanes = Lanes({"a": ["tenant.*[binding=api]"], "b": ["tenant.*[region=eu01]"]})
    with pytest.raises(LaunchwrightError) as caught:
        lanes.check(["tenant.run"])
    apart = Lanes({"a": ["tenant.*[binding=api]"], "b": ["tenant.*[binding=web]"]})
    apart.check(["tenant.run"])
    assert caught.value.code == "queue.lane.ambiguous"


def test_refuses_a_lane_pattern_with_a_broken_payload_rule() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        Lanes({"a": ["tenant.*[binding]"]})
    assert caught.value.code == "queue.lane.pattern"
