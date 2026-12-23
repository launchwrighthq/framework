"""The limits per level, the first hour, the GPU limits and the guaranteed shares."""

from __future__ import annotations

from dataclasses import replace
from datetime import timedelta

import pytest
from launchwright.gpu.budget import (
    Candidate,
    Limit,
    LimitSet,
    Share,
    Usage,
    excess,
    fit_shares,
    kept,
    measure,
    reached,
    refuse,
    stopped_groups,
    warnings,
)
from launchwright.gpu.services.store import HostRecord

from ....support.fleet import Clock

WANT = Candidate("video", "rtx-4090", "vast", 1, 100, "USD")


def host(host_id: str, clock: Clock, *, hours: float = 1, **changes: object) -> HostRecord:
    """A running host of the group ``video`` at 100 minor units an hour, rented ``hours`` ago."""
    start = clock.now - timedelta(hours=hours)
    base = HostRecord(
        id=host_id,
        label=f"lw-{host_id}",
        pool="clips",
        shape="clips",
        provider="vast",
        trust="untrusted",
        price_minor=100,
        currency="USD",
        token_digest="d",
        services=("video.short",),
        created_at=start,
        state="running",
        registered_at=start,
        group="video",
        card="rtx-4090",
        gpus=1,
    )
    return HostRecord(**{**base.__dict__, **changes})


def use(clock: Clock, *hosts: HostRecord) -> Usage:
    return measure(hosts, clock.now, ("local-docker",), environment="production")


def spender(group: str, amount: int, clock: Clock) -> HostRecord:
    """A released host of ``group`` that cost ``amount`` minor units today."""
    return host(group, clock, group=group, price_minor=amount, released_at=clock.now, state="dead")


def test_counts_spend_and_gpus_per_level() -> None:
    clock = Clock()
    usage = use(
        clock,
        host("a", clock, gpus=4),
        host("b", clock, group="chat", provider="runpod", released_at=clock.now, state="released"),
        host("c", clock, group=None, card=None, gpus=None, purpose="bench"),
        host("d", clock, provider="local-docker"),
    )
    assert (usage.environment.spent, usage.environment.gpus) == ({"USD": 300}, 5)
    assert {n: (u.spent["USD"], u.gpus) for n, u in usage.groups.items()} == {
        "chat": (100, 0),
        "default": (100, 1),
        "video": (100, 4),
    }
    assert {n: u.gpus for n, u in usage.cards.items()} == {"other": 1, "rtx-4090": 4}
    assert {n: u.gpus for n, u in usage.suppliers.items()} == {"runpod": 0, "vast": 5}


def test_counts_the_gpus_of_a_host_from_the_moment_of_its_rent() -> None:
    clock = Clock()
    usage = use(clock, host("a", clock, hours=0, state="requested"))
    assert (usage.environment.gpus, usage.environment.spent) == (1, {})


@pytest.mark.parametrize(
    ("limits", "level", "name"),
    [
        (LimitSet(Limit(daily={"USD": 100})), "environment", "production"),
        (LimitSet(groups={"video": Limit(daily={"USD": 100})}), "group", "video"),
        (LimitSet(cards={"rtx-4090": Limit(daily={"USD": 100})}), "card", "rtx-4090"),
        (LimitSet(suppliers={"vast": Limit(daily={"USD": 100})}), "supplier", "vast"),
    ],
)
def test_refuses_at_the_daily_limit_of_one_level(limits: LimitSet, level: str, name: str) -> None:
    clock = Clock()
    usage = use(clock, host("a", clock))
    refusal = refuse(limits, usage, WANT)
    assert refusal is not None
    assert (refusal.level, refusal.name, refusal.kind) == (level, name, "daily")
    assert [(r.level, r.name, r.spent, r.limit) for r in reached(limits, usage)] == [
        (level, name, 100, 100)
    ]


def test_lets_another_group_rent_when_one_group_is_at_its_limit() -> None:
    clock = Clock()
    limits = LimitSet(groups={"video": Limit(daily={"USD": 100}), "chat": Limit()})
    usage = use(clock, host("a", clock))
    assert refuse(limits, usage, replace(WANT, group="chat")) is None


def test_rents_with_no_limit_at_any_level() -> None:
    clock = Clock()
    usage = use(clock, host("a", clock, hours=7, price_minor=1_000_000))
    assert refuse(LimitSet(), usage, WANT) is None
    assert reached(LimitSet(), usage) == []


def test_refuses_a_machine_with_no_room_for_its_first_hour() -> None:
    clock = Clock()
    limits = LimitSet(Limit(daily={"USD": 250}))
    usage = use(clock, spender("video", 90, clock))
    assert refuse(limits, usage, replace(WANT, price_minor=160)) is None
    assert reached(limits, usage) == []
    refusal = refuse(limits, usage, replace(WANT, price_minor=161))
    assert refusal is not None
    unit = "USD minor units"
    assert refusal.text == f"environment production at 90 of 250 {unit}, no room for 161 {unit}"


def test_names_the_currency_of_the_money_that_first_hours_reserve() -> None:
    clock = Clock()
    limits = LimitSet(Limit(daily={"USD": 90}))
    empty = use(clock)
    usage = replace(empty, environment=replace(empty.environment, reserved={"USD": 60}))
    refusal = refuse(limits, usage, replace(WANT, price_minor=40))
    assert refusal is not None
    unit = "USD minor units"
    assert refusal.text == (
        f"environment production at 0 of 90 {unit}, 60 {unit} reserved for first hours, "
        f"no room for 40 {unit}"
    )


def test_refuses_a_card_at_its_gpu_limit_across_groups() -> None:
    clock = Clock()
    limits = LimitSet(cards={"rtx-4090": Limit(max_gpus=6)})
    hosts = [host("a", clock, gpus=4), host("b", clock, gpus=2, group="chat")]
    refusal = refuse(limits, use(clock, *hosts), WANT)
    assert refusal is not None
    assert refusal.text == "card rtx-4090 at 6 of 6 GPUs"
    assert refuse(limits, use(clock, *hosts), replace(WANT, card="a100-80")) is None


def test_counts_the_gpus_of_one_machine_with_four() -> None:
    clock = Clock()
    limits = LimitSet(Limit(max_gpus=4))
    assert refuse(limits, use(clock), replace(WANT, gpus=4)) is None
    refusal = refuse(limits, use(clock, host("a", clock, gpus=4)), WANT)
    assert refusal is not None
    assert (refusal.level, refusal.kind) == ("environment", "max_gpus")


def test_lets_the_strictest_mode_win() -> None:
    clock = Clock()
    limits = LimitSet(Limit(mode="hold"), suppliers={"vast": Limit(mode="stop")})
    refusal = refuse(limits, use(clock), WANT)
    assert refusal is not None
    assert (refusal.level, refusal.kind, refusal.text) == (
        "supplier",
        "mode",
        "supplier vast is on stop",
    )
    assert [(r.level, r.kind) for r in reached(limits, use(clock))] == [("supplier", "mode")]


def test_allows_an_owned_machine_at_every_limit() -> None:
    clock = Clock()
    limits = LimitSet(Limit(mode="stop", daily={"USD": 0}, max_gpus=0))
    assert refuse(limits, use(clock), replace(WANT, owned=True)) is None


def test_reaches_the_limits_of_a_machine_with_no_known_price() -> None:
    clock = Clock()
    limits = LimitSet(
        Limit(daily={"USD": 500}),
        groups={"video": Limit(daily={"USD": 500}), "chat": Limit(daily={"USD": 500})},
    )
    usage = use(clock, host("a", clock, price_minor=0))
    assert [(r.level, r.name) for r in reached(limits, usage)] == [
        ("environment", "production"),
        ("group", "video"),
    ]


def test_bills_an_unpriced_machine_at_the_highest_price_of_the_environment() -> None:
    clock = Clock()
    usage = use(clock, host("a", clock, price_minor=0), host("b", clock, group="chat"))
    assert usage.groups["video"].spent == {"USD": 100}


def test_warns_at_the_warning_percentage() -> None:
    clock = Clock()
    usage = use(clock, spender("video", 80, clock))
    limits = LimitSet(Limit(daily={"USD": 101}), groups={"video": Limit(daily={"USD": 100})})
    assert [(w.level, w.name) for w in warnings(limits, usage)] == [("group", "video")]
    assert reached(limits, usage) == []


SHARED = LimitSet(
    Limit(daily={"USD": 10_000}),
    groups={"chat": Limit(daily={"USD": 8_000}), "video": Limit(daily={"USD": 8_000})},
    shares={"chat": Share({"USD": 4_000})},
)


@pytest.mark.parametrize(
    ("chat", "video", "kept_for_chat", "left", "stopped"),
    [
        (0, 0, 4_000, 6_000, []),
        (1_000, 5_000, 3_000, 1_000, []),
        (1_000, 6_000, 3_000, 0, ["default", "video"]),
        (4_000, 6_000, 0, 0, []),
    ],
)
def test_keeps_the_unused_share_of_chat_through_the_day(
    chat: int, video: int, kept_for_chat: int, left: int, stopped: list[str]
) -> None:
    clock = Clock()
    clock.advance(hours=1)
    usage = use(clock, spender("chat", chat, clock), spender("video", video, clock))
    # A host with a price of 0 has no known price, so the start of the day has no host at all.
    if chat == 0:
        usage = use(clock)
    assert kept(SHARED, usage)["chat"].daily == {"USD": kept_for_chat}
    if left:
        assert refuse(SHARED, usage, replace(WANT, price_minor=left)) is None
    over = refuse(SHARED, usage, replace(WANT, price_minor=left + 1))
    assert over is not None
    assert (over.kind, over.holders) == (("share", ("chat",)) if kept_for_chat else ("daily", ()))
    assert list(stopped_groups(SHARED, usage)) == stopped


def test_lets_chat_rent_from_its_share_after_video_stops() -> None:
    clock = Clock()
    usage = use(clock, spender("chat", 1_000, clock), spender("video", 6_000, clock))
    want = replace(WANT, group="chat", price_minor=3_000)
    assert refuse(SHARED, usage, want) is None
    assert refuse(SHARED, usage, replace(want, price_minor=3_001)) is not None


def test_opens_every_share_at_midnight_utc() -> None:
    clock = Clock()
    spent = [spender("chat", 1_000, clock), spender("video", 6_000, clock)]
    clock.advance(days=1)
    assert kept(SHARED, use(clock, *spent))["chat"].daily == {"USD": 4_000}


def test_keeps_one_of_four_gpus_for_chat() -> None:
    clock = Clock()
    limits = LimitSet(Limit(max_gpus=4), shares={"chat": Share(gpus=1)})
    usage = use(clock, host("a", clock, gpus=2))
    assert refuse(limits, usage, WANT) is None
    usage = use(clock, host("a", clock, gpus=3))
    refusal = refuse(limits, usage, WANT)
    assert refusal is not None
    assert (refusal.kind, refusal.holders) == ("share", ("chat",))
    assert refuse(limits, usage, replace(WANT, group="chat")) is None


def test_stops_nobody_for_a_share_without_a_total() -> None:
    clock = Clock()
    shares, notes = fit_shares(Limit(), {"chat": Share({"USD": 4_000}, gpus=2)})
    limits = LimitSet(shares=shares)
    usage = use(clock, spender("video", 90_000, clock))
    assert notes == ("share without a total",)
    assert refuse(limits, usage, WANT) is None
    assert stopped_groups(limits, usage) == {}


def test_cuts_the_shares_in_proportion_to_a_lower_total() -> None:
    shares = {"chat": Share({"USD": 3_000}, gpus=1), "video": Share({"USD": 1_000}, gpus=3)}
    fitted, notes = fit_shares(Limit(daily={"USD": 2_000}, max_gpus=2), shares)
    assert fitted == {"chat": Share({"USD": 1_500}, gpus=0), "video": Share({"USD": 500}, gpus=1)}
    assert notes == ("shares cut to the total",)
    assert fit_shares(Limit(daily={"USD": 4_000}, max_gpus=4), shares) == (shares, ())


def test_ends_the_newest_machines_until_the_count_fits() -> None:
    clock = Clock()
    hosts = [host(n, clock, hours=h, busy=1) for n, h in (("old", 3), ("mid", 2), ("new", 1))]
    limits = LimitSet(groups={"video": Limit(max_gpus=1)})
    assert [h.id for h in excess(limits, use(clock, *hosts), hosts)] == ["new", "mid"]
    assert excess(LimitSet(), use(clock, *hosts), hosts) == []


def test_ends_a_free_machine_before_a_newer_busy_one() -> None:
    clock = Clock()
    hosts = [host("free", clock, hours=3), host("busy", clock, busy=1)]
    limits = LimitSet(Limit(max_gpus=1))
    assert [h.id for h in excess(limits, use(clock, *hosts), hosts)] == ["free"]


def test_picks_the_machine_that_already_leaves_again() -> None:
    clock = Clock()
    leaving = host("old", clock, hours=3, busy=1, stop_at=clock.now + timedelta(minutes=5))
    hosts = [leaving, host("new", clock)]
    limits = LimitSet(cards={"rtx-4090": Limit(max_gpus=1)})
    assert [h.id for h in excess(limits, use(clock, *hosts), hosts)] == ["old"]


def test_ends_a_machine_of_the_group_above_its_share() -> None:
    clock = Clock()
    hosts = [
        host("v1", clock, hours=3),
        host("v2", clock, hours=2),
        host("c1", clock, group="chat"),
    ]
    limits = LimitSet(Limit(max_gpus=3), shares={"chat": Share(gpus=2)})
    assert [h.id for h in excess(limits, use(clock, *hosts), hosts)] == ["v2"]


def test_leaves_the_owned_machines_out_of_the_excess() -> None:
    clock = Clock()
    hosts = [host("own", clock, provider="local-docker"), host("a", clock, hours=2)]
    assert excess(LimitSet(Limit(max_gpus=1)), use(clock, *hosts), hosts) == []
