"""Model-copy placement: free room, eviction classes, idle unload and needs."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from launchwright.gpu.placement import (
    Copy,
    CopyRules,
    HostRoom,
    Load,
    Need,
    ServiceAsk,
    Unload,
    copy_rents,
    plan_copies,
)

from ....support.fleet import plan

NOW = datetime(2026, 11, 13, 12, 0, tzinfo=UTC)
RULES = CopyRules(floor_mb=1_000, idle_unload_seconds=600, cheap_load_seconds=60)


def ago(seconds: float) -> datetime:
    return NOW - timedelta(seconds=seconds)


def test_loads_a_copy_on_the_host_with_the_tightest_fit() -> None:
    hosts = [
        HostRoom("h-big", "speech", 80_000, 31_000),
        HostRoom("h-small", "speech", 24_000, 13_000),
    ]
    ask = ServiceAsk("speech.transcribe", 10_000, queued=1)
    result = plan_copies(hosts, [ask], NOW, RULES)
    assert result.loads == (Load("h-small", "speech.transcribe", "free room"),)
    assert (result.unloads, result.needs) == ((), ())


def test_unloads_an_idle_copy_that_nothing_asks_for() -> None:
    copies = (
        Copy("tts.speak", 8_000, last_used_at=ago(RULES.idle_unload_seconds)),
        Copy("vision.read", 4_000, busy=1, last_used_at=ago(3_600)),
        Copy("embed.text", 2_000, last_used_at=ago(30)),
    )
    hosts = [HostRoom("h1", "speech", 24_000, 10_000, copies)]
    result = plan_copies(hosts, [], NOW, RULES)
    assert result.unloads == (Unload("h1", "tts.speak", "idle"),)


def test_keeps_the_warm_copies_of_a_service() -> None:
    copies = (Copy("tts.speak", 8_000, last_used_at=ago(7_200)),)
    hosts = [HostRoom("h1", "speech", 24_000, 10_000, copies)]
    result = plan_copies(hosts, [ServiceAsk("tts.speak", 8_000, warm=1)], NOW, RULES)
    assert result.unloads == ()


def test_evicts_an_idle_copy_to_make_room_for_a_queued_call() -> None:
    copies = (Copy("tts.speak", 12_000, last_used_at=ago(120)),)
    hosts = [HostRoom("h1", "speech", 24_000, 5_000, copies)]
    asks = [ServiceAsk("speech.transcribe", 10_000, queued=2), ServiceAsk("tts.speak", 12_000)]
    result = plan_copies(hosts, asks, NOW, RULES)
    assert result.unloads == (Unload("h1", "tts.speak", "evicted for speech.transcribe"),)
    assert result.loads == (Load("h1", "speech.transcribe", "after eviction"),)


def test_evicts_a_stale_copy_before_a_cheap_one_before_the_rest() -> None:
    copies = (
        Copy("a.slow", 6_000, last_used_at=ago(30)),
        Copy("b.cheap", 6_000, last_used_at=ago(20)),
        Copy("c.stale", 6_000, last_used_at=ago(500)),
    )
    hosts = [HostRoom("h1", "speech", 24_000, 1_000, copies)]
    asks = [
        ServiceAsk("speech.transcribe", 6_000, queued=1),
        ServiceAsk("a.slow", 6_000, load_seconds=300),
        ServiceAsk("b.cheap", 6_000, load_seconds=10),
        ServiceAsk("c.stale", 6_000, load_seconds=300),
    ]
    rules = CopyRules(floor_mb=1_000, idle_unload_seconds=400, cheap_load_seconds=60)
    first = plan_copies(hosts, asks, NOW, rules)
    assert [u.service for u in first.unloads] == ["c.stale"]


def test_never_evicts_a_busy_copy_a_waited_service_or_a_higher_priority() -> None:
    copies = (
        Copy("busy.one", 6_000, busy=1, last_used_at=ago(10)),
        Copy("waited.one", 6_000, last_used_at=ago(900)),
        Copy("urgent.one", 6_000, last_used_at=ago(30)),
    )
    hosts = [HostRoom("h1", "speech", 24_000, 1_000, copies)]
    asks = [
        ServiceAsk("speech.transcribe", 6_000, queued=1),
        ServiceAsk("waited.one", 6_000, queued=1, max_copies=1),
        ServiceAsk("urgent.one", 6_000, priority=5),
    ]
    result = plan_copies(hosts, asks, NOW, RULES)
    assert result.unloads == ()
    assert result.needs == (Need("speech.transcribe", 1, 6_000),)


def test_evicts_on_one_host_once_per_pass() -> None:
    copies = (
        Copy("tts.speak", 10_000, last_used_at=ago(120)),
        Copy("vision.read", 10_000, last_used_at=ago(120)),
    )
    hosts = [HostRoom("h1", "speech", 24_000, 1_000, copies)]
    ask = ServiceAsk("speech.transcribe", 10_000, queued=2, max_copies=2)
    result = plan_copies(hosts, [ask], NOW, RULES)
    assert len(result.loads) == 1
    assert result.needs == (Need("speech.transcribe", 1, 10_000),)


def test_rents_hosts_for_the_needs_by_the_vram_of_the_pool_shape() -> None:
    fleet_plan = plan()
    shape = fleet_plan.shape_of(fleet_plan.pool("speech"))
    host_mb = shape.vram_gb * 1000
    needs = [Need("speech.transcribe", 3, host_mb // 2), Need("unknown.kind", 1, 1_000)]
    [rent] = copy_rents(fleet_plan, needs)
    assert (rent.pool, rent.count, rent.reason) == ("speech", 2, "copies")
