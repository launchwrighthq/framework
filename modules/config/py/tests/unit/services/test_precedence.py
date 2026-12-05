import pytest
from launchwright.config import resolve_precedence
from launchwright.kernel import LaunchwrightError


def test_defaults_to_the_order_of_ts_with_the_custom_scopes() -> None:
    resolved = resolve_precedence(("account", "group"), None)
    assert resolved.order == ("machine", "account", "group", "tenant", "global")
    assert resolved.custom == ("account", "group")


def test_takes_the_custom_scopes_from_the_precedence() -> None:
    resolved = resolve_precedence((), ("account", "group", "machine", "global"))
    assert resolved.order == ("account", "group", "machine", "tenant", "global")
    assert resolved.custom == ("account", "group")


def test_keeps_a_tenant_scope_where_the_precedence_puts_it() -> None:
    resolved = resolve_precedence(("group",), ("tenant", "group", "machine", "global"))
    assert resolved.order == ("tenant", "group", "machine", "global")


@pytest.mark.parametrize(
    ("scopes", "precedence", "code"),
    [
        ((), ("machine", "global", "machine"), "config.precedence.invalid"),
        ((), ("account", "global"), "config.precedence.invalid"),
        ((), ("global", "machine"), "config.precedence.invalid"),
        (("account",), ("group", "machine", "global"), "config.precedence.invalid"),
        ((), ("Account", "machine", "global"), "config.scope.invalid"),
        (("tenant",), None, "config.scope.invalid"),
    ],
)
def test_refuses_a_precedence_that_misses_or_repeats_a_scope(
    scopes: tuple[str, ...], precedence: tuple[str, ...] | None, code: str
) -> None:
    with pytest.raises(LaunchwrightError) as info:
        resolve_precedence(scopes, precedence)
    assert info.value.code == code
