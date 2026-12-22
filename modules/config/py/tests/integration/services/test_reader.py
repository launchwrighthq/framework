"""ConfigReader against the test Postgres, with the document that TS exports."""

import asyncio
import json
import logging
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
import sqlalchemy as sa
from launchwright.config import (
    ConfigReader,
    ConfigRegistry,
    config_key,
    family_key,
    load_config_document,
)
from launchwright.kernel import LaunchwrightError
from launchwright.testing import FakeClock
from sqlalchemy.ext.asyncio import AsyncEngine

DOCUMENT = Path(__file__).parents[4] / "fixtures" / "registry" / "document.json"


async def put(
    engine: AsyncEngine,
    table: str,
    key: str,
    value: object,
    scope: str = "global",
    scope_id: str = "",
) -> None:
    async with engine.begin() as conn:
        await conn.execute(
            sa.text(
                f'insert into "{table}" (key, scope, scope_id, value, updated_by, reason) '
                "values (:key, :scope, :scope_id, cast(:value as jsonb), 'py', 'test') "
                "on conflict (key, scope, scope_id) do update set value = excluded.value"
            ),
            {"key": key, "scope": scope, "scope_id": scope_id, "value": json.dumps(value)},
        )


def reader(engine: AsyncEngine, table: str, machine_id: str = "m1") -> ConfigReader:
    return ConfigReader(engine, load_config_document(DOCUMENT), machine_id=machine_id, table=table)


def test_document_entries() -> None:
    entries = load_config_document(DOCUMENT)
    assert "worker.api_key" not in entries
    limit = entries["abuse.signup_limit_per_hour"]
    assert (limit.scope, limit.default, limit.has_default) == ("tenant", 20, True)
    assert entries["worker.concurrency"].restart is True
    assert entries["feed.banner"].default is None
    assert entries["feed.banner"].has_default is True


def test_document_errors(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as missing:
        load_config_document(tmp_path / "none.json")
    assert missing.value.code == "config.document"
    bad = tmp_path / "bad.json"
    bad.write_text('{"version": 2, "entries": []}')
    with pytest.raises(LaunchwrightError):
        load_config_document(bad)
    broken = tmp_path / "broken.json"
    broken.write_text('{"version": 1, "entries": [{"key": "a.b"}]}')
    with pytest.raises(LaunchwrightError) as entry:
        load_config_document(broken)
    assert entry.value.code == "config.document"


async def test_defaults_and_precedence(engine: AsyncEngine, table: str) -> None:
    r = reader(engine, table)
    await r.refresh()
    key = "abuse.signup_limit_per_hour"
    assert r.get(key) == 20
    await put(engine, table, key, 30)
    await put(engine, table, key, 40, "tenant", "t1")
    await put(engine, table, "feed.mode", "fast", "tenant", "t1")
    assert await r.refresh() == ["abuse.signup_limit_per_hour", "feed.mode"]
    assert r.get(key) == 30
    assert r.get(key, tenant_id="t1") == 40
    assert r.get(key, tenant_id="t2") == 30
    assert r.get("feed.mode", tenant_id="t1") == "safe", (
        "feed.mode has scope global, so a tenant row never applies"
    )
    await put(engine, table, key, 50, "machine", "m1")
    await put(engine, table, key, 60, "machine", "m2")
    await r.refresh()
    assert r.get(key, tenant_id="t1") == 50
    winner = r.winner(key, "t1")
    assert winner is not None
    assert (winner.scope, winner.scope_id) == ("machine", "m1")


async def test_invalid_row_caches_its_error(engine: AsyncEngine, table: str) -> None:
    await put(engine, table, "abuse.blocked_countries", ["USA"])
    await put(engine, table, "feed.banner", 5)
    await put(engine, table, "feed.mode", "fast")
    r = reader(engine, table)
    await r.refresh()
    assert r.get("abuse.blocked_countries") == [], "an invalid row reads as the default"
    with pytest.raises(LaunchwrightError) as caught:
        r.get_or_throw("abuse.blocked_countries")
    assert caught.value.code == "config.stored.invalid"
    with pytest.raises(LaunchwrightError):
        r.get_or_throw("feed.banner")
    assert r.get_or_throw("feed.mode") == "fast"


async def test_restart_key_keeps_its_first_value(engine: AsyncEngine, table: str) -> None:
    await put(engine, table, "worker.concurrency", 8)
    r = reader(engine, table)
    await r.refresh()
    await put(engine, table, "worker.concurrency", 9)
    await r.refresh()
    assert r.get("worker.concurrency") == 8
    fresh = reader(engine, table)
    await fresh.refresh()
    assert fresh.get("worker.concurrency") == 9


async def test_unknown_and_secret_keys(engine: AsyncEngine, table: str) -> None:
    await put(engine, table, "worker.api_key", "from-sql")
    r = reader(engine, table)
    await r.refresh()
    for key in ("worker.api_key", "abuse.nope"):
        with pytest.raises(LaunchwrightError) as caught:
            r.get(key)
        assert caught.value.code == "config.key.unknown"


async def test_missing_table_raises_config_load(engine: AsyncEngine) -> None:
    r = reader(engine, "lwcfg_no_such_table")
    with pytest.raises(LaunchwrightError) as caught:
        await r.refresh()
    assert caught.value.code == "config.load"


SHARE = config_key(
    "proxy.share.{provider}",
    {"type": "integer", "minimum": 0, "maximum": 100},
    "Percent of leases that go to one provider",
    default=0,
)
EXPORTS = config_key(
    "quota.daily_exports",
    {"type": "integer", "minimum": 0},
    "Most exports per day",
    default=10,
    scopes=("account", "group"),
)


def writer(engine: AsyncEngine, table: str, audit: str) -> ConfigReader:
    registry = ConfigRegistry(load_config_document(DOCUMENT).values()).add(SHARE, EXPORTS)
    return ConfigReader(
        engine,
        registry,
        machine_id="m1",
        table=table,
        audit_table=audit,
        scopes=("account", "group"),
    )


async def audit_rows(engine: AsyncEngine, audit: str) -> list[tuple[object, ...]]:
    async with engine.connect() as conn:
        result = await conn.execute(
            sa.text(
                "select key, scope, scope_id, old_value, new_value, updated_by, reason "
                f'from "{audit}" order by id'
            )
        )
        return [tuple(r) for r in result]


async def test_writes_a_row_with_an_audit_row_and_reads_it_back(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    r = writer(engine, table, audit)
    await r.refresh()
    key = "abuse.signup_limit_per_hour"
    await r.set(key, 30, "ops@example.test", "load test")
    await r.set(key, 35, "ops@example.test", "more load", scope="tenant", scope_id="t1")
    assert r.get(key) == 30
    assert r.get(key, tenant_id="t1") == 35
    assert await r.reset(key, "ops@example.test", "done", scope="tenant", scope_id="t1")
    assert not await r.reset(key, "ops@example.test", "again", scope="tenant", scope_id="t1")
    assert r.get(key, tenant_id="t1") == 30
    other = writer(engine, table, audit)
    await other.refresh()
    assert other.get(key) == 30
    assert await audit_rows(engine, audit) == [
        (key, "global", "", None, 30, "ops@example.test", "load test"),
        (key, "tenant", "t1", None, 35, "ops@example.test", "more load"),
        (key, "tenant", "t1", 35, None, "ops@example.test", "done"),
    ]


async def test_reads_and_writes_the_members_of_a_key_family(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    r = writer(engine, table, audit)
    await r.refresh()
    member = family_key("proxy.share.{provider}", provider="webshare")
    await r.set(member, 70, "ops", "shift traffic")
    await put(engine, table, "proxy.share.iproyal", 30)
    await r.refresh()
    assert r.get(member) == 70
    assert r.get("proxy.share.iproyal") == 30
    assert r.get("proxy.share.dataimpulse") == 0
    with pytest.raises(LaunchwrightError) as info:
        await r.set(member, 101, "ops", "too much")
    assert info.value.code == "config.value.invalid"


async def test_prefers_the_custom_scopes_in_their_order(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    r = writer(engine, table, audit)
    await r.refresh()
    key = "quota.daily_exports"
    await r.set(key, 20, "ops", "fleet")
    await r.set(key, 5, "ops", "group cap", scope="group", scope_id="g1")
    await r.set(key, 7, "ops", "one account", scope="account", scope_id="a1")
    assert r.get(key) == 20
    assert r.get(key, scope_ids={"group": "g1"}) == 5
    assert r.get(key, scope_ids={"account": "a1", "group": "g1"}) == 7
    assert r.get(key, scope_ids={"account": "a2", "group": "g1"}) == 5
    await r.set(key, 1, "ops", "this box", scope="machine")
    assert r.get(key, scope_ids={"account": "a1"}) == 1


@pytest.mark.parametrize(
    ("key", "scope", "scope_id", "code"),
    [
        ("feed.mode", "tenant", "t1", "config.scope.denied"),
        ("quota.daily_exports", "tenant", "t1", "config.scope.denied"),
        ("abuse.signup_limit_per_hour", "account", "a1", "config.scope.denied"),
        ("quota.daily_exports", "planet", "p1", "config.scope.invalid"),
        ("quota.daily_exports", "account", None, "config.scope.invalid"),
        ("quota.daily_exports", "global", "x", "config.scope.invalid"),
    ],
)
async def test_refuses_a_write_to_a_scope_that_the_key_does_not_take(
    engine: AsyncEngine,
    table: str,
    audit: str,
    key: str,
    scope: str,
    scope_id: str | None,
    code: str,
) -> None:
    r = writer(engine, table, audit)
    value = "fast" if key == "feed.mode" else 1
    with pytest.raises(LaunchwrightError) as info:
        await r.set(key, value, "ops", "why", scope=scope, scope_id=scope_id)
    assert info.value.code == code
    assert await audit_rows(engine, audit) == []


async def test_refuses_a_write_without_an_actor_or_a_reason(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    r = writer(engine, table, audit)
    with pytest.raises(LaunchwrightError) as no_actor:
        await r.set("quota.daily_exports", 1, " ", "why")
    with pytest.raises(LaunchwrightError) as no_reason:
        await r.set("quota.daily_exports", 1, "ops", "")
    assert (no_actor.value.code, no_reason.value.code) == (
        "config.actor.missing",
        "config.reason.missing",
    )


async def test_stores_a_restart_key_write_for_the_next_start(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    default = load_config_document(DOCUMENT)["worker.concurrency"].default
    r = writer(engine, table, audit)
    await r.refresh()
    await r.set("worker.concurrency", default + 4, "ops", "bigger box")
    assert r.get("worker.concurrency") == default
    fresh = writer(engine, table, audit)
    await fresh.refresh()
    assert fresh.get("worker.concurrency") == default + 4


async def test_pins_account_over_group_over_machine_over_global(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    registry = ConfigRegistry(load_config_document(DOCUMENT).values()).add(EXPORTS)
    r = ConfigReader(
        engine,
        registry,
        machine_id="m1",
        table=table,
        audit_table=audit,
        precedence=("account", "group", "machine", "global"),
    )
    await r.refresh()
    key = "quota.daily_exports"
    both = r.for_scope(account="a1", group="g1")
    await r.set(key, 20, "ops", "fleet")
    assert both.get(key) == 20
    await r.set(key, 1, "ops", "this box", scope="machine")
    assert both.get(key) == 1
    await r.set(key, 5, "ops", "group cap", scope="group", scope_id="g1")
    assert both.get(key) == 5
    await r.set(key, 7, "ops", "one account", scope="account", scope_id="a1")
    assert both.get(key) == 7
    assert r.for_scope(account="a2", group="g1").get(key) == 5
    assert r.for_scope(account="a2", group="g2").get(key) == 1
    fresh = ConfigReader(engine, registry, machine_id="m2", table=table, precedence=r.precedence)
    await fresh.refresh()
    assert fresh.for_scope(account="a2").get(key) == 20


def low_not_above_high(value: object) -> None:
    low, high = (int(part) for part in str(value).split("-"))
    if low > high:
        raise ValueError(f"the low end {low} is above the high end {high}")


SPAN = config_key(
    "worker.batch_rows",
    {"type": "string", "pattern": "^[0-9]+-[0-9]+$"},
    "Rows per batch",
    default="5-20",
    check=low_not_above_high,
)
HARD = config_key(
    "quota.hard.{format}",
    {"type": ["integer", "null"]},
    "Hard daily limit",
    default=None,
    fallback=lambda key: {"quota.hard.xlsx": 40}.get(key, 15),
)


def checked(engine: AsyncEngine, table: str, audit: str) -> ConfigReader:
    return ConfigReader(
        engine, ConfigRegistry([SPAN, HARD]), machine_id="m1", table=table, audit_table=audit
    )


async def test_gives_the_fallback_value_when_no_row_applies(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    r = checked(engine, table, audit)
    await r.refresh()
    assert (r.get("quota.hard.xlsx"), r.get_or_throw("quota.hard.pdf")) == (40, 15)
    await r.set("quota.hard.xlsx", 50, "ops", "raise")
    assert r.get("quota.hard.xlsx") == 50


async def test_refuses_a_value_that_the_product_check_refuses(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    r = checked(engine, table, audit)
    await r.refresh()
    with pytest.raises(LaunchwrightError) as info:
        await r.set("worker.batch_rows", "20-5", "ops", "backwards")
    assert info.value.code == "config.value.invalid"
    assert info.value.message == (
        'Invalid value for config key "worker.batch_rows": the low end 20 is above the high end 5'
    )
    await put(engine, table, "worker.batch_rows", "30-2")
    await r.refresh()
    assert r.get("worker.batch_rows") == SPAN.default
    with pytest.raises(LaunchwrightError) as stored:
        r.get_or_throw("worker.batch_rows")
    assert stored.value.code == "config.stored.invalid"


def invalid_logs(caplog: pytest.LogCaptureFixture, key: str) -> int:
    return sum(
        1
        for record in caplog.records
        if record.getMessage() == "config.stored.invalid" and getattr(record, "key", None) == key
    )


async def test_an_invalid_row_reads_as_if_it_did_not_exist_and_logs_once(
    engine: AsyncEngine, table: str, audit: str, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.WARNING, logger="launchwright.config")
    r = checked(engine, table, audit)
    await put(engine, table, "quota.hard.xlsx", "many")
    await put(engine, table, "worker.batch_rows", "9-30")
    await put(engine, table, "worker.batch_rows", "30-2", "machine", "m1")
    await r.refresh()
    await r.refresh()
    assert r.get("quota.hard.xlsx") == 40, "the fallback of the member key"
    assert r.get("worker.batch_rows") == "9-30", "the global row, as if no machine row"
    logs = (invalid_logs(caplog, "quota.hard.xlsx"), invalid_logs(caplog, "worker.batch_rows"))
    assert logs == (1, 1)
    await put(engine, table, "worker.batch_rows", "40-3", "machine", "m1")
    await r.refresh()
    assert invalid_logs(caplog, "worker.batch_rows") == 2, "a new invalid value logs again"


RETRY = config_key(
    "retry.limit.{kind}",
    {"type": "integer", "minimum": 0},
    "Retries of one kind of job",
    default=3,
    defaults={"retry.limit.scan": 5},
)
HARD_LIMIT = config_key(
    "quota.hard_limit",
    {"type": "integer", "minimum": 0},
    "Most actions per day at every level",
    default=100,
    scopes=("account", "group"),
    merge="min",
)
FLOOR = config_key(
    "quota.floor",
    {"type": "number"},
    "Least actions per day at every level",
    default=1,
    scopes=("account", "group"),
    merge="max",
)


def merged(engine: AsyncEngine, table: str, audit: str) -> ConfigReader:
    return ConfigReader(
        engine,
        ConfigRegistry([RETRY, HARD_LIMIT, FLOOR]),
        machine_id="m1",
        table=table,
        audit_table=audit,
        scopes=("account", "group"),
    )


async def test_reads_the_default_of_a_member_and_the_family_default_of_the_others(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    r = merged(engine, table, audit)
    await r.refresh()
    assert (r.get("retry.limit.scan"), r.get("retry.limit.export")) == (5, 3)
    await r.set("retry.limit.scan", 7, "ops", "more scans")
    assert r.get("retry.limit.scan") == 7


async def test_reads_the_minimum_across_the_scopes_of_a_min_key(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    r = merged(engine, table, audit)
    await r.refresh()
    both = r.for_scope(account="a1", group="g1")
    assert both.get("quota.hard_limit") == 100
    await r.set("quota.hard_limit", 50, "ops", "fleet")
    await r.set("quota.hard_limit", 80, "ops", "account", scope="account", scope_id="a1")
    assert both.get("quota.hard_limit") == 50, "the account row is more specific but higher"
    await r.set("quota.hard_limit", 20, "ops", "group", scope="group", scope_id="g1")
    assert both.get("quota.hard_limit") == 20
    winner = both.winner("quota.hard_limit")
    assert winner is not None
    assert (winner.scope, winner.scope_id) == ("group", "g1")
    assert r.for_scope(account="a1").get("quota.hard_limit") == 50
    await put(engine, table, "quota.hard_limit", -5, "account", "a1")
    await r.refresh()
    assert both.get("quota.hard_limit") == 20, "an invalid row takes no part"


async def test_reads_the_maximum_across_the_scopes_of_a_max_key(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    r = merged(engine, table, audit)
    await r.refresh()
    await r.set("quota.floor", 2.5, "ops", "fleet")
    await r.set("quota.floor", 1, "ops", "account", scope="account", scope_id="a1")
    assert r.for_scope(account="a1").get("quota.floor") == 2.5


class SignalledReader(ConfigReader):
    """A reader that sets ``refreshed`` after each refresh, so a test can wait for the run loop."""

    refreshed: asyncio.Event

    async def refresh(self) -> list[str]:
        changed = await super().refresh()
        self.refreshed.set()
        return changed


@pytest.fixture
async def running(
    engine: AsyncEngine, table: str, clock: FakeClock
) -> AsyncIterator[SignalledReader]:
    r = SignalledReader(
        engine, load_config_document(DOCUMENT), machine_id="m1", table=table, clock=clock
    )
    r.refreshed = asyncio.Event()
    loop = asyncio.create_task(r.run(30))
    yield r
    loop.cancel()


async def test_run_refreshes_when_the_clock_passes_each_interval(
    engine: AsyncEngine, table: str, clock: FakeClock, running: SignalledReader
) -> None:
    await put(engine, table, "abuse.signup_limit_per_hour", 33)
    await clock.advance(29)
    assert not running.refreshed.is_set()
    await clock.advance(1)
    await running.refreshed.wait()
    assert running.get("abuse.signup_limit_per_hour") == 33


MONEY = {
    "type": "object",
    "properties": {"amount": {"type": "string"}, "currency": {"type": "string"}},
    "required": ["amount", "currency"],
    "additionalProperties": False,
}
DAILY = config_key(
    "gpu.group.{group}.daily",
    {"anyOf": [MONEY, {"const": "none"}, {"type": "null"}]},
    "The daily limit of one group",
    default=None,
    scopes=("environment",),
)
DAILY_VIDEO = "gpu.group.video.daily"


def in_environment(
    engine: AsyncEngine, table: str, audit: str, environment: str | None
) -> ConfigReader:
    return ConfigReader(
        engine,
        ConfigRegistry([DAILY]),
        machine_id="m1",
        environment=environment,
        table=table,
        audit_table=audit,
    )


async def test_keeps_the_rows_of_two_environments_apart(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    staging = in_environment(engine, table, audit, "staging")
    production = in_environment(engine, table, audit, "production")
    limit = {"amount": "20", "currency": "USD"}
    await staging.set(DAILY_VIDEO, limit, "ops", "pilot", scope="environment")
    await staging.refresh()
    await production.refresh()
    assert staging.get(DAILY_VIDEO) == limit
    assert production.get(DAILY_VIDEO) is None
    assert production.get(DAILY_VIDEO, scope_ids={"environment": "staging"}) == limit
    await production.set(DAILY_VIDEO, "none", "ops", "every environment")
    await staging.refresh()
    assert staging.get(DAILY_VIDEO) == limit
    assert staging.for_scope(environment="production").get(DAILY_VIDEO) == "none"


async def test_writes_the_environment_row_that_the_caller_names(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    r = in_environment(engine, table, audit, None)
    await r.refresh()
    with pytest.raises(LaunchwrightError) as info:
        await r.set(DAILY_VIDEO, "none", "ops", "why", scope="environment")
    assert info.value.code == "config.scope.invalid"
    await r.set(DAILY_VIDEO, "none", "ops", "why", scope="environment", scope_id="production")
    assert r.get(DAILY_VIDEO) is None
    assert r.for_scope(environment="production").get(DAILY_VIDEO) == "none"


async def test_lists_the_stored_keys_of_a_prefix_with_the_members_of_a_family(
    engine: AsyncEngine, table: str, audit: str
) -> None:
    r = writer(engine, table, audit)
    await put(engine, table, "proxy.share.webshare", 70)
    await put(engine, table, "proxy.share.iproyal", 30)
    await put(engine, table, "feed.mode", "fast")
    assert r.stored_keys() == []
    await r.refresh()
    assert r.stored_keys("proxy.") == ["proxy.share.iproyal", "proxy.share.webshare"]
    assert r.stored_keys() == ["feed.mode", "proxy.share.iproyal", "proxy.share.webshare"]
