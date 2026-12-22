"""``lw-fleet`` on Postgres: the live limits in each command, and the mode with its history."""

from __future__ import annotations

import io
import json
import uuid
from collections.abc import AsyncIterator, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from typing import Any, cast

import pytest
import sqlalchemy as sa
from dishka import AsyncContainer
from launchwright.db import create_engine
from launchwright.gpu import Fleet, PlacementRunner, gpu_tables
from launchwright.gpu.commands.fleet_command import _parser, build_container, run
from launchwright.gpu.fleet import FakeGpuProvider
from launchwright.kernel import LaunchwrightError
from sqlalchemy.ext.asyncio import AsyncEngine

from ...support.config_tables import CONFIG_TABLES
from ...support.environments import host

ENVIRONMENT = "production"
FILE_CAP = 5000
IMAGE = "ghcr.io/example/gpu@sha256:" + "c" * 64
PLAN: Mapping[str, Any] = {
    "defaults": {"suppliers": ["fake"], "image": IMAGE},
    "cards": {
        "small": {"vram-gb": 24, "max-price-minor": 60, "names": {"fake": ["RTX 4090"]}},
        "large": {"vram-gb": 80, "max-price-minor": 160, "names": {"fake": ["A100 SXM4"]}},
    },
    "groups": {
        "chat": {"cards": ["small"]},
        "video": {"cards": ["large"], "daily": {"USD": 3000}, "max-gpus": 2},
    },
    "pools": {
        "chat": {"group": "chat", "services": ["text.chat"], "max": 2},
        "video-long": {"group": "video", "services": ["video.long"], "max": 2},
    },
}
OFFERS: Sequence[Mapping[str, Any]] = (
    {"priceMinor": 40, "gpuName": "RTX 4090", "vramGb": 24},
    {"priceMinor": 100, "gpuName": "A100 SXM4", "vramGb": 80},
)


@dataclass
class Cli:
    """The commands of one environment, each run in a container of its own, as a shell runs them."""

    db_url: str
    engine: AsyncEngine
    names: Mapping[str, str]
    config_table: str
    containers: list[AsyncContainer] = field(default_factory=list)

    def container(self) -> AsyncContainer:
        made = build_container(
            {
                "queue": {"default": "fake"},
                "storage": {"default": "fake"},
                "db": {"url": self.db_url},
                "config": {
                    "document": "unused.json",
                    "table": self.config_table,
                    "auditTable": f"{self.config_table}_audit",
                },
                "gpu": {
                    "fleet": {
                        "default": "fake",
                        "environment": ENVIRONMENT,
                        "brokerUrl": "https://broker.example.test",
                        "drivers": {"fake": {"offers": [dict(o) for o in OFFERS]}},
                    },
                    "budget": {"daily": {"USD": FILE_CAP}},
                    "plan": dict(PLAN),
                    "tables": dict(self.names),
                },
            }
        )
        self.containers.append(made)
        return made

    async def __call__(self, *argv: str, container: AsyncContainer | None = None) -> str:
        out = io.StringIO()
        args = _parser().parse_args(list(argv))
        assert await run(args, container or self.container(), out) == 0
        return out.getvalue()

    async def save(self, key: str, value: object) -> None:
        """Save a live value, as the console does."""
        async with self.engine.begin() as conn:
            await conn.execute(
                sa.text(
                    f'insert into "{self.config_table}" (key, scope, scope_id, value, updated_by, '
                    "reason) values (:key, 'environment', :id, cast(:value as jsonb), 'p', 't')"
                ),
                {"key": key, "id": ENVIRONMENT, "value": json.dumps(value)},
            )

    async def history(self) -> list[tuple[Any, ...]]:
        async with self.engine.connect() as conn:
            rows = await conn.execute(
                sa.text(
                    "select key, scope, scope_id, new_value, updated_by, reason "
                    f'from "{self.config_table}_audit" order by id'
                )
            )
            return [tuple(row) for row in rows]


@pytest.fixture
async def cli(db_url: str) -> AsyncIterator[Cli]:
    tail = uuid.uuid4().hex[:8]
    keys = ("hosts", "ledger", "strikes", "fleetState", "limitEvents")
    names = {key: f"lwf_{key.lower()}_{tail}" for key in keys}
    tables = gpu_tables(
        names["hosts"],
        names["ledger"],
        names["strikes"],
        fleet_state=names["fleetState"],
        limit_events=names["limitEvents"],
    )
    config_table = f"lwf_config_{tail}"
    engine = create_engine(db_url)
    async with engine.begin() as conn:
        await conn.run_sync(tables.metadata.create_all)
        for table in CONFIG_TABLES:
            await conn.execute(sa.text(table.format(name=config_table)))
    made = Cli(db_url, engine, names, config_table)
    yield made
    for container in made.containers:
        await container.close()
    async with engine.begin() as conn:
        await conn.run_sync(tables.metadata.drop_all)
        await conn.execute(sa.text(f'drop table "{config_table}", "{config_table}_audit"'))
    await engine.dispose()


async def test_config_names_the_live_value_and_the_source_of_each_value(cli: Cli) -> None:
    await cli.save("gpu.group.video.daily", {"USD": 900})
    lines = {line.split()[0]: line for line in (await cli("config")).splitlines()}
    assert lines["gpu.group.video.daily"].endswith("  USD 900  (group video, live)")
    assert lines["gpu.group.video.max_gpus"].endswith("  2  (group video, file)")
    assert lines["gpu.group.chat.suppliers"].endswith("  fake  (defaults, file)")
    assert lines["gpu.group.chat.daily"].endswith("  no limit  (built in)")
    assert lines["gpu.limit.daily"].endswith(f"  USD {FILE_CAP}  (environment, file)")


async def test_config_of_one_group_shows_its_values_and_those_of_its_pools_only(cli: Cli) -> None:
    keys = [
        line.split()[0]
        for line in (await cli("config", "--group", "video")).splitlines()
        if line.startswith("gpu.")
    ]
    assert {key.rpartition(".")[0] for key in keys} == {"gpu.group.video", "gpu.pool.video-long"}


async def test_groups_prints_one_line_per_group_with_the_live_limit(cli: Cli) -> None:
    await cli.save("gpu.group.video.max_gpus", 1)
    await cli("rent", "video-long")
    chat, video = (await cli("groups")).splitlines()[:2]
    assert chat.split("  ")[0] == "chat"
    assert "no daily limit" in chat
    assert "0 GPUs, no GPU limit  cards small  run" in chat
    assert "of 3000  no share  1 of 1 GPUs  cards large  full" in video


async def test_rent_refuses_at_a_live_limit_and_marks_a_host_as_manual(cli: Cli) -> None:
    await cli.save("gpu.group.video.max_gpus", 1)
    container = cli.container()
    await cli("rent", "video-long", container=container)
    [rented] = await (await container.get(Fleet)).store.hosts()
    assert (rented.purpose, rented.group, rented.card) == ("manual", "video", "large")
    with pytest.raises(LaunchwrightError) as refused:
        await cli("rent", "video-long")
    assert refused.value.code == "gpu.limit.reached"
    assert refused.value.context["name"] == "video"


async def test_status_prints_the_live_daily_limit(cli: Cli) -> None:
    await cli.save("gpu.limit.daily", {"USD": 700})
    assert "budget: USD 0 of 700 minor units" in await cli("status")
    limits = json.loads(await cli("status", "--json"))["limits"]
    assert limits[0]["daily"] == {"USD": 700}


async def test_status_says_no_daily_limit_after_a_live_none(cli: Cli) -> None:
    await cli.save("gpu.limit.daily", "none")
    assert "budget: No daily limit\n" in await cli("status")


async def test_status_prints_the_rows_and_the_machines_of_no_environment_of_this_fleet(
    cli: Cli,
) -> None:
    container = cli.container()
    fleet = await container.get(Fleet)
    fake = cast(FakeGpuProvider, fleet.manager.driver("fake"))
    machine = fake.place("lw-staging-chat-0123456789ab")
    unnamed = gpu_tables(cli.names["hosts"], "unused_ledger", "unused_strikes").hosts
    row = replace(host("u1"), created_at=datetime.now(UTC))
    known = {k: v for k, v in row.__dict__.items() if k in unnamed.c and v is not None}
    async with cli.engine.begin() as conn:
        await conn.execute(sa.insert(unnamed).values(**{**known, "services": list(row.services)}))
    out = await cli("status", container=container)
    assert "host rows of no environment: 1\n" in out
    assert (
        f"not of this environment: machine {machine} at fake, "
        "label lw-staging-chat-0123456789ab, running\n" in out
    )


async def test_stop_and_resume_save_the_mode_with_the_author_and_the_reason(cli: Cli) -> None:
    out = await cli("stop", "--group", "video", "--reason", "bill", "--actor", "ann")
    assert out == "group video: mode stop, saved by ann. The next pass uses it.\n"
    with pytest.raises(LaunchwrightError) as refused:
        await cli("rent", "video-long")
    assert (refused.value.code, refused.value.context["limit"]) == ("gpu.limit.reached", "mode")
    await cli("resume", "--group", "video", "--reason", "paid", "--actor", "ann")
    await cli("rent", "video-long")
    key = "gpu.group.video.mode"
    assert await cli.history() == [
        (key, "environment", ENVIRONMENT, "stop", "ann", "bill"),
        (key, "environment", ENVIRONMENT, "run", "ann", "paid"),
    ]


async def test_each_filter_sets_the_mode_of_its_own_level(cli: Cli) -> None:
    for target in ([], ["--card", "small"], ["--supplier", "fake"]):
        await cli("hold", *target, "--reason", "test", "--actor", "ann")
    assert [(row[0], row[3]) for row in await cli.history()] == [
        ("gpu.limit.mode", "hold"),
        ("gpu.card.small.mode", "hold"),
        ("gpu.supplier.fake.mode", "hold"),
    ]


async def test_resume_of_a_group_names_the_environment_that_still_holds_it(cli: Cli) -> None:
    await cli("hold", "--reason", "test", "--actor", "ann")
    out = await cli("resume", "--group", "video", "--reason", "test", "--actor", "ann")
    assert out.endswith("environment production is on hold, so group video waits for it\n")


@pytest.mark.parametrize("level", ["group", "card", "supplier"])
async def test_refuses_the_mode_of_a_name_that_the_plan_does_not_hold(
    cli: Cli, level: str
) -> None:
    with pytest.raises(LaunchwrightError) as refused:
        await cli("stop", f"--{level}", "nope", "--reason", "test")
    assert refused.value.code == f"gpu.{level}.unknown"
    assert await cli.history() == []


async def test_refuses_a_blank_reason(cli: Cli) -> None:
    with pytest.raises(LaunchwrightError) as refused:
        await cli("hold", "--reason", " ")
    assert refused.value.code == "config.reason.missing"
    assert await cli.history() == []


async def test_a_change_after_the_last_pass_shows_as_pending(cli: Cli) -> None:
    runner = await cli.container().get(PlacementRunner)
    await runner.run_once()
    assert "the control process has not reported" not in await cli("groups")
    await cli("stop", "--group", "video", "--reason", "test", "--actor", "ann")
    out = await cli("groups")
    assert 'the next pass uses gpu.group.video.mode = "stop"\n' in out
    await runner.run_once()
    lines = (await cli("groups")).splitlines()
    assert lines[1].endswith("stopped: group video is on stop")
    assert not [line for line in lines if line.startswith("the next pass uses")]
