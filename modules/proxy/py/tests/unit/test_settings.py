"""Section ``proxy``: the same keys, defaults and error keys as the TS ``proxyConfig``."""

from typing import Any

import pytest
from launchwright.kernel import BootError, Settings
from launchwright.proxy import ProxySettings

PROFILES = {
    "webshare_dc": {"driver": "webshare", "apiKey": "k"},
    "iproyal": {"driver": "iproyal", "username": "u", "password": "p"},
}


def key_of(section: dict[str, Any]) -> str:
    """The key that the kernel names in the BootError of a bad section."""
    with pytest.raises(BootError) as caught:
        Settings({"proxy": section}).section("proxy", ProxySettings)
    return str(caught.value.key)


def test_reads_a_string_task_as_its_chain_and_fills_the_task_defaults() -> None:
    cfg = ProxySettings.model_validate(
        {
            "profiles": PROFILES,
            "tasks": {
                "providers": "webshare_dc",
                "monitor": {"chain": "webshare_dc|iproyal", "maxPerExit": "10"},
            },
        }
    )
    tasks = {k: v.model_dump() for k, v in cfg.tasks.items()}
    assert tasks == {
        "providers": {
            "chain": "webshare_dc",
            "required": True,
            "max_per_exit": None,
            "country": None,
            "strict_country": False,
        },
        "monitor": {
            "chain": "webshare_dc|iproyal",
            "required": True,
            "max_per_exit": 10,
            "country": None,
            "strict_country": False,
        },
    }
    assert (cfg.cooldown_ms, cfg.sync.every_ms) == (60_000, 1_800_000)


def test_takes_snake_case_keys_and_numeric_strings() -> None:
    cfg = ProxySettings.model_validate(
        {
            "profiles": PROFILES,
            "default_country": "us",
            "cooldown_ms": "5000",
            "sync": {"every_ms": "60000"},
        }
    )
    assert (cfg.default_country, cfg.cooldown_ms, cfg.sync.every_ms) == ("US", 5000, 60_000)


@pytest.mark.parametrize(
    "chain",
    ["webshare_dc|nope", "webshare_dc|webshare_dc", "direct|webshare_dc", "webshare_dc||iproyal"],
)
def test_refuses_a_bad_chain_with_the_key_of_its_task(chain: str) -> None:
    assert key_of({"profiles": PROFILES, "tasks": {"t": chain}}) == "proxy.tasks.t"


def test_refuses_a_fallback_that_names_an_unknown_profile() -> None:
    assert key_of({"profiles": PROFILES, "fallback": "gone"}) == "proxy.fallback"


@pytest.mark.parametrize("name", ["direct", "task", "Web-Share"])
def test_refuses_a_reserved_or_badly_formed_profile_name(name: str) -> None:
    assert key_of({"profiles": {name: {"driver": "fake"}}}) == f"proxy.profiles.{name}"


@pytest.mark.parametrize(
    "old",
    [{"default": "fake"}, {"order": ["fake"]}, {"drivers": {"fake": {}}}, {"bindings": "db"}],
)
def test_refuses_the_keys_of_the_binding_model(old: dict[str, Any]) -> None:
    assert key_of(old) == f"proxy.{next(iter(old))}"


def test_upper_cases_the_countries_of_the_config() -> None:
    cfg = ProxySettings.model_validate(
        {
            "profiles": PROFILES,
            "tasks": {"t": {"chain": "iproyal", "country": "de"}},
            "defaultCountry": "us",
        }
    )
    assert (cfg.tasks["t"].country, cfg.default_country) == ("DE", "US")


def test_keeps_the_profile_fields_out_of_repr_and_str() -> None:
    secret = "ws-key-0123456789"
    cfg = ProxySettings.model_validate(
        {"profiles": {"w": {"driver": "webshare", "apiKey": secret}}}
    )
    assert [t for t in (repr(cfg), str(cfg)) if secret in t] == []
    assert cfg.profiles["w"].fields() == {"apiKey": secret}
