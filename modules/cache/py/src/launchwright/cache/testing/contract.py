"""The contract suite of the ``cache`` driver kind. It has the same cases as the TS suite.

A project runs it on its own driver:
``test_my_driver = contract_tests(CACHE_CONTRACT, MyDriver)``.
"""

from collections.abc import Awaitable
from datetime import UTC, datetime
from typing import Any

from launchwright.cache.drivers.cache.contract import CACHE_SPEC_VERSION, STORE, CacheDriver
from launchwright.kernel import LaunchwrightError, SystemClock, module_fixture
from launchwright.kernel.testing import ContractCase, define_contract

TTL_MS = 500
"""The TTL of the expiry cases. A real Redis or Postgres keeps time on the server, so the cases
wait in real time. Two calls must fit in one TTL, also on a loaded machine."""

_CLOCK = SystemClock()
"""The clock of the waits: the system clock, as the server keeps time."""


async def _invalid(call: Awaitable[Any]) -> None:
    try:
        await call
    except LaunchwrightError as error:
        assert error.code == "cache.invalid", error.code
        return
    raise AssertionError("expected LaunchwrightError cache.invalid")


async def missing_key(d: CacheDriver) -> None:
    assert await d.get("missing") is None
    marker = object()
    assert await d.get("missing", marker) is marker


async def set_then_get(d: CacheDriver) -> None:
    await d.set("k", {"a": 1})
    assert await d.get("k") == ({"a": 1} if d.supports(STORE) else None)


async def json_values(d: CacheDriver) -> None:
    if not d.supports(STORE):
        return
    values: list[Any] = ["text", 0, -12.5, True, False, None, [1, "two", {"three": 3}], {"n": {}}]
    for i, v in enumerate(values):
        await d.set(f"json:{i}", v)
    marker = object()
    for i, v in enumerate(values):
        assert await d.get(f"json:{i}", marker) == v
    # Python has no undefined, so a stored null is a hit, told apart from a miss by default.
    assert await d.get("json:5", marker) is None


async def returns_copy(d: CacheDriver) -> None:
    if not d.supports(STORE):
        return
    value: dict[str, list[int]] = {"list": [1]}
    await d.set("copy", value)
    value["list"].append(2)
    first = await d.get("copy")
    first["list"].append(3)
    assert await d.get("copy") == {"list": [1]}


async def set_replaces(d: CacheDriver) -> None:
    if not d.supports(STORE):
        return
    await d.set("r", 1)
    await d.set("r", "two")
    assert await d.get("r") == "two"


async def ttl_expires(d: CacheDriver) -> None:
    if not d.supports(STORE):
        return
    await d.set("ttl", "v", TTL_MS)
    assert await d.get("ttl") == "v"
    await _CLOCK.sleep((TTL_MS + 100) / 1000)
    assert await d.get("ttl") is None


async def set_clears_ttl(d: CacheDriver) -> None:
    if not d.supports(STORE):
        return
    await d.set("keep", "a", TTL_MS)
    await d.set("keep", "b")
    await _CLOCK.sleep((TTL_MS + 100) / 1000)
    assert await d.get("keep") == "b"


async def delete_key(d: CacheDriver) -> None:
    await d.set("d1", 1)
    await d.set("d2", 2)
    await d.delete("d1")
    await d.delete("never-set")
    assert await d.get("d1") is None
    assert await d.get("d2") == (2 if d.supports(STORE) else None)


async def delete_prefix(d: CacheDriver) -> None:
    if not d.supports(STORE):
        await d.delete_prefix("any")
        return
    await d.set("user:1:a", 1)
    await d.set("user:1:b", 2)
    await d.set("user:10:a", 3)
    await d.set("a*[b]?:1", 4)
    await d.set("axbc:1", 5)
    await d.delete_prefix("user:1:")
    await d.delete_prefix("a*[b]?")
    assert await d.get("user:1:a") is None
    assert await d.get("user:1:b") is None
    assert await d.get("user:10:a") == 3
    assert await d.get("a*[b]?:1") is None
    assert await d.get("axbc:1") == 5


async def incr_counts(d: CacheDriver) -> None:
    if not d.supports(STORE):
        assert await d.incr("n") is None
        return
    assert await d.incr("n") == 1
    assert await d.incr("n") == 2
    assert await d.incr("n", 5) == 7
    assert await d.incr("n", -10) == -3
    assert await d.get("n") == -3


async def incr_after_set(d: CacheDriver) -> None:
    if not d.supports(STORE):
        return
    await d.set("count", 41)
    assert await d.incr("count") == 42


async def incr_ttl_window(d: CacheDriver) -> None:
    if not d.supports(STORE):
        return
    assert await d.incr("window", 1, TTL_MS) == 1
    await _CLOCK.sleep(TTL_MS / 5 / 1000)
    assert await d.incr("window", 1, 10 * TTL_MS) == 2
    await _CLOCK.sleep(TTL_MS / 1000)
    assert await d.get("window") is None
    assert await d.incr("window", 1, TTL_MS) == 1


async def invalid_arguments(d: CacheDriver) -> None:
    await _invalid(d.set("bad", {1, 2}))
    await _invalid(d.set("bad", float("nan")))
    await _invalid(d.set("bad", datetime(2026, 1, 1, tzinfo=UTC)))
    await _invalid(d.set("bad", "v", 0))
    await _invalid(d.set("bad", "v", 1.5))  # type: ignore[arg-type]
    await _invalid(d.incr("bad", 0.5))  # type: ignore[arg-type]


CASES = module_fixture("launchwright.cache", "contract")

CACHE_CONTRACT = define_contract(
    "cache",
    CACHE_SPEC_VERSION,
    [
        ContractCase("get of a missing key gives a miss", missing_key),
        ContractCase("set then get returns the value, or a miss without store", set_then_get),
        ContractCase("values pass as JSON", json_values),
        ContractCase("get returns a copy", returns_copy),
        ContractCase("set replaces the value", set_replaces),
        ContractCase("a value expires after its ttl", ttl_expires),
        ContractCase("set without a ttl removes an earlier expiry", set_clears_ttl),
        ContractCase("delete removes a key, and a missing key is not an error", delete_key),
        ContractCase("delete by prefix removes only the keys with the prefix", delete_prefix),
        ContractCase(
            "incr starts at 0 and adds the step, or gives nothing without store", incr_counts
        ),
        ContractCase("incr adds to an integer that set stored", incr_after_set),
        ContractCase("incr with a ttl sets the expiry once", incr_ttl_window),
        ContractCase("invalid values and arguments fail with cache.invalid", invalid_arguments),
    ],
    cases_file=CASES / "cache.cases.json",
)
