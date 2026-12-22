"""The environment rules that both fleet stores keep: two stores of two environments share rows."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from launchwright.gpu import FleetStore, HostRecord, LedgerRow
from launchwright.gpu.budget import LimitRefusal
from launchwright.gpu.services.store import RowClaim
from launchwright.kernel import LaunchwrightError

NOW = datetime(2026, 11, 11, 8, 0, tzinfo=UTC)
StoreOf = Callable[[str | None], FleetStore]


def host(host_id: str, **changes: Any) -> HostRecord:
    base = HostRecord(
        id=host_id,
        label=f"lw-speech-{host_id}",
        pool="speech",
        shape="a100",
        provider="vast",
        trust="untrusted",
        price_minor=95,
        currency="USD",
        token_digest="d" * 64,
        services=("speech.transcribe",),
        created_at=NOW,
    )
    return HostRecord(**{**base.__dict__, **changes})


def ledger_row(row_id: str, host_id: str) -> LedgerRow:
    return LedgerRow(
        id=row_id,
        at=NOW,
        kind="machine",
        host_id=host_id,
        provider="vast",
        shape="a100",
        pool="speech",
        seconds=60.0,
        amount_minor=2,
        currency="USD",
    )


def ids(hosts: list[HostRecord]) -> list[str]:
    return [h.id for h in hosts]


async def check_isolation(of: StoreOf) -> None:
    """No read and no write of one environment reaches a row of another one."""
    one, two, unnamed = of("production"), of("staging"), of(None)
    for name, store in (("p", one), ("s", two), ("u", unnamed)):
        await store.add_host(host(name))
        await store.add_ledger(ledger_row(name, name))
    for name, store in (("p", one), ("s", two), ("u", unnamed)):
        assert ids(await store.hosts()) == [name]
        assert ids(await store.day_hosts(NOW)) == [name]
        assert [r.id for r in await store.ledger(NOW, NOW + timedelta(hours=1))] == [name]
    assert await two.get_host("p") is None
    for change in (two.update_host("p", busy=1), two.update_host("p", state="dead")):
        with pytest.raises(LaunchwrightError) as info:
            await change
        assert info.value.code == "gpu.host.unknown"
    kept = await one.get_host("p")
    assert kept is not None
    assert (kept.environment, kept.state, kept.busy) == ("production", "requested", 0)


async def check_claim(of: StoreOf) -> None:
    """A claim fills the rows without an environment only, and their ledger rows."""
    one, two, unnamed = of("production"), of("staging"), of(None)
    await two.add_host(host("s"))
    await unnamed.add_host(host("a"))
    await unnamed.add_host(host("b", created_at=NOW + timedelta(minutes=1)))
    await unnamed.add_ledger(ledger_row("r1", "a"))
    assert ids(await one.unclaimed()) == ["a", "b"]
    claim = RowClaim("production", "video", "rtx-4090", 2)
    assert await one.claim_rows({"a": claim, "s": claim, "gone": claim}) == 1
    assert await two.claim_rows({"a": RowClaim("staging")}) == 0
    [claimed] = await one.hosts()
    assert (claimed.id, claimed.group, claimed.card, claimed.gpus) == ("a", "video", "rtx-4090", 2)
    [row] = await one.ledger(NOW, NOW + timedelta(hours=1))
    assert (row.id, row.group, row.card) == ("r1", "video", "rtx-4090")
    assert ids(await one.unclaimed()) == ["b"]
    assert ids(await two.hosts()) == ["s"]


async def check_day_hosts(of: StoreOf) -> None:
    """The day holds the live hosts and those released since its start."""
    store = of("production")
    old = NOW - timedelta(days=2)
    await store.add_host(host("live", created_at=old, state="running"))
    released = {"created_at": old, "state": "released"}
    await store.add_host(host("past", released_at=NOW - timedelta(seconds=1), **released))
    await store.add_host(host("today", released_at=NOW, **released))
    assert ids(await store.day_hosts(NOW)) == ["live", "today"]


async def check_checked_rent(of: StoreOf) -> None:
    """The check reads the hosts of the UTC day of the rent, and a refusal adds no host."""
    store = of("production")
    midnight = NOW.replace(hour=0)
    released = {"created_at": NOW - timedelta(days=1), "state": "released"}
    await store.add_host(host("past", released_at=midnight - timedelta(seconds=1), **released))
    await store.add_host(host("today", released_at=midnight, **released))
    seen: list[list[str]] = []
    refusal = LimitRefusal("group", "video", "max_gpus", "group video at 1 of 1 GPUs")

    def allow(hosts: list[HostRecord]) -> LimitRefusal | None:
        seen.append(ids(hosts))
        return None

    assert await store.add_host_checked(host("a"), allow) is None
    assert await store.add_host_checked(host("b"), lambda _: refusal) == refusal
    assert seen == [["today"]]
    assert ids(await store.hosts()) == ["a"]


async def check_state(of: StoreOf) -> None:
    """Each environment has one state row, and the newest row of a job table names its owner."""
    one, two = of("production"), of("staging")
    assert await one.read_state() is None
    assert await one.jobs_owner("jobs") is None
    await one.write_state(NOW, {"version": 1}, "jobs")
    await one.write_state(NOW + timedelta(seconds=30), {"version": 2}, "jobs")
    await two.write_state(NOW + timedelta(seconds=60), {"version": 3}, None)
    own = await one.read_state()
    other = await one.read_state("staging")
    assert own is not None
    assert other is not None
    assert (own.environment, own.at, own.jobs_table, own.state) == (
        "production",
        NOW + timedelta(seconds=30),
        "jobs",
        {"version": 2},
    )
    assert (other.jobs_table, other.state) == (None, {"version": 3})
    assert await two.jobs_owner("jobs") == "production"
    await two.write_state(NOW + timedelta(seconds=90), {"version": 4}, "jobs")
    assert await one.jobs_owner("jobs") == "staging"


async def check_limit_marks(of: StoreOf) -> None:
    """The first mark of a limit event wins, per environment, day, level, name and kind."""
    one, again, two = of("production"), of("production"), of("staging")
    assert await one.mark_limit("2026-11-11", "group", "video", "reached", NOW)
    assert not await again.mark_limit("2026-11-11", "group", "video", "reached", NOW)
    assert await again.mark_limit("2026-11-11", "group", "video", "warning", NOW)
    assert await one.mark_limit("2026-11-11", "card", "video", "reached", NOW)
    assert await one.mark_limit("2026-11-12", "group", "video", "reached", NOW)
    assert await two.mark_limit("2026-11-11", "group", "video", "reached", NOW)


CHECKS = [
    check_isolation,
    check_claim,
    check_day_hosts,
    check_checked_rent,
    check_state,
    check_limit_marks,
]
