"""RateLimiter, settings, the provider boot and the keys of the TS side."""

import hashlib
import logging
from typing import cast

import pytest
from launchwright.kernel import BootError, KernelProvider, LaunchwrightError, make_container
from launchwright.ratelimit import (
    FakeRateStoreDriver,
    RateLimiter,
    RatelimitProvider,
    RatelimitSettings,
    RateStoreManager,
    Step,
    StepResult,
    Take,
    default_on_store_error,
    hash_part,
    subject_part,
)
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncConnection

T0 = 1_800_000_000_000


class Clock:
    def __init__(self) -> None:
        self.now = T0

    def __call__(self) -> int:
        return self.now


def make(policies: dict[str, object]) -> tuple[RateLimiter, Clock, FakeRateStoreDriver]:
    settings = RatelimitSettings.model_validate({"store": "fake", "policies": policies})
    stores = RateStoreManager({"default": "fake", "drivers": {}})
    clock = Clock()
    fake = stores.driver("fake")
    assert isinstance(fake, FakeRateStoreDriver)
    return RateLimiter(settings, stores, logging.getLogger("test"), now=clock), clock, fake


def test_settings_read_objects_rates_and_defaults() -> None:
    rl, _, _ = make(
        {
            "auth.sign-in": {"limit": 5, "window": "1m", "by": ["ip", "email"]},
            "api.default": {
                "limit": 600,
                "window": "1m",
                "burst": 100,
                "algorithm": "token-bucket",
            },
            "per-ip": "60/min",
        }
    )
    assert rl.policy("auth.sign-in").on_store_error == "deny"
    assert rl.policy("api.default").capacity == 100
    assert rl.policy("per-ip").window_ms == 60_000
    with pytest.raises(ValidationError):
        RatelimitSettings.model_validate(
            {"policies": {"a": {"limit": 1, "window": "1m", "burst": 2}}}
        )
    with pytest.raises(ValidationError):
        RatelimitSettings.model_validate({"policies": {"a": {"limit": 1, "window": "soon"}}})


async def test_take_refuses_after_the_limit() -> None:
    rl, clock, _ = make({"login": {"limit": 2, "window": "1m"}})
    clock.now += 15_000
    first = await rl.take("login", {"ip": "1.2.3.4"})
    assert (first.ok, first.remaining, first.reset_at, first.retry_after_ms) == (
        True,
        1,
        T0 + 60_000,
        0,
    )
    await rl.take("login", {"ip": "1.2.3.4"})
    refused = await rl.take("login", {"ip": "1.2.3.4"})
    assert (refused.ok, refused.retry_after_ms) == (False, 45_000)
    assert (await rl.take("login", {"ip": "5.6.7.8"})).ok
    peek = await rl.peek("login", {"ip": "1.2.3.4"})
    assert (peek.ok, peek.remaining) == (False, 0)


async def test_store_outage_follows_on_store_error(caplog: pytest.LogCaptureFixture) -> None:
    assert default_on_store_error("auth.sign-in") == "deny"
    rl, clock, fake = make(
        {"auth.sign-in": {"limit": 5, "window": "1m"}, "open": {"limit": 5, "window": "1m"}}
    )
    fake.down = True
    with caplog.at_level(logging.WARNING):
        assert not (await rl.take("auth.sign-in", {"ip": "a"})).ok
        assert (await rl.take("open", {"ip": "a"})).ok
        assert len([r for r in caplog.records if r.msg == "ratelimit.store.unavailable"]) == 1
        clock.now += 60_000
        await rl.take("open", {"ip": "a"})
    lines = [r for r in caplog.records if r.msg == "ratelimit.store.unavailable"]
    assert len(lines) == 2
    assert lines[1].__dict__["skipped"] == 1


def test_builds_the_keys_as_the_ts_side_does() -> None:
    assert (
        subject_part(("ip", "email"), {"ip": "1.2.3.4", "email": "a:b@x.io"})
        == "1.2.3.4:a%3Ab%40x.io"
    )
    assert subject_part(("user",), {}) is None
    rl, _, _ = make({"p": {"limit": 1, "window": "1m", "by": ["ip", "email"]}})
    assert rl.key_of(rl.policy("p"), {"ip": "1.2.3.4", "email": "e"}) == "rl:p:fw:1.2.3.4:e"


def test_boot_names_the_key() -> None:
    def boot(section: dict[str, object]) -> BootError:
        with pytest.raises(BootError) as info:
            make_container([KernelProvider(), RatelimitProvider()], {"ratelimit": section})
        return info.value

    assert "ratelimit.drivers.redis.url" in str(boot({"store": "redis"}))
    assert "ratelimit.policies.p.store" in str(
        boot({"policies": {"p": {"limit": 1, "window": "1m", "store": "nowhere"}}})
    )


class LeakyStore(FakeRateStoreDriver):
    """A store whose driver message holds the key, as a SQL driver message holds its parameters."""

    async def take(self, key: str, s: Step, now: int) -> StepResult:
        error = RuntimeError(f"relation does not exist; parameters: {{'key': '{key}'}}")
        raise LaunchwrightError("ratelimit.store.database", "store failed") from error


async def test_a_failing_store_logs_no_subject_value(caplog: pytest.LogCaptureFixture) -> None:
    settings = RatelimitSettings.model_validate(
        {
            "store": "fake",
            "policies": {"auth.sign-in": {"limit": 5, "window": "1m", "by": ["email"]}},
        }
    )
    stores = RateStoreManager({"default": "fake", "drivers": {}})
    stores._cache["fake"] = LeakyStore()
    rl = RateLimiter(settings, stores, logging.getLogger("test"), now=Clock())
    with caplog.at_level(logging.WARNING):
        assert not (await rl.take("auth.sign-in", {"email": "victim@example.com"})).ok
    line = next(r for r in caplog.records if r.msg == "ratelimit.store.unavailable")
    assert line.__dict__["error_class"] == "RuntimeError"
    assert "victim" not in " ".join(f"{r.getMessage()} {r.__dict__}" for r in caplog.records)


async def test_refuses_a_connection_on_a_store_without_the_transaction_capability() -> None:
    rl, _, _ = make({"p": {"limit": 2, "window": "1m"}})
    conn = cast(AsyncConnection, object())
    for call in (rl.take("p", {"ip": "a"}, conn=conn), rl.peek("p", {"ip": "a"}, conn=conn)):
        with pytest.raises(LaunchwrightError) as e:
            await call
        assert e.value.code == "ratelimit.store.capability"


async def test_raises_subject_missing_and_never_shares_one_bucket() -> None:
    rl, _, fake = make({"auth.sign-in": {"limit": 1, "window": "1m", "by": ["ip", "email"]}})
    with pytest.raises(LaunchwrightError) as e:
        await rl.take("auth.sign-in", {"ip": "1.2.3.4"})
    assert e.value.code == "ratelimit.subject.missing"
    assert e.value.context["missing"] == ["email"]
    assert fake.calls == []


async def test_skips_a_policy_without_a_count_under_on_missing_skip() -> None:
    rl, _, fake = make({"p": {"limit": 1, "window": "1m", "onMissing": "skip"}})
    for _ in range(3):
        take = await rl.take("p", {})
        assert take.ok
        assert take.skipped
    assert fake.calls == []


def test_builds_the_hashed_and_the_ip64_keys_of_the_ts_side() -> None:
    rl, _, _ = make(
        {
            "h": {"limit": 1, "window": "1m", "by": ["email"], "hash": True},
            "v6": {"limit": 1, "window": "1m", "by": ["ip/64"]},
        }
    )
    assert rl.key_of(rl.policy("h"), {"email": "a@x.io"}) == f"rl:h:fw:{hash_part('a%40x.io')}"
    assert hash_part("a%40x.io") == hashlib.sha256(b"a%40x.io").hexdigest()
    v6 = rl.policy("v6")
    assert rl.key_of(v6, {"ip": "2001:db8:1:2:aaaa::1"}) == "rl:v6:fw:2001%3Adb8%3A1%3A2%3A%3A%2F64"
    assert rl.key_of(v6, {"ip": "::ffff:203.0.113.9"}) == "rl:v6:fw:203.0.113.9"


def test_refuses_an_anchored_window() -> None:
    with pytest.raises(ValidationError, match="TS limiter only"):
        RatelimitSettings.model_validate(
            {"policies": {"p": {"limit": 1, "window": "1m", "anchor": "first-hit"}}}
        )


async def test_takes_and_peeks_with_the_limit_of_the_call_on_one_bucket() -> None:
    rl, _, _ = make({"api": {"limit": 1, "window": "1m", "by": ["user"]}})
    user = {"user": "u1"}
    first = await rl.take("api", user, limit=3)
    assert (first.ok, first.limit, first.remaining) == (True, 3, 2)
    assert (await rl.take("api", user, limit=3)).ok
    raised = await rl.peek("api", user, limit=3)
    assert (raised.ok, raised.limit, raised.remaining) == (True, 3, 1)
    assert not (await rl.peek("api", user, limit=3, cost=2)).ok
    assert not (await rl.peek("api", user)).ok
    with pytest.raises(LaunchwrightError) as info:
        await rl.take("api", user, limit=-1)
    assert info.value.code == "ratelimit.limit"


@pytest.mark.parametrize("algorithm", ["fixed-window", "sliding-window", "token-bucket"])
async def test_refuses_a_limit_of_zero_before_the_store(algorithm: str) -> None:
    policy = {"limit": 5, "window": "1m", "algorithm": algorithm, "onStoreError": "allow"}
    rl, _, fake = make({"p": policy})
    fake.down = True
    closed = Take(False, "p", 0, 0, T0 + 60_000, 60_000)
    assert await rl.take("p", {"ip": "a"}, limit=0) == closed
    assert await rl.peek("p", {"ip": "a"}, limit=0) == closed
