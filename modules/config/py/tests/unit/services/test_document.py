from typing import Any

from launchwright.config import ConfigRegistry
from launchwright.config.services.reader import parse_config_document

INTEGER = {"type": "integer", "minimum": 0}


def _entry(key: str, scope: str = "global", **extra: Any) -> dict[str, Any]:
    return {
        "key": key,
        "module": key.split(".", 1)[0],
        "scope": scope,
        "schema": INTEGER,
        "default": 0,
        "summary": "A number",
        **extra,
    }


def test_reads_the_custom_scopes_of_an_entry() -> None:
    entries = parse_config_document(
        {"version": 1, "entries": [_entry("quota.exports", "tenant", scopes=["account", "tenant"])]}
    )
    entry = entries["quota.exports"]
    assert entry.scopes == ("account", "tenant")
    assert [entry.takes(s) for s in ("account", "tenant", "group")] == [True, True, False]


def test_gives_a_tenant_entry_without_scopes_the_tenant_scope_only() -> None:
    entries = parse_config_document(
        {"version": 1, "entries": [_entry("abuse.limit", "tenant"), _entry("abuse.max")]}
    )
    assert entries["abuse.limit"].scopes == ("tenant",)
    assert entries["abuse.max"].scopes == ()


def test_reads_a_family_pattern_as_a_family() -> None:
    entries = parse_config_document(
        {"version": 1, "entries": [_entry("proxy.share.{provider}"), _entry("proxy.mode")]}
    )
    assert entries["proxy.share.{provider}"].family is True
    assert entries["proxy.mode"].family is False
    registry = ConfigRegistry(entries.values())
    assert registry.entry("proxy.share.webshare").key == "proxy.share.{provider}"
