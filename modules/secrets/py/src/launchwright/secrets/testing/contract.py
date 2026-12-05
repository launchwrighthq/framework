"""The contract suite of the store driver kind, the cases of ``ts/src/testing/contract.mts``.

A Python driver reads only, so the write cases end at their capability check. A project runs it
on its own driver: ``test_my_store = contract_tests(STORE_CONTRACT, make)``, where ``make`` gives
a driver that holds exactly ``STORE_SEED``.
"""

from types import MappingProxyType
from typing import Any

from launchwright.kernel import module_fixture
from launchwright.kernel.testing import ContractCase, define_contract
from launchwright.secrets.drivers.store.contract import (
    LIST,
    STORE_CAPABILITIES,
    STORE_SPEC_VERSION,
    WRITE,
    WRITE_ONLY,
    SecretsDriver,
)

STORE_SEED = MappingProxyType(
    {
        "APP_NAME": "demo-app",
        "DB_PASSWORD": "fixture-password-1",
        "DB_USER": "app_user",
        "API_TOKEN": "fixture-token-2",
        "SPECIAL_VALUE": "a b=c #d \"e\" 'f' \\g",
    }
)
"""The values that a driver under the suite holds, the ``STORE_SEED`` of the TS suite."""

MISSING = "NO_SUCH_KEY_7F3A"


def _writer(d: SecretsDriver) -> Any:
    """The driver as a value with ``set``: only a driver with ``write`` reaches this call."""
    return d


def _known_capabilities(d: SecretsDriver) -> None:
    assert set(d.capabilities) <= set(STORE_CAPABILITIES), d.capabilities
    assert callable(getattr(d, "set", None)) == d.supports(WRITE)
    assert callable(getattr(d, "list", None)) == d.supports(LIST)


async def _seeded_values(d: SecretsDriver) -> None:
    for key, value in STORE_SEED.items():
        assert await d.get(key) == (None if d.supports(WRITE_ONLY) else value), key


async def _missing_key(d: SecretsDriver) -> None:
    assert await d.get(MISSING) is None


async def _set_creates(d: SecretsDriver) -> None:
    if not d.supports(WRITE):
        return
    await _writer(d).set("NEW_KEY", "new-value")
    if d.supports(WRITE_ONLY):
        assert await d.list("NEW_") == ["NEW_KEY"]
    else:
        assert await d.get("NEW_KEY") == "new-value"


async def _set_replaces(d: SecretsDriver) -> None:
    if not d.supports(WRITE) or d.supports(WRITE_ONLY):
        return
    await _writer(d).set("DB_PASSWORD", "rotated-password")
    assert await d.get("DB_PASSWORD") == "rotated-password"
    assert await d.get("DB_USER") == STORE_SEED["DB_USER"]


async def _list_prefix(d: SecretsDriver) -> None:
    if not d.supports(LIST):
        return
    assert await d.list("DB_") == ["DB_PASSWORD", "DB_USER"]
    assert await d.list("NOPE_") == []


async def _list_all(d: SecretsDriver) -> None:
    if not d.supports(LIST):
        return
    assert await d.list("") == sorted(STORE_SEED)


async def _list_after_set(d: SecretsDriver) -> None:
    if not d.supports(WRITE) or not d.supports(LIST):
        return
    await _writer(d).set("DB_HOST", "db.internal")
    assert await d.list("DB_") == ["DB_HOST", "DB_PASSWORD", "DB_USER"]


STORE_CONTRACT = define_contract(
    "secrets.store",
    STORE_SPEC_VERSION,
    [
        ContractCase("declares only known capabilities, each with its method", _known_capabilities),
        ContractCase("get returns each seeded value unchanged", _seeded_values),
        ContractCase("get returns undefined for a missing key", _missing_key),
        ContractCase("set creates a key that get returns (write)", _set_creates),
        ContractCase("set replaces an existing value (write)", _set_replaces),
        ContractCase("list returns the keys with a prefix, sorted (list)", _list_prefix),
        ContractCase("list with an empty prefix returns every key, sorted (list)", _list_all),
        ContractCase("list includes a key that set created (write, list)", _list_after_set),
    ],
    cases_file=module_fixture("launchwright.secrets", "contract/store.cases.json"),
)
